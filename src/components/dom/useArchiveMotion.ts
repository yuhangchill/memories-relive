'use client'

import { useLayoutEffect, useRef } from 'react'
import { useReducedMotion } from 'framer-motion'
import { connectsScans, tileOffset, type ArchiveView, type ScanProjection } from '@/lib/archive'

// Read geometry once per crossing. No render loop, canvas snapshot or
// duplicate thumbnails. The browser composites the visible cards.
export function useArchiveMotion(shown: ArchiveView) {
    const deck = useRef<HTMLDivElement>(null)
    const project = useRef<ScanProjection | null>(null)
    const last = useRef(shown)
    const flight = useRef<Animation[]>([])
    const reduced = useReducedMotion()

    useLayoutEffect(() => {
        const from = last.current
        last.current = shown
        const root = deck.current
        if (!root || reduced || !connectsScans(from, shown) || !root.animate) {
            flight.current.forEach(a => a.cancel())
            flight.current = []
            return
        }
        if (flight.current.some(a => a.playState === 'running')) {
            // Turn around from the current pose when the visitor changes their mind.
            flight.current.forEach(a => a.reverse())
            return
        }
        const grid = root.querySelector('[data-grid-scroll]')
        if (!grid) return
        const viewport = grid.getBoundingClientRect()
        const stage = root.querySelector('#panel-garden canvas')?.getBoundingClientRect()
        const visible = []
        for (const tile of grid.querySelectorAll<HTMLElement>('[data-memory-id]')) {
            const box = tile.getBoundingClientRect()
            if (box.top >= viewport.bottom) break
            if (box.bottom <= viewport.top || !box.width) continue
            const point = project.current?.(tile.dataset.memoryId!)
            const { x, y, scale } = point && stage ? tileOffset(
                stage.left + point.x * stage.width - box.left - box.width / 2,
                stage.top + point.y * stage.height - box.top - box.height / 2,
                box.width
            ) : { x: 0, y: 14, scale: 0.965 }
            visible.push({ tile, pose: `translate3d(${x}px,${y}px,0) scale(${scale})` })
        }
        const land = shown === 'grid'
        flight.current = visible.map(({ tile, pose }) =>
            tile.animate({ transform: land ? [pose, 'none'] : ['none', pose] }, {
                duration: 480,
                easing: land ? 'cubic-bezier(.19,.8,.21,1)' : 'cubic-bezier(.3,.04,.23,1)',
            }))
    }, [shown, reduced])

    return { deck, project }
}
