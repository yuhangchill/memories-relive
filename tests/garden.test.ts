import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { arrange, fieldOfView, frameGarden, gardenAsset, openingFrame, planGarden,
    readOffsets, scanBounds, scanEnvelope, type Point } from '../src/lib/garden'
import { adjacentGardenChoice, creatorView, forwardOf, gardenManifest, gardenViewport, planeNormal, planePosition, planCreatorGardens, travelArc } from '../src/lib/garden-creators'
import { loadScan } from '../src/lib/garden-scan'
import { GET, generateStaticParams } from '../src/app/api/garden/[id]/route'
import seeds from '../src/data/memories.json'
import { Float32BufferAttribute, PerspectiveCamera, Plane, Raycaster, Vector2, Vector3 } from 'three'

const legacy = { id: 'one', visibility: 'public', model_garden_url: null, model_url: seeds[0].modelSrc,
    model_web_url: null, model_full_url: null, traces: [] }

test('choose available sources without exposing private memories or fetching phantom masks', () => {
    assert.equal(gardenAsset({ ...legacy, visibility: 'private' }), null)
    assert.equal(gardenAsset({ ...legacy, model_url: null }), null)
    assert.deepEqual(gardenAsset(legacy)?.sources, ['/api/garden/' + seeds[0].id, seeds[0].modelSrc])
    assert.equal(gardenAsset(legacy)?.highlight, undefined)
    assert.deepEqual(gardenAsset({ ...legacy, model_garden_url: 'garden', model_web_url: 'web',
        model_url: 'web', model_full_url: 'full' })?.sources, ['garden', 'web', 'full'])
})

test('fit every scan within the overview, including edited positions and narrow viewports', () => {
    for (const aspect of [0.45, 0.7, 1, 1.78, 3]) {
        for (const count of [1, 2, 3, 4, 9, 12, 37]) {
            const ids = Array.from({ length: count }, (_, i) => String(i))
            const points = arrange(ids, aspect, { '0': [1.5, -1, 0.75] })
            const original = arrange(ids, aspect, {})
            assert.equal(new Set(points.map(p => p.join())).size, count)
            assert.deepEqual(points.slice(1), original.slice(1))
            const extent: Point = [1.4, 1.2, 1.05]
            const frame = frameGarden(points.map(center => ({ center, extent })), aspect)
            for (const p of points) {
                const depth = frame.distance + frame.target[2] - p[2] - extent[2]
                const halfHeight = depth * Math.tan(fieldOfView * Math.PI / 360)
                assert.ok((Math.abs(p[0] - frame.target[0]) + extent[0]) / aspect < halfHeight)
                assert.ok(Math.abs(p[1] - frame.target[1]) + extent[1] < halfHeight)
            }
        }
    }
})

test('reserve slots before downloads, including moved scans and out-of-order retries', () => {
    const ids = ['first', 'second', 'third', 'fourth', 'last']
    const offsets = { last: [1.6, -1, 0.4] as Point }
    for (const aspect of [0.46, 1, 2.25]) {
        const { positions, overview } = planGarden(ids, aspect, offsets)
        const centers = arrange(ids, aspect, offsets)
        const arrival = [2, 4, 0, 3, 1]
        for (const i of arrival) {
            const p = positions.get(ids[i])!
            assert.deepEqual(p, centers[i])
            const depth = overview.distance + overview.target[2] - p[2] - scanEnvelope[2]
            const halfHeight = depth * Math.tan(fieldOfView * Math.PI / 360)
            assert.ok(Math.abs(p[0] - overview.target[0]) + scanEnvelope[0] < halfHeight * aspect)
            assert.ok(Math.abs(p[1] - overview.target[1]) + scanEnvelope[1] < halfHeight)
        }
    }
})

