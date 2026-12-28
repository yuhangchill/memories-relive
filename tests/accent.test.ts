import test from 'node:test'
import assert from 'node:assert/strict'
import { accentKey, colors, original, readAccent, readableInk } from '../src/lib/accent'

test('the original theme is monochrome and its first opt-in is warm yellow', () => {
    assert.deepEqual(original, { enabled: false, color: '#f7e77d' })
    for (const color of Object.values(colors)) assert.equal(readableInk(color), color)
})

test('preserve custom hues, lifting dark ink to keep dark controls readable', () => {
    assert.equal(readableInk('#aaffd3'), '#aaffd3')
    for (const color of ['#000000', '#15130e', '#17004b', '#0000ff']) {
        const ink = readableInk(color)
        const [r, g, b] = [1, 3, 5].map(index => parseInt(ink.slice(index, index + 2), 16))
        const channels = [r, g, b].map(c => ((c / 255 + 0.055) / 1.055) ** 2.4)
        assert.ok(0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2] >= 0.26)
    }
})

test('remember the last color even when disabled, safely ignore unavailable or malformed storage', t => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
    t.after(() => {
        if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor)
        else Reflect.deleteProperty(globalThis, 'localStorage')
    })
    let value: string | null = null
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
        getItem: (key: string) => key === accentKey ? value : null,
    } })
    assert.equal(readAccent(), original)
    value = JSON.stringify({ enabled: true, color: '#FFFFAC' })
    assert.deepEqual(readAccent(), { enabled: true, color: '#ffffac' })
    value = JSON.stringify({ enabled: false, color: colors.Sky })
    assert.deepEqual(readAccent(), { enabled: false, color: colors.Sky })
    for (value of ['{}', '{', '{"enabled":true,"color":"red;"}', '{"enabled":1,"color":"#ff3344"}']) {
        assert.equal(readAccent(), original)
    }
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('Blocked') } })
    assert.equal(readAccent(), original)
})
