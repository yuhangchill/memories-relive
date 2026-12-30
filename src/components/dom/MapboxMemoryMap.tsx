'use client'

import { useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowUpRight, X, ZoomIn } from 'lucide-react'
import type mapboxgl from 'mapbox-gl'
import type { MemoryWithTraces } from '@/db'
import { cloudGridUrl } from '@/lib/memoryImages'
import { fallbackOverview, groupBounds, groupGlow, groupPins, locationKey, photoLocation, placePreview, spatialOverview } from '@/lib/spatial'
import { MemoryImage } from './MemoryImage'

const MAPBOX_TOKEN =
    process.env.NEXT_PUBLIC_MAPBOX_TOKEN ||
    'pk.eyJ1IjoiYW5kcmV3OWl1IiwiYSI6ImNtZGk0ejdrZTA5OWQyaXBtdWhlMTdpd2EifQ.SG4pkm1FkJI79DoutAJmrw'
const MAPBOX_STYLE = 'mapbox://styles/mapbox/dark-v11'

type MapVariant = 'detail' | 'spatial'

interface MapboxMemoryMapProps {
    memories: MemoryWithTraces[]
    variant: MapVariant
    activeMemoryId?: string | null
    active?: boolean
    onReady?: () => void
    className?: string
    onSelectMemory?: (id: string) => void
}

interface LocatedMemory {
    id: string
    title: string
    thumbnailUrl: string | null
    cloudUrl: string | null
    latitude: number
    longitude: number
}

interface Preview {
    members: LocatedMemory[]
    anchor: HTMLElement
    expanded: boolean
    bounds?: ReturnType<typeof groupBounds>
}

