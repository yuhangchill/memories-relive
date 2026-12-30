import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js'
import type { BufferGeometry } from 'three'
import { scanBounds, scanEnvelope, tiltedPoint } from './garden'
import type { CloudData, GardenAsset, Point, Scan } from './garden'

async function readCloud(url: string) {
    const response = await fetch(url, { signal: AbortSignal.timeout(30000) })
    if (!response.ok) throw new Error('Unavailable scan')
    const bytes = await response.arrayBuffer()
    const header = new TextDecoder().decode(bytes.slice(0, 16384))
    if (!/^ply\r?\n/.test(header) || !header.includes('end_header')) throw new Error('Not a PLY file')
    const geometry = new PLYLoader().parse(bytes)
    if (!geometry.getAttribute('position')?.count) throw new Error('Empty model')
    return geometry
}

// Shuffle once so that reducing drawRange samples the entire object, including
// for scans exported in raster order. The mask shares the base scan's transform.
function pack(geometry: BufferGeometry, center: Point, scale: number, limit: number): CloudData {
    const pos = geometry.getAttribute('position')
    const rgb = geometry.getAttribute('color')
    const count = Math.min(pos.count, limit)
    const positions = new Float32Array(count * 3)
    const colors = new Float32Array(count * 3)
    let n = 0
    let seed = 17
    for (let i = 0; i < count; i++) {
        const source = Math.floor(i * pos.count / count)
        const point = tiltedPoint(pos.getX(source), pos.getY(source), pos.getZ(source))
        const x = (point[0] - center[0]) * scale
        const y = (point[1] - center[1]) * scale
        const z = (point[2] - center[2]) * scale
        if (!(Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) < 3.8)) continue
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
        const target = (seed % (n + 1)) * 3
        positions.copyWithin(n * 3, target, target + 3)
        colors.copyWithin(n * 3, target, target + 3)
        positions[target] = x
        positions[target + 1] = y
        positions[target + 2] = z
        colors[target] = rgb?.getX(source) ?? 0.64
        colors[target + 1] = rgb?.getY(source) ?? 0.64
        colors[target + 2] = rgb?.getZ(source) ?? 0.6
        n++
    }
    if (!n) throw new Error('No usable points')
    return { positions: positions.subarray(0, n * 3), colors: colors.subarray(0, n * 3) }
}

export async function loadScan({ sources, highlight }: GardenAsset, limit: number): Promise<Scan> {
    for (const source of sources) {
        try {
            const geometry = await readCloud(source)
            const { center, extent } = scanBounds(geometry.getAttribute('position'))
            const scale = 1 / Math.max(0.0001, ...extent.map((e, i) => e / scanEnvelope[i]))
            const base = pack(geometry, center, scale, limit)
            const mask = highlight
                ? await readCloud(highlight).then(g => pack(g, center, scale, 16000)).catch(() => undefined)
                : undefined
            return { ...base, extent: extent.map(e => e * scale) as Point, highlight: mask }
        } catch {
            // A missing preview can still have a usable web or legacy model.
        }
    }
    throw new Error('No usable model')
}
