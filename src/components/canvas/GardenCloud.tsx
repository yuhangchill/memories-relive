import { useLayoutEffect, useMemo, useRef, type RefObject } from 'react'
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber'
import * as THREE from 'three'
import type { CloudData, Point, Scan } from '@/lib/garden'
import { depthScale, forwardOf } from '@/lib/garden-creators'

// A scan's color stays attached to its point. Depth testing and unfiltered,
// pixel-aligned squares leave small gaps through which the next layer appears.
const vertexShader = /* glsl */ `
    uniform float time, pixelRatio, intensity, mask, sizePx, reveal, exposure;
    varying vec3 tint;

    void main() {
        float seed = fract(float(gl_VertexID) * 0.618034);
        float ripple = sin(4.0 * position.x + 2.2 * position.y + time * 0.72);
        float fringe = smoothstep(0.8, 2.0, length(position));
        float birth = 0.38 * seed + 0.16 * fringe;
        float formed = smoothstep(birth, birth + 0.46, reveal);
        vec3 p = position;
        p.y += ripple * (0.002 + fringe * 0.013);
        p.y -= 0.038 * (1.0 - smoothstep(0., 1., reveal));
        vec4 view = modelViewMatrix * vec4(p, 1.);
        gl_Position = projectionMatrix * view;
        float nearScale = clamp(4.0 * length(modelViewMatrix[0].xyz) / max(0.1, -view.z), 0.85, 1.8);
        // Stable per-point thresholds keep whole layers from changing pixel
        // size on the same frame. Never use frame-dependent noise here.
        float threshold = 0.20 + 0.60 * fract(float(gl_VertexID) * 0.41421356);
        float minSize = max(1.0, floor(1.85 * 0.85 * pixelRatio + 0.5));
        gl_PointSize = max(minSize, floor(sizePx * nearScale * pixelRatio + threshold));
        // Thin surrounding scans as the camera approaches a memory, so the
        // foreground cannot screen off the object the visitor is looking at.
        if (seed > intensity || formed < 0.001) gl_Position = vec4(2., 2., 2., 1.);
        float glint = pow(max(0., sin(time * 1.35 - p.y * 3.5 + p.x * 2.0)), 6.);
        tint = mix(color, vec3(1.), mask * (0.20 + glint * 0.63));
        tint *= (1.0 - 0.36 * fringe) * intensity * formed * formed;
        tint *= exposure;
    }
`
const fragmentShader = /* glsl */ `
    varying vec3 tint;
    void main() {
        gl_FragColor = vec4(tint, 1.);
        #include <colorspace_fragment>
    }
`

function Pixels({ data, intensity, exposure, playing, order, mask = false, onFormed, departing }: {
    departing: RefObject<boolean>
    data: CloudData; intensity: number; exposure: RefObject<number>; playing: boolean; order: number; mask?: boolean
    onFormed?: () => void
}) {
    const points = useRef<THREE.Points>(null)
    const arrival = useRef<number | null>(null)
    const initial = useMemo(() => ({
        time: { value: 0 }, pixelRatio: { value: 1 }, intensity: { value: 1 }, exposure: { value: 1 },
        mask: { value: Number(mask) }, sizePx: { value: 2 }, reveal: { value: 0 },
    }), [mask])
    const center = useMemo(() => new THREE.Vector3(), [])

    useFrame(({ camera, size, gl, invalidate, clock }, dt) => {
        const cloud = points.current!
        const uniforms = (cloud.material as THREE.ShaderMaterial).uniforms
        const elapsed = Math.min(dt, 0.08)
        uniforms.exposure.value = exposure.current
        if (playing) uniforms.time.value += elapsed
        if (arrival.current === null) {
            // Stagger fast bursts. A late scan can start forming immediately.
            arrival.current = Math.min(0, clock.elapsedTime - Math.min(order * 0.14, 0.75))
            uniforms.intensity.value = intensity
        }
        if (uniforms.reveal.value < 1) {
            arrival.current += Math.min(dt, 0.05)
            uniforms.reveal.value = playing ? THREE.MathUtils.clamp(arrival.current / 0.68, 0, 1) : 1
            if (uniforms.reveal.value === 1) onFormed?.()
        }
        const brightness = departing.current ? 1 : intensity
        const light = THREE.MathUtils.damp(uniforms.intensity.value, brightness, 6, elapsed)
        uniforms.intensity.value = !playing || Math.abs(light - brightness) < 0.002 ? brightness : light
        if (uniforms.intensity.value !== brightness) invalidate()
        cloud.visible = uniforms.intensity.value > 0
        if (!cloud.visible || !cloud.parent?.visible) return

        cloud.getWorldPosition(center)
        const distance = Math.max(0.1, center.distanceTo(camera.position))
        const projected = size.height * camera.projectionMatrix.elements[5] * 1.4 * cloud.matrixWorld.getMaxScaleOnAxis() / distance
        const count = data.positions.length / 3
        // Preview PLYs have already been sampled. Only reduce the draw range
        // when pixels overlap at distance, never resample an entire file here.
        const visible = mask ? count : Math.min(count, Math.ceil(4500 + projected * projected * 0.24))
        cloud.geometry.setDrawRange(0, visible)
        uniforms.pixelRatio.value = gl.getPixelRatio()
        uniforms.sizePx.value = THREE.MathUtils.clamp(projected / Math.sqrt(visible) * 1.13, 1.85, mask ? 2.45 : 4.0)
    })

    return (
        <points ref={points} renderOrder={mask ? 1 : 0}>
            <bufferGeometry>
                <bufferAttribute attach="attributes-position" args={[data.positions, 3]} />
                <bufferAttribute attach="attributes-color" args={[data.colors, 3]} />
            </bufferGeometry>
            <shaderMaterial vertexColors uniforms={initial} vertexShader={vertexShader}
                fragmentShader={fragmentShader} toneMapped={false} depthWrite={!mask} />
        </points>
    )
}