export function MapboxMemoryMap({
    memories,
    variant,
    activeMemoryId,
    active = true,
    onReady,
    className = '',
    onSelectMemory,
}: MapboxMemoryMapProps) {
    const containerRef = useRef<HTMLDivElement>(null)
    const mapRef = useRef<mapboxgl.Map | null>(null)
    const mapboxRef = useRef<typeof mapboxgl | null>(null)
    const fallbackRef = useRef<HTMLDivElement>(null)
    const framed = useRef<{ key: string; width: number; height: number; manual: boolean } | null>(null)
    const tooltipRef = useRef<HTMLDivElement>(null)
    const [mapLoaded, setMapLoaded] = useState(false)
    const [showFallback, setShowFallback] = useState(false)
    const [preview, setPreview] = useState<Preview | null>(null)
    const notifyReady = useEffectEvent(() => onReady?.())
    const selectMemory = useEffectEvent((id: string) => onSelectMemory?.(id))

    const locatedMemories = useMemo(
        () => memories
            .map((memory) => {
                const point = photoLocation(memory.photo_latitude, memory.photo_longitude)
                if (!point) return null

                return {
                    id: memory.id,
                    title: memory.title,
                    thumbnailUrl: memory.thumbnail_url,
                    cloudUrl: cloudGridUrl(memory) ?? null,
                    ...point,
                }
            })
            .filter((memory): memory is LocatedMemory => memory !== null),
        [memories]
    )

    const fallback = useMemo(() => showFallback && variant === 'spatial'
        ? fallbackOverview(locatedMemories) : null, [locatedMemories, showFallback, variant])

    // Reframe on a size change only while the visitor is still looking at
    // the overview. Tab visits and title edits leave the camera alone.
    const framePhotos = useEffectEvent((map: mapboxgl.Map) => {
        const key = locationKey(locatedMemories)
        const { clientWidth: width, clientHeight: height } = map.getContainer()
        const prev = framed.current
        if (prev?.key === key && (prev.manual || (width === prev.width && height === prev.height))) return
        framed.current = { key, width, height, manual: false }
        const first = locatedMemories[0]
        if (!first) return
        if (variant === 'spatial') {
            const overview = spatialOverview(locatedMemories, width, height)
            if (!overview) return
            if (map.getProjection().name !== overview.projection) map.setProjection(overview.projection)
            map.jumpTo({ center: overview.center, zoom: overview.zoom })
            return
        }
        const bounds = groupBounds(locatedMemories)
        if (bounds) {
            map.fitBounds(bounds, {
                padding: mapPadding(map, 34),
                maxZoom: 10.5,
                duration: 0,
                retainPadding: false,
            })
        } else {
            map.jumpTo({
                center: [first.longitude, first.latitude],
                zoom: 11.35,
            })
        }
    })

    useEffect(() => {
        if (mapRef.current) framePhotos(mapRef.current)
    }, [locatedMemories])

    function closePreview() {
        preview?.anchor.focus({ preventScroll: true })
        setPreview(null)
    }

    // Read the rendered anchor so the card follows the same world copy as
    // the dot. ResizeObserver also catches image and list size changes.
    useLayoutEffect(() => {
        const el = tooltipRef.current
        const container = containerRef.current
        if (!el || !container || !preview) return
        const { anchor, expanded } = preview
        const syncPreview = () => {
            const position = anchor.isConnected
                ? placePreview(anchor.getBoundingClientRect(), container.getBoundingClientRect(), {
                    width: el.offsetWidth, height: el.offsetHeight,
                }) : null
            el.style.visibility = position ? 'visible' : 'hidden'
            if (position) el.style.transform = `translate3d(${position.left}px, ${position.top}px, 0)`
        }
        syncPreview()
        const resize = new ResizeObserver(syncPreview)
        resize.observe(container)
        resize.observe(el)

        function dismissOutside(event: Event) {
            if (event.target instanceof Node && !anchor.contains(event.target) && !el?.contains(event.target)) {
                setPreview(null)
            }
        }
        function escape(event: KeyboardEvent) {
            if (event.key !== 'Escape') return
            if (expanded) anchor.focus({ preventScroll: true })
            setPreview(null)
        }
        document.addEventListener('keydown', escape)
        if (expanded) {
            anchor.setAttribute('aria-expanded', 'true')
            el.querySelector<HTMLButtonElement>('.memory-map-row')?.focus({ preventScroll: true })
            document.addEventListener('pointerdown', dismissOutside, true)
            document.addEventListener('focusin', dismissOutside)
        }
        return () => {
            resize.disconnect()
            if (expanded && anchor.hasAttribute('aria-expanded')) anchor.setAttribute('aria-expanded', 'false')
            document.removeEventListener('keydown', escape)
            document.removeEventListener('pointerdown', dismissOutside, true)
            document.removeEventListener('focusin', dismissOutside)
        }
    }, [preview, active])

    useEffect(() => {
        if (!active) mapRef.current?.stop()
        return () => setPreview(null)
    }, [active])

    useEffect(() => {
        let disposed = false
        let resizeObserver: ResizeObserver | null = null
        const fallbackTimer = setTimeout(() => setShowFallback(true), 3200)

        async function initializeMap() {
            if (!containerRef.current) return

            setMapLoaded(false)
            setShowFallback(false)

            try {
                const mapboxModule = await import('mapbox-gl')
                if (disposed || !containerRef.current) return

                const mapbox = mapboxModule.default
                mapbox.accessToken = MAPBOX_TOKEN
                mapboxRef.current = mapbox

                const map = new mapbox.Map({
                    container: containerRef.current,
                    style: MAPBOX_STYLE,
                    center: [0, 0],
                    zoom: 2.25,
                    ...(variant === 'spatial' ? { trackResize: false, projection: 'mercator' } : {}),
                    interactive: variant === 'spatial',
                    attributionControl: false,
                })

                mapRef.current = map
                framePhotos(map)
                if (variant === 'spatial') {
                    map.on('movestart', event => {
                        if (event.originalEvent && framed.current) framed.current.manual = true
                    })
                    map.addControl(new mapbox.NavigationControl({ showCompass: false }), 'bottom-right')
                    map.addControl(new mapbox.AttributionControl({ compact: true }), 'bottom-left')
                }

                let styleReady = false
                map.on('error', () => {
                    if (!disposed && !styleReady) setShowFallback(true)
                })
                map.on('load', () => {
                    if (disposed) return
                    styleReady = true
                    clearTimeout(fallbackTimer)
                    setShowFallback(false)
                    setMapLoaded(true)
                    map.resize()
                })

                resizeObserver = new ResizeObserver(() => {
                    map.resize()
                    if (variant === 'spatial') framePhotos(map)
                })
                resizeObserver.observe(containerRef.current)
            } catch {
                if (!disposed) setShowFallback(true)
            }
        }

        initializeMap()

        return () => {
            disposed = true
            clearTimeout(fallbackTimer)
            resizeObserver?.disconnect()
            mapRef.current?.remove()
            mapRef.current = null
            mapboxRef.current = null
            framed.current = null
        }
    }, [variant])

    useEffect(() => {
        const frame = fallbackRef.current
        const map = mapLoaded && !showFallback ? mapRef.current : null
        const mapbox = mapboxRef.current
        if (!frame && (!map || !mapbox)) return

        // Keep native Mapbox markers mounted while zooming. The same input
        // handlers serve the static map when WebGL or the basemap is unavailable.
        const pins = new Map<LocatedMemory, { anchor: HTMLElement; marker?: mapboxgl.Marker }>()
        let groups = new Map<LocatedMemory, LocatedMemory[]>()
        const origin = map && variant === 'spatial' ? map.getCenter().lng : null
        for (const memory of locatedMemories) {
            const anchor: HTMLElement = document.createElement(variant === 'spatial' ? 'button' : 'div')
            anchor.className = 'memory-map-marker'
            anchor.setAttribute('aria-label', memory.title)
            if (variant === 'spatial') {
                // Mapbox otherwise assigns role="img" even to a native button.
                anchor.setAttribute('role', 'button')
                anchor.setAttribute('type', 'button')
                const show = () => {
                    const members = groups.get(memory)
                    if (!members || map?.isMoving()) return
                    setPreview(prev => prev?.expanded ? prev : { members, anchor, expanded: false })
                }
                const hide = () => setPreview(prev => prev?.anchor === anchor && !prev.expanded ? null : prev)
                anchor.addEventListener('pointerenter', event => {
                    if (event.pointerType !== 'touch') show()
                })
                anchor.addEventListener('pointerleave', hide)
                anchor.addEventListener('focus', show)
                anchor.addEventListener('blur', hide)
                anchor.addEventListener('click', () => {
                    const members = groups.get(memory)
                    if (!members) return
                    if (members.length === 1) {
                        selectMemory(memory.id)
                        return
                    }
                    const bounds = map && map.getZoom() < map.getMaxZoom() ? groupBounds(members) : null
                    setPreview(prev => prev?.anchor === anchor && prev.expanded
                        ? null : { members, anchor, expanded: true, bounds })
                })
            } else {
                anchor.setAttribute('role', 'img')
            }

            if (map && mapbox) {
                const lon = origin === null ? memory.longitude
                    : memory.longitude + 360 * Math.round((origin - memory.longitude) / 360)
                const marker = new mapbox.Marker({ element: anchor, anchor: 'center', offset: [0, 0] })
                    .setLngLat([lon, memory.latitude])
                    .addTo(map)
                pins.set(memory, { anchor, marker })
            } else if (frame) {
                const point = fallback?.project(memory)
                anchor.style.left = (point?.x ?? (memory.longitude + 180) / 360) * 100 + '%'
                anchor.style.top = (point?.y ?? (90 - memory.latitude) / 180) * 100 + '%'
                frame.appendChild(anchor)
                pins.set(memory, { anchor })
            }
        }

        // A single projection pass per move, no layout reads or React updates
        // during motion. Only changed groups need visibility or label updates.
        const surface = frame ?? map?.getContainer()
        let width = surface?.clientWidth ?? 0
        let height = surface?.clientHeight ?? 0
        const regroup = () => {
            if (map) softenWorldEdges(map, height)
            const next = groupPins(locatedMemories, memory => {
                if (!map) {
                    const point = fallback?.project(memory)
                    return point ? { x: point.x * width, y: point.y * height } : null
                }
                const marker = pins.get(memory)?.marker
                if (!marker) return null
                const point = map.project(marker.getLngLat())
                return point.x >= 0 && point.x <= width && point.y >= 0 && point.y <= height ? point : null
            })
            for (const [memory, { anchor }] of pins) {
                const members = next.get(memory)
                if (!members) {
                    if (!anchor.hidden) anchor.hidden = true
                    continue
                }
                const old = groups.get(memory)
                if (old?.length === members.length && members.every((item, i) => item === old[i])) continue
                anchor.hidden = false
                if (variant === 'spatial') {
                    anchor.style.setProperty('--density', String(groupGlow(members.length)))
                }
                anchor.dataset.active = String(members.some(item => item.id === activeMemoryId))
                if (members.length > 1) {
                    anchor.setAttribute('aria-label', `${members.length} memories, ${memory.title} and ${members.length - 1} more`)
                    anchor.setAttribute('aria-haspopup', 'dialog')
                    anchor.setAttribute('aria-expanded', 'false')
                } else {
                    anchor.setAttribute('aria-label', memory.title)
                    anchor.removeAttribute('aria-haspopup')
                    anchor.removeAttribute('aria-expanded')
                }
            }
            groups = next
        }
        const dismiss = () => setPreview(null)
        const resize = () => {
            width = surface?.clientWidth ?? 0
            height = surface?.clientHeight ?? 0
            dismiss()
            regroup()
        }
        const observer = frame && variant === 'spatial' ? new ResizeObserver(resize) : null
        if (variant === 'spatial') {
            regroup()
            map?.on('movestart', dismiss)
            map?.on('move', regroup)
            map?.on('resize', resize)
            if (frame) observer?.observe(frame)
        }
        return () => {
            map?.off('movestart', dismiss)
            map?.off('move', regroup)
            map?.off('resize', resize)
            observer?.disconnect()
            for (const { marker, anchor } of pins.values()) {
                if (marker) marker.remove()
                else anchor.remove()
            }
            dismiss()
        }
    }, [activeMemoryId, fallback, locatedMemories, mapLoaded, showFallback, variant])

    useEffect(() => {
        if (mapLoaded || showFallback) notifyReady()
    }, [mapLoaded, showFallback])

    const detailPoint = variant === 'detail' ? locatedMemories[0] : null

    return (
        <div className={`memory-map memory-map-${variant} ${className}`} inert={!active}>
            <div
                ref={containerRef}
                inert={showFallback}
                style={{
                    position: 'absolute',
                    inset: 0,
                    minHeight: variant === 'detail' ? 170 : undefined,
                }}
            />

            {showFallback && <FallbackMemoryMap frameRef={fallbackRef} viewBox={fallback?.viewBox} />}

            {locatedMemories.length === 0 && <MapPlaceholder text="No EXIF GPS memories yet" />}

            {active && variant === 'spatial' && preview && (
                <div
                    ref={tooltipRef}
                    className="memory-map-preview"
                    role={preview.expanded ? 'dialog' : undefined}
                    aria-label={preview.expanded ? `${preview.members.length} memories` : undefined}
                    aria-hidden={!preview.expanded}
                >
                    {preview.expanded ? (
                        <>
                            <div className="memory-map-toolbar">
                                <h2>{preview.members.length} memories</h2>
                                {preview.bounds && (
                                    <button type="button" aria-label="Zoom to group" title="Zoom to group" onClick={() => {
                                        closePreview()
                                        const map = mapRef.current
                                        if (framed.current) framed.current.manual = true
                                        if (map && preview.bounds) map.fitBounds(preview.bounds, {
                                            padding: mapPadding(map, 72), duration: 560, linear: true, retainPadding: false,
                                        })
                                    }}><ZoomIn size={16} /></button>
                                )}
                                <button type="button" aria-label="Close group" onClick={closePreview}><X size={16} /></button>
                            </div>
                            <div className="memory-map-list">
                                {preview.members.map(memory => (
                                    <button type="button" key={memory.id} className="memory-map-row"
                                        onClick={() => onSelectMemory?.(memory.id)}>
                                        <span className="memory-map-thumb">
                                            <MemoryImage variant="map" cloud={memory.cloudUrl} src={memory.thumbnailUrl} alt="" loading="lazy" />
                                        </span>
                                        <span>{memory.title}</span>
                                        <ArrowUpRight size={14} aria-hidden="true" />
                                    </button>
                                ))}
                            </div>
                        </>
                    ) : (
                        <div className="memory-map-cover">
                            <MemoryImage variant="map" cloud={preview.members[0].cloudUrl} src={preview.members[0].thumbnailUrl} alt="" />
                            <div>
                                <span>{preview.members[0].title}</span>
                                {preview.members.length > 1 && <span>+{preview.members.length - 1} more</span>}
                            </div>
                        </div>
                    )}
                </div>
            )}

            {detailPoint && (
                <div className="memory-map-coordinate">
                    <span>EXIF GPS</span>
                    <span>{formatCoordinate(detailPoint.latitude, 'lat')} {formatCoordinate(detailPoint.longitude, 'lon')}</span>
                </div>
            )}
        </div>
    )
}

