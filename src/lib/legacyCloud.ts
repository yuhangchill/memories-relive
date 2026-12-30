import { get } from '@vercel/blob'
import { validLegacyName } from './memoryImages'
import { storeCloudThumbnail } from './storeCloud'

const maxSize = 128 * 1024 * 1024
type Source = { key: string; origin: string }
type Read = (key: string) => Promise<{
    blob: { size: number | null; url: string }
    stream: ReadableStream<Uint8Array> | null
} | null>

// Only public PLY paths written by this project. The SDK resolves the key
// against its own store. No database-supplied URL is ever fetched directly.
export function modelSource(url: string | null): Source | null {
    const match = url?.match(/^(https:\/\/[a-z0-9]+\.public\.blob\.vercel-storage\.com)\/(models\/(?:full\/|web\/|garden\/)?)([^/?#]+)$/i)
    if (!match) return null
    try {
        const name = decodeURIComponent(match[3])
        if (!validLegacyName(name) || !/\.ply$/i.test(name)) return null
        return { key: match[2] + encodeURIComponent(name), origin: match[1].toLowerCase() }
    } catch {
        return null
    }
}

async function load(source: Source, read: Read) {
    const file = await read(source.key)
    if (!file?.stream) return null
    const reader = file.stream.getReader()
    if (new URL(file.blob.url).origin !== source.origin || (file.blob.size ?? 0) > maxSize) {
        await reader.cancel()
        return null
    }
    const chunks: Uint8Array[] = []
    let length = 0
    for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        length += value.byteLength
        if (length > maxSize) {
            await reader.cancel()
            return null
        }
        chunks.push(value)
    }
    const bytes = new Uint8Array(length)
    let offset = 0
    for (const chunk of chunks) {
        bytes.set(chunk, offset)
        offset += chunk.length
    }
    return bytes.buffer
}

export async function renderLegacyCloud(
    urls: (string | null)[],
    read: Read = key => get(key, { access: 'public', abortSignal: AbortSignal.timeout(45000) }),
    store: (ply: ArrayBuffer) => Promise<string> = storeCloudThumbnail,
) {
    for (const url of new Set(urls)) {
        const source = modelSource(url)
        if (!source) continue
        try {
            const bytes = await load(source, read)
            if (bytes) return await store(bytes)
        } catch {
            // Some older full models are missing. Try a surviving sample.
        }
    }
    return null
}
