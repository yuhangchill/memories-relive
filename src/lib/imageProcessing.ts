import sharp, { type Sharp } from 'sharp'
import type { ImageVariant } from './memoryImages'

export const maxPhotoBytes = 24 * 1024 * 1024
const maxPixels = 56_000_000 // includes 48 MP phone photos
const presets = {
    map: { size: 384, quality: 76 },
    grid: { size: 960, quality: 80 },
    detail: { size: 1600, quality: 87 },
}

// Drag-and-drop also accepts Windows BMPs, which prebuilt sharp cannot
// open. Support the common uncompressed BGR/BGRX layouts only.
function openBitmap(bytes: Buffer) {
    const offset = bytes.readUInt32LE(10)
    const header = bytes.readUInt32LE(14)
    const width = bytes.readInt32LE(18)
    const rows = bytes.readInt32LE(22)
    const height = Math.abs(rows)
    const channels = bytes.readUInt16LE(28) / 8
    const stride = Math.ceil(width * channels / 4) * 4
    if (header < 40 || offset < 14 + header || bytes.readUInt16LE(26) !== 1
        || bytes.readUInt32LE(30) !== 0 || (channels !== 3 && channels !== 4)
        || width <= 0 || !height || width * height > maxPixels || offset + stride * height > bytes.length) {
        throw new Error('Invalid or unsupported BMP')
    }
    const data = Buffer.alloc(width * height * 3)
    for (let y = 0, dest = 0; y < height; y++) {
        let pixel = offset + (rows < 0 ? y : height - y - 1) * stride
        for (let x = 0; x < width; x++, pixel += channels) {
            data[dest++] = bytes[pixel + 2]
            data[dest++] = bytes[pixel + 1]
            data[dest++] = bytes[pixel]
        }
    }
    return sharp(data, { raw: { width, height, channels: 3 } })
}

async function openPhoto(bytes: Buffer) {
    if (!bytes.length || bytes.length > maxPhotoBytes) throw new Error('Invalid photo size')
    if (bytes.toString('latin1', 0, 2) === 'BM') return { image: openBitmap(bytes), format: 'bmp' }

    // Detect the actual file format. Phone exports can have an empty MIME
    // type, an octet-stream type or a filename that no longer matches.
    const image = sharp(bytes, { limitInputPixels: maxPixels })
    const metadata = await image.metadata()
    if (metadata.format === 'heif' && metadata.compression === 'hevc') {
        // The packaged sharp build reads HEIF headers but only decodes AV1.
        // Decode the primary HEVC frame once, directly to pixels. Avoid a
        // full-size JPEG encode/decode round trip in JS.
        const { default: decode } = await import('heic-decode')
        const frames = await decode.all({ buffer: bytes })
        try {
            const frame = frames[metadata.pagePrimary ?? 0] ?? frames[0]
            if (!frame || frame.width * frame.height > maxPixels) throw new Error('Invalid HEIF frame')
            const { width, height, data } = await frame.decode()
            return {
                image: sharp(data, { raw: { width, height, channels: 4 } }),
                format: 'heic',
            }
        } finally {
            frames.dispose()
        }
    }

    const format = metadata.format === 'heif' ? 'avif' : metadata.format
    if (!['jpeg', 'png', 'webp', 'gif', 'avif', 'tiff'].includes(format)) {
        throw new Error('Unsupported photo format')
    }
    return { image: image.autoOrient(), format }
}

function resize(image: Sharp, variant: ImageVariant) {
    const { size } = presets[variant]
    return image.resize({ width: size, height: size, fit: 'inside', withoutEnlargement: true })
        .flatten({ background: '#101010' }).toColourspace('srgb')
}

function jpeg(image: Sharp, variant: ImageVariant) {
    // sharp strips EXIF (including GPS) unless explicitly told to retain it.
    return image.jpeg({ quality: presets[variant].quality }).toBuffer()
}

export async function renderThumbnail(bytes: Buffer, variant: ImageVariant) {
    const { image } = await openPhoto(bytes)
    return jpeg(resize(image, variant), variant)
}

export async function renderUploadPhotos(bytes: Buffer) {
    const { image, format } = await openPhoto(bytes)
    // Modal's Pillow environment explicitly supports HEIC, but AVIF support
    // depends on its installed version. Keep EXIF for GPS and focal length.
    const modelJpeg = format === 'avif'
        ? await image.clone().keepExif().jpeg({ quality: 95 }).toBuffer()
        : null
    // Bound the working set before fanning out. The derivative sizes are all
    // encoded from pixels, never recompressed from another lossy JPEG.
    const { data, info } = await resize(image, 'detail').raw().toBuffer({ resolveWithObject: true })
    const master = sharp(data, { raw: info })
    const [map, grid, detail] = await Promise.all([
        jpeg(resize(master.clone(), 'map'), 'map'),
        jpeg(resize(master.clone(), 'grid'), 'grid'),
        jpeg(master, 'detail'),
    ])
    return { format, map, grid, detail, modelJpeg }
}

export function modelPhoto(original: Blob, name: string, photos: Awaited<ReturnType<typeof renderUploadPhotos>>) {
    // Modal selects pillow-heif by extension and echoes this stem into HTTP
    // headers, so use the detected type and a short ASCII-safe stem.
    const stem = name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 80) || 'photo'
    const format = photos.modelJpeg ? 'jpeg' : photos.format
    const bytes = photos.modelJpeg ? new Uint8Array(photos.modelJpeg) : original
    return new File([bytes], `${stem}.${format}`, { type: `image/${format}` })
}
