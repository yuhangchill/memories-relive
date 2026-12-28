type Coordinate = number | string | null | undefined
type ScreenBox = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>
type Location = { latitude: number; longitude: number }
type ScreenPoint = { x: number; y: number }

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
export function locationKey(points: Location[]) {
    return points.map(p => p.longitude + ',' + p.latitude).sort().join('|')
}

// Match the circular 28px hit areas. Every group stays on a real photo's
// coordinates. Checking only its lead pin avoids chaining a whole street.
export function groupPins<T>(items: T[], project: (item: T) => ScreenPoint | null) {
    const diameter = 28
    const groups = new Map<T, T[]>()
    const cells = new Map<string, (ScreenPoint & { members: T[] })[]>()
    for (const item of items) {
        const point = project(item)
        if (!point) continue
        const { x, y } = point
        const col = Math.floor(x / diameter)
        const row = Math.floor(y / diameter)
        let nearest: T[] | undefined
        let distance = diameter ** 2
        for (let i = col - 1; i <= col + 1; i++) {
            for (let j = row - 1; j <= row + 1; j++) {
                const cell = cells.get(i + ',' + j)
                if (!cell) continue
                for (const pin of cell) {
                    const d = (pin.x - x) ** 2 + (pin.y - y) ** 2
                    if (d < distance) {
                        nearest = pin.members
                        distance = d
                    }
                }
            }
        }
        if (nearest) {
            nearest.push(item)
        } else {
            const members = [item]
            groups.set(item, members)
            const key = col + ',' + row
            const cell = cells.get(key) ?? []
            cell.push({ x, y, members })
            cells.set(key, cell)
        }
    }
    return groups
}

// Use the world copy nearest the lead pin for groups across the dateline.
// Identical GPS fixes stay browsable as a list even at maximum zoom.
export function groupBounds(points: Location[]): [[number, number], [number, number]] | null {
    if (points.length < 2) return null
    const origin = points[0].longitude
    let west = origin, east = origin
    let south = points[0].latitude, north = south
    for (const { latitude, longitude } of points) {
        const lon = longitude + 360 * Math.round((origin - longitude) / 360)
        west = Math.min(west, lon)
        east = Math.max(east, lon)
        south = Math.min(south, latitude)
        north = Math.max(north, latitude)
    }
    return west === east && south === north ? null : [[west, south], [east, north]]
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
