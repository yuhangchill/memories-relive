import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import seeds from '@/data/memories.json'
import { downsamplePlyBytes } from '@/lib/ply'

// The original scans predate the upload pipeline's 10% garden assets.
// Only build the three known local models. Never accept a client-supplied path.
export const dynamic = 'force-static'
export const dynamicParams = false

export function generateStaticParams() {
    return seeds.map(({ id }) => ({ id }))
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
    const { id } = await params
    const seed = seeds.find((entry) => entry.id === id)
    if (!seed) return new Response(null, { status: 404 })

    const file = await readFile(join(process.cwd(), 'public', seed.modelSrc))
    const sample = downsamplePlyBytes(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength), 10)
    return new Response(sample, { headers: { 'Content-Type': 'application/octet-stream' } })
}
