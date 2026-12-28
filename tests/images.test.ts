import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import sharp from 'sharp'
import { serveThumbnail } from '../src/app/api/thumbnail/handler'
import { MemoryImage } from '../src/components/dom/MemoryImage'
import { maxPhotoBytes, modelPhoto, renderThumbnail, renderUploadPhotos } from '../src/lib/imageProcessing'
import { memoryImageSources, originalImageUrl, variantUrl } from '../src/lib/memoryImages'

// A synthetic 64×64 teal frame encoded with x265 and wrapped in HEIF.
const heic = Buffer.from(
    'AAAAHGZ0eXBoZWljAAAAAG1pZjFoZWljbWlhZgAAATttZXRhAAAAAAAAACFoZGxyAAAAAAAAAABwaWN0AAAAAAAAAAAAAAAA' +
    'AAAAAA5waXRtAAAAAAABAAAAHmlsb2MAAAAARAAAAQABAAAAAQAAAV8AAAAWAAAAI2lpbmYAAAAAAAEAAAAVaW5mZQIAAAAA' +
    'AQAAaHZjMQAAAAC/aXBycAAAAKFpcGNvAAAAFGlzcGUAAAAAAAAAQAAAAEAAAAB1aHZjQwEBYAAAAJAAAAAAAB7wAPz9+PgA' +
    'AA8DoAABABhAAQwB//8BYAAAAwCQAAADAAADAB6VmAmhAAEAKEIBAQFgAAADAJAAAAMAAAMAHqAggQWWVmkkyvAWgIAAAAMA' +
    'gAAADISiAAEAB0QBwXK0IkAAAAAQcGl4aQAAAAADCAgIAAAAFmlwbWEAAAAAAAAAAQABAwGCAwAAAB5tZGF0AAAAEigBrx2A' +
    '98+A/6N6Jrx9q7a8fA==', 'base64'
)
const store = 'https://archive.public.blob.vercel-storage.com/thumbnails/'

test('new previews fit their own bounds after rotation without copying EXIF or touching the source', async () => {
    const source = await sharp({ create: { width: 2400, height: 1200, channels: 3, background: '#892e45' } })
        .withMetadata({ orientation: 6 }).jpeg().toBuffer()
    const before = Buffer.from(source)
    const photos = await renderUploadPhotos(source)
    for (const [variant, size] of [['map', 384], ['grid', 960], ['detail', 1600]] as const) {
        const photo = await sharp(photos[variant]).metadata()
        assert.equal(photo.format, 'jpeg')
        assert.deepEqual([photo.width, photo.height], [size / 2, size])
        assert.equal(photo.exif, undefined)
        assert.ok(photos[variant].byteLength < source.byteLength)
    }
    assert.deepEqual(source, before)
})

test('HEIC and HEIF are decoded from bytes, stay upright and small, and reach reconstruction as originals', async () => {
    for (const brand of ['heic', 'mif1']) {
        const bytes = Buffer.from(heic)
        bytes.write(brand, 8)
        const photos = await renderUploadPhotos(bytes)
        const model = modelPhoto(new Blob([bytes]), '草地.jpg', photos)
        assert.match(model.name, /^[\w-]+\.heic$/)
        assert.equal(model.type, 'image/heic')
        assert.deepEqual(Buffer.from(await model.arrayBuffer()), bytes)
        const { data, info } = await sharp(photos.grid).raw().toBuffer({ resolveWithObject: true })
        assert.deepEqual([info.width, info.height], [64, 64])
        assert.ok(data[0] < 70 && data[1] > 130 && data[2] > 150)
    }
})

test('AVIF uses a full-resolution JPEG for inference, other common formats produce browser-safe previews', async () => {
    for (const format of ['avif', 'png', 'tiff', 'webp', 'gif'] as const) {
        const bytes = await sharp({ create: { width: 256, height: 32, channels: 4, background: '#ff780080' } })
            .withMetadata().toFormat(format).toBuffer()
        const photos = await renderUploadPhotos(bytes)
        assert.equal(photos.format, format)
        assert.equal((await sharp(photos.grid).metadata()).format, 'jpeg')
        if (format === 'avif') {
            const file = modelPhoto(new Blob([new Uint8Array(bytes)]), 'test.avif', photos)
            assert.equal(file.type, 'image/jpeg')
            const image = await sharp(Buffer.from(await file.arrayBuffer())).metadata()
            assert.equal(image.format, 'jpeg')
            assert.equal(image.width, 256)
            assert.ok(image.exif)
        } else {
            assert.equal(photos.modelJpeg, null)
        }
    }
})

