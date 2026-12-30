import type { MemoryWithTraces } from '@/db'
import type { PerspectiveCamera } from 'three'
import { fieldOfView, frameGarden, gardenAsset, scanEnvelope, tilt, type GardenAsset, type GardenMemory, type Point } from './garden'

export type CreatorGarden = { name: string; ids: string[] }

// The overview is a menu destination. Arrows cycle only through content
// that's ready to display, in the same order as the menu.
export function adjacentGardenChoice(options: { value: string; disabled: boolean }[], current: string, direction: -1 | 1) {
    const ready = options.filter(option => !option.disabled)
    if (!ready.length) return
    const index = ready.findIndex(option => option.value === current)
    const next = index < 0 ? (direction === 1 ? 0 : ready.length - 1) : (index + direction + ready.length) % ready.length
    return ready[next].value
}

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
        // Leave room along the foreshortened axis for the scans behind it.
        return [Math.cos(angle) * radius * stretch, Math.sin(angle) * radius * 1.32, 0]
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
// Match the rotation already applied to each PLY by tiltedPoint.
const rise = Math.sin(tilt)
const run = Math.cos(tilt)
const slope = Math.tan(fieldOfView * Math.PI / 360)
export const planeNormal: Point = [0, run, rise]

export function planePosition(x: number, forward: number): Point {
    return [x, rise * forward, -run * forward]
}

export function forwardOf(point: Point) {
    return point[1] * rise - point[2] * run
}

type Site = { x: number; forward: number; radius: number }
const gap = 2.4
const baseScale = 0.26
// About five and a half wheel steps in from the original 5.4-unit view.
const openingDistance = 2.11

// Keep the layout and focal length based on the area below the toolbar.
// A negative offset exposes extra rays above it without moving the image.
export function gardenViewport(width: number, height: number, extraTop: number) {
    const frameHeight = Math.max(1, height - extraTop)
    const aspect = width / frameHeight
    return {
        aspect,
        apply(camera: PerspectiveCamera) {
            if (extraTop) {
                camera.setViewOffset(width, frameHeight, 0, frameHeight - height, width, height)
            } else {
                camera.aspect = aspect
                camera.clearViewOffset()
            }
        },
    }
}

// Best-candidate sampling on the ground, not in the projected image.
function placeGarden(sites: Site[], radius: number, fieldAspect: number, random: () => number) {
    let best = { x: 0, forward: 0, radius }
    let clearance = 0
    for (let i = 0; i < 96; i++) {
        const forward = random() - 0.5
        const width = fieldAspect * (0.83 + 0.23 * forward)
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

// Find the closest camera that fits all four sides of the perspective
// frustum. At a given forward coordinate f its depth is cameraZ + run * f.
// Only the camera moves. Adding scans never shrinks the models to fit.
function fitPlane(points: PlanePoint[], aspect: number, lift = 0) {
    if (!points.length) return { target: planePosition(0, 0), distance: openingDistance }
    const [w, h, d] = scanEnvelope.map(value => value * baseScale)
    const side = slope * aspect * 0.95
    const top = 0.94 * slope
    const bottom = top - 4 * lift * slope
    let front = Infinity, back = -Infinity, right = -Infinity, left = Infinity
    for (const [x, f] of points) {
        front = Math.min(front, f)
        back = Math.max(back, f)
        right = Math.max(right, x + w - side * run * f)
        left = Math.min(left, x - w + side * run * f)
    }
    const high = rise * back + h, low = rise * front - h
    const horizontal = (right - left) / (2 * side)
    const vertical = (high - low - run * (top * back + bottom * front)) / (top + bottom)
    const cameraZ = d + Math.max(horizontal, vertical)
    const near = cameraZ + run * front - d, far = cameraZ + run * back - d
    const y = (high * near + low * far - 4 * lift * slope * near * far) / (near + far)
    const target = planePosition((left + right) / 2, y / rise)
    return { target, distance: cameraZ - target[2] }
}

export function planCreatorGardens(creators: CreatorGarden[], aspect: number) {
    // The oblique view already compresses depth. Limit the width used to
    // place collections on wide screens, keeping the actual lens unchanged.
    const fieldAspect = Math.min(aspect, 1.4)
    const sites: Site[] = []
    const ordered = [...creators].sort((a, b) => b.ids.length - a.ids.length)
    const groups = ordered.map(creator => {
        const { points, radius } = localCloud(creator, aspect)
        const site = sites.length
            ? placeGarden(sites, radius, fieldAspect, randomFor('place/' + creator.name))
            : { x: creators.length > 1 ? -0.13 * fieldAspect : 0, forward: 0, radius }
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
    const positions = new Map<string, Point>()
    for (const { x, forward, creator, points } of groups) {
        creator.ids.forEach((id, i) => {
            const p: PlanePoint = [(x * span + points[i][0]) * baseScale, (forward * span + points[i][1]) * baseScale]
            anchors.set(id, p)
            positions.set(id, planePosition(...p))
        })
    }

    const overview = fitPlane([...anchors.values()], aspect, creators.length > 1 ? 0.041 : 0)
    // Aim just in front of the largest cluster to leave room for foreground scans.
    // The fit button still has a separate framing of the entire map.
    const first = groups[0]
    const opening = creators.length < 3 ? overview : {
        target: planePosition(first.x * span * baseScale * 0.8, -scanEnvelope[2] * baseScale),
        distance: Math.min(overview.distance, openingDistance),
    }
    return { anchors, positions, overview, opening, baseScale }
}

export type CreatorField = ReturnType<typeof planCreatorGardens>

export function creatorView(field: CreatorField, aspect: number, creator?: CreatorGarden,
    focus?: { id: string; extent: Point }) {
    if (focus) {
        const target = field.positions.get(focus.id)!
        const fit = frameGarden([{ center: target, extent: focus.extent }], aspect, 1.25)
        return { target, distance: fit.distance * field.baseScale }
    }
    return creator ? fitPlane(creator.ids.map(id => field.anchors.get(id)!), aspect) : field.opening
}

// Ease out just enough to keep the two bearings in view during a long
// crossing. Measure in the current camera basis.
export function travelArc([x, y, z]: Point, aspect: number, start: number, end: number) {
    const span = Math.max(Math.abs(x) / aspect, Math.abs(y))
    const framing = span / (2 * slope * 0.78) + 0.5 * Math.abs(z)
    return Math.max(0, framing - (start + end) / 2)
}