function FallbackMemoryMap({ frameRef, viewBox }: {
    frameRef: React.RefObject<HTMLDivElement | null>
    viewBox?: string
}) {
    const world = useId()
    return (
        <div className="memory-map-fallback">
            <div ref={frameRef} className="memory-map-fallback-frame">
                <svg
                    viewBox={viewBox ?? '0 0 320 190'}
                    style={{
                        width: '100%',
                        height: '100%',
                        display: 'block',
                    }}
                    preserveAspectRatio="none"
                    role="img"
                    aria-label="Fallback memory location map"
                >
                    <g id={world}>
                        <rect width="320" height="190" fill="#0b0b0b" />
                        <path d="M0 95H320M160 0V190" stroke="#2a2a2a" strokeWidth="0.8" />
                        <path d="M80 0V190M240 0V190M0 47.5H320M0 142.5H320" stroke="#1d1d1d" strokeWidth="0.7" />
                        <path
                            d="M52 62C66 42 91 36 112 47C128 56 126 75 111 84C97 92 101 109 87 118C70 130 50 116 43 96C35 77 41 70 52 62Z"
                            fill="#eeeeee"
                            opacity="0.24"
                        />
                        <path
                            d="M92 126C110 118 130 132 134 151C139 173 115 184 101 167C89 153 78 136 92 126Z"
                            fill="#eeeeee"
                            opacity="0.22"
                        />
                        <path
                            d="M142 58C158 41 178 42 191 58C204 73 191 91 174 88C156 86 139 76 142 58Z"
                            fill="#eeeeee"
                            opacity="0.22"
                        />
                        <path
                            d="M178 91C197 80 220 86 232 107C244 129 235 156 215 164C195 172 181 149 186 124C190 105 164 103 178 91Z"
                            fill="#eeeeee"
                            opacity="0.23"
                        />
                        <path
                            d="M217 58C240 36 275 43 292 67C306 88 286 108 262 100C241 94 223 84 217 58Z"
                            fill="#eeeeee"
                            opacity="0.24"
                        />
                        <path
                            d="M265 134C278 124 298 131 303 149C309 171 287 180 273 165C263 155 255 143 265 134Z"
                            fill="#eeeeee"
                            opacity="0.2"
                        />
                    </g>
                    {viewBox && <use href={`#${world}`} x={-320} />}
                    {viewBox && <use href={`#${world}`} x={320} />}
                </svg>
            </div>
        </div>
    )
}

