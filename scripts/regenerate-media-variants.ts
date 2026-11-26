// Re-encode media variants from each item's archived original with the
// current encoder settings in lib/media/sharp.ts. Run it after changing
// the variant quality or widths so existing uploads match new ones.
//
// Safe by construction: originals and the database are never written.
// Each item's new variants are encoded into a temporary folder first and
// only then renamed over the old files, so a visitor never receives a
// half-written image. An item that fails to decode keeps its old variants.
//
// Usage (from the CaveCMS folder, with the site's environment loaded):
//   node --env-file-if-exists=.env.local --import tsx scripts/regenerate-media-variants.ts [--ids 90,91,92] [--dry-run]

import { mkdtemp, readFile, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { sql } from 'drizzle-orm'
import { db, pool } from '../db/client'
import { PATHS } from '../lib/media/storage'
import { processToVariants } from '../lib/media/sharp'

const RASTER = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif'])

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const dryRun = args.includes('--dry-run')
  const idsArg = args[args.indexOf('--ids') + 1]
  const ids = args.includes('--ids') && idsArg ? idsArg.split(',').map(Number).filter(Number.isInteger) : null

  const [rows] = (await db.execute(sql`
    SELECT id, filename_uuid, mime_type FROM media
    WHERE deleted_at IS NULL ${ids ? sql`AND id IN (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})` : sql``}
    ORDER BY id
  `)) as unknown as [Array<{ id: number; filename_uuid: string; mime_type: string }>]

  let done = 0
  let skipped = 0
  let failed = 0
  let before = 0
  let after = 0
  for (const m of rows) {
    if (!RASTER.has(m.mime_type)) {
      skipped++
      continue
    }
    const names = ['thumb.webp', 'md.webp', 'lg.webp', 'og.jpg'].map((s) => `${m.filename_uuid}-${s}`)
    if (dryRun) {
      console.log(`would re-encode media ${m.id}`)
      done++
      continue
    }
    const tmp = await mkdtemp(join(PATHS.tmp, 'regen-'))
    try {
      const buf = await readFile(join(PATHS.originals, m.filename_uuid))
      await processToVariants(buf, tmp, m.filename_uuid, m.mime_type)
      for (const n of names) {
        before += (await stat(join(PATHS.variants, n)).catch(() => ({ size: 0 }))).size
        after += (await stat(join(tmp, n))).size
        await rename(join(tmp, n), join(PATHS.variants, n))
      }
      done++
    } catch (e) {
      failed++
      console.error(`media ${m.id}: kept old variants (${e instanceof Error ? e.message : 'unknown error'})`)
    } finally {
      await rm(tmp, { recursive: true, force: true })
    }
  }
  const kb = (n: number) => `${Math.round(n / 1024)} KB`
  console.log(
    `${dryRun ? 'would re-encode' : 're-encoded'} ${done}, skipped ${skipped} (not a photo), failed ${failed}` +
      (dryRun ? '' : `; variants ${kb(before)} before, ${kb(after)} after`),
  )
  await pool.end()
}

main().catch(async (e) => {
  console.error(e)
  await pool.end().catch(() => {})
  process.exit(1)
})
