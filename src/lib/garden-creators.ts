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

// Compose in viewport heights before unprojecting each scan onto its own ray.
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
            id, scale, y, offset: points[i][1],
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
    // Invert perspective along each sight line. Bound the depth of the
    // field independently of its apparent magnification: distant gardens
    // never end up dozens of camera lengths behind their neighbours.
    for (const { id, center, scale, y, offset } of items) {
        const spread = creators.length > 1 ? 0.84 : 0
        const z = -2.25 * Math.tanh(3.5 * y) + (randomFor('depth/' + id)() - 0.5) * spread
            + baseScale * scale * (0.9 * Math.sin(2.4 * offset) - 0.48 * offset)
        const k = (overview.distance - z) / overview.distance
        positions.set(id, [(center[0] - target[0]) * baseScale * k,
            ((center[1] - target[1]) * baseScale + lift) * k, z])
        scales.set(id, scale * baseScale * k)
    }
    return { positions, scales, overview, baseScale }
}

type Field = ReturnType<typeof planCreatorGardens>

// Every view uses the very same world coordinates. A personal garden is a
// tighter camera framing of its actual cluster, including the cluster's depth.
export function creatorView(field: Field, aspect: number, creator?: CreatorGarden,
    focus?: { id: string; extent: Point }) {
    if (focus) {
        const target = field.positions.get(focus.id)!
        const fit = frameGarden([{ center: target, extent: focus.extent }], aspect, 1.25)
        // A close neighbour needs a smaller orbit than a lone scan. Cap the
        // approach to tiny, distant objects and supply the remaining detail
        // through magnification at the focus, without displacing any anchor.
        let distance = 3.6
        for (const [id, p] of field.positions) {
            if (id === focus.id) continue
            distance = Math.min(distance, 1.8 * Math.hypot(p[0] - target[0], p[1] - target[1], p[2] - target[2]))
        }
        distance = Math.max(0.9, distance, field.scales.get(focus.id)! * fit.distance)
        return { target, distance, magnification: distance / fit.distance }
    }
    if (!creator) return { ...field.overview, magnification: 0 }
    const items = creator.ids.map(id => ({
        center: field.positions.get(id)!,
        extent: scanEnvelope.map(value => value * field.scales.get(id)!) as Point,
    }))
    return { ...frameGarden(items, aspect, 1.12), magnification: 0 }
}

// Ease out just enough to keep the two bearings in view during a long
// crossing. Measure in the camera's basis so this works after orbiting too.
export function travelArc([x, y, z]: Point, aspect: number, start: number, end: number) {
    const span = Math.max(Math.abs(x) / aspect, Math.abs(y))
    const framing = span / (2 * slope * 0.78) + 0.5 * Math.abs(z)
    return Math.max(0, framing - (start + end) / 2)
}

// Reserve the scan envelopes, even before their downloads finish, so the
// distance never changes because another scan arrived while orbiting.
export function orbitBounds(field: Field, pivot: Point, creator?: CreatorGarden) {
    const corners: Point[] = []
    for (const id of creator?.ids ?? field.positions.keys()) {
        const [x, y, z] = field.positions.get(id)!
        const scale = field.scales.get(id)!
        const [w, h, d] = scanEnvelope.map(v => v * scale)
        for (const dx of [-w, w]) for (const dy of [-h, h]) for (const dz of [-d, d]) {
            corners.push([x + dx - pivot[0], y + dy - pivot[1], z + dz - pivot[2]])
        }
    }
    return corners
}

// Fit the rotated bounds without moving the pivot or undoing a manual zoom.
export function orbitDistance(corners: Point[], aspect: number, azimuth: number, polar: number, minimum: number) {
    const c = Math.cos(azimuth), s = Math.sin(azimuth)
    const up = Math.cos(polar), forward = Math.sin(polar)
    let distance = minimum
    for (const [x, y, z] of corners) {
        const right = c * x - s * z
        const along = s * x + c * z
        const height = forward * y - up * along
        const depth = up * y + forward * along
        distance = Math.max(distance, depth + 1.035 * Math.max(Math.abs(right) / aspect, Math.abs(height)) / slope)
    }
    return distance
}
