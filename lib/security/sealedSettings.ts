import 'server-only'
import { sql } from 'drizzle-orm'
import { db } from '@/db/client'
import { decryptSecret, encryptSecret, type EncryptedSecret } from '@/lib/security/secretCipher'

// Settings fields that hold a third-party secret, stored encrypted at rest so
// a database dump or an off-site backup never carries them in plain text.
//
// The settings PATCH route seals them on save, sealLegacySettingSecrets seals
// values saved before this existed (once, at boot), and lib/crm opens them only
// at the moment of a CRM call. Each field's AAD is `${key}:${field}`, so a
// sealed value only opens in the field it was sealed for. Until a value is
// sealed it reads back as the plain string it was saved as.
export const SEALED_SETTING_FIELDS: Record<string, readonly string[]> = {
  integrations_hubspot: ['privateAppAccessToken'],
  integrations_zoho_crm: ['oauthClientSecret', 'oauthRefreshToken'],
}

type SealedKey = 'integrations_hubspot' | 'integrations_zoho_crm'

/** A sealed field as plain text; undefined when unset or when it can't be opened. */
export function openSealed(
  key: SealedKey,
  field: string,
  value: string | EncryptedSecret | undefined,
): string | undefined {
  if (value === undefined || typeof value === 'string') return value || undefined
  try {
    return decryptSecret(value, `${key}:${field}`)
  } catch (err) {
    // A wrong or rotated SECRETS_ENCRYPTION_KEY, or a row copied from another
    // install. The integration then behaves as if the secret were not saved.
    console.error(JSON.stringify({
      level: 'error',
      msg: 'sealed_setting_open_failed',
      key,
      field,
      err: err instanceof Error ? err.message.slice(0, 120) : 'unknown',
    }))
    return undefined
  }
}

/** The value with every plain-text secret field encrypted, ready to store. */
export function sealSettingValue<T>(key: string, value: T): T {
  const fields = SEALED_SETTING_FIELDS[key]
  if (!fields || !value || typeof value !== 'object' || Array.isArray(value)) return value
  const out = { ...(value as Record<string, unknown>) }
  for (const f of fields) {
    const v = out[f]
    if (typeof v === 'string' && v) out[f] = encryptSecret(v, `${key}:${f}`)
  }
  return out as T
}

/**
 * Encrypts secrets that were saved in plain text before sealing existed.
 * Returns false when a key could not be checked, so the caller can try again.
 */
export async function sealLegacySettingSecrets(): Promise<boolean> {
  let done = true
  for (const key of Object.keys(SEALED_SETTING_FIELDS)) {
    try {
      const [rows] = (await db.execute(sql`
        SELECT value, version FROM settings WHERE \`key\` = ${key}
      `)) as unknown as [Array<{ value: unknown; version: number }>]
      const row = rows[0]
      if (!row) continue
      const value: unknown = typeof row.value === 'string' ? JSON.parse(row.value) : row.value
      const after = JSON.stringify(sealSettingValue(key, value))
      if (after === JSON.stringify(value)) continue
      // Same version guard as the PATCH route: a save that lands first wins,
      // and seals its own value.
      const [res] = (await db.execute(sql`
        UPDATE settings SET value = ${after}, version = version + 1
        WHERE \`key\` = ${key} AND version = ${row.version}
      `)) as unknown as [{ affectedRows: number }]
      if (res.affectedRows) console.info(JSON.stringify({ level: 'info', msg: 'sealed_legacy_setting_secrets', key }))
    } catch (err) {
      done = false
      const cause = (err as { cause?: { code?: unknown; message?: unknown } }).cause
      console.error(JSON.stringify({
        level: 'error',
        msg: 'seal_legacy_setting_secrets_failed',
        key,
        err: err instanceof Error ? err.message.slice(0, 200) : 'unknown',
        cause: cause ? String(cause.code ?? cause.message ?? '').slice(0, 120) : undefined,
      }))
    }
  }
  return done
}
