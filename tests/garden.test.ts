import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { arrange, fieldOfView, frameGarden, gardenAsset, readOffsets, scanBounds, type Point } from '../src/lib/garden'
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
        assert.ok(Math.max(...scan.extent) < 2.01)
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
