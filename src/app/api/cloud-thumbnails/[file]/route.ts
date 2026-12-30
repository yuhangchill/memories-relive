import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import seeds from '@/data/memories.json'
import { renderCloudThumbnail } from '@/lib/cloudThumbnail'
import { cloudVariantUrl } from '@/lib/memoryImages'

// Build-time WebPs for the three bundled scans only. No database or uploads.
export const dynamic = 'force-static'
export const dynamicParams = false

const files = seeds.flatMap(seed => (['grid', 'map'] as const).map(variant => ({
    file: cloudVariantUrl(seed.id, variant),
    path: seed.modelSrc,
    variant,
})))

export function generateStaticParams() {
    return files.map(({ file }) => ({ file }))
}

async function bytes(path: string) {
    const file = await readFile(join(process.cwd(), 'public', path))
    return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength)
}

export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }) {
    const { file } = await params
    const seed = files.find(entry => entry.file === file)
    if (!seed) return new Response(null, { status: 404 })
    const [model, mask] = await Promise.all([
        bytes(seed.path),
        bytes(seed.path.replace('/models/', '/models/hl-')),
    ])
    const previews = await renderCloudThumbnail(model, seed.path, mask)
    return new Response(new Uint8Array(previews[seed.variant]), { headers: { 'Content-Type': 'image/webp' } })
}
