import type { BufferAttribute } from 'three'
import type { MemoryWithTraces } from '@/db'
import seeds from '@/data/memories.json'

export type Point = [number, number, number]
export type Offsets = Record<string, Point>
export type GardenAsset = { id: string; sources: string[]; highlight?: string }
export type CloudData = { positions: Float32Array; colors: Float32Array }
export type Scan = CloudData & { extent: Point; highlight?: CloudData }

export type GardenMemory = Pick<MemoryWithTraces,
    'id' | 'visibility' | 'model_url' | 'model_garden_url' | 'model_web_url' | 'model_full_url' | 'traces'
>

export function gardenAsset(memory: GardenMemory): GardenAsset | null {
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
// The worker fits the robust bounds of every scan inside this box. This lets
// the camera frame unloaded slots without a second adjustment on arrival.
export const scanEnvelope: Point = [1.4, 1.4, 2]
export type GardenFrame = { target: Point; distance: number }

/** Fit the projected bounds of each scan independently, including its depth. */
export function frameGarden(items: { center: Point; extent: Point }[], aspect: number, margin = 1.08): GardenFrame {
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
        distance = Math.max(distance, z + Math.max(x / aspect, y) / slope * margin)
    }
    return { target, distance }
}

export function planGarden(ids: string[], aspect: number, offsets: Offsets) {
    const centers = arrange(ids, aspect, offsets)
    return {
        positions: new Map(ids.map((id, i) => [id, centers[i]])),
        overview: frameGarden(centers.map(center => ({ center, extent: scanEnvelope })), aspect, 1.01),
    }
}

export function openingDuration(count: number) {
    return Math.min(2.65, 1.3 + Math.sqrt(count) * 0.28)
}

// One move, measured in seconds from the first visible scan. Keep camera
// position on a straight track and ease the logarithm of magnification.
// Neither the number of *completed* downloads nor their timing enters here.
export function openingFrame(end: GardenFrame, anchor: Point, count: number, seconds: number) {
    const duration = openingDuration(count)
    if (count < 2 || seconds >= duration) return { ...end, done: true }
    const u = Math.max(0, seconds / duration)
    // Quintic easing has zero velocity and acceleration at both ends. The
    // time bias moves the peak forward, leaving more room to settle.
    const t = u * (1.25 - 0.25 * u)
    const ease = t * t * t * (10 + t * (-15 + 6 * t))
    const start = Math.max(0.46, 0.76 - 0.075 * Math.sqrt(count))
    const scale = Math.pow(start, 1 - ease)
    const weight = 0.74 * (1 - scale) / (1 - start)
    const target = end.target.map((v, i) => v + (anchor[i] - v) * weight) as Point
    return { target, distance: end.distance * scale, done: false }
}
