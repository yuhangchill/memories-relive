import test from 'node:test'
import assert from 'node:assert/strict'
import { archiveURL, archiveView, tabForKey, views } from '../src/lib/archive'

test('the archive opens Grid by default, including after a stale link', () => {
    assert.equal(archiveView(null), 'grid')
    assert.equal(archiveView('unknown'), 'grid')
    for (const id of views) assert.equal(archiveView(id), id)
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
    assert.equal(archiveURL(url.href, 'grid', memory).searchParams.has('view'), false)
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
