import { useMemo, type RefObject } from 'react'
import { useFrame } from '@react-three/fiber'
import { Vector3 } from 'three'
import type { Point, Scan } from '@/lib/garden'
import type { CreatorGarden } from '@/lib/garden-creators'

// A sparse field of stationary particles gives the black space parallax
// without introducing a horizon or a surface for the scans to sit on.
export function GardenDust() {
    const dust = useMemo(() => {
        let seed = 71
        const positions = new Float32Array(3600 * 3)
        for (let i = 0; i < positions.length; i++) {
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
            positions[i] = 140 * (seed / 4294967296 - 0.5)
        }
        return positions
    }, [])
    return <points>
        <bufferGeometry>
            <bufferAttribute attach="attributes-position" args={[dust, 3]} />
        </bufferGeometry>
        <pointsMaterial color="#444444" size={1} sizeAttenuation={false} depthWrite={false} />
    </points>
}

interface Props {
    labels: RefObject<HTMLDivElement | null>
    creators: CreatorGarden[]
    positions: Map<string, Point>
    entries: { id: string; scan: Scan }[]
}

// Project the edges of each collection after CameraControls has updated.
// The DOM buttons stay the same size as the visitor orbits or zooms.
export function ProjectNames({ labels, creators, positions, entries }: Props) {
    const groups = useMemo(() => {
        const scans = new Map(entries.map(e => [e.id, e.scan]))
        return creators.map(({ ids }) => ids.flatMap(id => {
            const scan = scans.get(id)
            return scan ? [{ center: positions.get(id)!, height: scan.extent[1] }] : []
        }))
    }, [creators, entries, positions])
    const point = useMemo(() => new Vector3(), [])

    useFrame(({ camera, size }) => {
        const layer = labels.current
        if (!layer) return
        const placed: { x: number; y: number; width: number }[] = []
        const widths = Array.from(layer.children, button => (button as HTMLElement).offsetWidth)
        const focal = camera.projectionMatrix.elements[5] * size.height / 2
        groups.forEach((group, i) => {
            const button = layer.children[i] as HTMLButtonElement
            if (!button) return
            let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity
            for (const { center, height } of group) {
                point.fromArray(center).applyMatrix4(camera.matrixWorldInverse)
                if (point.z >= -0.04) continue
                const scale = focal / -point.z
                const x = size.width / 2 + point.x * scale
                left = Math.min(left, x)
                right = Math.max(right, x)
                top = Math.min(top, size.height / 2 - (height + point.y) * scale)
                bottom = Math.max(bottom, size.height / 2 + (height - point.y) * scale)
            }
            const width = widths[i]
            const x = Math.max(width / 2, Math.min(size.width - width / 2, (left + right) / 2))
            const gap = size.width < 640 ? 20 : 26
            const y = [bottom + gap, top - gap].find(y => y > 18 && y < size.height - 18 &&
                !placed.some(p => Math.abs(p.x - x) < (width + p.width) / 2 && Math.abs(p.y - y) < 36))
            const visible = left < size.width && right > 0 && y !== undefined
            button.style.visibility = visible ? 'visible' : 'hidden'
            if (visible) {
                placed.push({ x, y, width })
                // Keep the lettering crisp during the slow camera drift.
                button.style.transform = 'translate3d(' + Math.round(x - width / 2) + 'px,' + Math.round(y) + 'px,0) translateY(-50%)'
            }
        })
    })
    return null
}
