'use client'

import { Component, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { CameraControls } from '@react-three/drei'
import { ArrowUpRight, ChevronLeft, ChevronRight, Focus, Maximize2, Minimize2, Move, Pause, Play, RotateCcw } from 'lucide-react'
import { useReducedMotion } from 'framer-motion'
import { useStore } from '@/store'
import { arrange, fieldOfView, frameGarden, gardenAsset, layoutKey, readOffsets,
    type GardenAsset, type Offsets, type Point, type Scan } from '@/lib/garden'
import type { GardenResult } from './garden.worker'
import { GardenCloud } from './GardenCloud'
import styles from './garden.module.css'

interface GardenProps {
    focus: string | null
    onFocus: (id: string | null) => void
    onOpen: (id: string) => void
}

interface Entry {
    id: string
    title: string
    scan: Scan
}

interface StageProps {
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

function Stage({ entries, offsets, selected, arranging, playing, reduced, reset, onSelect, onMove }: StageProps) {
    const controls = useRef<CameraControls>(null)
    const size = useThree(s => s.size)
    const aspect = size.width / Math.max(size.height, 1)
    const positions = useMemo(() => arrange(entries.map(e => e.id), aspect, offsets), [entries, aspect, offsets])
    const { target: [x, y, z], distance } = useMemo(() => frameGarden(
        entries.map((e, i) => ({ center: positions[i], extent: e.scan.extent, id: e.id }))
            .filter(item => !selected || item.id === selected.id), aspect
    ), [entries, positions, selected, aspect])
    const firstFrame = useRef(true)
    const previous = useRef({ selected, reset })
    const phase = useRef(0)
    const resumeAfter = useRef(0)

    useLayoutEffect(() => {
        const view = controls.current
        const keepView = arranging && !previous.current.selected && previous.current.reset === reset
        previous.current = { selected, reset }
        // Keep the user's orbit while dragging, but leave any single-object closeup.
        if (!view || keepView) return
        view.normalizeRotations()
        view.setLookAt(x, y, z + distance, x, y, z, !firstFrame.current && !reduced && !arranging)
        firstFrame.current = false
        phase.current = 0
        resumeAfter.current = performance.now() + 1200
    }, [x, y, z, distance, reset, arranging, reduced, selected])

    // A bounded, slow drift reveals parallax. It yields immediately to orbit,
    // dolly or pinch gestures and resumes relative to the visitor's new view.
    useFrame(({ invalidate }, dt) => {
        const view = controls.current
        if (!view || !playing) return
        invalidate()
        if (view.currentAction || performance.now() < resumeAfter.current) return
        const step = Math.min(dt, 0.05)
        phase.current += step
        view.azimuthAngle += step * 0.034 * Math.cos(phase.current * 0.15)
        view.polarAngle += step * 0.012 * Math.cos(phase.current * 0.23)
    })

    return (
        <>
            <CameraControls ref={controls} enabled={!arranging} minDistance={0.55}
                azimuthRotateSpeed={0.45} polarRotateSpeed={0.45}
                maxDistance={Math.max(32, distance * 3)} smoothTime={reduced ? 0.01 : 0.45}
                minPolarAngle={0.15} maxPolarAngle={Math.PI - 0.15}
                onControl={() => { resumeAfter.current = performance.now() + 5000 }} />
            {entries.map((entry, i) => (
                <GardenCloud key={entry.id} center={positions[i]} scan={entry.scan}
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

function useScans(assets: GardenAsset[]) {
    const [attempt, setAttempt] = useState(0)
    const [results, setResults] = useState(new Map<string, Scan | undefined>())
    const missing = useEffectEvent(() => assets.filter(({ id }) => !results.get(id)))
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

export default function GardenScene({ focus, onFocus: setFocus, onOpen }: GardenProps) {
    const memories = useStore(s => s.memories)
    const loading = useStore(s => s.memoriesLoading)
    const error = useStore(s => s.memoriesError)
    const refresh = useStore(s => s.fetchMemories)
    const assets = useMemo(() => memories.map(gardenAsset).filter(a => a !== null), [memories])
    const { results, retry } = useScans(assets)
    const entries = useMemo(() => memories.flatMap(memory => {
        const scan = results.get(memory.id)
        return scan && memory.visibility !== 'private'
            ? [{ id: memory.id, title: memory.title, scan }] : []
    }), [memories, results])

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

    if (!count) {
        return <div className={styles.status} role="status">
            {loading || pending > 0 ? 'Loading point clouds…' : error || failed
                ? <>Could not load the garden. <button onClick={() => error ? refresh() : retry()}>Retry</button></>
                : 'No public scans yet. Add a memory in Grid.'}
        </div>
    }

    return (
        <div className={styles.garden} data-arranging={arranging} data-immersive={immersive}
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
                        <Stage entries={entries} selected={selected} offsets={offsets} arranging={arranging}
                            reduced={reduced} playing={playing} reset={reset} onSelect={setFocus} onMove={move} />
                    </Canvas>
                </CanvasBoundary>
            </div>

            {immersive && <button className={styles.restore} aria-label="Show controls" title="Show controls (Esc)"
                onClick={() => setImmersive(false)}><Minimize2 /></button>}
            <div className={styles.toolbar}>
                <span className={styles.hint} role="status">
                    {arranging ? (unsaved ? 'Layout only saved for this session' : 'Drag a memory to move it · Saved on this device')
                        : pending > 0 ? 'Loading ' + count + ' / ' + assets.length
                        : failed ? <button onClick={retry}>Retry {failed} missing {failed === 1 ? 'scan' : 'scans'}</button>
                        : <><span className={styles.desktop}>Drag to orbit · Scroll to zoom</span>
                            <span className={styles.touch}>Drag to orbit · Pinch to zoom</span></>}
                </span>
                {arranging ? (
                    <button onClick={() => { save({}); overview() }} title="Reset layout" aria-label="Reset layout"><RotateCcw /></button>
                ) : (
                    <button onClick={() => setAutoplay(!playing)} aria-label={playing ? 'Pause motion' : 'Play motion'}
                        title={playing ? 'Pause motion' : 'Play motion'}>{playing ? <Pause /> : <Play />}</button>
                )}
                <button disabled={pending > 0 && !arranging} aria-pressed={arranging} onClick={() => {
                    setFocus(null)
                    setArranging(!arranging)
                }}><Move />{arranging ? 'Done' : 'Arrange'}</button>
            </div>

            {!arranging && <div className={styles.caption}>
                <div className={styles.actions}>
                    <button title="Fit all memories" aria-label="Fit all memories" onClick={overview}><Focus /></button>
                    <button title="Hide controls" aria-label="Hide controls" onClick={() => { stage.current?.focus(); setImmersive(true) }}><Maximize2 /></button>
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
                {selected && <button className={styles.open} aria-label={'Open ' + selected.title} onClick={() => onOpen(selected.id)}>
                    Open <ArrowUpRight />
                </button>}
            </div>}
        </div>
    )
}
