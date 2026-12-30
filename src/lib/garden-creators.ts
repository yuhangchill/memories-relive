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

// A collection is a shallow grouping seen from the front. Keep its shape
// when the camera moves from the whole exhibition to just this creator.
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

// Work in units of viewport height. Project the same sloping plane for every
// site, so the upper part of the frame recedes toward a common horizon.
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

export function planCreatorGardens(creators: CreatorGarden[], aspect: number) {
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
    const slope = Math.tan(fieldOfView * Math.PI / 360)
    const distance = height / (2 * slope)
    let fit = distance
    const positions = new Map<string, Point>()
    const [w, h, depth] = scanEnvelope
    for (const { x, y, scale, creator, points } of groups) {
        const z = distance - distance / scale
        creator.ids.forEach((id, i) => {
            const px = x * height / scale + points[i][0]
            const py = y * height / scale + points[i][1]
            positions.set(id, [px, py, z])
            const halfHeight = Math.max((Math.abs(px) + w) / aspect, Math.abs(py) + h)
            fit = Math.max(fit, z + depth + halfHeight * 1.05 / slope)
        })
    }
    return { positions, overview: { target: [0, 0, 0] as Point, distance: fit } }
}
