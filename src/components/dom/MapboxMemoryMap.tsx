'use client'

import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type mapboxgl from 'mapbox-gl'
import type { MemoryWithTraces } from '@/db'
import { locationKey, photoLocation, placePreview } from '@/lib/spatial'

const MAPBOX_TOKEN =
    process.env.NEXT_PUBLIC_MAPBOX_TOKEN ||
    'pk.eyJ1IjoiYW5kcmV3OWl1IiwiYSI6ImNtZGk0ejdrZTA5OWQyaXBtdWhlMTdpd2EifQ.SG4pkm1FkJI79DoutAJmrw'
const MAPBOX_STYLE = 'mapbox://styles/mapbox/dark-v11'

type MapVariant = 'detail' | 'spatial'

interface MapboxMemoryMapProps {
    memories: MemoryWithTraces[]
    variant: MapVariant
    activeMemoryId?: string | null
    className?: string
    onSelectMemory?: (id: string) => void
}

interface LocatedMemory {
    id: string
    title: string
    thumbnailUrl: string | null
    latitude: number
    longitude: number
}

interface Preview {
    memory: LocatedMemory
    anchor: HTMLElement
}

export function MapboxMemoryMap({
    memories,
    variant,
    activeMemoryId,
    className = '',
    onSelectMemory,
}: MapboxMemoryMapProps) {
    const containerRef = useRef<HTMLDivElement>(null)
    const mapRef = useRef<mapboxgl.Map | null>(null)
    const mapboxRef = useRef<typeof mapboxgl | null>(null)
    const markersRef = useRef<mapboxgl.Marker[]>([])
    const locatedMemoriesRef = useRef<LocatedMemory[]>([])
    const framed = useRef<string | null>(null)
    const tooltipRef = useRef<HTMLDivElement>(null)
    const [mapLoaded, setMapLoaded] = useState(false)
    const [mapError, setMapError] = useState<string | null>(null)
    const [showFallback, setShowFallback] = useState(false)
    const [hovered, setHovered] = useState<Preview | null>(null)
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
                    ...point,
                }
            })
            .filter((memory): memory is LocatedMemory => memory !== null),
        [memories]
    )

    useEffect(() => {
        locatedMemoriesRef.current = locatedMemories
    }, [locatedMemories])

    // Mapbox chooses which copy of a marker is visible after a world wrap.
    // Read that same anchor after the map has positioned it for each render.
    useLayoutEffect(() => {
        const el = tooltipRef.current
        const container = containerRef.current
        const map = mapRef.current
        if (!el || !container || !hovered) return
        const anchor = hovered.anchor
        const syncPreview = () => {
            const position = anchor.isConnected
                ? placePreview(anchor.getBoundingClientRect(), container.getBoundingClientRect(), {
                    width: el.offsetWidth, height: el.offsetHeight,
                }) : null
            el.style.visibility = position ? 'visible' : 'hidden'
            if (position) el.style.transform = `translate3d(${position.left}px, ${position.top}px, 0)`
        }
        syncPreview()
        map?.on('render', syncPreview)
        const resize = new ResizeObserver(syncPreview)
        resize.observe(container)
        return () => {
            map?.off('render', syncPreview)
            resize.disconnect()
        }
    }, [hovered, mapLoaded])

    useEffect(() => {
        let disposed = false
        let resizeObserver: ResizeObserver | null = null
        let fallbackTimer: ReturnType<typeof setTimeout> | null = null

        async function initializeMap() {
            if (!containerRef.current) return

            setMapLoaded(false)
            setMapError(null)
            setShowFallback(false)

            try {
                const mapboxModule = await import('mapbox-gl')
                if (disposed || !containerRef.current) return

                const mapbox = mapboxModule.default
                mapbox.accessToken = MAPBOX_TOKEN
                mapboxRef.current = mapbox

                const initialPoint = locatedMemoriesRef.current[0]
                const map = new mapbox.Map({
                    container: containerRef.current,
                    style: MAPBOX_STYLE,
                    center: initialPoint
                        ? [initialPoint.longitude, initialPoint.latitude]
                        : [-73.987, 40.748],
                    zoom: variant === 'detail' ? 10.8 : 2.25,
                    pitch: 0,
                    bearing: 0,
                    interactive: variant === 'spatial',
                    attributionControl: false,
                })

                mapRef.current = map
                if (variant === 'spatial') {
                    map.addControl(new mapbox.NavigationControl({ showCompass: false }), 'bottom-right')
                    map.addControl(new mapbox.AttributionControl({ compact: true }), 'bottom-left')
                }

                let styleReady = false
                fallbackTimer = setTimeout(() => {
                    if (!styleReady) {
                        setShowFallback(true)
                    }
                }, 3200)

                map.on('error', (event) => {
                    if (!styleReady) {
                        setMapError(event.error?.message || 'Map failed to load')
                        setShowFallback(true)
                    }
                })
                map.on('load', () => {
                    if (disposed) return
                    styleReady = true
                    if (fallbackTimer) clearTimeout(fallbackTimer)
                    setMapError(null)
                    setShowFallback(false)
                    setMapLoaded(true)
                    map.resize()
                })

                resizeObserver = new ResizeObserver(() => map.resize())
                resizeObserver.observe(containerRef.current)
            } catch (error) {
                setMapError(error instanceof Error ? error.message : 'Map failed to load')
            }
        }

        initializeMap()

        return () => {
            disposed = true
            if (fallbackTimer) clearTimeout(fallbackTimer)
            resizeObserver?.disconnect()
            markersRef.current.forEach((marker) => marker.remove())
            markersRef.current = []
            mapRef.current?.remove()
            mapRef.current = null
            mapboxRef.current = null
            framed.current = null
        }
    }, [variant])

    useEffect(() => {
        const map = mapRef.current
        const mapbox = mapboxRef.current
        if (!mapLoaded || !map || !mapbox) return

        markersRef.current.forEach((marker) => marker.remove())
        markersRef.current = []

        for (const memory of locatedMemories) {
            const isActive = variant === 'spatial' && memory.id === activeMemoryId
            const markerEl = document.createElement(variant === 'spatial' ? 'button' : 'div')
            markerEl.className = 'memory-map-marker'
            markerEl.dataset.active = String(isActive)
            markerEl.setAttribute('aria-label', memory.title)

            if (variant === 'spatial') {
                // Mapbox otherwise assigns role="img" even to a native button.
                markerEl.setAttribute('role', 'button')
                markerEl.setAttribute('type', 'button')
                const show = () => setHovered({ memory, anchor: markerEl })
                const hide = () => setHovered(null)
                markerEl.addEventListener('mouseenter', show)
                markerEl.addEventListener('mouseleave', hide)
                markerEl.addEventListener('focus', show)
                markerEl.addEventListener('blur', hide)
                markerEl.addEventListener('click', () => selectMemory(memory.id))
            }

            const marker = new mapbox.Marker({
                element: markerEl,
                anchor: 'center',
                offset: [0, 0],
            })
                .setLngLat([memory.longitude, memory.latitude])
                .addTo(map)

            markersRef.current.push(marker)
        }

        const key = locationKey(locatedMemories)
        if (framed.current === key) return
        framed.current = key
        if (locatedMemories.length === 1) {
            const [memory] = locatedMemories
            map.easeTo({
                center: [memory.longitude, memory.latitude],
                zoom: variant === 'detail' ? 11.35 : 11,
                pitch: 0,
                bearing: 0,
                duration: 0,
            })
            return
        }

        if (locatedMemories.length > 1) {
            const bounds = new mapbox.LngLatBounds()
            for (const memory of locatedMemories) {
                bounds.extend([memory.longitude, memory.latitude])
            }
            map.fitBounds(bounds, {
                padding: variant === 'spatial' ? 84 : 34,
                maxZoom: variant === 'spatial' ? 12 : 10.5,
                pitch: 0,
                bearing: 0,
                duration: 0,
            })
        }
    }, [activeMemoryId, locatedMemories, mapLoaded, variant])

    const detailPoint = variant === 'detail' ? locatedMemories[0] : null

    return (
        <div className={`memory-map memory-map-${variant} ${className}`}>
            <div
                ref={containerRef}
                style={{
                    position: 'absolute',
                    inset: 0,
                    minHeight: variant === 'detail' ? 170 : undefined,
                }}
            />

            {(mapError || showFallback) && (
                <FallbackMemoryMap
                    memories={locatedMemories}
                    variant={variant}
                    activeMemoryId={activeMemoryId}
                    onSelectMemory={onSelectMemory}
                    onHoverMemory={variant === 'spatial' ? setHovered : undefined}
                />
            )}

            {!mapError && !showFallback && locatedMemories.length === 0 && (
                <MapPlaceholder text="No EXIF GPS memories yet" />
            )}

            {variant === 'spatial' && hovered && (
                <div ref={tooltipRef} className="memory-map-preview" aria-hidden="true">
                    <div
                        style={{
                            position: 'relative',
                            aspectRatio: '4 / 3',
                            overflow: 'hidden',
                            background: '#000',
                        }}
                    >
                        {hovered.memory.thumbnailUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                                src={hovered.memory.thumbnailUrl}
                                alt={hovered.memory.title}
                                style={{
                                    width: '100%',
                                    height: '100%',
                                    objectFit: 'cover',
                                    opacity: 0.9,
                                }}
                            />
                        ) : (
                            <div style={{ width: '100%', height: '100%', background: 'rgba(255,255,255,0.08)' }} />
                        )}
                        <div
                            style={{
                                position: 'absolute',
                                inset: 0,
                                background: 'linear-gradient(to top, rgba(0,0,0,0.78), transparent 64%)',
                            }}
                        />
                        <div
                            style={{
                                position: 'absolute',
                                right: 0,
                                bottom: 0,
                                left: 0,
                                padding: 12,
                            }}
                        >
                            <h2
                                style={{
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    whiteSpace: 'nowrap',
                                    color: 'rgba(255,255,255,0.95)',
                                    fontSize: 13,
                                    fontWeight: 500,
                                }}
                            >
                                {hovered.memory.title}
                            </h2>
                        </div>
                    </div>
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

function FallbackMemoryMap({
    memories,
    variant,
    activeMemoryId,
    onSelectMemory,
    onHoverMemory,
}: {
    memories: LocatedMemory[]
    variant: MapVariant
    activeMemoryId?: string | null
    onSelectMemory?: (id: string) => void
    onHoverMemory?: (preview: Preview | null) => void
}) {
    return (
        <div className="memory-map-fallback">
            <div className="memory-map-fallback-frame">
                <svg
                    viewBox="0 0 320 190"
                    style={{
                        width: '100%',
                        height: '100%',
                        display: 'block',
                    }}
                    preserveAspectRatio="none"
                    role="img"
                    aria-label="Fallback memory location map"
                >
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
                </svg>
                {memories.map(memory => {
                    const style = {
                        left: ((memory.longitude + 180) / 360) * 100 + '%',
                        top: ((90 - memory.latitude) / 180) * 100 + '%',
                    }
                    return variant === 'spatial' ? (
                        <button key={memory.id} type="button" className="memory-map-marker"
                            style={style} aria-label={memory.title} data-active={memory.id === activeMemoryId}
                            onMouseEnter={e => onHoverMemory?.({ memory, anchor: e.currentTarget })}
                            onMouseLeave={() => onHoverMemory?.(null)}
                            onFocus={e => onHoverMemory?.({ memory, anchor: e.currentTarget })}
                            onBlur={() => onHoverMemory?.(null)}
                            onClick={() => onSelectMemory?.(memory.id)} />
                    ) : (
                        <div key={memory.id} className="memory-map-marker" style={style}
                            role="img" aria-label={memory.title} />
                    )
                })}
            </div>
            {variant === 'spatial' && memories.length === 0 && (
                <MapPlaceholder text="No EXIF GPS memories yet" />
            )}
        </div>
    )
}

function MapPlaceholder({ text }: { text: string }) {
    return (
        <div
            style={{
                position: 'absolute',
                inset: 0,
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

function formatCoordinate(value: number, axis: 'lat' | 'lon'): string {
    const direction = axis === 'lat'
        ? value >= 0 ? 'N' : 'S'
        : value >= 0 ? 'E' : 'W'

    return `${Math.abs(value).toFixed(4)}°${direction}`
}
