import assert from 'node:assert/strict'
import test from 'node:test'
import { groupBounds, groupPins, locationKey, photoLocation, placePreview } from '../src/lib/spatial'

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
