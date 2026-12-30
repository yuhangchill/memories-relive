import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { arrange, fieldOfView, frameGarden, gardenAsset, openingFrame, planGarden,
    readOffsets, scanBounds, scanEnvelope, type Point } from '../src/lib/garden'
import { creatorView, gardenManifest, passingSpace, planCreatorGardens } from '../src/lib/garden-creators'
import { loadScan } from '../src/lib/garden-scan'
import { GET, generateStaticParams } from '../src/app/api/garden/[id]/route'
import seeds from '../src/data/memories.json'
import { Float32BufferAttribute } from 'three'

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

test('creator perspective comes from scale while every group stays on the same plane', () => {
    const creators = [
        { name: 'A', ids: ['a', 'b', 'c'] },
        { name: 'B', ids: ['d', 'e'] },
        ...Array.from({ length: 12 }, (_, i) => ({ name: String(i), ids: [String(i)] })),
    ]
    for (const aspect of [0.6, 2.2]) {
        const { positions, scales, overview } = planCreatorGardens(creators, aspect)
        const sites = creators.map(({ ids }) => {
            const points = ids.map(id => positions.get(id)!)
            const scale = scales.get(ids[0])!
            assert.ok(ids.every(id => scales.get(id) === scale))
            assert.ok(points.every(p => p[2] === 0))
            const heights = points.map(p => p[1])
            return { y: (Math.min(...heights) + Math.max(...heights)) / 2, scale }
        }).sort((a, b) => a.y - b.y)
        const front = sites[0], back = sites.at(-1)!
        // Identical scans should project at visibly different sizes, even
        // after the camera is fitted to the whole collection.
        const magnification = front.scale / back.scale
        assert.ok(magnification > (aspect < 1 ? 3.5 : 5))
        assert.ok(sites.every((site, i) => !i || site.scale <= sites[i - 1].scale))
        const single = planCreatorGardens([creators[2]], aspect)
        assert.deepEqual(single.positions.get('0'), single.overview.target)
        assert.deepEqual(single.overview, overview)
    }
})

test('creator navigation visits distinct nearby targets in the direction of the original scans', () => {
    const creators = [
        { name: 'A', ids: ['a', 'b'] },
        { name: 'B', ids: ['c'] },
        { name: 'C', ids: ['d'] },
    ]
    for (const aspect of [0.58, 1, 2.14]) {
        const field = planCreatorGardens(creators, aspect)
        const height = 2 * field.overview.distance * Math.tan(fieldOfView * Math.PI / 360)
        const visits = new Map<string, Point>()
        for (const creator of creators) {
            const personal = creatorView(field, aspect, creator)
            assert.deepEqual([...personal.positions.keys()], creator.ids)
            for (const id of creator.ids) {
                const extent: Point = [0.7, 1.4, 0.9]
                const solo = creatorView(field, aspect, creator, { id, extent })
                const { target, distance } = solo.overview
                assert.equal(distance, field.overview.distance)
                assert.deepEqual([...solo.positions], [[id, target]])
                assert.equal(target[2], 0)
                const closeUp = frameGarden([{ center: target, extent }], aspect, 1.25)
                assert.ok(Math.abs(distance / solo.scales.get(id)! - closeUp.distance) < 1e-8)
                for (const [other, from] of visits) {
                    const dx = target[0] - from[0], dy = target[1] - from[1]
                    const span = Math.hypot(dx / aspect, dy) / height
                    assert.ok(span > 0 && span < 0.8)
                    const a = field.positions.get(other)!, b = field.positions.get(id)!
                    assert.ok(dx * (b[0] - a[0]) + dy * (b[1] - a[1]) > 0)
                    const [px, py] = passingSpace(from, target, aspect)
                    assert.ok(Math.hypot((dx + px) / aspect, dy + py) / height >= 0.43)
                    assert.deepEqual(passingSpace(target, from, aspect).map(Math.abs), [Math.abs(px), Math.abs(py), 0])
                }
                visits.set(id, target)
            }
        }
    }
})

test('creator gardens stay separate, lifted and in frame across reloads', () => {
    const creators = [1, 6, 3, 1, 2, 1, 20, 1, 1, 1].map((count, i) => ({
        name: 'Garden ' + i, ids: Array.from({ length: count }, (_, j) => i + '/' + j),
    }))
    for (const aspect of [0.46, 1, 2.1, 3.2]) {
        const plan = planCreatorGardens(creators, aspect)
        assert.deepEqual(plan, planCreatorGardens(creators, aspect))
        const { positions, overview } = plan
        assert.equal(positions.size, creators.flatMap(c => c.ids).length)
        let bottom = Infinity, top = -Infinity
        for (const group of creators) {
            for (const id of group.ids) {
                const [x, y, z] = positions.get(id)!
                const scale = plan.scales.get(id)!
                const radius = scanEnvelope[0] * scale
                const depth = overview.distance - z - scanEnvelope[2] * scale
                const halfHeight = depth * Math.tan(fieldOfView * Math.PI / 360)
                assert.ok(Math.abs(x) + radius < halfHeight * aspect)
                assert.ok(Math.abs(y) + radius < halfHeight)
                top = Math.max(top, y + radius)
                bottom = Math.min(bottom, y - radius)
                for (const other of creators) {
                    if (group === other) continue
                    for (const neighbor of other.ids) {
                        const [nx, ny] = positions.get(neighbor)!
                        const otherRadius = scanEnvelope[0] * plan.scales.get(neighbor)!
                        assert.ok(Math.hypot(nx - x, ny - y) > radius + otherRadius + 2 * plan.baseScale)
                    }
                }
            }
        }
        const height = 2 * overview.distance * Math.tan(fieldOfView * Math.PI / 360)
        const lift = (top + bottom) / (2 * height)
        assert.ok(lift > 0 && lift <= 0.049)
    }
})
