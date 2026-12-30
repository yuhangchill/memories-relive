import seeds from '@/data/memories.json'
import type { MemoryWithTraces } from '@/db'

export type ImageVariant = 'grid' | 'map' | 'detail'

// A new thumbnail URL points directly at a JPEG, including for clients that
// know nothing about variants. All four immutable files share one UUID.
export const imageFolder = 'thumbnails/v2'

export function variantUrl(original: string, variant: ImageVariant) {
    return `${original}.${variant}.jpg`
}

export const cloudFolder = 'thumbnails/cloud-v2'
export function cloudVariantUrl(key: string, variant: 'grid' | 'map') {
    return `${key}.${variant}.webp`
}

const gridSuffix = '.grid.jpg'
const publicBlob = /^https:\/\/[a-z0-9]+\.public\.blob\.vercel-storage\.com\/thumbnails\//i
const generatedGrid = /^v2\/[a-f0-9-]{36}\.[a-z]+\.grid\.jpg$/

export function originalImageUrl(src: string | null | undefined) {
    if (!src) return undefined
    return publicBlob.test(src) && generatedGrid.test(src.replace(publicBlob, ''))
        ? src.slice(0, -gridSuffix.length)
        : src
}

// The old uploader only ever wrote a single filename under thumbnails/.
// Never accept a URL, a nested path or encoded traversal as a Blob key.
export function validLegacyName(name: string | null): name is string {
    return !!name && name.length <= 512 && name !== '.' && name !== '..'
        && !/[\/:\\%?#]/.test(name) && !/\p{Cc}/u.test(name)
}

type Source = string | null | undefined

export function cloudGridUrl(memory: Pick<MemoryWithTraces, 'model_web_url' | 'model_url' | 'model_full_url' | 'cloud_thumbnail_url'>) {
    const path = memory.model_web_url || memory.model_url || memory.model_full_url
    const seed = seeds.find(entry => entry.modelSrc === path)
    return seed ? cloudVariantUrl('/api/cloud-thumbnails/' + seed.id, 'grid') : memory.cloud_thumbnail_url
}

// Keep archived JPEG pairs readable until the corresponding WebP pair is ready.
export function cloudVersion(src: unknown) {
    if (typeof src !== 'string' || !publicBlob.test(src)) return null
    const key = src.replace(publicBlob, '')
    if (/^cloud-v2\/[a-f0-9-]{36}\.grid\.webp$/.test(key)) return 2
    if (/^cloud-v1\/[a-f0-9-]{36}\.grid\.jpg$/.test(key)) return 1
    return null
}

export function validCloudUrl(src: unknown): src is string {
    return cloudVersion(src) !== null
}

export function cloudMapUrl(grid: string) {
    return grid.replace(/\.grid\.(jpg|webp)$/, '.map.$1')
}

// The photo and cloud have independent identities. Even on image errors,
// the detail panel must never fall back to a rendered point cloud.
export function memoryImageSources(src: Source, variant: ImageVariant, cloud?: Source): string[] {
    const photos = photoSources(src, variant)
    if (variant === 'detail' || !cloud || !(validCloudUrl(cloud) ||
        /^\/api\/cloud-thumbnails\/[a-z0-9-]+\.grid\.webp$/.test(cloud))) return photos
    return variant === 'grid' ? [cloud, ...photos] : [cloudMapUrl(cloud), cloud, ...photos]
}

function photoSources(src: Source, variant: ImageVariant): string[] {
    if (!src || !/^(?:\/(?![\/\\])|https?:\/\/|blob:)/i.test(src)) return []
    // The local seed photos are already small JPEGs. Third-party URLs, if
    // present, stay browser-only and are never fetched by the image endpoint.
    if (!publicBlob.test(src)) return [src]

    const original = originalImageUrl(src)!
    if (original !== src) {
        const url = variantUrl(original, variant)
        return url === src ? [src, original] : [url, src, original]
    }

    try {
        const name = decodeURIComponent(new URL(src).pathname.slice('/thumbnails/'.length))
        if (validLegacyName(name)) {
            const query = new URLSearchParams({ file: name, variant })
            return [`/api/thumbnail?${query}`, src]
        }
    } catch {
        // Leave malformed old URL escapes to the browser.
    }
    return [src]
}
