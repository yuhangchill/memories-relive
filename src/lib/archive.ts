export const views = ['garden', 'grid', 'spatial', 'about'] as const
export type ArchiveView = typeof views[number]
export type ScanProjection = (id: string) => { x: number; y: number } | null

export function connectsScans(from: ArchiveView, to: ArchiveView) {
    return (from === 'garden' && to === 'grid') || (from === 'grid' && to === 'garden')
}

// The outgoing scene stays opaque under Grid in either direction.
export function gridBackdrop(from: ArchiveView, to: ArchiveView) {
    const other = from === 'grid' ? to : to === 'grid' ? from : null
    return other === 'spatial' || other === 'garden' ? other : undefined
}

// Draw all four arcs in CSS pixels. The open edge joins the rail on the
// half-pixel baseline, even for a tab whose width isn't an integer.
export function tabContour(width: number, height: number) {
    const r = Math.min(13, (height - 1) / 2, (width - 1) / 2)
    if (r <= 0) return ''
    const turn = (sweep: number, dy: number) => `a${r} ${r} 0 0 ${sweep} ${r} ${dy}`
    return [
        `M${0.5 - r} ${height - 0.5}`, turn(0, -r),
        `V${r + 0.5}`, turn(1, -r), `H${width - 0.5 - r}`, turn(1, r),
        `V${height - r - 0.5}`, turn(0, r),
    ].join(' ')
}

// Travel toward the projected scan, with a soft limit so an orbit, zoom or
// a long scroll can't send cards flying across the window.
export function tileOffset(dx: number, dy: number, width: number) {
    const limit = Math.min(width * 0.45, 172)
    const distance = Math.hypot(dx, dy)
    const gain = 0.84 * limit / Math.hypot(limit, distance)
    return { x: dx * gain, y: dy * gain, scale: 0.93 - 0.09 * distance / (limit + distance) }
}

export function archiveView(value: string | null): ArchiveView {
    return views.find(id => id === value) ?? 'grid'
}

export function archiveURL(href: string, view: ArchiveView, memory: string | null) {
    const url = new URL(href)
    if (view === 'grid') url.searchParams.delete('view')
    else url.searchParams.set('view', view)
    if (view === 'garden' && memory) url.searchParams.set('memory', memory)
    else url.searchParams.delete('memory')
    return url
}

export function tabForKey(current: ArchiveView, key: string) {
    const index = views.indexOf(current)
    switch (key) {
        case 'Home': return views[0]
        case 'End': return views[views.length - 1]
        case 'ArrowLeft': return views[(index + views.length - 1) % views.length]
        case 'ArrowRight': return views[(index + 1) % views.length]
    }
}
