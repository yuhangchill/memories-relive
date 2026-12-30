import type { MemoryWithTraces } from '@/db'
import { fieldOfView, frameGarden, gardenAsset, scanEnvelope, type GardenAsset, type GardenMemory, type Point } from './garden'

export type CreatorGarden = { name: string; ids: string[] }

// Reserve a place for each public scan before downloads start. A name is the
// only identity the archive records, including on one-off contributions.
export function gardenManifest(memories: (GardenMemory & Pick<MemoryWithTraces, 'creator_name'>)[]) {
    const assets: GardenAsset[] = []
    const groups = new Map<string, CreatorGarden>()
    for (const memory of memories) {
        const asset = gardenAsset(memory)
        if (!asset) continue
        assets.push(asset)
        const name = memory.creator_name?.trim().normalize() || 'Anonymous'
        const group = groups.get(name) ?? { name, ids: [] }
        group.ids.push(asset.id)
        groups.set(name, group)
    }
    return { assets, creators: [...groups.values()] }
}

function randomFor(name: string) {
    let seed = 17
    for (let i = 0; i < name.length; i++) seed = Math.imul(seed, 31) + name.charCodeAt(i)
    return () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
        return seed / 4294967296
    }
}

// A collection keeps its shape when enlarged in the individual garden.
function localCloud({ name, ids }: CreatorGarden, aspect: number) {
    if (ids.length === 1) return { points: [[0, 0, 0] as Point], radius: scanEnvelope[0] }
    const random = randomFor(name)
    const rotation = random() * 2 * Math.PI
    const stretch = Math.max(0.9, Math.min(1.35, Math.pow(aspect, 0.35)))
    const points = ids.map((_, i): Point => {
        const angle = rotation + i * 2.4 + (random() - 0.5) * 0.3
        const radius = 1.65 * Math.sqrt(i + 0.5)
        return [Math.cos(angle) * radius * stretch, Math.sin(angle) * radius / stretch, 0]
    })
    const { target } = frameGarden(points.map(center => ({ center, extent: scanEnvelope })), aspect)
    let radius = 0
    for (const p of points) {
        p[0] -= target[0]
        p[1] -= target[1]
        radius = Math.max(radius, Math.hypot(p[0], p[1]))
    }
    return { points, radius: radius + scanEnvelope[0] }
}

type Site = { x: number; y: number; radius: number; scale: number }
// Leave a little black space even around the smallest distant silhouettes.
const gap = 2.6

// Work in viewport heights. The apparent depth is only a size cue.
function placeGarden(sites: Site[], radius: number, aspect: number, random: () => number) {
    let best = { x: 0, y: 0, radius, scale: 1 }
    let clearance = 0
    // On tall screens let the back stretch a little higher and keep the
    // furthest scans large enough to recognise and tap.
    const narrow = Math.max(0, Math.min(1, (1.35 - aspect) / 0.75))
    const back = 0.27 + 0.03 * narrow
    for (let i = 0; i < 96; i++) {
        const lateral = random() - 0.5
        const y = back - (back + 0.43) * random()
        // Narrow the field toward a vanishing point just right of centre.
        // Below eye level the nearest gardens can fan out to either edge.
        const recession = Math.max(0, y) * (1.5 - 0.4 * narrow)
        const x = (lateral * (1 - recession) + 0.13 * recession) * aspect
        const scale = 1 - y * (2.8 - 0.8 * narrow)
        const r = radius * scale
        let room = Math.min(aspect / 2 - Math.abs(x), back + 0.07 - y, 0.49 + y) / (r + gap / 2)
        for (const site of sites) {
            room = Math.min(room, Math.hypot(site.x - x, site.y - y) / (site.radius + r + gap))
        }
        if (room > clearance) {
            clearance = room
            best = { x, y, radius: r, scale }
        }
    }
    return best
}