test('the opening has a single speed peak, rests at both ends and never reframes late scans', () => {
    for (const count of [1, 2, 3, 9, 48]) {
        const ids = Array.from({ length: count }, (_, i) => String(i))
        const { positions, overview } = planGarden(ids, 1.7, {})
        const frame = (t: number) => openingFrame(overview, positions.get('0')!, count, t)
        const end = { ...overview, done: true }
        assert.deepEqual(frame(3), end)
        assert.deepEqual(frame(18), end)
        if (count === 1) {
            assert.deepEqual(frame(0), end)
            continue
        }
        for (const fps of [30, 60, 120]) {
            const speed = []
            let previous = frame(0)
            while (!previous.done && speed.length < fps * 3) {
                const next = frame((speed.length + 1) / fps)
                // Perceived zoom is a ratio, independent of the overall scene scale.
                const rate = fps * Math.log(next.distance / previous.distance)
                assert.ok(rate >= -1e-10)
                speed.push(rate)
                previous = next
            }
            assert.deepEqual(previous, end)
            const peak = speed.indexOf(Math.max(...speed))
            assert.ok(peak > 0 && peak < speed.length / 2)
            assert.ok(speed[0] < 0.01 && speed.at(-1)! < 0.01)
            for (let k = 1; k < speed.length; k++) {
                assert.ok(k <= peak ? speed[k] >= speed[k - 1] : speed[k] <= speed[k - 1])
            }
        }
    }
})

test('bad scans fail independently and a missing optional mask preserves valid black points', async () => {
    const data = 'data:text/plain,' + encodeURIComponent('ply\nformat ascii 1.0\nelement vertex 2\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nend_header\n0 0 0 0 0 0\n1 1 1 255 0 0\n')
    const bad = 'data:text/plain,not-a-ply'
    await assert.rejects(loadScan({ ...legacy, sources: [bad] }, 99))
    const scan = await loadScan({ id: 'one', sources: [bad, data], highlight: bad }, 99)
    assert.equal(scan.positions.length, 6)
    assert.equal(scan.highlight, undefined)
    assert.equal(scan.colors.filter(v => v === 0).length, 5)
})

test('the three bundled previews and trace masks load in the same coordinate system', async t => {
    const route = (id: string) => GET(new Request('http://localhost'), { params: Promise.resolve({ id }) })
    assert.equal((await route('../outside')).status, 404)
    assert.deepEqual(generateStaticParams(), seeds.map(({ id }) => ({ id })))
    t.mock.method(globalThis, 'fetch', async (url: string) => {
        if (url.startsWith('/api/garden/')) return route(url.split('/').pop()!)
        return new Response(await readFile('public' + url))
    })
    for (const item of seeds) {
        const highlight = item.modelSrc.replace('/models/', '/models/hl-')
        const scan = await loadScan({ id: item.id, sources: ['/api/garden/' + item.id], highlight }, 160000)
        assert.ok(scan.positions.length / 3 > 100000)
        assert.equal(scan.colors.length, scan.positions.length)
        assert.ok(scan.positions.every(Number.isFinite))
        assert.ok(scan.highlight && scan.highlight.positions.length > 0)
        const mask = scan.highlight.positions
        // Test registration against actual surface samples, including traces on the edges.
        for (let i = 0; i < mask.length; i += 3 * Math.ceil(mask.length / 60)) {
            let nearest = Infinity
            for (let k = 0; k < scan.positions.length; k += 3) {
                const dx = scan.positions[k] - mask[i]
                const dy = scan.positions[k + 1] - mask[i + 1]
                const dz = scan.positions[k + 2] - mask[i + 2]
                nearest = Math.min(nearest, dx * dx + dy * dy + dz * dz)
            }
            assert.ok(nearest < 0.08 ** 2, item.id + ' trace is off surface by ' + Math.sqrt(nearest))
        }
        assert.ok(scan.extent.every((e, axis) => e <= scanEnvelope[axis] + 1e-6))
    }
})

test('a few stray vertices do not push the camera away from the surface', () => {
    const vertices = Array.from({ length: 500 }, (_, i) => [i / 500, 1, 1]).flat()
    const attr = new Float32BufferAttribute([...vertices, 10000, 1, 1, NaN, NaN, NaN], 3)
    const { center, extent } = scanBounds(attr)
    assert.ok(Math.abs(center[0] - 0.5) < 0.02)
    assert.ok(extent[0] <= 0.5)
    assert.throws(() => scanBounds(new Float32BufferAttribute([NaN, NaN, NaN], 3)))
})

