import assert from 'node:assert/strict'
import test from 'node:test'
import { locationKey, photoLocation, placePreview } from '../src/lib/spatial'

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