test('Windows BMP rows have padding and can run bottom-up, malformed inputs are rejected', async () => {
    const bmp = Buffer.alloc(54 + 8 * 4)
    bmp.write('BM')
    bmp.writeUInt32LE(54, 10)
    bmp.writeUInt32LE(40, 14)
    bmp.writeInt32LE(1, 18)
    bmp.writeInt32LE(8, 22)
    bmp.writeUInt16LE(1, 26)
    bmp.writeUInt16LE(24, 28)
    bmp.fill(255, 54, 54 + 16)
    const photo = await renderThumbnail(bmp, 'grid')
    const data = await sharp(photo).greyscale().raw().toBuffer()
    assert.ok(data[0] < 10 && data[7] > 245)
    await assert.rejects(renderThumbnail(bmp.subarray(0, 60), 'grid'))
    await assert.rejects(renderThumbnail(Buffer.from('not a photo'), 'grid'))
    await assert.rejects(renderThumbnail(Buffer.from('<svg width="1" height="1"/>'), 'grid'))
})

test('new photos use the right sibling first, then grid and original, with no retry loop or empty src', () => {
    const original = store + 'v2/681fe96e-2807-4b34-b13b-77c2332067a4.heic'
    const grid = variantUrl(original, 'grid')
    assert.equal(originalImageUrl(grid), original)
    assert.deepEqual(memoryImageSources(grid, 'grid'), [grid, original])
    for (const variant of ['map', 'detail'] as const) {
        assert.deepEqual(memoryImageSources(grid, variant), [variantUrl(original, variant), grid, original])
    }
    for (const src of ['/thumbnails/photo.jpg', 'https://third.example/pic.webp', 'https://archive.public.blob.vercel-storage.com.evil.test/thumbnails/a.jpg']) {
        assert.deepEqual(memoryImageSources(src, 'grid'), [src])
    }
    for (const src of [null, '', 'javascript:alert(1)']) {
        const html = renderToStaticMarkup(createElement(MemoryImage, { variant: 'grid', src, alt: 'Archive' }))
        assert.match(html, /src="data:image\/svg\+xml,/)
        assert.match(html, /alt="Archive"/)
    }
})

test('old public files use a single local-store key, with cacheable JPEG output and browser fallback', async () => {
    const name = '图 1+2.heic'
    const source = store + encodeURIComponent(name)
    const [url, fallback] = memoryImageSources(source, 'grid')
    assert.equal(fallback, source)
    const request = new Request(new URL(url, 'https://site.test'))
    assert.equal(new URL(request.url).pathname, '/api/thumbnail')
    let key = ''
    const response = await serveThumbnail(request, async file => {
        key = file
        return { stream: new Response(heic).body, blob: { size: heic.length } }
    })
    assert.equal(key, 'thumbnails/' + encodeURIComponent(name))
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('Content-Type'), 'image/jpeg')
    assert.match(response.headers.get('Cache-Control')!, /public/)
    assert.equal((await sharp(Buffer.from(await response.arrayBuffer())).metadata()).format, 'jpeg')
})

test('the thumbnail route rejects remote URLs, traversal and unsupported sizes before storage access', async () => {
    let reads = 0
    const read = async () => { reads++; return null }
    for (const file of ['', '..', '../models/scan.ply', 'a\\b', 'https://example.org/photo', '%2e%2e%2fsecret', 'url?redirect', 'a\0b']) {
        const query = new URLSearchParams({ variant: 'map', file })
        const request = new Request('https://site.test/api/thumbnail?' + query)
        assert.equal((await serveThumbnail(request, read)).status, 400)
    }
    assert.equal((await serveThumbnail(new Request('https://site.test/?file=p.jpg&variant=9999'), read)).status, 400)
    assert.equal(reads, 0)
})

test('short, missing, oversized or invalid upstream files do not poison the thumbnail cache', async () => {
    const request = new Request('https://site.test/?file=image.jpg&variant=detail')
    const stream = () => new Response('invalid').body
    const missing = await serveThumbnail(request, async () => null)
    const invalid = await serveThumbnail(request, async () => ({ blob: { size: 0 }, stream: stream() }))
    const oversized = await serveThumbnail(request, async () => ({ blob: { size: maxPhotoBytes + 1 }, stream: stream() }))
    const interrupted = await serveThumbnail(request, async () => { throw new Error('offline') })
    assert.deepEqual([missing.status, invalid.status, oversized.status, interrupted.status], [404, 415, 413, 502])
    for (const result of [missing, invalid, oversized, interrupted]) assert.equal(result.headers.get('Cache-Control'), 'no-store')
})
