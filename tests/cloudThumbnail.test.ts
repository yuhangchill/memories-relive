import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { renderCloudThumbnail } from '../src/lib/cloudThumbnail'
import { matchCloudLight, naturalPoint } from '../src/lib/naturalColor'
import { cloudGridUrl, cloudVersion, memoryImageSources, originalImageUrl, validCloudUrl } from '../src/lib/memoryImages'
import { modelSource, renderLegacyCloud } from '../src/lib/legacyCloud'
import { storeCloudThumbnail } from '../src/lib/storeCloud'
import { GET, generateStaticParams } from '../src/app/api/cloud-thumbnails/[file]/route'
import { useStore } from '../src/store'

const store = 'https://archive.public.blob.vercel-storage.com/'
const uuid = '82ac0d9c-3e3a-4724-85d0-e5d0aeb85c78'
const photo = store + 'thumbnails/v2/' + uuid + '.jpeg'
const grid = store + 'thumbnails/cloud-v2/' + uuid + '.grid.webp'
const prior = store + 'thumbnails/cloud-v1/' + uuid + '.grid.jpg'
const map = grid.replace('.grid.', '.map.')

// Red above, blue below, with depth variation. Two coordinate conventions.
function cloud(sign = 1) {
    const n = 160
    const header = Buffer.from(['ply', 'format binary_little_endian 1.0', 'element vertex ' + n * n,
        'property float x', 'property float y', 'property float z', 'property uchar red',
        'property uchar green', 'property uchar blue', 'end_header', ''].join('\n'))
    const result = new ArrayBuffer(header.length + n * n * 15)
    new Uint8Array(result).set(header)
    const view = new DataView(result)
    for (let i = 0; i < n * n; i++) {
        const j = header.length + i * 15, x = i % n / n - .5, y = Math.floor(i / n) / n - .5
        const z = 1 + .3 * x * y
        view.setFloat32(j, x * z, true)
        view.setFloat32(j + 4, y * z * sign, true)
        view.setFloat32(j + 8, -z * sign, true)
        view.setUint8(j + (y > 0 ? 12 : 14), 206)
    }
    return result
}

test('Natural increases muted colors, preserves luma and leaves unoccupied halo pixels untouched', () => {
    const input = Buffer.from([142, 108, 80, 10, 10, 10, 242, 242, 242])
    const lit = Buffer.from([166, 131, 101, 82, 72, 55, 246, 246, 246])
    const reference = Buffer.from([165, 129, 102, 81, 71, 52, 245, 245, 245])
    const graded = Buffer.alloc(lit.length)
    for (let i = 0; i < lit.length; i += 3) {
        const base = Float32Array.from(input.subarray(i, i + 3))
        const glow = base.map((v, c) => lit[i + c] - v)
        naturalPoint(input, lit, base, glow, graded, i)
    }
    const result = matchCloudLight(Buffer.from(reference), lit, graded)
    const y = (v: Buffer) => 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]
    assert.ok(Math.abs(y(result) - y(reference)) <= 0.5)
    assert.ok(result[0] - result[2] > reference[0] - reference[2])
    assert.deepEqual(result.subarray(3), reference.subarray(3))
})

test('old clouds remain usable during migration, without mixing versions or photo URLs', () => {
    assert.equal(cloudVersion(prior), 1)
    assert.equal(cloudVersion(grid), 2)
    assert.deepEqual(memoryImageSources(null, 'map', prior), [prior.replace('.grid.', '.map.'), prior])
    for (const bad of [null, photo, map, grid.replace('webp', 'jpg'), prior.replace('jpg', 'webp'), grid + '?x']) {
        assert.equal(validCloudUrl(bad), false)
    }
})

test('camera orientation, repeatability and framing agree across generations and sizes', async () => {
    const input = cloud(), before = input.slice(0)
    const previews = await renderCloudThumbnail(input)
    assert.deepEqual(input, before)
    assert.deepEqual(previews, await renderCloudThumbnail(cloud(-1)))
    for (const [image, width, height] of [[previews.grid, 960, 600], [previews.map, 384, 240]] as const) {
        const metadata = await sharp(image).metadata()
        assert.deepEqual([metadata.format, metadata.width, metadata.height, metadata.exif], ['webp', width, height, undefined])
        const data = await sharp(image).raw().toBuffer()
        let balance = 0
        for (let i = 0; i < data.length; i += 3) {
            balance += (data[i] - data[i + 2]) * (i < data.length / 2 ? 1 : -1)
        }
        assert.ok(balance > width * height * 5)
        assert.ok(data[0] < 20 && data[data.length - 1] < 20)
    }
    await assert.rejects(renderCloudThumbnail(input.slice(0, -1)), /shorter/)
})

