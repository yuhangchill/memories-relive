// Run with node --import tsx scripts/backfill-cloud-thumbnails.ts
// A dry run counts records only. Add --apply after visual approval to write.
import { config } from 'dotenv'
import { getDb, ensureCloudColumn } from '../src/db'
import { modelSource, renderLegacyCloud } from '../src/lib/legacyCloud'
import seeds from '../src/data/memories.json'

config({ path: '.env.local', quiet: true })

async function main() {
    const args = process.argv.slice(2)
    if (args.length && (args.length !== 1 || args[0] !== '--apply')) throw Error('Unknown argument')
    const apply = args[0] === '--apply'
    const sql = getDb()
    const rows = await sql`
        SELECT id, thumbnail_url, model_url, model_full_url, model_web_url, model_garden_url
        FROM memories
        WHERE to_jsonb(memories)->>'cloud_thumbnail_url' IS NULL
        ORDER BY created_at ASC, id ASC
    `
    let pending = 0, saved = 0, stale = 0, failed = 0, bundled = 0
    // Sequential processing limits memory use to a single scan.
    for (const row of rows) {
        const { id, model_full_url: full, model_web_url: web, model_url: model, model_garden_url: garden } = row
        if (seeds.some(seed => seed.modelSrc === (web || model || full))) { bundled++; continue }
        const urls = [full, web, model, garden]
        if (!urls.some(modelSource)) {
            console.warn('Missing supported PLY for', id)
            failed++
            continue
        }
        pending++
        if (!apply) continue
        await ensureCloudColumn(sql)
        const url = await renderLegacyCloud(urls)
        if (!url) {
            console.warn('Retry needed for', id)
            failed++
            continue
        }
        // Do not race another run, a replacement asset, or a deletion.
        const changed = await sql`
            UPDATE memories SET cloud_thumbnail_url = ${url}
            WHERE id = ${id} AND cloud_thumbnail_url IS NULL
              AND model_full_url IS NOT DISTINCT FROM ${full}
              AND model_web_url IS NOT DISTINCT FROM ${web}
              AND model_url IS NOT DISTINCT FROM ${model}
              AND model_garden_url IS NOT DISTINCT FROM ${garden}
              AND thumbnail_url IS NOT DISTINCT FROM ${row.thumbnail_url}
            RETURNING id
        `
        if (changed.length) saved++
        else stale++
    }
    console.log({ apply, bundled, pending, saved, stale, failed })
    if (apply && (failed || stale)) process.exitCode = 1
}

main().catch(() => {
    console.error('Backfill interrupted. Check the database and Blob configuration, then rerun to resume.')
    process.exitCode = 1
})
