import { useEffect, useEffectEvent, type RefObject } from 'react'
import { useThree } from '@react-three/fiber'
import { Mesh, Raycaster, Vector2 } from 'three'

interface Props {
    label: RefObject<HTMLSpanElement | null>
    onWalk: (dx: number, dy: number) => void
}

// A one-pointer drag walks the plane. A second contact hands the gesture
// to CameraControls for pinching without moving the observation point.
export function CreatorSpace({ label, onWalk }: Props) {
    const camera = useThree(s => s.camera)
    const canvas = useThree(s => s.gl.domElement)
    const scene = useThree(s => s.scene)
    const walk = useEffectEvent(onWalk)

    useEffect(() => {
        const events = new AbortController()
        const { signal } = events
        const pointers = new Set<number>()
        let drag: { id: number; x: number; y: number } | undefined
        const tip = label.current
        const clear = () => { if (tip) tip.textContent = '' }
        const cancel = () => {
            clear()
            pointers.clear()
            drag = undefined
        }
        const down = (event: PointerEvent) => {
            if (event.button !== 0) return
            clear()
            pointers.add(event.pointerId)
            canvas.setPointerCapture(event.pointerId)
            drag = pointers.size === 1 ? { id: event.pointerId, x: event.clientX, y: event.clientY } : undefined
        }
        const up = (event: PointerEvent) => {
            pointers.delete(event.pointerId)
            if (drag?.id === event.pointerId) drag = undefined
        }
        // Raycast the actual click volumes after the perspective and size
        // changes. Never refresh a credit from an idle animation frame.
        const raycaster = new Raycaster()
        const pointer = new Vector2()
        const move = (event: PointerEvent) => {
            if (drag?.id === event.pointerId) {
                walk(event.clientX - drag.x, event.clientY - drag.y)
                drag.x = event.clientX
                drag.y = event.clientY
                return
            }
            if (!tip || event.pointerType === 'touch' || event.buttons) return clear()
            const rect = canvas.getBoundingClientRect()
            const x = event.clientX - rect.left, y = event.clientY - rect.top
            raycaster.setFromCamera(pointer.set(2 * x / rect.width - 1, 1 - 2 * y / rect.height), camera)
            const hits: Mesh[] = []
            scene.traverse(object => {
                if (object instanceof Mesh && object.userData.creator) hits.push(object)
            })
            const name = raycaster.intersectObjects(hits, false)[0]?.object.userData.creator ?? ''
            if (tip.textContent !== name) tip.textContent = name
            if (!name) return
            const left = Math.max(4, Math.min(rect.width - tip.offsetWidth - 4, x - tip.offsetWidth / 2))
            tip.style.transform = 'translate(' + Math.round(left) + 'px,' + Math.round(Math.max(2, y - 35)) + 'px)'
        }
        canvas.addEventListener('pointerdown', down, { signal })
        canvas.addEventListener('pointermove', move, { signal })
        canvas.addEventListener('pointerup', up, { signal })
        canvas.addEventListener('pointercancel', up, { signal })
        canvas.addEventListener('lostpointercapture', up, { signal })
        canvas.addEventListener('pointerleave', clear, { signal })
        canvas.addEventListener('wheel', clear, { signal, passive: true })
        window.addEventListener('blur', cancel, { signal })
        window.addEventListener('resize', cancel, { signal })
        return () => {
            events.abort()
            cancel()
        }
    }, [canvas, camera, label, scene])
    return null
}
