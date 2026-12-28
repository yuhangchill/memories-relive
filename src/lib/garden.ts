import type { BufferAttribute } from 'three'
import type { MemoryWithTraces } from '@/db'
import seeds from '@/data/memories.json'

export type Point = [number, number, number]
export type Offsets = Record<string, Point>
export type GardenAsset = { id: string; sources: string[]; highlight?: string }
export type CloudData = { positions: Float32Array; colors: Float32Array }
export type Scan = CloudData & { extent: Point; highlight?: CloudData }

export function gardenAsset(memory: Pick<MemoryWithTraces,
    'id' | 'visibility' | 'model_url' | 'model_garden_url' | 'model_web_url' | 'model_full_url' | 'traces'
>): GardenAsset | null {
    if (memory.visibility === 'private') return null
    const { model_garden_url, model_web_url, model_url, model_full_url } = memory
    const seed = seeds.find(({ modelSrc }) => modelSrc === (model_web_url || model_url || model_full_url))
    const sources = [...new Set([
        model_garden_url,
        seed && '/api/garden/' + seed.id,
        model_web_url,
        model_url,
        model_full_url,
    ].filter((url): url is string => !!url))]
    if (!sources.length) return null
    return {
        id: memory.id,
        sources,
        highlight: seed && memory.traces?.length
            ? seed.modelSrc.replace('/models/', '/models/hl-')
            : undefined,
    }
}

export const layoutKey = 'memories-relive:garden:offsets:v1'

// Save only relative translations. The same layout still fits a narrower device.
export function readOffsets(): Offsets {
    try {
        const saved = JSON.parse(localStorage.getItem(layoutKey) || '{}')
        return Object.fromEntries(Object.entries(saved).filter((entry): entry is [string, Point] =>
            Array.isArray(entry[1]) && entry[1].length === 3 && entry[1].every(n => Number.isFinite(n) && Math.abs(n) <= 100)
        ))
    } catch {
        return {}
    }
}

export function arrange(ids: string[], aspect: number, offsets: Offsets) {
    // Stagger short rows at different depths, using the viewport's aspect ratio.
    const columns = Math.min(ids.length, Math.max(1, Math.round(Math.sqrt(ids.length * aspect * 1.23))))
    const rows = Math.ceil(ids.length / columns)
    return ids.map((id, i): Point => {
        const row = Math.floor(i / columns)
        const count = Math.min(columns, ids.length - row * columns)
        const column = i % columns
        const x = (column - (count - 1) * 0.5) * 2.79
        const y = ((rows - 1) * 0.5 - row) * 2.18
        const [dx, dy, dz] = Object.hasOwn(offsets, id) ? offsets[id] : [0, 0, 0]
        return [
            x + 0.32 * Math.sin(i * 2.6) + dx,
            y + 0.52 * Math.cos(i * 3.6) + dy,
            0.55 * Math.sin(i * 2) - y * 0.43 + dz,
        ]
    })
}

// Use the same view from slightly above in the garden and the detail viewer.
export const tilt = 0.48
const cos = Math.cos(tilt)
const sin = Math.sin(tilt)

export function tiltedPoint(x: number, y: number, z: number): Point {
    return [x, y * cos - z * sin, y * sin + z * cos]
}

/** A few far-away reconstruction points must not determine the apparent scale. */
export function scanBounds(pos: Pick<BufferAttribute, 'count' | 'getX' | 'getY' | 'getZ'>) {
    const sample: Point[] = []
    for (let i = 0; i < pos.count; i += Math.ceil(pos.count / 4096)) {
        const p = tiltedPoint(pos.getX(i), pos.getY(i), pos.getZ(i))
        if (p.every(Number.isFinite)) sample.push(p)
    }
    if (!sample.length) throw new Error('Invalid coordinates')
    const center: Point = [0, 0, 0]
    const extent: Point = [0, 0, 0]
    const trim = Math.floor(sample.length * 0.012)
    for (let axis = 0; axis < 3; axis++) {
        const values = sample.map(p => p[axis]).sort((a, b) => a - b)
        const min = values[trim]
        const max = values[values.length - trim - 1]
        center[axis] = (min + max) / 2
        extent[axis] = (max - min) / 2
    }
    return { center, extent }
}

export const fieldOfView = 43

/** Fit the projected bounds of each scan independently, including its depth. */
export function frameGarden(items: { center: Point; extent: Point }[], aspect: number) {
    const low = [Infinity, Infinity, Infinity]
    const high = [-Infinity, -Infinity, -Infinity]
    for (const { center, extent } of items) {
        for (let k = 0; k < 3; k++) {
            low[k] = Math.min(low[k], center[k] - extent[k])
            high[k] = Math.max(high[k], center[k] + extent[k])
        }
    }
    const target = low.map((v, i) => (v + high[i]) * 0.5) as Point
    const slope = Math.tan(fieldOfView * Math.PI / 360)
    let distance = 1
    for (const { center, extent } of items) {
        const x = Math.abs(center[0] - target[0]) + extent[0]
        const y = Math.abs(center[1] - target[1]) + extent[1]
        const z = center[2] - target[2] + extent[2]
        distance = Math.max(distance, z + Math.max(x / aspect, y) / slope * 1.08)
    }
    return { target, distance }
}
