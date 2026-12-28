'use client'

import { Component, useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useMemo,
    useRef, useState, type ReactNode, type Ref } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { Vector3 } from 'three'
import { CameraControls } from '@react-three/drei'
import { ArrowUpRight, Check, ChevronLeft, ChevronRight, Focus, Maximize2, Minimize2, Move, Pause, Play, RotateCcw } from 'lucide-react'
import { useReducedMotion } from 'framer-motion'
import { useStore } from '@/store'
import type { ScanProjection } from '@/lib/archive'
import { fieldOfView, frameGarden, gardenAsset, layoutKey, openingFrame, planGarden, readOffsets,
    type GardenAsset, type Offsets, type Point, type Scan } from '@/lib/garden'
import type { GardenResult } from './garden.worker'
import { GardenCloud } from './GardenCloud'
import controls from '@/components/dom/archiveControls.module.css'
import styles from './garden.module.css'

interface GardenBridge {
    active: boolean
    projection: Ref<ScanProjection>
    onReady: () => void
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
    offsets: Offsets
    selected?: Entry
    arranging: boolean
    playing: boolean
    reduced: boolean
    reset: number
    onSelect: (id: string) => void
    onMove: (id: string, delta: Point) => void
}

function Stage({ active, projection, onReady, assets, entries, offsets, selected, arranging, playing,
    reduced, reset, onSelect, onMove }: StageProps) {
    const controls = useRef<CameraControls>(null)
    const camera = useThree(s => s.camera)
    const revealTime = useRef(0)
    const size = useThree(s => s.size)
    const aspect = size.width / Math.max(size.height, 1)
    // The manifest fixes every slot before the first worker response. Arrival
    // order only determines which scan we start near, never the next framing.
    const { positions, overview } = useMemo(() =>
        planGarden(assets.map(a => a.id), aspect, offsets), [assets, aspect, offsets])
    const [firstId] = useState(entries[0].id)
    const anchor = positions.get(firstId)
    const subject = selected ?? (assets.length === 1 ? entries[0] : undefined)
    const { target: [x, y, z], distance } = subject
        ? frameGarden([{ center: positions.get(subject.id)!, extent: subject.scan.extent }], aspect)
        : overview
    const selection = selected?.id
    const previous = useRef<{ selection?: string; reset: number } | null>(null)
    const elapsed = useRef<number | null>(null)
    const phase = useRef(0)
    const resumeAfter = useRef(0)

    // Project on demand from the camera the visitor actually left in place,
    // including edits, orbit and zoom. Only visible Grid tiles request a point.
    useImperativeHandle(projection, () => {
        const point = new Vector3()
        return (id: string) => {
            const center = positions.get(id)
            if (!center || (selection && selection !== id)) return null
            point.fromArray(center).project(camera)
            if (point.z < -1 || point.z > 1 || !Number.isFinite(point.x + point.y)) return null
            return { x: (point.x + 1) / 2, y: (1 - point.y) / 2 }
        }
    }, [camera, positions, selection])

    function takeControl() {
        elapsed.current = null
        resumeAfter.current = performance.now() + 5000
    }

    useLayoutEffect(() => {
        const view = controls.current
        if (!view) return
        // Layout effects may be replayed before the first animation frame.
        const initial = !previous.current || elapsed.current === 0
        const keepView = arranging && !previous.current?.selection && previous.current?.reset === reset
        previous.current = { selection, reset }
        elapsed.current = null
        if (keepView) return
        view.normalizeRotations()
        if (initial && anchor && !selection && assets.length > 1 && !reduced && !arranging) {
            elapsed.current = 0
            const { target: [a, b, c], distance: d } = openingFrame(overview, anchor, assets.length, 0)
            view.setLookAt(a, b, c + d, a, b, c, false)
        } else {
            view.setLookAt(x, y, z + distance, x, y, z, !initial && !reduced && !arranging)
        }
        phase.current = 0
        resumeAfter.current = performance.now() + 1200
    }, [x, y, z, distance, reset, arranging, reduced, selection, anchor, overview, assets.length])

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
        if (!playing) return
        invalidate()
        if (view.currentAction) return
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

    return (
        <>
            <CameraControls ref={controls} enabled={!arranging} minDistance={0.55}
                azimuthRotateSpeed={0.45} polarRotateSpeed={0.45}
                maxDistance={Math.max(32, overview.distance * 3)} smoothTime={reduced ? 0.01 : 0.45}
                minPolarAngle={0.15} maxPolarAngle={Math.PI - 0.15}
                onControlStart={takeControl} onControl={takeControl} />
            {entries.map((entry, i) => (
                <GardenCloud key={entry.id} center={positions.get(entry.id)!} scan={entry.scan} order={i}
                    quiet={!!selected && selected.id !== entry.id} playing={playing}
                    arranging={arranging} onSelect={() => onSelect(entry.id)}
                    onDrag={delta => onMove(entry.id, delta)} />
            ))}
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

export default function GardenScene({ active, projection, onReady, focus, onFocus: setFocus, onOpen }: GardenProps) {
    const memories = useStore(s => s.memories)
    const loading = useStore(s => s.memoriesLoading)
    const error = useStore(s => s.memoriesError)
    const refresh = useStore(s => s.fetchMemories)
    const assets = useMemo(() => memories.map(gardenAsset).filter(a => a !== null), [memories])
    const { results, retry } = useScans(assets, focus)
    const entries = useMemo(() => {
        const titles = new Map(memories.map(m => [m.id, m.title]))
        return assets.flatMap(({ id }) => {
            const scan = results.get(id)
            return scan ? [{ id, title: titles.get(id)!, scan }] : []
        })
    }, [assets, memories, results])

    const stage = useRef<HTMLDivElement>(null)
    const [immersive, setImmersive] = useState(false)
    const [arranging, setArranging] = useState(false)
    const [offsets, setOffsets] = useState(readOffsets)
    const [unsaved, setUnsaved] = useState(false)
    const [reset, setReset] = useState(0)
    const reduced = !!useReducedMotion()
    const [autoplay, setAutoplay] = useState<boolean | null>(null)
    const playing = (autoplay ?? !reduced) && !arranging
    const index = entries.findIndex(entry => entry.id === focus)
    const selected = entries[index]
    const failed = assets.filter(asset => results.has(asset.id) && !results.get(asset.id)).length
    const pending = assets.length - entries.length - failed
    const count = entries.length
    const overview = () => {
        setFocus(null)
        setReset(v => v + 1)
    }
    const step = (delta: number) => {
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
        if (!count && !loading && !pending) onReady()
    }, [count, loading, pending, onReady])
    if (!count || waitingForFocus) {
        return <div className={styles.status} role="status">
            {loading || pending > 0 ? 'Loading point clouds…' : error || failed
                ? <>Could not load the garden. <button className={controls.button} data-kind="primary" onClick={() => error ? refresh() : retry()}>Retry</button></>
                : 'No public scans yet. Add a memory in Grid.'}
        </div>
    }

    return (
        <div className={styles.garden} data-arranging={arranging} data-immersive={active && immersive}
            onKeyDown={event => {
                if (event.key === 'Escape') {
                    if (immersive) return setImmersive(false)
                    setArranging(false)
                    overview()
                }
                if (arranging || event.target instanceof HTMLSelectElement) return
                if (event.key === 'ArrowLeft') step(-1)
                if (event.key === 'ArrowRight') step(1)
            }}>
            <div ref={stage} className={styles.stage} tabIndex={0} role="group"
                aria-label="Memory garden. Drag to orbit, scroll to zoom, or press the arrow keys to explore.">
                <CanvasBoundary>
                    <Canvas flat camera={{ fov: fieldOfView, near: 0.04, far: 600, position: [0, 0, 9] }}
                        gl={{ antialias: false, alpha: false }} dpr={[1, 2]} frameloop="demand"
                        onCreated={({ raycaster }) => { raycaster.params.Points.threshold = 0.085 }}
                        fallback={<p className={styles.status}>WebGL is unavailable. Open Grid to browse the archive.</p>}>
                        <color attach="background" args={['#080808']} />
                        <Stage active={active} projection={projection} onReady={onReady}
                            assets={assets} entries={entries} selected={selected} offsets={offsets} arranging={arranging}
                            reduced={reduced} playing={playing} reset={reset} onSelect={setFocus} onMove={move} />
                    </Canvas>
                </CanvasBoundary>
            </div>

            {immersive && <button className={`${controls.button} ${styles.restore}`} data-kind="icon" aria-label="Show controls" title="Show controls (Esc)"
                onClick={() => setImmersive(false)}><Minimize2 /></button>}
            <div className={styles.toolbar}>
                <span className={styles.hint} role="status">
                    {arranging ? (unsaved ? 'Layout only saved for this session' : 'Drag a memory to move it · Saved on this device')
                        : pending > 0 ? 'Loading ' + count + ' / ' + assets.length
                        : failed ? <button className={controls.button} onClick={retry}>Retry {failed} missing {failed === 1 ? 'scan' : 'scans'}</button>
                        : <><span className={styles.desktop}>Drag to orbit · Scroll to zoom</span>
                            <span className={styles.touch}>Drag to orbit · Pinch to zoom</span></>}
                </span>
                {arranging ? (
                    <button className={controls.button} data-kind="icon" onClick={() => { save({}); overview() }}
                        title="Reset layout" aria-label="Reset layout"><RotateCcw /></button>
                ) : (
                    <button className={controls.button} data-kind="icon" onClick={() => setAutoplay(!playing)}
                        aria-label={playing ? 'Pause motion' : 'Play motion'}
                        title={playing ? 'Pause motion' : 'Play motion'}>{playing ? <Pause /> : <Play />}</button>
                )}
                <button className={`${controls.button} ${styles.arrange}`} data-kind={selected ? 'secondary' : 'primary'}
                    disabled={pending > 0 && !arranging} aria-pressed={arranging} onClick={() => {
                        setFocus(null)
                        setArranging(!arranging)
                    }}>
                    {arranging ? <><Check />Done</> : <><Move />Arrange</>}
                </button>
            </div>

            {!arranging && <div className={styles.caption}>
                <div className={styles.actions}>
                    <button className={controls.button} data-kind="icon" title="Fit all memories"
                        aria-label="Fit all memories" onClick={overview}><Focus /></button>
                    <button className={controls.button} data-kind="icon" title="Hide controls" aria-label="Hide controls"
                        onClick={() => { stage.current?.focus(); setImmersive(true) }}><Maximize2 /></button>
                </div>
                <div className={styles.index}>
                    <button onClick={() => step(-1)} aria-label="Previous memory"><ChevronLeft /></button>
                    <label className={styles.picker}>
                        <span className={styles.number}>{selected ? String(index + 1).padStart(2, '0') + ' / ' : ''}{String(count).padStart(2, '0')}</span>
                        <select aria-label="Choose a memory" value={selected?.id ?? ''}
                            onChange={e => setFocus(e.target.value || null)}>
                            <option value="">All memories</option>
                            {entries.map(e => <option key={e.id} value={e.id}>{e.title}</option>)}
                        </select>
                    </label>
                    <button onClick={() => step(1)} aria-label="Next memory"><ChevronRight /></button>
                </div>
                {selected && <button className={`${controls.button} ${styles.open}`} data-kind="primary"
                    aria-label={'Open ' + selected.title} onClick={() => onOpen(selected.id)}>
                    Open <ArrowUpRight />
                </button>}
            </div>}
        </div>
    )
}
