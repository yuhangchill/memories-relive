import test from 'node:test'
import assert from 'node:assert/strict'
import { archiveURL, archiveView, connectsScans, gridBackdrop, tabContour, tabForKey, tileOffset, views } from '../src/lib/archive'

test('the rail meets four equal circular corners at both tab sizes', () => {
    for (const [width, height] of [[112, 48], [89.5, 46], [74, 46]]) {
        const path = tabContour(width, height)
        assert.ok(path.startsWith(`M-12.5 ${height - 0.5} `))
        assert.equal(path.match(/a13 13 /g)?.length, 4)
        assert.ok(path.includes(`H${width - 13.5} `))
        assert.ok(path.endsWith(`V${height - 13.5} a13 13 0 0 0 13 13`))
    }
    assert.equal(tabContour(0, 0), '')
})

test('Grid always fades over the same scene in both directions', () => {
    for (const scene of ['garden', 'spatial'] as const) {
        assert.equal(gridBackdrop(scene, 'grid'), scene)
        assert.equal(gridBackdrop('grid', scene), scene)
        assert.equal(gridBackdrop(scene, scene), undefined)
    }
    assert.equal(gridBackdrop('garden', 'spatial'), undefined)
    assert.equal(gridBackdrop('grid', 'about'), undefined)
})

test('the front door opens Garden and an explicit Grid link never replays the entrance', () => {
    assert.equal(archiveView(null), 'garden')
    assert.equal(archiveView(''), 'garden')
    const grid = archiveURL('https://example.org/', 'grid', null)
    assert.equal(grid.searchParams.get('view'), 'grid')
    assert.equal(archiveView(grid.searchParams.get('view')), 'grid')
    assert.equal(archiveView('unknown'), 'grid')
    for (const id of views) assert.equal(archiveView(id), id)
})

test('only the two directions between Garden and Grid share scan transitions', () => {
    const pairs = views.flatMap(from => views.filter(to => connectsScans(from, to)).map(to => [from, to]))
    assert.deepEqual(pairs, [['garden', 'grid'], ['grid', 'garden']])
})

test('card travel follows the projected point and remains bounded at extreme zoom', () => {
    for (const width of [110, 320, 540]) {
        const center = tileOffset(0, 0, width)
        assert.equal(center.x, 0)
        assert.equal(center.y, 0)
        let previous = 0
        for (const factor of [0.01, 1, 10, 1000, 1e6]) {
            const { x, y, scale } = tileOffset(-32 * factor, 45 * factor, width)
            assert.ok(x < 0 && y > 0 && Math.abs(x * 45 + y * 32) < 1e-8)
            const travel = Math.hypot(x, y)
            assert.ok(travel > previous && travel < Math.min(width * 0.45, 172))
            assert.ok(scale >= 0.84 && scale <= 1)
            previous = travel
        }
    }
})

test('tab links preserve unrelated URL state and restore the selected scan only in Garden', () => {
    const memory = 'wall / 记忆 + ?'
    let url = new URL('https://example.org/?source=show&view=garden&memory=old#archive')
    for (const view of ['grid', 'about', 'garden', 'spatial', 'garden'] as const) {
        url = archiveURL(url.href, view, memory)
        assert.equal(archiveView(url.searchParams.get('view')), view)
        assert.equal(url.searchParams.get('memory'), view === 'garden' ? memory : null)
        assert.equal(url.searchParams.get('source'), 'show')
        assert.equal(url.hash, '#archive')
    }
    assert.equal(archiveURL(url.href, 'garden', null).searchParams.has('memory'), false)
    assert.equal(archiveURL(url.href, 'grid', memory).searchParams.get('view'), 'grid')
})

test('arrow keys wrap in both directions, Home and End jump, ordinary keys remain available', () => {
    for (let i = 0; i < views.length; ++i) {
        const view = views[i]
        assert.equal(tabForKey(view, 'ArrowRight'), views[(i + 1) % views.length])
        assert.equal(tabForKey(view, 'ArrowLeft'), views[(i + views.length - 1) % views.length])
        assert.equal(tabForKey(view, 'Home'), 'garden')
        assert.equal(tabForKey(view, 'End'), 'about')
        assert.equal(tabForKey(view, 'Tab'), undefined)
        assert.equal(tabForKey(view, 'ArrowDown'), undefined)
    }
})
