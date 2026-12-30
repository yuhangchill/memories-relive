'use client'

import { Component, useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useMemo,
    useRef, useState, type ReactNode, type Ref, type RefObject } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { MathUtils, Vector3 } from 'three'
import { CameraControls, CameraControlsImpl } from '@react-three/drei'
import { ArrowLeft, ArrowUpRight, Check, ChevronDown, ChevronLeft, ChevronRight, Focus, Move, RotateCcw, UsersRound } from 'lucide-react'
import { useReducedMotion } from 'framer-motion'
import { useStore } from '@/store'
import type { ScanProjection } from '@/lib/archive'
import { fieldOfView, frameGarden, layoutKey, openingDuration, openingFrame, planGarden, readOffsets,
    type GardenAsset, type Offsets, type Point, type Scan } from '@/lib/garden'
import { creatorView, forwardOf, gardenManifest, gardenViewport, planePosition, planCreatorGardens, travelArc,
    type CreatorGarden } from '@/lib/garden-creators'
import type { GardenResult } from './garden.worker'
import { GardenCloud } from './GardenCloud'
import { CreatorSpace } from './CreatorSpace'
import { ArchiveButton } from '@/components/dom/ArchiveButton'
import styles from './garden.module.css'

const { ACTION } = CameraControlsImpl

interface GardenBridge {
    active: boolean
    projection: Ref<ScanProjection>
    onReady: () => void
    onComposed?: () => void
}

interface GardenProps extends GardenBridge {
    focus: string | null
    onFocus: (id: string | null) => void
    onOpen: (id: string) => void
}

interface Entry {
    id: string
    title: string
    scan: Scan
}

interface StageProps extends GardenBridge {
    assets: GardenAsset[]
    entries: Entry[]
    creators?: CreatorGarden[]
    creator?: CreatorGarden
    label: RefObject<HTMLSpanElement | null>
    offsets: Offsets
    selected?: Entry
    arranging: boolean
    playing: boolean
    reduced: boolean
    reset: number
    fitAll: boolean
    onSelect: (id: string) => void
    onMove: (id: string, delta: Point) => void
}

