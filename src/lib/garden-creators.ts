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
    const stretch = Math.max(0.9, Math.min(1.35, Math.pow(aspect, 0.26)))
    const points = ids.map((_, i): Point => {
        const angle = rotation + i * 2.4 + (random() - 0.5) * 0.3
        const radius = 1.84 * Math.sqrt(i + 0.5)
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

// Logical locations are (right, forward). All anchors share one pitched
// plane. The depth buffer and perspective camera also see the original
// volume of each scan, including when a nearer scan passes in front.
export type PlanePoint = [number, number]
const rise = 0.755
const run = Math.sqrt(1 - rise * rise)
const slope = Math.tan(fieldOfView * Math.PI / 360)
const overview = { target: [0, 0, 0] as Point, distance: 9 }

export function planePosition(x: number, forward: number): Point {
    return [x, rise * forward, -run * forward]
}

export function forwardOf(point: Point) {
    return point[1] * rise - point[2] * run
}

// The perspective divide supplies foreshortening and parallax. An additional
// bounded size curve gives distant scans a stronger sense of recession
// without stretching distances on the map.
export function depthScale(forward: number) {
    return 1 - 0.67 * Math.tanh(0.39 * forward)
}

type Site = { x: number; forward: number; radius: number }
const gap = 3.3

// Best-candidate sampling on the ground, not in the projected image.
// Only the outline of the available area follows the camera frustum.
function placeGarden(sites: Site[], radius: number, aspect: number, random: () => number) {
    let best = { x: 0, forward: 0, radius }
    let clearance = 0
    for (let i = 0; i < 96; i++) {
        const forward = random() - 0.5
        const width = aspect * (0.83 + 0.23 * forward)
        const x = (random() - 0.5) * width
        let room = Math.min(width / 2 - Math.abs(x), 0.5 - Math.abs(forward)) / (radius + gap / 2)
        for (const site of sites) {
            room = Math.min(room, Math.hypot(site.x - x, site.forward - forward) / (site.radius + radius + gap))
        }
        if (room > clearance) {
            clearance = room
            best = { x, forward, radius }
        }
    }
    return best
}

// For a given map scale, find the range of translations which keeps every
// scan envelope inside the frustum. Allow more black space below the field.
function fitPlane(points: Map<string, PlanePoint>, aspect: number, scale: number, lift: number) {
    const [w, h, d] = scanEnvelope
    const { distance } = overview
    const side = slope * aspect * 0.95
    let front = Infinity, back = -Infinity
    for (const [, f] of points.values()) {
        front = Math.min(front, f * scale)
        back = Math.max(back, f * scale)
    }
    // Centre the projected silhouettes, not the midpoint of the map.
    const edge = (f: number, sign: number) => {
        const size = scale * depthScale(f)
        return (rise * f + sign * h * size) / (distance + run * f - d * size)
    }
    let low = -distance * slope / (rise + run * slope) - front, high = distance * slope / (rise - run * slope) - back
    if (low > high) return null
    for (let i = 0; i < 18; i++) {
        const mid = (low + high) / 2
        if (edge(front + mid, -1) + edge(back + mid, 1) < 4 * slope * lift) low = mid
        else high = mid
    }
    const offset = (low + high) / 2
    if (edge(front + offset, -1) < -0.94 * slope || edge(back + offset, 1) > 0.94 * slope) return null
    let left = -Infinity, right = Infinity
    for (const [x, f] of points.values()) {
        const forward = f * scale + offset
        const size = scale * depthScale(forward)
        const limit = side * (distance + run * forward - d * size) - w * size
        left = Math.max(left, -limit - x * scale)
        right = Math.min(right, limit - x * scale)
    }
    return left <= right ? [0.5 * (left + right), offset] : null
}

export function planCreatorGardens(creators: CreatorGarden[], aspect: number) {
    const sites: Site[] = []
    const ordered = [...creators].sort((a, b) => b.ids.length - a.ids.length)
    const groups = ordered.map(creator => {
        const { points, radius } = localCloud(creator, aspect)
        const site = sites.length
            ? placeGarden(sites, radius, aspect, randomFor('place/' + creator.name))
            : { x: creators.length > 1 ? -0.13 * aspect : 0, forward: creators.length > 1 ? -0.11 : 0, radius }
        sites.push(site)
        return { ...site, creator, points }
    })

    let span = 0
    for (const [i, site] of sites.entries()) {
        for (let j = 0; j < i; j++) {
            const other = sites[j]
            span = Math.max(span, (site.radius + other.radius + gap) /
                Math.hypot(site.x - other.x, site.forward - other.forward))
        }
    }
    const anchors = new Map<string, PlanePoint>()
    for (const { x, forward, creator, points } of groups) {
        creator.ids.forEach((id, i) => anchors.set(id, [x * span + points[i][0], forward * span + points[i][1]]))
    }
    let baseScale = 0, high = 2
    let offset = [0, 0]
    for (let i = 0; i < 22; i++) {
        const scale = (baseScale + high) / 2
        const fit = fitPlane(anchors, aspect, scale, creators.length > 1 ? 0.041 : 0)
        if (fit) {
            baseScale = scale
            offset = fit
        } else high = scale
    }
    const positions = new Map<string, Point>()
    for (const [id, p] of anchors) {
        p[0] = p[0] * baseScale + offset[0]
        p[1] = p[1] * baseScale + offset[1]
        positions.set(id, planePosition(...p))
    }
    return { anchors, positions, overview, baseScale }
}

export type CreatorField = ReturnType<typeof planCreatorGardens>

export function creatorView(field: CreatorField, aspect: number, creator?: CreatorGarden,
    focus?: { id: string; extent: Point }) {
    if (focus) {
        const target = field.positions.get(focus.id)!
        const fit = frameGarden([{ center: target, extent: focus.extent }], aspect, 1.25)
        let distance = 3.6
        const [x, forward] = field.anchors.get(focus.id)!
        for (const [id, p] of field.anchors) {
            if (id !== focus.id) distance = Math.min(distance, 1.8 * Math.hypot(p[0] - x, p[1] - forward))
        }
        distance = Math.max(0.9, distance, field.baseScale * fit.distance)
        return { target, distance, magnification: distance / fit.distance }
    }
    if (!creator) return { ...field.overview, magnification: 0 }
    const points = creator.ids.map(id => field.anchors.get(id)!)
    const xs = points.map(p => p[0]), fs = points.map(p => p[1])
    const x = (Math.min(...xs) + Math.max(...xs)) / 2
    const forward = (Math.min(...fs) + Math.max(...fs)) / 2
    let distance = 0.9
    for (const [px, f] of points) {
        const [dx, dy, dz] = planePosition(px - x, f - forward)
        const size = field.baseScale * depthScale(f - forward)
        const half = Math.max((Math.abs(dx) + scanEnvelope[0] * size) / aspect, Math.abs(dy) + scanEnvelope[1] * size)
        distance = Math.max(distance, dz + scanEnvelope[2] * size + 1.1 * half / slope)
    }
    return { target: planePosition(x, forward), distance, magnification: 0 }
}

// Convert a drag into a displacement of the observer on the same map.
// The axes are measured at the centre of the view, including optical zoom.
export function walkPlane(origin: PlanePoint, dx: number, dy: number, height: number, distance: number, zoom: number): PlanePoint {
    const unit = 2 * slope * distance / (height * zoom)
    return [origin[0] - dx * unit, origin[1] + dy * unit / rise]
}

// Ease out just enough to keep the two bearings in view during a long
// crossing. Measure in the current camera basis.
export function travelArc([x, y, z]: Point, aspect: number, start: number, end: number) {
    const span = Math.max(Math.abs(x) / aspect, Math.abs(y))
    const framing = span / (2 * slope * 0.78) + 0.5 * Math.abs(z)
    return Math.max(0, framing - (start + end) / 2)
}
