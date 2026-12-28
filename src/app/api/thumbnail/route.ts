import { get } from '@vercel/blob'
import { serveThumbnail } from './handler'

export const runtime = 'nodejs'

export async function GET(request: Request) {
    return serveThumbnail(request, key => get(key, {
        access: 'public',
        abortSignal: AbortSignal.timeout(15_000),
    }))
}
