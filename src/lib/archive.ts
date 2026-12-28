export const views = ['garden', 'grid', 'spatial', 'about'] as const
export type ArchiveView = typeof views[number]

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
