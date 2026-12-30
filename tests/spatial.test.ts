import assert from 'node:assert/strict'
import test from 'node:test'
import { fallbackOverview, groupBounds, groupGlow, groupPins, locationKey, photoLocation, placePreview, spatialOverview } from '../src/lib/spatial'

test('only valid GPS pairs reach the map, including zero and boundary values', () => {
    assert.deepEqual(photoLocation('0', 0), { latitude: 0, longitude: 0 })
    assert.deepEqual(photoLocation(-90, '180'), { latitude: -90, longitude: 180 })
    for (const value of [null, undefined, ' ', '', NaN, Infinity, 'missing', 181]) {
        assert.equal(photoLocation(value, 1), null)
        assert.equal(photoLocation(1, value), null)
    }
    assert.equal(photoLocation(91, -73), null)
    assert.equal(photoLocation(-90.01, -73), null)
})

test('reordering or renaming memories does not refit a manually zoomed view', () => {
    const a = { title: 'A', latitude: 40.807, longitude: -73.962 }
    const b = { title: 'B', latitude: 40.806, longitude: -73.960 }
    const key = locationKey([a, b])
    const renamed = { ...a, title: 'New title' }
    assert.equal(locationKey([b, renamed]), key)
    assert.notEqual(locationKey([a, { ...b, latitude: 40.805 }]), key)
    assert.notEqual(locationKey([a]), key)
})

test('the initial overview leaves extra space and gives every photo a bounded vote', () => {
    const west = { longitude: -120, latitude: 42 }
    const east = { longitude: -70, latitude: 42 }
    const balanced = spatialOverview([west, east], 1280, 720)!
    const many = spatialOverview([west, ...Array(80).fill(east)], 1280, 720)!
    assert.equal(balanced.center[0], -95)
    assert.ok(many.center[0] > -87.5 && many.center[0] <= -82.5)
    assert.equal(many.zoom, balanced.zoom)
    const tightZoom = Math.log2((1280 - 2 * 84) * 360 / (50 * 512))
    assert.ok(many.zoom < tightZoom - 0.55)
    assert.equal(spatialOverview([], 1280, 720), null)
    assert.equal(spatialOverview([east], 0, 720), null)
    assert.ok(spatialOverview([east, east], 390, 620)!.zoom < 11)
})

test('density uses projected latitude and keeps distant pins inside portrait and landscape views', () => {
    const west = { longitude: -74, latitude: 40 }
    const east = { longitude: 121, latitude: 30 }
    const north = { longitude: -5, latitude: 71 }
    const south = { longitude: 6, latitude: -16 }
    const mercator = (lat: number) => Math.atanh(Math.sin(lat * Math.PI / 180)) / (2 * Math.PI)
    const tall = spatialOverview([south, north, north, north], 1280, 720)!
    assert.equal(tall.projection, 'mercator')
    const expectedY = 0.375 * mercator(south.latitude) + 0.625 * mercator(north.latitude)
    assert.ok(Math.abs(mercator(tall.center[1]) - expectedY) < 1e-8)
    for (const points of [[east, ...Array(80).fill(west)], [north, south, west, east]]) {
        for (const [width, height] of [[390, 740], [812, 282], [1280, 680]]) {
            const { center, projection, zoom } = spatialOverview(points, width, height)!
            const world = 512 * 2 ** zoom
            const y = projection === 'mercator' ? mercator : (lat: number) => lat / 360
            const inset = Math.min(84, width * 0.2, height * 0.2)
            for (const point of points) {
                const dx = (point.longitude - center[0]) / 360
                assert.ok(Math.abs(dx - Math.round(dx)) * world < width / 2 - inset)
                assert.ok(Math.abs(y(point.latitude) - y(center[1])) * world < height / 2 - inset)
            }
        }
    }
})

test('both live and fallback overviews keep nearby date-line pins together across input orders', () => {
    const a = { longitude: -179, latitude: 42 }
    const b = { longitude: 178, latitude: 42 }
    const points = [a, a, b]
    const overview = spatialOverview(points, 390, 740)!
    assert.deepEqual(spatialOverview([b, a, a], 390, 740), overview)
    assert.ok(overview.center[0] > 179.5 && overview.zoom > 4)
    const fallback = fallbackOverview(points)!
    const first = fallback.project(a)
    const second = fallback.project(b)
    assert.ok(first.x > 0.5 && second.x < 0.5)
    assert.ok(first.x - second.x < 0.02)
    assert.ok(first.x - 0.5 < 0.5 - second.x)
    assert.equal(first.y, 0.5)
})

