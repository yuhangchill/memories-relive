import { useEffect, useEffectEvent, useMemo, type RefObject } from 'react'
import { useThree } from '@react-three/fiber'
import { Vector3 } from 'three'
import type { Point, Scan } from '@/lib/garden'
import type { CreatorGarden } from '@/lib/garden-creators'

interface Props {
    label: RefObject<HTMLSpanElement | null>
    creators: CreatorGarden[]
    positions: Map<string, Point>
    scales: Map<string, number>
    entries: { id: string; scan: Scan }[]
}

export function CreatorHover({ label, creators, positions, scales, entries }: Props) {
    const camera = useThree(s => s.camera)
    const canvas = useThree(s => s.gl.domElement)
    // Treat the space between points and between scans in a cluster as part
    // of the same target. Individual point hits are too sparse for hover.
    const bounds = useMemo(() => {
        const scans = new Map(entries.map(e => [e.id, e.scan]))
        return creators.flatMap(({ name, ids }) => {
            let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity
            for (const id of ids) {
                const scan = scans.get(id)
                if (!scan) continue
                const [x, y] = positions.get(id)!
                const scale = scales.get(id)!
                left = Math.min(left, x - scan.extent[0] * scale)
                right = Math.max(right, x + scan.extent[0] * scale)
                bottom = Math.min(bottom, y - scan.extent[1] * scale)
                top = Math.max(top, y + scan.extent[1] * scale)
            }
            if (!Number.isFinite(bottom)) return []
            const z = positions.get(ids[0])![2]
            return [{ name, start: new Vector3(left, top, z), end: new Vector3(right, bottom, z) }]
        })
    }, [creators, entries, positions, scales])

    // Only a pointer move can reveal a name. Idle frames and late downloads
    // must not move the credit or toggle its visibility.
    const pick = useEffectEvent((x: number, y: number, width: number, height: number) => {
        const point = new Vector3()
        for (const box of bounds) {
            point.copy(box.start).project(camera)
            if (point.z < -1 || point.z > 1) continue
            const left = (1 + point.x) * width / 2
            const top = (1 - point.y) * height / 2
            point.copy(box.end).project(camera)
            const right = (1 + point.x) * width / 2
            const bottom = (1 - point.y) * height / 2
            if (x >= left - 5 && x <= right + 5 && y >= top - 5 && y <= bottom + 5) return box.name
        }
        return ''
    })

    useEffect(() => {
        const tip = label.current
        if (!tip) return
        const clear = () => { tip.textContent = '' }
        const move = (event: PointerEvent) => {
            if (event.pointerType === 'touch' || event.buttons) return clear()
            const rect = canvas.getBoundingClientRect()
            const x = event.clientX - rect.left, y = event.clientY - rect.top
            const name = pick(x, y, rect.width, rect.height)
            if (tip.textContent !== name) tip.textContent = name
            if (!name) return
            const left = Math.max(4, Math.min(rect.width - tip.offsetWidth - 4, x - tip.offsetWidth / 2))
            tip.style.transform = 'translate(' + Math.round(left) + 'px,' + Math.round(Math.max(2, y - 35)) + 'px)'
        }
        const events = new AbortController()
        const { signal } = events
        canvas.addEventListener('pointermove', move, { signal })
        for (const event of ['pointerleave', 'pointerdown', 'pointercancel', 'wheel']) {
            canvas.addEventListener(event, clear, { signal, passive: true })
        }
        window.addEventListener('blur', clear, { signal })
        window.addEventListener('resize', clear, { signal })
        return () => {
            events.abort()
            clear()
        }
    }, [canvas, label])
    return null
}