function Stage({ active, projection, onReady, onComposed, assets, entries, creators, creator, label, offsets,
    selected, arranging, playing, reduced, reset, fitAll, onSelect, onMove }: StageProps) {
    const controls = useRef<CameraControls>(null)
    const camera = useThree(s => s.camera)
    const invalidate = useThree(s => s.invalidate)
    const revealTime = useRef(0)
    const formed = useRef(new Set<string>())
    const { width, height } = useThree(s => s.size)
    const dpr = useThree(s => s.viewport.dpr)
    const extraTop = !creators ? 0 : window.matchMedia('(max-height: 480px)').matches ? 36 : 52
    const viewport = useMemo(() => gardenViewport(Math.max(1, width), Math.max(1, height), extraTop),
        [width, height, extraTop])
    const { aspect } = viewport
    // Fiber resets the camera aspect on both size and pixel ratio changes.
    useLayoutEffect(() => {
        if ('isPerspectiveCamera' in camera) viewport.apply(camera)
        invalidate()
    }, [camera, viewport, dpr, invalidate])
    // The manifest fixes every slot before the first worker response. Arrival
    // order only determines which scan we start near, never the next framing.
    const selection = selected?.id
    const extent = selected?.scan.extent
    const field = useMemo(() => creators && planCreatorGardens(creators, aspect), [creators, aspect])
    const layout = useMemo(() => field ?? planGarden(assets.map(a => a.id), aspect, offsets),
        [assets, aspect, offsets, field])
    const { positions, overview } = layout
    const framing = useMemo(() => {
        if (field && fitAll && !creator && !selection) return field.overview
        if (field) return creatorView(field, aspect, creator, selection && extent ? { id: selection, extent } : undefined)
        const subject = selected ?? (assets.length === 1 ? entries[0] : undefined)
        return subject ? frameGarden([{ center: positions.get(subject.id)!, extent: subject.scan.extent }], aspect) : overview
    }, [field, fitAll, aspect, creator, selection, extent, selected, assets.length, entries, positions, overview])
    const { target: [x, y, z], distance } = framing
    const members = useMemo(() => creator && new Set(creator.ids), [creator])
    const [firstId] = useState(entries[0].id)
    const anchor = positions.get(firstId)
    const panoramic = !!creators && !selection
    const names = useMemo(() => new Map(creators?.flatMap(c => c.ids.map(id => [id, c.name] as const))), [creators])
    const eye = useRef(new Vector3())
    const viewDistance = useRef(0)
    const bounds = useMemo(() => {
        if (!field) return
        const xs = [x], fs = [forwardOf(framing.target)]
        for (const id of creator?.ids ?? field.anchors.keys()) {
            const [px, f] = field.anchors.get(id)!
            xs.push(px)
            fs.push(f)
        }
        return { left: Math.min(...xs), right: Math.max(...xs), near: Math.min(...fs), far: Math.max(...fs) }
    }, [field, creator, x, framing.target])
    const previous = useRef<{ selection?: string; reset: number; grouped: boolean } | null>(null)
    const travel = useRef({ from: new Vector3(), elapsed: 0, distance: 0, arc: 0, duration: 0, manual: false, walking: false })
    const progress = useRef(1)
    const elapsed = useRef<number | null>(null)
    const phase = useRef(0)
    const resumeAfter = useRef(0)

    // Project on demand from the camera the visitor actually left in place,
    // including edits, orbit and zoom. Only visible Grid tiles request a point.
    useImperativeHandle(projection, () => {
        const point = new Vector3()
        return (id: string) => {
            const center = positions.get(id)
            if (!center || (selection && selection !== id) || (members && !members.has(id))) return null
            point.fromArray(center).project(camera)
            if (point.z < -1 || point.z > 1 || !Number.isFinite(point.x + point.y)) return null
            return { x: (point.x + 1) / 2, y: (1 - point.y) / 2 }
        }
    }, [camera, positions, selection, members])

    function walk(dx: number, df: number) {
        const view = controls.current
        if (!view || !bounds || !active || !panoramic) return
        const target = view.getTarget(eye.current, false)
        travel.current.walking = true
        view.moveTo(...planePosition(MathUtils.clamp(target.x + dx, bounds.left, bounds.right),
            MathUtils.clamp(forwardOf(target.toArray()) + df, bounds.near, bounds.far)), false)
        invalidate()
    }

    function takeControl() {
        if (controls.current?.currentAction === ACTION.DOLLY || controls.current?.currentAction === ACTION.TOUCH_DOLLY) {
            travel.current.manual = true
        }
        elapsed.current = null
        resumeAfter.current = performance.now() + 5000
    }

    useLayoutEffect(() => {
        const view = controls.current
        if (!view) return
        // Layout effects may be replayed before the first animation frame.
        const initial = !previous.current || elapsed.current === 0
        const keepView = arranging && !previous.current?.selection && previous.current?.reset === reset
        const last = previous.current
        previous.current = { selection, reset, grouped: !!creators }
        elapsed.current = null
        if (keepView) return
        progress.current = initial || reduced || arranging ? 1 : 0
        const route = travel.current
        route.elapsed = 0
        route.manual = false
        route.walking = false
        route.distance = view.distance
        view.getTarget(route.from, false)
        const delta = new Vector3(x, y, z).sub(route.from).applyQuaternion(camera.quaternion.clone().invert())
        const visiting = creators && last?.grouped && last.selection && selection
        route.arc = visiting ? travelArc(delta.toArray(), aspect, route.distance, distance) : 0
        route.duration = 0.57 + Math.min(0.33, delta.length() * 0.045)
        view.normalizeRotations()
        view.zoomTo(1, !initial && !reduced)
        // The plane controller owns one-pointer navigation in both overviews.
        // Detail views still support inspecting a scan from every angle.
        view.mouseButtons.left = panoramic ? ACTION.NONE : ACTION.ROTATE
        view.mouseButtons.right = creators ? ACTION.NONE : ACTION.TRUCK
        view.mouseButtons.middle = creators ? ACTION.NONE : ACTION.DOLLY
        view.mouseButtons.wheel = ACTION.DOLLY
        view.touches.one = panoramic ? ACTION.NONE : ACTION.TOUCH_ROTATE
        view.touches.two = creators ? ACTION.TOUCH_DOLLY : ACTION.TOUCH_DOLLY_TRUCK
        view.touches.three = creators ? ACTION.NONE : ACTION.TOUCH_TRUCK
        if (initial && anchor && !selection && !creators && assets.length > 1 && !reduced && !arranging) {
            elapsed.current = 0
            const { target: [a, b, c], distance: d } = openingFrame(overview, anchor, assets.length, 0)
            view.setLookAt(a, b, c + d, a, b, c, false)
        } else if (creators) {
            if (!last?.grouped || panoramic || (reset !== last.reset && last.selection === selection)) {
                view.rotateTo(0, Math.PI / 2, progress.current < 1)
            }
            if (progress.current === 1) {
                view.moveTo(x, y, z, false)
                view.distance = distance
            }
        } else {
            view.setLookAt(x, y, z + distance, x, y, z, !initial && !reduced && !arranging)
        }
        phase.current = 0
        resumeAfter.current = performance.now() + 1200
    }, [x, y, z, distance, reset, arranging, reduced, selection, anchor, overview, assets.length, creators, panoramic, camera, aspect, creator])

    // Run before CameraControls updates the camera (-1). An input event can
    // interrupt the shot at any frame, including while more scans arrive.
    useFrame(({ invalidate }, dt) => {
        const view = controls.current
        if (!view || !active) return
        const step = Math.min(dt, 0.05)
        if (revealTime.current >= 0) {
            revealTime.current += step
            if (!playing || revealTime.current >= 0.14) {
                revealTime.current = -1
                onReady()
            }
        }
        // Let the chrome arrive as the camera settles. The last scan must
        // actually be visible, even if it came in long after its neighbors.
        if (onComposed && formed.current.size === entries.length &&
            (elapsed.current === null || elapsed.current >= openingDuration(assets.length) * 0.72)) {
            onComposed()
        }
        if (!playing) return
        invalidate()
        // Drive the camera and scans with the same clock, even on a slow GPU.
        if (progress.current < 1) {
            const route = travel.current
            route.elapsed += Math.min(dt, 0.08)
            const t = progress.current = MathUtils.smoothstep(route.elapsed, 0, route.duration)
            if (creators) {
                if (!route.walking) {
                    view.moveTo(MathUtils.lerp(route.from.x, x, t), MathUtils.lerp(route.from.y, y, t),
                        MathUtils.lerp(route.from.z, z, t), false)
                }
                // For long crossings, widen the lens instead of sending the
                // camera all the way back to the overview and in again.
                const base = MathUtils.lerp(route.distance, distance, t)
                const extra = route.arc * 4 * t * (1 - t)
                const orbit = base + Math.min(2.2, route.arc) * 4 * t * (1 - t)
                if (!route.manual) view.distance = orbit
                if (route.arc > 0) view.zoomTo(orbit / (base + extra), false)
            }
        }
        if (view.currentAction || panoramic) return
        if (elapsed.current !== null && anchor) {
            elapsed.current += step
            const { target: [a, b, c], distance: d, done } = openingFrame(overview, anchor, assets.length, elapsed.current)
            view.setLookAt(a, b, c + d, a, b, c, false)
            if (done) {
                elapsed.current = null
                resumeAfter.current = performance.now()
            }
            return
        }
        // Ease into a bounded drift, including after manual orbit, dolly or pinch.
        const age = (performance.now() - resumeAfter.current) / 1000
        if (age < 0) return
        const t = Math.min(1, age / 0.85)
        const drift = step * t * t * (3 - 2 * t)
        phase.current += drift
        view.azimuthAngle += drift * 0.034 * Math.cos(phase.current * 0.15)
        view.polarAngle += drift * 0.012 * Math.cos(phase.current * 0.23)
    }, -2)

    // Exposure follows the current view as the visitor dollies through the map.
    useFrame(() => {
        if (panoramic && controls.current) viewDistance.current = controls.current.distance
    }, -0.8)

    return (
        <>
            <CameraControls ref={controls} enabled={!arranging} minDistance={panoramic ? 1.55 : 0.55}
                minZoom={creators ? 0.2 : 0.5} maxZoom={8}
                azimuthRotateSpeed={0.45} polarRotateSpeed={0.45}
                maxDistance={Math.max(32, overview.distance * 3)} smoothTime={reduced ? 0.01 : creators ? 0.36 : 0.45}
                minPolarAngle={0.15} maxPolarAngle={Math.PI - 0.15}
                onControlStart={takeControl} onControl={takeControl} />
            {active && panoramic && <CreatorSpace key={creator?.name ?? ''} label={label} onWalk={walk} />}
            {entries.map((entry, i) => {
                const center = positions.get(entry.id)!
                const scale = field?.baseScale ?? 1
                const member = !members || members.has(entry.id)
                const focus = selection === entry.id
                return <GardenCloud key={entry.id} center={center} scan={entry.scan} order={i}
                    onFormed={() => formed.current.add(entry.id)}
                    intensity={!member ? 0 : selection && !focus ? (field ? 0.12 : 0.035) : 1} playing={playing}
                    progress={progress} focused={!!field && focus} scale={scale}
                    exhibition={panoramic && member ? names.get(entry.id) : undefined}
                    viewDistance={panoramic ? viewDistance : undefined}
                    arranging={arranging} onSelect={() => onSelect(entry.id)}
                    onDrag={delta => onMove(entry.id, delta)} />
            })}
        </>
    )
}

class CanvasBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
    state = { failed: false }
    static getDerivedStateFromError() { return { failed: true } }
    render() {
        return this.state.failed
            ? <p className={styles.status}>3D is unavailable on this device. Open Grid to browse the archive.</p>
            : this.props.children
    }
}

function useScans(assets: GardenAsset[], focus: string | null) {
    const [attempt, setAttempt] = useState(0)
    const [results, setResults] = useState(new Map<string, Scan | undefined>())
    const missing = useEffectEvent(() => assets.filter(({ id }) => !results.get(id))
        .sort((a, b) => Number(b.id === focus) - Number(a.id === focus)))
    useEffect(() => {
        const queue = missing()
        if (!queue.length) return
        let worker: Worker | undefined
        const failed = () => {
            setResults(old => new Map(assets.map(({ id }) => [id, old.get(id)])))
            worker?.terminate()
        }
        try {
            worker = new Worker(new URL('./garden.worker.ts', import.meta.url), { type: 'module' })
            let remaining = queue.length
            worker.onmessage = ({ data }: MessageEvent<GardenResult>) => {
                setResults(old => new Map(old).set(data.id, data.scan))
                if (--remaining === 0) worker?.terminate()
            }
            worker.onerror = failed
            // Turbopack creates blob: workers with no base for relative URLs.
            function absolute(url: string) {
                try { return new URL(url, document.baseURI).href } catch { return url }
            }
            worker.postMessage(queue.map(asset => ({
                ...asset,
                sources: asset.sources.map(absolute),
                highlight: asset.highlight && absolute(asset.highlight),
            })))
        } catch {
            failed()
        }
        return () => worker?.terminate()
    }, [assets, attempt])
    function retry() {
        setResults(old => new Map([...old].filter(([, scan]) => scan)))
        setAttempt(v => v + 1)
    }
    return { results, retry }
}