test('one lead pin keeps every overlapping memory in archive order as the map pans', () => {
    const points = [{ x: 27, y: 27 }, { x: 28, y: 28 }, { x: 27, y: 27 }, { x: 55, y: 27 }]
    const [a, b, c, d] = points
    for (const offset of [-41.5, 0, 27.9, 613.2]) {
        const groups = groupPins(points, p => ({ x: p.x + offset, y: p.y - offset }))
        assert.deepEqual([...groups.keys()], [a, d])
        assert.deepEqual(groups.get(a), [a, b, c])
        assert.deepEqual(groups.get(d), [d])
    }
})

test('zoom separates true locations but never strands photos with matching GPS fixes', () => {
    const items = ['first', 'second', 'nearby']
    const atZoom = (scale: number) => groupPins(items, id => ({
        x: id === 'nearby' ? scale * 12 : 0, y: id === 'nearby' ? scale * 16 : 0,
    }))
    assert.deepEqual([...atZoom(1).values()], [items])
    assert.deepEqual([...atZoom(2).values()], [['first', 'second'], ['nearby']])
    assert.deepEqual([...atZoom(1).values()], [items])
})

test('only neighboring hit circles group, without linking a chain or hiding visible edge pins', () => {
    const chain = [-1, 1, 21, 41, 46]
    const groups = groupPins(chain, x => x < 0 ? null : { x, y: 55 })
    assert.deepEqual([...groups.values()], [[1, 21], [41, 46]])
    const diagonal = groupPins([0, 20], n => ({ x: n, y: n }))
    assert.equal(diagonal.size, 2)
})

test('group zoom takes the short path around the dateline and skips identical locations', () => {
    const a = { longitude: 179, latitude: 42 }
    const b = { longitude: -178, latitude: 44 }
    assert.deepEqual(groupBounds([a, b]), [[179, 42], [182, 44]])
    assert.deepEqual(groupBounds([b, a]), [[-181, 42], [-178, 44]])
    assert.equal(groupBounds([a, a, a]), null)
    assert.equal(groupBounds([{ ...a, longitude: -180 }, { ...a, longitude: 180 }]), null)
})

test('the tooltip follows the visible marker center through zoom, wrap, and a moving panel', () => {
    const card = { width: 220, height: 165 }
    for (const left of [-12.5, 0, 13.25]) {
        const viewport = { left, top: 125, width: 980, height: 540 }
        for (const [x, y] of [[240, 215], [370.25, 231.75], [740, 380], [150, 300]]) {
            for (const width of [28, 36]) {
                const anchor = { left: left + x - width / 2, top: 125 + y - width / 2, width, height: width }
                const preview = placePreview(anchor, viewport, card)!
                assert.equal(preview.left + card.width / 2, x)
                assert.equal(preview.top + card.height + 16, y)
            }
        }
    }
})

test('the preview flips below high pins, stays inside a narrow viewport and hides offscreen', () => {
    const viewport = { left: 0, top: 100, width: 360, height: 560 }
    const card = { width: 220, height: 165 }
    const pin = { left: -1, top: 106, width: 28, height: 28 }
    assert.deepEqual(placePreview(pin, viewport, card), { left: 8, top: 36 })
    assert.deepEqual(placePreview({ ...pin, left: 340 }, viewport, card), { left: 132, top: 36 })
    assert.equal(placePreview({ ...pin, top: 680 }, viewport, card), null)
    assert.equal(placePreview({ ...pin, left: -18 }, viewport, card), null)
})

test('all overlaps use the five-photo halo and singles keep their original appearance', () => {
    assert.equal(groupGlow(0), 0)
    assert.equal(groupGlow(1), 0)
    for (const count of [2, 5, 12, 32, 1000]) {
        assert.equal(groupGlow(count), Math.log2(5) / 5)
    }
})
