import { maxPhotoBytes, renderThumbnail } from '@/lib/imageProcessing'
import { validLegacyName } from '@/lib/memoryImages'

type ReadPhoto = (key: string) => Promise<{ stream: ReadableStream<Uint8Array> | null; blob: { size: number | null } } | null>

function failure(status: number) {
    return new Response(null, { status, headers: { 'Cache-Control': 'no-store' } })
}

// Existing rows refer to the unconverted upload. Only read one public file in
// this application's own store. No caller-supplied origin or arbitrary resize.
export async function serveThumbnail(request: Request, readPhoto: ReadPhoto) {
    const params = new URL(request.url).searchParams
    const name = params.get('file')
    const variant = params.get('variant')
    if (!validLegacyName(name) || (variant !== 'grid' && variant !== 'map' && variant !== 'detail')) {
        return failure(400)
    }

    const chunks: Uint8Array[] = []
    let length = 0
    try {
        const file = await readPhoto(`thumbnails/${encodeURIComponent(name)}`)
        if (!file?.stream) return failure(404)
        const reader = file.stream.getReader()
        if ((file.blob.size ?? 0) > maxPhotoBytes) {
            await reader.cancel()
            return failure(413)
        }
        // Content-Length is optional and may differ from the decoded length.
        for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            length += value.byteLength
            if (length > maxPhotoBytes) {
                await reader.cancel()
                return failure(413)
            }
            chunks.push(value)
        }
    } catch {
        return failure(502)
    }

    try {
        const jpeg = await renderThumbnail(Buffer.concat(chunks, length), variant)
        return new Response(new Uint8Array(jpeg), {
            headers: {
                'Content-Type': 'image/jpeg',
                'X-Content-Type-Options': 'nosniff',
                'Cache-Control': 'public, max-age=86400, stale-while-revalidate=604800',
                'Vercel-CDN-Cache-Control': 'public, max-age=31536000',
            },
        })
    } catch {
        return failure(415)
    }
}