export default function GardenScene({ active, projection, onReady, onComposed, focus, onFocus: setFocus, onOpen }: GardenProps) {
    const memories = useStore(s => s.memories)
    const loading = useStore(s => s.memoriesLoading)
    const error = useStore(s => s.memoriesError)
    const refresh = useStore(s => s.fetchMemories)
    const { assets, creators } = useMemo(() => gardenManifest(memories), [memories])
    const { results, retry } = useScans(assets, focus)
    const allEntries = useMemo(() => {
        const titles = new Map(memories.map(m => [m.id, m.title]))
        return assets.flatMap(({ id }) => {
            const scan = results.get(id)
            return scan ? [{ id, title: titles.get(id)!, scan }] : []
        })
    }, [assets, memories, results])

    const [grouped, setGrouped] = useState(false)
    const [name, setName] = useState('')
    const stage = useRef<HTMLDivElement>(null)
    const label = useRef<HTMLSpanElement>(null)
    const available = useMemo(() => creators.map(({ ids }) => ids.some(id => results.get(id))),
        [creators, results])
    const creator = creators.find((group, i) => group.name === name && available[i])
    const entries = useMemo(() => {
        if (!creator) return allEntries
        const ids = new Set(creator.ids)
        return allEntries.filter(entry => ids.has(entry.id))
    }, [allEntries, creator])
    const [arranging, setArranging] = useState(false)
    const [offsets, setOffsets] = useState(readOffsets)
    const [unsaved, setUnsaved] = useState(false)
    const [reset, setReset] = useState(0)
    const [fitAll, setFitAll] = useState(false)
    const reduced = !!useReducedMotion()
    const playing = !reduced && !arranging
    const single = creator?.ids.length === 1
    const index = single ? 0 : entries.findIndex(entry => entry.id === focus)
    const selected = entries[index]
    const panoramic = grouped && !selected
    const failed = assets.filter(asset => results.has(asset.id) && !results.get(asset.id)).length
    const pending = assets.length - allEntries.length - failed
    const count = entries.length
    const overview = () => {
        setFocus(null)
        setReset(v => v + 1)
    }
    function switchGarden(byCreator: boolean, nextName = '') {
        setFitAll(false)
        setGrouped(byCreator)
        setName(nextName)
        overview()
        if (!(document.activeElement instanceof HTMLSelectElement)) stage.current?.focus({ preventScroll: true })
    }
    const step = (delta: number) => {
        if (single) return
        const next = index < 0 ? (delta === 1 ? 0 : count - 1) : (index + delta + count) % count
        setFocus(entries[next].id)
    }
    function save(next: Offsets) {
        setOffsets(next)
        try {
            localStorage.setItem(layoutKey, JSON.stringify(next))
            setUnsaved(false)
        } catch {
            setUnsaved(true)
        }
    }
    function move(id: string, delta: Point) {
        const value = Object.hasOwn(offsets, id) ? offsets[id] : [0, 0, 0]
        save({ ...offsets, [id]: delta.map((v, i) => v + value[i]) as Point })
    }

    const waitingForFocus = focus && !results.has(focus) && assets.some(a => a.id === focus)
    useEffect(() => {
        if (!count && !loading && !pending && (memories.length || error)) {
            onReady()
            onComposed?.()
        }
    }, [count, loading, pending, memories.length, error, onReady, onComposed])
    if (!count || waitingForFocus) {
        return <div className={styles.status} role="status">
            {loading || pending > 0 ? 'Loading point clouds…' : error || failed
                ? <>Could not load the garden. <ArchiveButton kind="primary" onClick={() => error ? refresh() : retry()}>Retry</ArchiveButton></>
                : 'No public scans yet. Add a memory in Grid.'}
        </div>
    }

    return (
        <div className={styles.garden} data-arranging={arranging} data-grouped={grouped}
            onKeyDown={event => {
                if (event.key === 'Escape') {
                    setArranging(false)
                    if (creator && (!focus || single)) setName('')
                    overview()
                }
                if (arranging || event.target instanceof HTMLSelectElement) return
                if (event.key === 'ArrowLeft') step(-1)
                if (event.key === 'ArrowRight') step(1)
            }}>
            <div ref={stage} className={styles.stage} tabIndex={0} role="group"
                aria-label={panoramic ? 'Memory garden. Drag to move through the garden, scroll to zoom, or press the arrow keys to explore.'
                    : 'Memory garden. Drag to orbit, scroll to zoom, or press the arrow keys to explore.'}>
                <CanvasBoundary>
                    <Canvas flat camera={{ fov: fieldOfView, near: 0.04, far: 600, position: [0, 0, 9] }}
                        gl={{ antialias: false, alpha: false }} dpr={[1, 2]} frameloop="demand"
                        onCreated={({ raycaster }) => { raycaster.params.Points.threshold = 0.085 }}
                        fallback={<p className={styles.status}>WebGL is unavailable. Open Grid to browse the archive.</p>}>
                        <color attach="background" args={[grouped ? '#000000' : '#080808']} />
                        <Stage active={active} projection={projection} onReady={onReady}
                            onComposed={pending ? undefined : onComposed}
                            creators={grouped ? creators : undefined} creator={creator} label={label}
                            assets={assets} entries={allEntries} selected={selected} offsets={offsets} arranging={arranging}
                            reduced={reduced} playing={playing} reset={reset} fitAll={fitAll} onSelect={setFocus} onMove={move} />
                    </Canvas>
                </CanvasBoundary>
                {panoramic && !creator && <span ref={label} className={styles.name} aria-hidden="true" />}
            </div>

            <div className={styles.toolbar} inert={!!onComposed}>
                {!arranging && <div className={styles.modes} role="group" aria-label="Garden layout">
                    <button type="button" aria-pressed={!grouped} onClick={() => switchGarden(false)}>Together</button>
                    <button type="button" aria-pressed={grouped} onClick={() => switchGarden(true)}>
                        <UsersRound size={15} aria-hidden /> By creator
                    </button>
                </div>}
                {grouped && <label className={styles.creators}>
                    <span>{creator?.name ?? 'All creators'}</span><ChevronDown size={15} aria-hidden />
                    <select aria-label="Choose a creator" value={creator?.name ?? ''}
                        onChange={event => switchGarden(true, event.target.value)}>
                        <option value="">All creators</option>
                        {creators.map(({ name }, i) => <option key={name} value={name} disabled={!available[i]}>
                            {name}
                        </option>)}
                    </select>
                </label>}
                <span className={styles.hint} role="status">
                    {arranging ? (unsaved ? 'Layout only saved for this session' : 'Drag a memory to move it · Saved on this device')
                        : pending > 0 ? 'Loading ' + allEntries.length + ' / ' + assets.length
                        : failed ? <ArchiveButton onClick={retry}>Retry {failed} missing {failed === 1 ? 'scan' : 'scans'}</ArchiveButton>
                        : <>{panoramic ? 'Drag to explore' : 'Drag to orbit'}
                            <span className={styles.desktop}> · Scroll to zoom</span>
                            <span className={styles.touch}> · Pinch to zoom</span></>}
                </span>
            </div>
            <div className={styles.caption} inert={!!onComposed}>
                <div className={styles.actions}>
                    {arranging
                        ? <ArchiveButton kind="icon" onClick={() => { save({}); overview() }}
                            title="Reset layout" aria-label="Reset layout"><RotateCcw /></ArchiveButton>
                        : <ArchiveButton kind="icon" title="Fit all memories"
                            aria-label="Fit all memories" onClick={() => { setFitAll(true); overview() }}><Focus /></ArchiveButton>}
                    {creator && <ArchiveButton className={styles.arrange} title="All creators" aria-label="All creators"
                        onClick={() => switchGarden(true)}><ArrowLeft /><span>All creators</span></ArchiveButton>}
                    {!grouped && <ArchiveButton className={styles.arrange} kind={arranging ? 'primary' : 'secondary'}
                        disabled={pending > 0 && !arranging} aria-pressed={arranging}
                        aria-label={arranging ? 'Done' : 'Arrange'} title={arranging ? 'Done' : 'Arrange'}
                        onClick={() => {
                            setFocus(null)
                            setArranging(!arranging)
                        }}>
                        {arranging ? <Check /> : <Move />}
                        <span>{arranging ? 'Done' : 'Arrange'}</span>
                    </ArchiveButton>}
                </div>
                {single && <span className={styles.single} title={selected.title}>{selected.title}</span>}
                {!arranging && !single && <div className={styles.index}>
                    <ArchiveButton kind="bare" onClick={() => step(-1)} aria-label="Previous memory"><ChevronLeft /></ArchiveButton>
                    <label className={styles.picker}>
                        {!grouped && <span className={styles.number}>{selected ? String(index + 1).padStart(2, '0') + ' / ' : ''}{String(count).padStart(2, '0')}</span>}
                        <select aria-label="Choose a memory" value={selected?.id ?? ''}
                            onChange={e => setFocus(e.target.value || null)}>
                            <option value="">{creator ? creator.name + '’s garden' : 'All memories'}</option>
                            {entries.map(e => <option key={e.id} value={e.id}>{e.title}</option>)}
                        </select>
                    </label>
                    <ArchiveButton kind="bare" onClick={() => step(1)} aria-label="Next memory"><ChevronRight /></ArchiveButton>
                </div>}
                {!arranging && selected && <ArchiveButton className={styles.open} kind="primary"
                    aria-label={'Open ' + selected.title} title={'Open ' + selected.title} onClick={() => onOpen(selected.id)}>
                    <span>Open</span><ArrowUpRight />
                </ArchiveButton>}
            </div>
        </div>
    )
}
