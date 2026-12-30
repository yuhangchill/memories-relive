// node --import tsx scripts/backfill-cloud-thumbnails.ts [--upgrade] [--apply]
// Dry run by default. --upgrade includes v1 images. --verify only reads back v2 pairs.
import { config } from 'dotenv'
import { get } from '@vercel/blob'
import sharp from 'sharp'
import { getDb, ensureCloudColumn } from '../src/db'
import { modelSource, renderLegacyCloud } from '../src/lib/legacyCloud'
import { cloudMapUrl, cloudVersion } from '../src/lib/memoryImages'
import seeds from '../src/data/memories.json'

config({ path: '.env.local', quiet: true })

async function verifyImage(url: string, width: number, height: number) {
    const key = new URL(url).pathname.slice(1)
    const file = await get(key, { access: 'public', abortSignal: AbortSignal.timeout(30000) })
    if (!file?.stream) return false
    if (new URL(file.blob.url).href !== new URL(url).href || (file.blob.size ?? 0) > 4 * 1024 * 1024) {
        await file.stream.cancel()
        return false
    }
    const bytes = Buffer.from(await new Response(file.stream).arrayBuffer())
    const image = sharp(bytes, { limitInputPixels: width * height })
    const meta = await image.metadata()
    if (meta.format !== 'webp' || meta.width !== width || meta.height !== height) return false
    await image.raw().toBuffer()
    return true
}

async function main() {
    const args = process.argv.slice(2)
    const verify = args.includes('--verify')
    if (args.some(arg => !['--apply', '--upgrade', '--verify'].includes(arg)) ||
        (verify && args.length !== 1)) throw Error('Invalid arguments')
    const apply = args.includes('--apply')
    const upgrade = args.includes('--upgrade')
    const sql = getDb()
    const rows = await sql`
        SELECT id, thumbnail_url, model_url, model_full_url, model_web_url, model_garden_url,
               to_jsonb(memories)->>'cloud_thumbnail_url' AS previous
        FROM memories
        ORDER BY created_at ASC, id ASC
    `
    let pending = 0, saved = 0, stale = 0, failed = 0, bundled = 0, current = 0, verified = 0
    // Sequential processing limits memory use to a single scan.
    for (const row of rows) {
        const { id, model_full_url: full, model_web_url: web, model_url: model, model_garden_url: garden, previous } = row
        if (seeds.some(seed => seed.modelSrc === (web || model || full))) { bundled++; continue }
        const version = cloudVersion(previous)
        if (version === 2) {
            current++
            if (verify) {
                try {
                    if (await verifyImage(previous, 960, 600) && await verifyImage(cloudMapUrl(previous), 384, 240)) {
                        verified++
                    } else failed++
                } catch {
                    failed++
                }
            }
            continue
        }
        if (verify) { failed++; continue }
        if (previous !== null && (!upgrade || version !== 1)) continue
        const urls = [full, web, model, garden]
        if (!urls.some(modelSource)) {
            failed++
            continue
        }
        pending++
        if (!apply) continue
        await ensureCloudColumn(sql)
        const url = await renderLegacyCloud(urls)
        if (!url || cloudVersion(url) !== 2) {
            failed++
            continue
        }
        // Keep the old pair live until both new files exist. Skip concurrent edits.
        const changed = await sql`
            UPDATE memories SET cloud_thumbnail_url = ${url}
            WHERE id = ${id} AND cloud_thumbnail_url IS NOT DISTINCT FROM ${previous}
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
    console.log({ apply, upgrade, verify, bundled, current, pending, saved, verified, stale, failed })
    if ((verify || apply) && (failed || stale)) process.exitCode = 1
}

main().catch(() => {
    console.error('Backfill interrupted. Check the database and Blob configuration, then rerun to resume.')
    process.exitCode = 1
})
