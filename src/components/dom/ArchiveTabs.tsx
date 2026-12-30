'use client'

import { useLayoutEffect, useRef } from 'react'
import { motion, useReducedMotion, useSpring, useTransform } from 'framer-motion'
import { Info, LayoutGrid, Map, Trees } from 'lucide-react'
import { tabContour, tabForKey, views, type ArchiveView } from '@/lib/archive'
import styles from './archive.module.css'

const outlines = { garden: Trees, grid: LayoutGrid, spatial: Map, about: Info }
const labels = { garden: 'Garden', grid: 'Grid', spatial: 'Spatial', about: 'About' }

// Warm only the code on intent. PLY transfers still require a visit.
function preload(view: ArchiveView) {
    if (view === 'garden') void import('@/components/canvas/GardenScene').catch(() => {})
    if (view === 'spatial') void import('mapbox-gl').catch(() => {})
}

interface Props {
    active: ArchiveView
    onChange: (view: ArchiveView) => void
}

export function ArchiveTabs({ active, onChange }: Props) {
    const path = useRef<SVGPathElement>(null)
    const list = useRef<HTMLDivElement>(null)
    const reduced = useReducedMotion()
    const index = views.indexOf(active)
    // Measure the rail only on resize. A stretched viewBox would turn the
    // four circular corners into ellipses on narrow phones.
    useLayoutEffect(() => {
        const rail = list.current!
        const draw = () => {
            const { width, height } = rail.getBoundingClientRect()
            path.current?.setAttribute('d', tabContour(width / views.length, height))
        }
        draw()
        const observer = new ResizeObserver(draw)
        observer.observe(rail)
        return () => observer.disconnect()
    }, [])
    // Move one continuous contour. One unit is one tab, even on resize.
    const position = useSpring(index, { stiffness: 615, damping: 44, mass: 0.82, restDelta: 0.0005 })
    const x = useTransform(position, v => (v * 100) + '%')
    useLayoutEffect(() => {
        if (reduced) position.jump(index)
        else position.set(index)
    }, [index, position, reduced])

    return (
        <nav className={styles.rail} aria-label="Archive">
            <div ref={list} className={styles.tabs} role="tablist" aria-label="Layout modes">
                <motion.div className={styles.current} aria-hidden="true" style={{ x }}>
                    <svg focusable="false">
                        <path ref={path} />
                    </svg>
                </motion.div>
                {views.map(id => {
                    const Icon = outlines[id]
                    return <button key={id} type="button" role="tab" id={'tab-' + id}
                        aria-controls={'panel-' + id} aria-selected={id === active}
                        tabIndex={id === active ? 0 : -1}
                        className={styles.tab}
                        onPointerEnter={() => preload(id)}
                        onFocus={() => preload(id)}
                        onClick={() => onChange(id)}
                        onKeyDown={event => {
                            if (event.altKey || event.ctrlKey || event.metaKey) return
                            const next = tabForKey(id, event.key)
                            if (!next) return
                            event.preventDefault()
                            list.current?.querySelector<HTMLButtonElement>('#tab-' + next)?.focus({ preventScroll: true })
                            onChange(next)
                        }}
                    >
                        <span className={styles.label}>
                            <span className={styles.symbol} aria-hidden="true">
                                <Icon size={16} strokeWidth={1.7} />
                            </span>
                            {labels[id]}
                        </span>
                    </button>
                })}
            </div>
        </nav>
    )
}
