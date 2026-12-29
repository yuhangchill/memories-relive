import { put } from '@vercel/blob'
import { renderCloudThumbnail } from './cloudThumbnail'
import { variantUrl } from './memoryImages'

// Publish the pair under a fresh key. A partial upload can never displace
// the original photograph, or a previously confirmed thumbnail.
export async function storeCloudThumbnail(ply: ArrayBuffer, upload = put) {
    const { grid, map } = await renderCloudThumbnail(ply)
    const key = 'thumbnails/cloud-v1/' + crypto.randomUUID()
    const options = {
        access: 'public', contentType: 'image/jpeg', addRandomSuffix: false, cacheControlMaxAge: 31536000,
    } as const
    const [preview] = await Promise.all([
        upload(variantUrl(key, 'grid'), grid, options),
        upload(variantUrl(key, 'map'), map, options),
    ])
    return preview.url
}
