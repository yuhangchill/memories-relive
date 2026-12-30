import { useLayoutEffect, useMemo, useRef } from 'react'
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber'
import * as THREE from 'three'
import type { CloudData, Point, Scan } from '@/lib/garden'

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
        if (exposure > 0.) {
            tint *= exposure * mix(0.48, 1.24, smoothstep(-1.4, 0.85, p.y));
        }
    }
`
const fragmentShader = /* glsl */ `
    varying vec3 tint;
    void main() {
        gl_FragColor = vec4(tint, 1.);
        #include <colorspace_fragment>
    }
`

function Pixels({ data, intensity, exposure, playing, order, mask = false, onFormed }: {
    data: CloudData; intensity: number; exposure: number; playing: boolean; order: number; mask?: boolean
    onFormed?: () => void
}) {
    const points = useRef<THREE.Points>(null)
    const arrival = useRef<number | null>(null)
    const initial = useMemo(() => ({
        time: { value: 0 }, pixelRatio: { value: 1 }, intensity: { value: 1 }, exposure: { value: 0 },
        mask: { value: Number(mask) }, sizePx: { value: 2 }, reveal: { value: 0 },
    }), [mask])
    const center = useMemo(() => new THREE.Vector3(), [])

    useFrame(({ camera, size, gl, invalidate, clock }, dt) => {
        const cloud = points.current!
        const uniforms = (cloud.material as THREE.ShaderMaterial).uniforms
        const elapsed = Math.min(dt, 0.08)
        uniforms.exposure.value = exposure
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

// A soft trace of the scan's own colour just beneath its lower edge.
// No visible ground geometry or light source extends between objects.
function Reflection({ scan, exposure }: { scan: Scan; exposure: number }) {
    const uniforms = useMemo(() => {
        const tint = new THREE.Color(0, 0, 0)
        const sample = new THREE.Color()
        const count = Math.min(256, scan.colors.length / 3)
        for (let i = 0; i < count; i++) tint.add(sample.fromArray(scan.colors, i * 3))
        tint.multiplyScalar(1 / count).convertLinearToSRGB().lerp(new THREE.Color(1, 1, 1), 0.42)
        return { tint: { value: tint }, exposure: { value: exposure } }
    }, [scan, exposure])
    const [w, h] = scan.extent
    return <mesh position={[0, -h - 0.06, 0]} scale={[w * 4 + 2, 1.8, 1]}>
        <planeGeometry />
        <shaderMaterial transparent depthWrite={false} uniforms={uniforms} blending={THREE.AdditiveBlending}
            vertexShader={`
                varying vec2 v;
                void main() {
                    v = 2. * uv - 1.;
                    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
                }
            `}
            fragmentShader={`
                uniform vec3 tint;
                uniform float exposure;
                varying vec2 v;
                void main() {
                    float falloff = exp(-4.5 * dot(v, v));
                    gl_FragColor = vec4(tint, exposure * 0.22 * falloff);
                }
            `} />
    </mesh>
}

interface CloudProps {
    onFormed?: () => void
    scan: Scan
    center: Point
    order: number
    playing: boolean
    exhibition: boolean
    depth: number
    intensity: number
    arranging: boolean
    onSelect: () => void
    onDrag: (delta: Point) => void
}

export function GardenCloud({ scan, center, order, playing, intensity, exhibition, depth,
    arranging, onSelect, onDrag, onFormed }: CloudProps) {
    const group = useRef<THREE.Group>(null)
    const drag = useRef<{ plane: THREE.Plane; offset: THREE.Vector3; pointer: number } | null>(null)
    const invalidate = useThree(s => s.invalidate)
    // Raycast only a representative subset instead of hundreds of thousands of vertices.
    const proxy = useMemo(() => scan.positions.subarray(0, 2400 * 3), [scan])
    const target = useMemo(() => new THREE.Vector3(...center), [center])
    const placed = useRef(false)
    const exposure = exhibition ? THREE.MathUtils.clamp(1 / (1 - depth), 0.32, 1.4) : 0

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

    function select(event: ThreeEvent<MouseEvent>) {
        if (arranging || event.delta > 5) return
        event.stopPropagation()
        onSelect()
    }

    return (
        <group ref={group}>
            {exhibition && <Reflection scan={scan} exposure={exposure} />}
            <Pixels data={scan} order={order} playing={playing} intensity={intensity} exposure={exposure} onFormed={onFormed} />
            {scan.highlight && <Pixels data={scan.highlight} order={order} playing={playing} intensity={intensity} exposure={exposure} mask />}
            {/* Fill gaps in each scan's hit area without making the whole cluster clickable. */}
            {exhibition && <mesh visible={false} onClick={select}>
                <planeGeometry args={[2 * scan.extent[0], 2 * scan.extent[1]]} />
            </mesh>}
            {intensity === 1 && <points visible={false} onPointerDown={start} onPointerMove={move} onPointerUp={finish} onClick={select}>
                <bufferGeometry>
                    <bufferAttribute attach="attributes-position" args={[proxy, 3]} />
                </bufferGeometry>
            </points>}
        </group>
    )
}