interface CloudProps {
    onFormed?: () => void
    scan: Scan
    center: Point
    progress: RefObject<number>
    order: number
    playing: boolean
    focused: boolean
    exhibition?: string
    scale: number
    observer?: RefObject<number>
    intensity: number
    arranging: boolean
    onSelect: () => void
    onDrag: (delta: Point) => void
}

export function GardenCloud({ scan, center, progress, order, playing, intensity, focused, exhibition, scale, observer,
    arranging, onSelect, onDrag, onFormed }: CloudProps) {
    const group = useRef<THREE.Group>(null)
    const drag = useRef<{ plane: THREE.Plane; offset: THREE.Vector3; pointer: number } | null>(null)
    const invalidate = useThree(s => s.invalidate)
    // Raycast only a representative subset instead of hundreds of thousands of vertices.
    const proxy = useMemo(() => scan.positions.subarray(0, 2400 * 3), [scan])
    const startPosition = useMemo(() => new THREE.Vector3(), [])
    const target = useMemo(() => new THREE.Vector3(...center), [center])
    const startScale = useRef<number | null>(null)
    const lastProgress = useRef(1)
    const wasFocused = useRef(focused)
    const departing = useRef(false)
    const exposure = useRef(1)
    const forward = forwardOf(center)

    // The only changes of position are layout changes (Together, edits and
    // resize). The camera travels through fixed anchors in creator space.
    useLayoutEffect(() => {
        const object = group.current!
        departing.current = playing && wasFocused.current && !focused
        wasFocused.current = focused
        if (startScale.current === null || !playing) {
            object.position.copy(target)
            object.scale.setScalar(scale)
        }
        startPosition.copy(object.position)
        startScale.current = object.scale.x
    }, [playing, target, scale, startPosition, focused])

    useFrame(({ camera }) => {
        const object = group.current!
        const factor = observer && !focused ? depthScale(forward - observer.current) : 1
        exposure.current = exhibition ? THREE.MathUtils.clamp(factor, 0.4, 1.4) : 1
        if (!playing) {
            if (observer) object.scale.setScalar(scale * factor)
            return
        }
        const t = progress.current
        if (t < lastProgress.current) {
            startPosition.copy(object.position)
            startScale.current = object.scale.x
        }
        lastProgress.current = t
        // Keep the departing scan solid while crossing to its neighbour.
        object.position.lerpVectors(startPosition, target, t)
        const size = THREE.MathUtils.lerp(startScale.current!, scale * factor, t)
        const lens = focused ? 1 : departing.current ? 1 - THREE.MathUtils.smoothstep(t, 0.5, 0.72) : 0
        object.scale.setScalar(size * THREE.MathUtils.lerp(1, 1 / Math.min(1, camera.zoom), lens))
        if (t > 0.72) departing.current = false
    }, -0.5)

    function start(event: ThreeEvent<PointerEvent>) {
        event.stopPropagation()
        if (!arranging || !event.isPrimary || event.button !== 0) return
        const origin = group.current!.position
        const normal = event.camera.getWorldDirection(new THREE.Vector3())
        const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, origin)
        const hit = event.ray.intersectPlane(plane, new THREE.Vector3())
        if (!hit) return
        drag.current = { plane, offset: hit.sub(origin), pointer: event.pointerId }
        ;(event.target as Element).setPointerCapture(event.pointerId)
    }

    function move(event: ThreeEvent<PointerEvent>) {
        const state = drag.current
        if (!arranging || state?.pointer !== event.pointerId) return
        const hit = event.ray.intersectPlane(state.plane, new THREE.Vector3())
        if (hit) group.current!.position.copy(hit.sub(state.offset))
        invalidate()
    }

    function finish(event: ThreeEvent<PointerEvent>) {
        if (drag.current?.pointer !== event.pointerId) return
        drag.current = null
        ;(event.target as Element).releasePointerCapture(event.pointerId)
        const delta = group.current!.position.clone().sub(new THREE.Vector3(...center))
        if (delta.lengthSq() > 0) onDrag(delta.toArray())
    }

    function select(event: ThreeEvent<MouseEvent>) {
        if (arranging || event.delta > 5) return
        event.stopPropagation()
        onSelect()
    }

    return (
        <group ref={group}>
            <Pixels departing={departing} data={scan} order={order} playing={playing} intensity={intensity} exposure={exposure} onFormed={onFormed} />
            {scan.highlight && <Pixels departing={departing} data={scan.highlight} order={order} playing={playing} intensity={intensity} exposure={exposure} mask />}
            {/* Fill gaps in each scan's hit area without making the whole cluster clickable. */}
            {exhibition && <mesh visible={false} userData={{ creator: exhibition }} onClick={select}>
                <boxGeometry args={[2 * scan.extent[0], 2 * scan.extent[1], 2 * scan.extent[2]]} />
            </mesh>}
            {!exhibition && intensity === 1 && <points visible={false} onPointerDown={start} onPointerMove={move} onPointerUp={finish} onClick={select}>
                <bufferGeometry>
                    <bufferAttribute attach="attributes-position" args={[proxy, 3]} />
                </bufferGeometry>
            </points>}
        </group>
    )
}
