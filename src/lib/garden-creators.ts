import type { MemoryWithTraces } from '@/db'
import { frameGarden, gardenAsset, scanEnvelope, type GardenAsset, type GardenMemory, type Point } from './garden'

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

// Each garden has its own orientation and depth profile. Jitter a sunflower
// distribution so even large collections stay close without forming rows.
function localCloud({ name, ids }: CreatorGarden, aspect: number) {
    const random = randomFor(name)
    const rotation = random() * 2 * Math.PI
    const stretch = Math.max(0.78, Math.min(1.3, Math.pow(aspect, 0.38)))
    const points = ids.map((_, i): Point => {
        const angle = rotation + i * 2.4 + (random() - 0.5) * 0.46
        const radius = 1.56 * Math.sqrt(i + 0.5)
        return [Math.cos(angle) * radius * stretch, Math.sin(angle) * radius / stretch,
            (random() - 0.5) * 3.4]
    })
    const { target } = frameGarden(points.map(center => ({ center, extent: scanEnvelope })), aspect)
    let radius = 0
    for (const p of points) {
        for (let i = 0; i < 3; i++) p[i] -= target[i]
        radius = Math.max(radius, Math.hypot(p[0], p[1]))
    }
    return { points, radius: radius + scanEnvelope[0] }
}

type Island = { x: number; y: number; radius: number }

// Pack the largest collections first. Search at varied angles in an expanding
// ellipse, leaving open space around the entire footprint of each collection.
export function planCreatorGardens(creators: CreatorGarden[], aspect: number) {
    const islands: Island[] = []
    const slots: { id: string; center: Point; extent: Point; scale: number }[] = []
    const stretch = Math.sqrt(aspect)
    const ordered = [...creators].sort((a, b) => b.ids.length - a.ids.length)
    for (const creator of ordered) {
        const cloud = localCloud(creator, aspect)
        const random = randomFor('place/' + creator.name)
        const rotation = random() * 2 * Math.PI
        const gap = 2.3 + random() * 2.1
        const scale = creators.length === 1 ? 1 : 0.72 + random() * 0.56
        const radius = cloud.radius * scale
        let x = 0, y = 0
        for (let i = 1; islands.length; i++) {
            const angle = rotation + i * 2.4
            const distance = Math.sqrt(i) * 1.85
            x = Math.cos(angle) * distance * stretch
            y = Math.sin(angle) * distance / stretch
            // A wide or tall screen would otherwise line up the first few gardens.
            if (islands.length < 3 && islands.some(p => Math.min(Math.abs(x - p.x), Math.abs(y - p.y)) < 1.8)) continue
            if (islands.every(p => (x - p.x) ** 2 + (y - p.y) ** 2 >= (radius + p.radius + gap) ** 2)) break
        }
        islands.push({ x, y, radius })
        const extent = scanEnvelope.map(value => value * scale) as Point
        creator.ids.forEach((id, i) => {
            const [dx, dy, dz] = cloud.points[i]
            slots.push({ id, scale, extent, center: [x + dx * scale, y + dy * scale, dz * scale] })
        })
    }

    // Slide each garden along its camera rays to give it real depth. Undoing
    // its layout scale here keeps scans life-size when visited, while preserving
    // the gaps between gardens in the opening projection.
    const frame = frameGarden(slots, aspect, 1.13)
    const [cx, cy, cz] = frame.target
    const distance = frame.distance + cz
    const positions = new Map<string, Point>()
    for (const { id, center: [x, y, z], scale } of slots) {
        positions.set(id, [cx + (x - cx) / scale, cy + (y - cy) / scale, distance + (z - distance) / scale])
    }
    return { positions, overview: { target: [cx, cy, 0] as Point, distance } }
}
