'use client'

import { Component, Suspense, useRef, useState, useEffect, useLayoutEffect, type ReactNode, type RefObject } from 'react'
import * as THREE from 'three'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { OrbitControls } from '@react-three/drei'
import { EffectComposer, Vignette, ChromaticAberration, TiltShift, Bloom } from '@react-three/postprocessing'
import { BlendFunction } from 'postprocessing'
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib'
import { tilt } from '@/lib/garden'
import type { DetailScan } from '@/lib/detail-scan'
import type { MemoryWithTraces } from '@/db'
import { useDetailScan } from './useDetailScan'
import { useStore } from '@/store'
import { PointCloud } from './PointCloud'
import { HighlightPointCloud } from './HighlightPointCloud'
import { CoordPicker } from './CoordPicker'
import { InfoTile } from './InfoTile'
import { FpsMonitor } from './FpsMonitor'

/** Swallows render errors from children (e.g. missing PLY files) */
class R3FErrorBoundary extends Component<
    { children: ReactNode; fallback?: ReactNode },
    { hasError: boolean }
> {
    state = { hasError: false }
    static getDerivedStateFromError() {
        return { hasError: true }
    }
    componentDidCatch(err: Error) {
        console.warn('Scene error caught:', err.message)
    }
    render() {
        if (this.state.hasError) return this.props.fallback ?? null
        return this.props.children
    }
}

function getHlUrl(baseUrl: string): string {
    const parts = baseUrl.split('/')
    const filename = parts.pop()!
    return [...parts, `hl-${filename}`].join('/')
}

/** Frame each scan without moving its trace anchors. */
function OrbitTargetSync({ bounds, controlsRef }: {
    bounds: DetailScan['bounds']
    controlsRef: RefObject<OrbitControlsImpl | null>
}) {
    const orbitTarget = useStore((s) => s.orbitTarget)
    const aspect = useThree(s => s.size.width / Math.max(1, s.size.height))

    useLayoutEffect(() => {
        const controls = controlsRef.current
        if (!controls) return

        if (orbitTarget === 'origin') {
            controls.target.set(0, 0, 0)
        } else {
            const { center, extent } = bounds
            const axis = new THREE.Vector3(1, 0, 0)
            controls.target.set(...center).applyAxisAngle(axis, -tilt)
            const height = Math.max(extent[0] / Math.max(aspect, 0.1), extent[1])
            const distance = extent[2] + 1.18 * height / Math.tan(THREE.MathUtils.degToRad(25))
            controls.object.position.set(0, 0, Math.max(0.5, distance))
                .applyAxisAngle(axis, -tilt).add(controls.target)
        }
        controls.update()
    }, [bounds, orbitTarget, controlsRef, aspect])

    return null
}

type SceneProps = { paused?: boolean; onReady?: () => void; onError?: () => void }
type ModelProps = SceneProps & { memory: MemoryWithTraces; url: string; mask?: string }

