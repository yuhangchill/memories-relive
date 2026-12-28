'use client'

import { useRef, useEffect, type RefObject } from 'react'
import * as THREE from 'three'
import { Canvas, useThree, useLoader } from '@react-three/fiber'
import { OrbitControls } from '@react-three/drei'
import { EffectComposer, Vignette, ChromaticAberration, TiltShift, Bloom } from '@react-three/postprocessing'
import { BlendFunction } from 'postprocessing'
import { Suspense, Component, type ReactNode } from 'react'
import { PLYLoader } from 'three-stdlib'
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib'
import { scanBounds, tilt } from '@/lib/garden'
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
function OrbitTargetSync({ url, controlsRef }: {
    url: string
    controlsRef: RefObject<OrbitControlsImpl | null>
}) {
    const geometry = useLoader(PLYLoader, url)
    const orbitTarget = useStore((s) => s.orbitTarget)
    const aspect = useThree(s => s.size.width / Math.max(1, s.size.height))

    useEffect(() => {
        const controls = controlsRef.current
        if (!controls) return

        if (orbitTarget === 'origin') {
            controls.target.set(0, 0, 0)
        } else {
            const { center, extent } = scanBounds(geometry.getAttribute('position'))
            const axis = new THREE.Vector3(1, 0, 0)
            controls.target.set(...center).applyAxisAngle(axis, -tilt)
            const height = Math.max(extent[0] / Math.max(aspect, 0.1), extent[1])
            const distance = extent[2] + 1.18 * height / Math.tan(THREE.MathUtils.degToRad(25))
            controls.object.position.set(0, 0, Math.max(0.5, distance))
                .applyAxisAngle(axis, -tilt).add(controls.target)
        }
        controls.update()
    }, [geometry, orbitTarget, controlsRef, aspect])

    return null
}

function SceneContent() {
    const activeMemoryId = useStore(s => s.activeMemoryId)
    const memories = useStore(s => s.memories)
    const postFxEnabled = useStore((s) => s.postFxEnabled)
    const floatTargets = useThree(s => s.gl.extensions.has('EXT_color_buffer_float') ||
        s.gl.extensions.has('EXT_color_buffer_half_float'))
    const vignetteEnabled = useStore((s) => s.vignetteEnabled)
    const vignetteIntensity = useStore((s) => s.vignetteIntensity)
    const chromaticEnabled = useStore((s) => s.chromaticEnabled)
    const chromaticIntensity = useStore((s) => s.chromaticIntensity)
    const edgeBlurEnabled = useStore((s) => s.edgeBlurEnabled)
    const edgeBlurIntensity = useStore((s) => s.edgeBlurIntensity)
    const activeMemory = memories.find((m) => m.id === activeMemoryId)
    const controlsRef = useRef<OrbitControlsImpl | null>(null)

    const modelUrl = activeMemory?.model_web_url || activeMemory?.model_url || activeMemory?.model_full_url || activeMemory?.model_garden_url || null
    if (!activeMemory || !modelUrl) return null

    const hlUrl = getHlUrl(modelUrl)
    const hasBackendWebSample = modelUrl === activeMemory.model_web_url || modelUrl === activeMemory.model_garden_url
    const shouldLoadHighlight = Boolean(activeMemory.traces?.length)

    return (
        <>
            <OrbitControls ref={controlsRef} makeDefault enableDamping dampingFactor={0.05} />
            <PointCloud url={modelUrl} opacity={1} disableClientSampling={hasBackendWebSample} />
            <OrbitTargetSync url={modelUrl} controlsRef={controlsRef} />
            {shouldLoadHighlight && (
                <R3FErrorBoundary>
                    <HighlightPointCloud url={hlUrl} />
                </R3FErrorBoundary>
            )}
            {activeMemory.traces?.map((t, i) => (
                <InfoTile
                    key={`${activeMemory.id}-tile-${i}`}
                    id={`${activeMemory.id}-tile-${i}`}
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

export default function Scene() {
    return (
        <Canvas
            flat
            camera={{ position: [0, 0, 15], fov: 50, near: 0.1, far: 1000 }}
            style={{ background: '#0a0a0a' }}
            dpr={[1, 2]}
            gl={{ antialias: true }}
        >
            <color attach="background" args={['#0a0a0a']} />
            <Suspense fallback={null}>
                <R3FErrorBoundary>
                    <SceneContent />
                </R3FErrorBoundary>
            </Suspense>
        </Canvas>
    )
}