test('only finite saved offsets are applied, and storage may be unavailable', t => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
    t.after(() => {
        if (original) Object.defineProperty(globalThis, 'localStorage', original)
        else Reflect.deleteProperty(globalThis, 'localStorage')
    })
    let value = '{"a":[1,2,3],"b":[5],"c":[0,null,5],"d":[200,0,0]}'
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => value } })
    assert.deepEqual(readOffsets(), { a: [1, 2, 3] })
    value = '{'
    assert.deepEqual(readOffsets(), {})
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('Blocked') } })
    assert.deepEqual(readOffsets(), {})
})

test('creator gardens include every eligible memory once, even for one-off or blank names', () => {
    const { assets, creators } = gardenManifest([
        { ...legacy, id: 'a', creator_name: '  Zoë ' },
        { ...legacy, id: 'b', creator_name: '梅' },
        { ...legacy, id: 'c', creator_name: null },
        { ...legacy, id: 'd', creator_name: 'Zoe\u0308' },
        { ...legacy, id: 'e', creator_name: '  ' },
        { ...legacy, id: 'f', creator_name: 'Hidden', visibility: 'private' },
        { ...legacy, id: 'g', creator_name: 'Missing', model_url: null },
    ])
    assert.deepEqual(assets.map(a => a.id), ['a', 'b', 'c', 'd', 'e'])
    assert.deepEqual(creators, [
        { name: 'Zoë', ids: ['a', 'd'] },
        { name: '梅', ids: ['b'] },
        { name: 'Anonymous', ids: ['c', 'e'] },
    ])
})

test('garden arrows step through ready creators or individual memories in menu order', () => {
    const groups = [
        { value: 'Ana', disabled: false },
        { value: 'Bo', disabled: true },
        { value: 'Cam', disabled: false },
    ]
    assert.equal(adjacentGardenChoice(groups, '', 1), 'Ana')
    assert.equal(adjacentGardenChoice(groups, '', -1), 'Cam')
    assert.equal(adjacentGardenChoice(groups, 'Ana', 1), 'Cam')
    assert.equal(adjacentGardenChoice(groups, 'Cam', 1), 'Ana')
    assert.equal(adjacentGardenChoice(groups, 'Ana', -1), 'Cam')
    assert.equal(adjacentGardenChoice([groups[1]], '', 1), undefined)
    const memories = ['a1', 'a2', 'c1'].map(value => ({ value, disabled: false }))
    assert.equal(adjacentGardenChoice(memories, 'a1', 1), 'a2')
    assert.equal(adjacentGardenChoice(memories, 'a1', -1), 'c1')
})

test('creator anchors sit on a single plane and keep their distances after tilting it', () => {
    const creators = Array.from({ length: 22 }, (_, i) => ({ name: String(i), ids: [String(i)] }))
    for (const aspect of [0.62, 1, 2.14]) {
        const field = planCreatorGardens(creators, aspect)
        const nearest: number[] = []
        for (const [id, [x, f]] of field.anchors) {
            const p = field.positions.get(id)!
            assert.deepEqual(p, planePosition(x, f))
            assert.ok(Math.abs(forwardOf(p) - f) < 1e-10)
            let closest = Infinity
            for (const [other, [right, forward]] of field.anchors) {
                if (id === other) continue
                const q = field.positions.get(other)!
                const d = Math.hypot(right - x, forward - f)
                assert.ok(Math.abs(d - Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2])) < 1e-10)
                closest = Math.min(closest, d)
            }
            nearest.push(closest)
        }
        assert.ok(Math.max(...nearest) < 2.5 * Math.min(...nearest))
        const single = planCreatorGardens([creators[0]], aspect)
        assert.ok(Math.hypot(...single.positions.get('0')!) < 0.001)
    }
})

test('wide screens keep depth between creator gardens without aligning them in rows', () => {
    const creators = Array.from({ length: 22 }, (_, i) => ({ name: String(i), ids: [String(i)] }))
    creators[0].ids = Array.from({ length: 7 }, (_, i) => 'group-' + i)
    for (const aspect of [1.6, 2.14, 3.2]) {
        const { anchors } = planCreatorGardens(creators, aspect)
        const points = [...anchors.values()]
        const xs = points.map(([x]) => x)
        const depths = points.map(([, forward]) => forward)
        const width = Math.max(...xs) - Math.min(...xs)
        const depth = Math.max(...depths) - Math.min(...depths)
        assert.ok(width > depth && width < 1.5 * depth)
        assert.equal(new Set(depths).size, points.length)
    }
})

