import { useMemo, type RefObject } from 'react'
import { useFrame } from '@react-three/fiber'
import { Vector3 } from 'three'
import type { Point, Scan } from '@/lib/garden'
import type { CreatorGarden } from '@/lib/garden-creators'

interface Props {
    labels: RefObject<HTMLDivElement | null>
    creators: CreatorGarden[]
    positions: Map<string, Point>
    entries: { id: string; scan: Scan }[]
}

// A quiet credit below each group. Keep it on the same side of the scans
// while panning and omit it where there isn't room for the text.
export function ProjectNames({ labels, creators, positions, entries }: Props) {
    const bounds = useMemo(() => {
        const scans = new Map(entries.map(e => [e.id, e.scan]))
        return creators.map(({ ids }) => {
            let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity
            for (const id of ids) {
                const scan = scans.get(id)
                if (!scan) continue
                const [x, y] = positions.get(id)!
                left = Math.min(left, x - scan.extent[0])
                right = Math.max(right, x + scan.extent[0])
                bottom = Math.min(bottom, y - scan.extent[1])
                top = Math.max(top, y + scan.extent[1])
            }
            if (!Number.isFinite(bottom)) return null
            const z = positions.get(ids[0])![2]
            // Some scattered points extend beyond the trimmed scan bounds.
            return {
                start: new Vector3(left - 0.16, top + 0.4, z),
                end: new Vector3(right + 0.16, bottom - 0.22, z),
            }
        })
    }, [creators, entries, positions])
    const point = useMemo(() => new Vector3(), [])

    useFrame(({ camera, size }) => {
        const layer = labels.current
        if (!layer) return
        const occupied = bounds.map(box => {
            if (!box) return null
            point.copy(box.start).project(camera)
            const left = (1 + point.x) * size.width / 2
            const top = (1 - point.y) * size.height / 2
            point.copy(box.end).project(camera)
            return { left, top, right: (1 + point.x) * size.width / 2, bottom: (1 - point.y) * size.height / 2 }
        })
        const widths = Array.from(layer.children, el => (el as HTMLElement).offsetWidth)
        bounds.forEach((_, i) => {
            const label = layer.children[i] as HTMLElement
            const box = occupied[i]
            if (!label || !box) return
            const left = Math.round((box.left + box.right - widths[i]) / 2)
            const top = Math.round(box.bottom) + 6
            const right = left + widths[i], bottom = top + 14
            const visible = left > 0 && right < size.width && top > 0 && bottom < size.height &&
                !occupied.some(b => b && left < b.right + 6 && right > b.left - 6 && top < b.bottom + 4 && bottom > b.top - 4)
            label.style.visibility = visible ? 'visible' : 'hidden'
            if (visible) {
                occupied.push({ left, top, right, bottom })
                label.style.transform = 'translate(' + left + 'px,' + top + 'px)'
            }
        })
    })
    return null
}
