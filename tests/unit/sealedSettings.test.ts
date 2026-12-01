import { describe, it, expect, vi } from 'vitest'

vi.mock('@/db/client', () => ({ db: {} }))

import { openSealed, sealSettingValue } from '@/lib/security/sealedSettings'
import { encryptSecret } from '@/lib/security/secretCipher'
import { registry } from '@/lib/cms/settings-registry'

// A made-up key, joined at run time so secret scanners don't read it as a real one.
const TOKEN = ['pat', 'na2', '00000000-1111-2222-3333-444444444444'].join('-')

describe('sealed CRM secrets', () => {
  it('seals the HubSpot token and opens it back', () => {
    const sealed = sealSettingValue('integrations_hubspot', { enabled: true, portalId: '1', privateAppAccessToken: TOKEN, trackingEnabled: false })
    expect(typeof sealed.privateAppAccessToken).toBe('object')
    expect(JSON.stringify(sealed)).not.toContain(TOKEN)
    expect(openSealed('integrations_hubspot', 'privateAppAccessToken', sealed.privateAppAccessToken as never)).toBe(TOKEN)
    // The sealed value still passes the settings schema.
    expect(registry.integrations_hubspot.schema.safeParse(sealed).success).toBe(true)
  })

  it('seals both Zoho OAuth secrets and leaves the client id and other fields alone', () => {
    const v = { enabled: true, region: 'com', authMode: 'oauth', oauthClientId: '1000.CLIENTID', oauthClientSecret: 'secret-1234567890', oauthRefreshToken: 'refresh-1234567890' }
    const sealed = sealSettingValue('integrations_zoho_crm', v) as Record<string, unknown>
    expect(sealed.oauthClientId).toBe('1000.CLIENTID')
    expect(sealed.region).toBe('com')
    expect(typeof sealed.oauthClientSecret).toBe('object')
    expect(typeof sealed.oauthRefreshToken).toBe('object')
    expect(openSealed('integrations_zoho_crm', 'oauthRefreshToken', sealed.oauthRefreshToken as never)).toBe('refresh-1234567890')
  })

  it('leaves an already sealed value, other settings and empty values unchanged', () => {
    const once = sealSettingValue('integrations_hubspot', { privateAppAccessToken: TOKEN })
    expect(sealSettingValue('integrations_hubspot', once)).toEqual(once)
    const other = { password: 'x' }
    expect(sealSettingValue('smtp_config', other)).toBe(other)
    expect(sealSettingValue('integrations_hubspot', { privateAppAccessToken: '' }).privateAppAccessToken).toBe('')
  })

  it('reads a plain string saved before sealing existed', () => {
    expect(openSealed('integrations_hubspot', 'privateAppAccessToken', TOKEN)).toBe(TOKEN)
    expect(openSealed('integrations_hubspot', 'privateAppAccessToken', undefined)).toBeUndefined()
    expect(openSealed('integrations_hubspot', 'privateAppAccessToken', '')).toBeUndefined()
  })

  it('refuses a value sealed for another field, and one it cannot decrypt', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const forZoho = encryptSecret(TOKEN, 'integrations_zoho_crm:oauthClientSecret')
    expect(openSealed('integrations_hubspot', 'privateAppAccessToken', forZoho)).toBeUndefined()
    const garbage = { ...forZoho, tag: Buffer.alloc(16, 1).toString('base64') }
    expect(openSealed('integrations_hubspot', 'privateAppAccessToken', garbage)).toBeUndefined()
    // The log names the setting, never the value.
    expect(err.mock.calls.flat().join(' ')).not.toContain(TOKEN)
    err.mockRestore()
  })
})
