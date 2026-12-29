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

// A photo counts once even when its coordinates coincide with other photos.
// Blend 50% of the distance towards the mean, bounding the shift to 25% of
// the span even if nearly all photos were taken at the same end.
function weightedAxis(values: number[]) {
    let low = Infinity, high = -Infinity, sum = 0
    for (const value of values) {
        low = Math.min(low, value)
        high = Math.max(high, value)
        sum += value
    }
    const mid = (low + high) / 2
    return { center: mid + 0.5 * (sum / values.length - mid), span: high - low }
}

// Cut the circle in its widest empty interval. The same collection should
// get the same framing regardless of the first photo or the date line.
function longitudeAxis(points: Location[]) {
    const sorted = points.map(p => p.longitude).sort((a, b) => a - b)
    let start = sorted[0]
    let gap = start + 360 - sorted[sorted.length - 1]
    for (let i = 1; i < sorted.length; i++) {
        if (sorted[i] - sorted[i - 1] > gap) {
            gap = sorted[i] - sorted[i - 1]
            start = sorted[i]
        }
    }
    const axis = weightedAxis(sorted.map(lon => lon < start ? lon + 360 : lon))
    if (axis.center > 180) axis.center -= 360
    return axis
}

const radians = Math.PI / 180

export function spatialOverview(points: Location[], width: number, height: number) {
    if (!points.length || width <= 0 || height <= 0) return null
    const x = longitudeAxis(points)
    const latitudes = points.map(p => Math.max(-85.051129, Math.min(85.051129, p.latitude)))
    const mercator = weightedAxis(latitudes.map(lat => Math.asinh(Math.tan(lat * radians)) / radians))
    const inset = Math.min(84, width * 0.2, height * 0.2)
    // Use 66% of a tight fit. Even with the largest possible density shift,
    // the farthest pin is still inside the inset (0.66 × 1.50 < 1).
    const worldWidth = (spanY: number) => 360 * 0.66 * Math.min(
        (width - 2 * inset) / x.span, (height - 2 * inset) / spanY,
    )
    // Mercator forces the entire screen height to fit within its two poles.
    // A world-spanning archive in a tall viewport can otherwise lose a coast.
    const useFlat = Math.abs(mercator.center) + 180 * height / worldWidth(mercator.span) > 180
    const y = useFlat ? weightedAxis(latitudes) : mercator
    const latitude = useFlat ? y.center : Math.atan(Math.sinh(y.center * radians)) / radians
    const maxZoom = x.span || y.span ? 11.05 : 10.30
    return {
        center: [x.center, latitude] as [number, number],
        zoom: Math.min(maxZoom, Math.log2(worldWidth(y.span) / 512)),
        projection: useFlat ? 'equirectangular' : 'mercator',
    }
}

// The static world illustration uses a linear 320 × 190 viewBox. Move the
// artwork together with its pins, limiting magnification on this coarse map.
export function fallbackOverview(points: Location[]) {
    if (!points.length) return null
    const x = longitudeAxis(points)
    const y = weightedAxis(points.map(p => p.latitude))
    const span = Math.max(0.73, x.span / 225, y.span / 112.5)
    const left = (x.center + 180) / 360 - span / 2
    const top = (90 - y.center) / 180 - span / 2
    return {
        viewBox: [left * 320, top * 190, span * 320, span * 190].join(' '),
        project({ longitude, latitude }: Location) {
            const lon = longitude + 360 * Math.round((x.center - longitude) / 360)
            return { x: ((lon + 180) / 360 - left) / span, y: ((90 - latitude) / 180 - top) / span }
        },
    }
}

// Use the five-photo example's halo for every overlap. Counts still
// influence framing and the list of memories, independently of brightness.
const overlapGlow = Math.log2(5) / 5
export function groupGlow(count: number) {
    return count > 1 ? overlapGlow : 0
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