test('both uploaded sizes share a fresh key, and a failed pair is never published', async () => {
    const keys: string[] = []
    const url = await storeCloudThumbnail(cloud(), async (key, body, options) => {
        assert.equal(options.contentType, 'image/webp')
        assert.ok(Buffer.isBuffer(body))
        keys.push(key)
        return { url: store + key, pathname: key, contentType: 'image/webp', contentDisposition: '', downloadUrl: '', etag: 'test' }
    })
    assert.ok(validCloudUrl(url))
    assert.equal(cloudVersion(url), 2)
    assert.deepEqual(keys, [url.slice(store.length), url.slice(store.length).replace('.grid.', '.map.')])
    await assert.rejects(storeCloudThumbnail(cloud(), async () => { throw Error('upload failed') }), /upload failed/)
})

test('Grid and Spatial prefer the paired cloud, detail and original stay photographic', () => {
    const src = photo + '.grid.jpg'
    assert.deepEqual(memoryImageSources(src, 'grid', grid), [grid, src, photo])
    assert.deepEqual(memoryImageSources(src, 'map', grid), [map, grid, photo + '.map.jpg', src, photo])
    assert.deepEqual(memoryImageSources(src, 'detail', grid), [photo + '.detail.jpg', src, photo])
    assert.equal(originalImageUrl(src), photo)
    const legacy = store + 'thumbnails/old.jpg'
    assert.deepEqual(memoryImageSources(legacy, 'detail', grid), memoryImageSources(legacy, 'detail'))
    assert.equal(originalImageUrl(legacy), legacy)
    assert.deepEqual(memoryImageSources(null, 'detail', grid), [])
    assert.deepEqual(memoryImageSources(null, 'grid', grid), [grid])
    assert.deepEqual(memoryImageSources(src, 'grid', 'https://unrelated.test/file.jpg'), [src, photo])
})

test('only bundled models get static previews, with no filesystem path supplied by a caller', async () => {
    const files = generateStaticParams()
    assert.equal(files.length, 6)
    const src = cloudGridUrl({ model_full_url: null, model_web_url: null, model_url: '/models/indoor-sofa.ply' })
    assert.equal(src, '/api/cloud-thumbnails/indoor-sofa.grid.webp')
    assert.equal(memoryImageSources(null, 'map', src)[0], '/api/cloud-thumbnails/indoor-sofa.map.webp')
    const get = (file: string) => GET(new Request('https://site.test/'), { params: Promise.resolve({ file }) })
    assert.equal((await get('../models/indoor-sofa.ply')).status, 404)
    assert.equal((await get('indoor-sofa.map.webp')).headers.get('content-type'), 'image/webp')
})

test('backfill accepts only project keys, skips duplicate URLs and retries a surviving sample', async () => {
    for (const s of ['models/../a.ply', 'models/x%2fy.ply', 'models/a.ply?redirect=x',
        'models/full/%252e%252e%252fa.ply', 'thumbnails/test.ply', 'models/file.jpg']) assert.equal(modelSource(store + s), null)
    assert.equal(modelSource('https://example.com/models/file.ply'), null)
    const keys: string[] = []
    const full = store + 'models/full/file.ply'
    const result = await renderLegacyCloud([null, full, full, store + 'models/web/a%20b.ply'], async key => {
        keys.push(key)
        if (key.startsWith('models/full/')) return null
        return { blob: { size: null, url: store + key }, stream: new Blob([cloud()]).stream() }
    }, async buffer => { assert.deepEqual(buffer, cloud()); return grid })
    assert.deepEqual(keys, ['models/full/file.ply', 'models/web/a%20b.ply'])
    assert.equal(result, grid)
    for (const blob of [{ size: 180 * 1024 ** 2, url: full }, { size: 1, url: 'https://other.test/models/full/a.ply' }]) {
        let written = false
        const result = await renderLegacyCloud([full], async () => ({ blob, stream: new Blob().stream() }),
            async () => { written = true; return grid })
        assert.equal(result, null)
        assert.equal(written, false)
    }
})

test('confirmation submits the original and cloud independently, including for a private memory', async t => {
    const pending = {
        title: 'Patina', description: '', thumbnail_url: photo + '.grid.jpg', cloud_thumbnail_url: grid,
        model_url: 'sample', model_full_url: 'full', model_web_url: 'sample', model_garden_url: null,
        photo_latitude: null, photo_longitude: null, photo_location_source: null,
    }
    let sent
    const state = useStore.getState()
    t.after(() => { useStore.setState(state) })
    t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
        assert.equal(url, '/api/memories')
        sent = JSON.parse(String(init.body))
        return Response.json({ success: true })
    })
    await state.confirmMemory(pending, { title: 'Patina', creator_name: 'Test', visibility: 'private' })
    const last = useStore.getState().memories.at(-1)
    assert.deepEqual(sent, { ...pending, id: last?.id, creator_name: 'Test', visibility: 'private' })
    assert.equal(last?.cloud_thumbnail_url, grid)
    assert.equal(last?.thumbnail_url, pending.thumbnail_url)
})
