import { put } from '@vercel/blob'
import { renderCloudThumbnail } from './cloudThumbnail'
import { cloudFolder, cloudVariantUrl } from './memoryImages'

// Publish the pair under a fresh key. A partial upload can never displace
// the original photograph, or a previously confirmed thumbnail.
export async function storeCloudThumbnail(ply: ArrayBuffer, upload = put) {
    const { grid, map } = await renderCloudThumbnail(ply)
    const key = cloudFolder + '/' + crypto.randomUUID()
    const options = {
        access: 'public', contentType: 'image/webp', addRandomSuffix: false, cacheControlMaxAge: 31536000,
    } as const
    const [preview] = await Promise.all([
        upload(cloudVariantUrl(key, 'grid'), grid, options),
        upload(cloudVariantUrl(key, 'map'), map, options),
    ])
    return preview.url
}
