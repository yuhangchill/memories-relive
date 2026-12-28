type Coordinate = number | string | null | undefined
type ScreenBox = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>

function readCoordinate(value: Coordinate, limit: number) {
    if (value == null || (typeof value === 'string' && !value.trim())) return null
    const n = Number(value)
    return Number.isFinite(n) && Math.abs(n) <= limit ? n : null
}

export function photoLocation(lat: Coordinate, lon: Coordinate) {
    const latitude = readCoordinate(lat, 90)
    const longitude = readCoordinate(lon, 180)
    return latitude === null || longitude === null ? null : { latitude, longitude }
}

// Only a different set of coordinates should reset a visitor's zoom and pan.
export function locationKey(points: { latitude: number; longitude: number }[]) {
    return points.map(p => p.longitude + ',' + p.latitude).sort().join('|')
}

// Use the rendered marker center, including the world copy Mapbox chose.
// Never clamp the point itself. Only its preview card can shift near the edges.
export function placePreview(marker: ScreenBox, viewport: ScreenBox, card: Pick<ScreenBox, 'width' | 'height'>) {
    const x = marker.left + marker.width / 2 - viewport.left
    const y = marker.top + marker.height / 2 - viewport.top
    if (x < 0 || x > viewport.width || y < 0 || y > viewport.height) return null

    const gap = 16
    const inset = 8
    const above = y - gap - card.height
    const below = y + gap
    const top = above >= inset || below + card.height > viewport.height - inset && y > viewport.height / 2
        ? above : below
    return {
        left: Math.max(inset, Math.min(x - card.width / 2, viewport.width - card.width - inset)),
        top: Math.max(inset, Math.min(top, viewport.height - card.height - inset)),
    }
}