test('creator and detail cameras visit the original anchors without rearranging the field', () => {
    const creators = [
        { name: 'A', ids: ['a', 'b'] },
        { name: 'B', ids: ['c'] },
        { name: 'C', ids: ['d'] },
    ]
    for (const aspect of [0.58, 1, 2.14]) {
        const field = planCreatorGardens(creators, aspect)
        const original = structuredClone(field)
        for (const creator of creators) {
            const personal = creatorView(field, aspect, creator)
            for (const id of creator.ids) {
                const center = field.positions.get(id)!
                const extent: Point = [0.7, 1.4, 0.9]
                const view = creatorView(field, aspect, creator, { id, extent })
                assert.deepEqual(view.target, center)
                assert.ok(view.distance > 0)
                const fit = frameGarden([{ center, extent }], aspect, 1.25)
                assert.ok(Math.abs(view.distance / field.baseScale - fit.distance) < 1e-8)
                const scale = field.baseScale
                const height = (personal.distance + personal.target[2] - center[2] - scale * scanEnvelope[2])
                    * Math.tan(fieldOfView * Math.PI / 360)
                assert.ok(Math.abs(personal.target[0] - center[0]) + scale * scanEnvelope[0] < height * aspect)
                assert.ok(Math.abs(personal.target[1] - center[1]) + scale * scanEnvelope[1] < height)
            }
        }
        assert.deepEqual(field, original)
    }
})

test('nearby visits move directly and long crossings keep both anchors in frame at the midpoint', () => {
    assert.equal(travelArc([0.5, 0.2, 0.3], 1, 2, 2), 0)
    for (const aspect of [0.6, 1, 2.14]) {
        const delta: Point = [5 * aspect, 4, 3]
        const arc = travelArc(delta, aspect, 2, 3)
        assert.equal(arc, travelArc([-delta[0], -4, -3], aspect, 3, 2))
        const halfHeight = (2.5 + arc - Math.abs(delta[2]) / 2) * Math.tan(fieldOfView * Math.PI / 360)
        assert.ok(halfHeight > delta[1] / 2 && halfHeight * aspect > delta[0] / 2)
    }
})

test('Fit all frames the complete space with a little more room below the foreground', () => {
    const creators = [1, 6, 3, 1, 2, 1, 20, 1, 1, 1].map((count, i) => ({
        name: 'Garden ' + i, ids: Array.from({ length: count }, (_, j) => i + '/' + j),
    }))
    for (const aspect of [0.46, 1, 2.1, 3.2]) {
        const plan = planCreatorGardens(creators, aspect)
        assert.deepEqual(plan, planCreatorGardens(creators, aspect))
        const { positions, overview, baseScale } = plan
        assert.equal(positions.size, creators.flatMap(c => c.ids).length)
        let bottom = Infinity, top = -Infinity
        for (const group of creators) {
            for (const id of group.ids) {
                const center = positions.get(id)!
                const [x, y, z] = center.map((v, i) => v - overview.target[i])
                const radius = scanEnvelope[0] * baseScale
                const depth = overview.distance - z - scanEnvelope[2] * baseScale
                const halfHeight = depth * Math.tan(fieldOfView * Math.PI / 360)
                assert.ok(Math.abs(x) + radius < halfHeight * aspect)
                assert.ok(Math.abs(y) + radius < halfHeight)
                top = Math.max(top, (y + radius) / halfHeight)
                bottom = Math.min(bottom, (y - radius) / halfHeight)
                for (const other of creators) {
                    if (group === other) continue
                    for (const neighbor of other.ids) {
                        const [nx, ny, nz] = positions.get(neighbor)!
                        const dist = Math.hypot(nx - center[0], ny - center[1], nz - center[2])
                        assert.ok(dist > (2 * scanEnvelope[0] + 2) * baseScale)
                    }
                }
            }
        }
        const lift = (top + bottom) / 4
        assert.ok(lift > 0 && lift <= 0.05)
    }
})