const overview = { target: [0, 0, 0] as Point, distance: 9 }
const slope = Math.tan(fieldOfView * Math.PI / 360)
const frameHeight = 2 * overview.distance * slope

export function planCreatorGardens(creators: CreatorGarden[], aspect: number) {
    const positions = new Map<string, Point>()
    const scales = new Map<string, number>()

    const sites: Site[] = []
    const ordered = [...creators].sort((a, b) => b.ids.length - a.ids.length)
    const groups = ordered.map(creator => {
        const { points, radius } = localCloud(creator, aspect)
        const site = sites.length
            ? placeGarden(sites, radius, aspect, randomFor('place/' + creator.name))
            : { x: creators.length > 1 ? -0.13 * aspect : 0, y: 0, radius, scale: 1 }
        sites.push(site)
        return { ...site, creator, points }
    })

    // Reserve a gap between projected silhouettes, including the closest ones.
    let height = 0
    for (const [i, site] of sites.entries()) {
        for (let j = 0; j < i; j++) {
            const other = sites[j]
            height = Math.max(height, (site.radius + other.radius + gap) /
                Math.hypot(site.x - other.x, site.y - other.y))
        }
    }
    // Leave a little more space under the foreground. Limit the lift
    // against the top edge of the nearest possible point in every scan.
    const items = groups.flatMap(({ x, y, scale, creator, points }) =>
        creator.ids.map((id, i) => ({
            id, scale,
            center: [x * height + points[i][0] * scale, y * height + points[i][1] * scale, 0] as Point,
            extent: scanEnvelope.map(value => value * scale) as Point,
        })))
    const { target, distance } = frameGarden(items, aspect, 1.05)
    const baseScale = overview.distance / Math.max(distance, height / (2 * slope))
    let lift = creators.length > 1 ? frameHeight * 0.048 : 0
    for (const { center, extent } of items) {
        const top = (center[1] - target[1] + extent[1]) * baseScale
        const limit = (overview.distance - extent[2] * baseScale) * slope
        lift = Math.min(lift, Math.max(0, limit * 0.9 - top))
    }
    for (const { id, center, scale } of items) {
        positions.set(id, [(center[0] - target[0]) * baseScale, (center[1] - target[1]) * baseScale + lift, 0])
        scales.set(id, scale * baseScale)
    }
    return { positions, scales, overview, baseScale }
}

// Preserve the direction of each memory on the map. Compress the camera's
// route in x and y, keeping z fixed even for the most distant silhouettes.
export function creatorView(field: ReturnType<typeof planCreatorGardens>, aspect: number,
    creator?: CreatorGarden, focus?: { id: string; extent: Point }) {
    if (!creator && !focus) return field
    const ids = focus ? [focus.id] : creator!.ids
    const target: Point = [0, 0, 0]
    for (const id of ids) {
        const [x, y] = field.positions.get(id)!
        target[0] += 0.56 * x / ids.length
        target[1] += 0.56 * y / ids.length
    }
    const frame = { ...overview, target }
    if (focus) {
        const { distance } = frameGarden([{ center: target, extent: focus.extent }], aspect, 1.25)
        const scale = overview.distance / distance
        return { positions: new Map([[focus.id, target]]), scales: new Map([[focus.id, scale]]),
            overview: frame, baseScale: scale }
    }
    const garden = planCreatorGardens([creator!], aspect)
    for (const p of garden.positions.values()) {
        p[0] += target[0]
        p[1] += target[1]
    }
    return { ...garden, overview: frame }
}

// Adjacent scans within a single cluster can be only a few pixels apart.
// Give their silhouettes room to pass without extending the camera route.
export function passingSpace(from: Point, to: Point, aspect: number): Point {
    const x = to[0] - from[0], y = to[1] - from[1]
    const span = Math.hypot(x / aspect, y)
    if (span < 1e-6) return [0, 0, 0]
    const extra = Math.max(0, 0.44 * frameHeight / span - 1)
    return [x * extra, y * extra, 0]
}