function MapPlaceholder({ text }: { text: string }) {
    return (
        <div
            style={{
                position: 'absolute',
                inset: 0,
                zIndex: 4,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: '#0d0d0d',
            }}
        >
            <p style={{ color: 'rgba(255,255,255,0.25)', fontSize: 10 }}>{text}</p>
        </div>
    )
}

// A wide collection on a portrait display can expose the edges of the
// world texture. Fade the basemap alone, leaving pins and labels untouched.
function softenWorldEdges(map: mapboxgl.Map, height: number) {
    const canvas = map.getCanvas()
    if (map.getProjection().name !== 'equirectangular' || map.getZoom() > 5 || map.getPitch() || map.getBearing()) {
        if (canvas.style.maskImage) canvas.style.maskImage = ''
        return
    }
    const lon = map.getCenter().lng
    const top = Math.round(map.project([lon, 85.051129]).y)
    const bottom = Math.round(map.project([lon, -85.051129]).y)
    const feather = Math.min(72, Math.round((bottom - top) * 0.2))
    const mask = top + feather < 0 && bottom - feather > height ? '' :
        `linear-gradient(transparent ${top}px, black ${top + feather}px, black ${bottom - feather}px, transparent ${bottom}px)`
    if (canvas.style.maskImage !== mask) canvas.style.maskImage = mask
}

function mapPadding(map: mapboxgl.Map, preferred: number) {
    const container = map.getContainer()
    return Math.min(preferred, container.clientWidth * 0.2, container.clientHeight * 0.2)
}

function formatCoordinate(value: number, axis: 'lat' | 'lon'): string {
    const direction = axis === 'lat'
        ? value >= 0 ? 'N' : 'S'
        : value >= 0 ? 'E' : 'W'

    return `${Math.abs(value).toFixed(4)}°${direction}`
}