test('By creator opens near a collection with more memories beyond the frame', () => {
    const creators = Array.from({ length: 22 }, (_, i) => ({ name: String(i), ids: [String(i)] }))
    creators[0].ids = Array.from({ length: 7 }, (_, i) => 'group-' + i)
    for (const aspect of [0.62, 1, 2.14]) {
        const field = planCreatorGardens(creators, aspect)
        const start = creatorView(field, aspect)
        assert.ok(start.distance > 1.93 && start.distance < 2.30)
        assert.ok(start.distance < field.overview.distance)
        const camera = new PerspectiveCamera(fieldOfView, aspect, 0.04, 600)
        camera.position.set(...start.target)
        camera.position.z += start.distance
        camera.updateMatrixWorld()
        const visible = [...field.positions.values()].filter(center => {
            const { x, y, z } = new Vector3(...center).project(camera)
            return Math.abs(x) < 1 && Math.abs(y) < 1 && Math.abs(z) < 1
        })
        assert.ok(visible.length > 1 && visible.length < field.positions.size)
    }
})

test('extending the creator view above the toolbar keeps every pixel and picking ray in place', () => {
    for (const [width, height, top] of [[1400, 679, 52], [390, 678, 52], [844, 250, 36]]) {
        const viewport = gardenViewport(width, height, top)
        assert.equal(viewport.aspect, width / (height - top))
        const before = new PerspectiveCamera(fieldOfView, viewport.aspect, 0.04, 600)
        const after = new PerspectiveCamera(fieldOfView, width / height, 0.04, 600)
        const together = after.projectionMatrix.clone()
        viewport.apply(after)
        const ray = new Raycaster()
        for (const zoom of [1, 1.8]) {
            before.zoom = after.zoom = zoom
            before.updateProjectionMatrix()
            after.updateProjectionMatrix()
            for (const pt of [new Vector3(0, 0, -3), new Vector3(0.17, -0.28, -2), new Vector3(-0.3, 0.8, -5)]) {
                const a = pt.clone().project(before)
                const b = pt.clone().project(after)
                assert.ok(Math.abs((a.x - b.x) * width) < 1e-8)
                assert.ok(Math.abs(top + (1 - a.y) * (height - top) / 2 - (1 - b.y) * height / 2) < 1e-8)
                ray.setFromCamera(new Vector2(b.x, b.y), after)
                assert.ok(ray.ray.distanceToPoint(pt) < 1e-8)
            }
            ray.setFromCamera(new Vector2(0, 1 - top / height), after)
            assert.ok(ray.ray.direction.clone().project(before).y > 1)
        }
        after.zoom = 1
        gardenViewport(width, height, 0).apply(after)
        assert.deepEqual(after.projectionMatrix, together)
    }
})

test('pinhole projection and drag rays agree throughout the tilted plane', () => {
    const ground = new Plane(new Vector3(...planeNormal))
    const ray = new Raycaster()
    for (const aspect of [0.62, 2.14]) {
        const camera = new PerspectiveCamera(fieldOfView, aspect, 0.04, 600)
        camera.position.z = 5.4
        camera.updateMatrixWorld()
        function hit(x: number, y: number) {
            ray.setFromCamera(new Vector2(x, y), camera)
            return ray.ray.intersectPlane(ground, new Vector3())!
        }
        const front = hit(0, -0.65), back = hit(0, 0.65)
        const nearStep = hit(0.25, -0.65).distanceTo(front)
        const farStep = hit(0.25, 0.65).distanceTo(back)
        assert.ok(farStep > nearStep * 2)
        const nearDepth = camera.position.z - front.z, farDepth = camera.position.z - back.z
        assert.ok(Math.abs(farStep / nearStep - farDepth / nearDepth) < 1e-8)

        // Drag a point off-axis, then recover exactly the same world point.
        const grabbed = hit(-0.42, 0.35)
        const delta = grabbed.clone().sub(hit(0.19, -0.25))
        camera.position.add(new Vector3(...planePosition(delta.x, forwardOf(delta.toArray()))))
        camera.updateMatrixWorld()
        assert.ok(hit(0.19, -0.25).distanceTo(grabbed) < 1e-8)
    }
})
