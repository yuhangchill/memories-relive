import { useLayoutEffect, useMemo, useRef } from 'react'
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber'
import * as THREE from 'three'
import type { CloudData, Point, Scan } from '@/lib/garden'

// A scan's color stays attached to its point. Depth testing and unfiltered,
// pixel-aligned squares leave small gaps through which the next layer appears.
const vertexShader = /* glsl */ `
    uniform float time, pixelRatio, intensity, mask, sizePx, reveal;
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
        float nearScale = clamp(4.0 / max(0.1, -view.z), 0.85, 1.8);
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
    }
`
const fragmentShader = /* glsl */ `
    varying vec3 tint;
    void main() {
        gl_FragColor = vec4(tint, 1.);
        #include <colorspace_fragment>
    }
`

function Pixels({ data, intensity, playing, order, mask = false, onFormed }: {
    data: CloudData; intensity: number; playing: boolean; order: number; mask?: boolean
    onFormed?: () => void
}) {
    const points = useRef<THREE.Points>(null)
    const arrival = useRef<number | null>(null)
    const initial = useMemo(() => ({
        time: { value: 0 }, pixelRatio: { value: 1 }, intensity: { value: 1 },
        mask: { value: Number(mask) }, sizePx: { value: 2 }, reveal: { value: 0 },
    }), [mask])
    const center = useMemo(() => new THREE.Vector3(), [])

    useFrame(({ camera, size, gl, invalidate, clock }, dt) => {
        const cloud = points.current!
        const uniforms = (cloud.material as THREE.ShaderMaterial).uniforms
        const elapsed = Math.min(dt, 0.08)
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
        const light = THREE.MathUtils.damp(uniforms.intensity.value, intensity, 6, elapsed)
        uniforms.intensity.value = !playing || Math.abs(light - intensity) < 0.002 ? intensity : light
        if (uniforms.intensity.value !== intensity) invalidate()
        cloud.visible = uniforms.intensity.value > 0
        if (!cloud.visible) return

        cloud.getWorldPosition(center)
        const distance = Math.max(0.1, center.distanceTo(camera.position))
        const projected = size.height * camera.projectionMatrix.elements[5] * 1.4 / distance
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
    order: number
    playing: boolean
    intensity: number
    arranging: boolean
    onSelect: () => void
    onDrag: (delta: Point) => void
}

export function GardenCloud({ scan, center, order, playing, intensity, arranging, onSelect, onDrag, onFormed }: CloudProps) {
    const group = useRef<THREE.Group>(null)
    const drag = useRef<{ plane: THREE.Plane; offset: THREE.Vector3; pointer: number } | null>(null)
    const invalidate = useThree(s => s.invalidate)
    // Raycast only a representative subset instead of hundreds of thousands of vertices.
    const proxy = useMemo(() => scan.positions.subarray(0, 2400 * 3), [scan])
    const target = useMemo(() => new THREE.Vector3(...center), [center])
    const placed = useRef(false)

    // Keep the same points mounted as the two arrangements move apart. During
    // manual placement the pointer owns the group until the drag ends.
    useLayoutEffect(() => {
        if (!placed.current || !playing) group.current!.position.copy(target)
        placed.current = true
    }, [playing, target])
    useFrame((_, dt) => {
        if (!playing) return
        const position = group.current!.position
        if (position.equals(target)) return
        position.lerp(target, 1 - Math.exp(-6 * dt))
        if (position.distanceToSquared(target) < 0.000001) position.copy(target)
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

    return (
        <group ref={group}>
            <Pixels data={scan} order={order} playing={playing} intensity={intensity} onFormed={onFormed} />
            {scan.highlight && <Pixels data={scan.highlight} order={order} playing={playing} intensity={intensity} mask />}
            {intensity === 1 && <points visible={false} onPointerDown={start} onPointerMove={move} onPointerUp={finish}
                onClick={event => {
                    if (arranging || event.delta > 5) return
                    event.stopPropagation()
                    onSelect()
                }}>
                <bufferGeometry>
                    <bufferAttribute attach="attributes-position" args={[proxy, 3]} />
                </bufferGeometry>
            </points>}
        </group>
    )
}
