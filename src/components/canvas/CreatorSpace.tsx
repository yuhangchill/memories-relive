import { useEffect, useEffectEvent, useMemo, type RefObject } from 'react'
import { useThree } from '@react-three/fiber'
import { Box3, Raycaster, Vector2, Vector3 } from 'three'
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
    // Use the same 3D volumes as the clickable scans. Even at the back of
    // the garden, an overlapping nearer object should get the credit.
    const bounds = useMemo(() => {
        const scans = new Map(entries.map(e => [e.id, e.scan]))
        return creators.flatMap(({ name, ids }) => ids.flatMap(id => {
            const scan = scans.get(id)
            if (!scan) return []
            const center = new Vector3(...positions.get(id)!)
            const size = new Vector3(...scan.extent).multiplyScalar(2 * scales.get(id)!)
            return [{ name, box: new Box3().setFromCenterAndSize(center, size) }]
        }))
    }, [creators, entries, positions, scales])

    // Recalculate only on pointer movement, so the name never follows an
    // idle camera or flickers between sparse points of the same scan.
    const pick = useEffectEvent((x: number, y: number, width: number, height: number) => {
        const raycaster = new Raycaster()
        raycaster.setFromCamera(new Vector2(2 * x / width - 1, 1 - 2 * y / height), camera)
        const hit = new Vector3()
        let distance = Infinity, name = ''
        for (const item of bounds) {
            if (!raycaster.ray.intersectBox(item.box, hit)) continue
            const depth = hit.distanceToSquared(camera.position)
            if (depth >= distance) continue
            name = item.name
            distance = depth
        }
        return name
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