function SceneContent({ memory, url, scan, highlight, onReady, paused }: ModelProps & {
    scan: DetailScan
    highlight?: DetailScan | null
}) {
    // The compositor can crossfade a single framed draw. Avoid running the
    // full post-processing chain underneath it until the viewer settles.
    const invalidate = useThree(s => s.invalidate)
    useEffect(() => { if (!paused) invalidate() }, [paused, invalidate])
    useFrame(() => { if (!paused) invalidate() })
    const postFxEnabled = useStore((s) => s.postFxEnabled)
    const floatTargets = useThree(s => s.gl.extensions.has('EXT_color_buffer_float') ||
        s.gl.extensions.has('EXT_color_buffer_half_float'))
    const vignetteEnabled = useStore((s) => s.vignetteEnabled)
    const vignetteIntensity = useStore((s) => s.vignetteIntensity)
    const chromaticEnabled = useStore((s) => s.chromaticEnabled)
    const chromaticIntensity = useStore((s) => s.chromaticIntensity)
    const edgeBlurEnabled = useStore((s) => s.edgeBlurEnabled)
    const edgeBlurIntensity = useStore((s) => s.edgeBlurIntensity)
    const controlsRef = useRef<OrbitControlsImpl | null>(null)
    const hasBackendWebSample = url === memory.model_web_url || url === memory.model_garden_url

    return (
        <>
            <OrbitControls ref={controlsRef} makeDefault enableDamping dampingFactor={0.05} />
            <PointCloud scan={scan} onReady={onReady} disableClientSampling={hasBackendWebSample} />
            <OrbitTargetSync bounds={scan.bounds} controlsRef={controlsRef} />
            {highlight && (
                <R3FErrorBoundary>
                    <HighlightPointCloud scan={highlight} />
                </R3FErrorBoundary>
            )}
            {memory.traces?.map((t, i) => (
                <InfoTile
                    key={`${memory.id}-tile-${i}`}
                    id={`${memory.id}-tile-${i}`}
                    position={t.position}
                    label={t.label}
                    description={t.description}
                    forceDir={t.expand_dir as 'up' | 'down' | undefined}
                />
            ))}
            {/* Multisampled half-float targets can fail even with WebGL2. */}
            {postFxEnabled && floatTargets && (
                <EffectComposer multisampling={0}>
                    {/* Bloom only catches near-fully-saturated pixels (the */}
                    {/* highlight shader clips to ~1.0 by design); base */}
                    {/* model stays <= 1.0 after color management, so it's untouched. */}
                    <Bloom
                        intensity={0.6}
                        luminanceThreshold={1.05}
                        luminanceSmoothing={0.05}
                        mipmapBlur
                    />
                    <Vignette
                        offset={0.3}
                        darkness={vignetteEnabled ? vignetteIntensity : 0}
                        blendFunction={BlendFunction.NORMAL}
                    />
                    <ChromaticAberration
                        offset={new THREE.Vector2(
                            chromaticEnabled ? chromaticIntensity : 0,
                            chromaticEnabled ? chromaticIntensity : 0
                        )}
                        radialModulation
                        modulationOffset={0.2}
                    />
                    <TiltShift
                        blur={edgeBlurEnabled ? edgeBlurIntensity : 0}
                        focusArea={0.5}
                        feather={0.3}
                    />
                </EffectComposer>
            )}
            <CoordPicker />
            <FpsMonitor />
        </>
    )
}

function ScanFailure({ onError }: SceneProps) {
    useEffect(() => { onError?.() }, [onError])
    return onError ? null : <p role="status">This scan is unavailable.</p>
}

function Model(props: ModelProps) {
    const scan = useDetailScan(props.url)
    const highlight = useDetailScan(props.mask)
    const canvas = useRef<HTMLCanvasElement>(null)
    const [failed, setFailed] = useState(false)

    // A mobile GPU can reject another context while the archive is mounted.
    // Renderer creation is asynchronous, outside the React error boundary.
    useLayoutEffect(() => {
        const el = canvas.current
        if (!el) return
        const lose = () => setFailed(true)
        el.addEventListener('webglcontextcreationerror', lose)
        el.addEventListener('webglcontextlost', lose)
        return () => {
            el.removeEventListener('webglcontextcreationerror', lose)
            el.removeEventListener('webglcontextlost', lose)
        }
    }, [])

    if (scan === null || failed) return <ScanFailure onError={props.onError} />

    return (
        <Canvas
            ref={canvas}
            flat
            frameloop="demand"
            camera={{ position: [0, 0, 15], fov: 50, near: 0.1, far: 1000 }}
            style={{ background: '#0a0a0a' }}
            dpr={[1, 2]}
            gl={{ antialias: true }}
        >
            <color attach="background" args={['#0a0a0a']} />
            <Suspense fallback={null}>
                {scan && <SceneContent {...props} scan={scan} highlight={highlight} />}
            </Suspense>
        </Canvas>
    )
}

export default function Scene(props: SceneProps) {
    const memory = useStore(s => s.memories.find(m => m.id === s.activeMemoryId))
    if (!memory) return null
    const url = memory.model_web_url || memory.model_url || memory.model_full_url || memory.model_garden_url
    if (!url) return <ScanFailure onError={props.onError} />
    const mask = memory.traces?.length ? getHlUrl(url) : undefined

    return (
        <R3FErrorBoundary key={memory.id + ':' + url + ':' + mask} fallback={<ScanFailure onError={props.onError} />}>
            <Model {...props} url={url} memory={memory} mask={mask} />
        </R3FErrorBoundary>
    )
}
