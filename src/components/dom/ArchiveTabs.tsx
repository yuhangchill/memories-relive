'use client'

import { useId, useLayoutEffect, useRef } from 'react'
import { motion, useReducedMotion, useSpring, useTransform } from 'framer-motion'
import { Info, LayoutGrid, Map, Trees } from 'lucide-react'
import { tabForKey, views, type ArchiveView } from '@/lib/archive'
import styles from './archive.module.css'

// Each small glyph assembles in parts, using the same square cuts as the wordmark.
const glyphs: Record<ArchiveView, string[]> = {
    garden: [
        'M7 6h2v10H7zM5 10h2v2H5zM9 8h2v2H9z',
        'M1 6h4v2h2v2H3V8H1z',
        'M11 4h4v2h-2v2H9V6h2z',
        'M5 0h4v2h2v2H9v2H7V4H5z',
    ],
    grid: [
        'M1 1h6v6H1zM3 3v2h2V3z',
        'M9 1h6v6H9zM11 3v2h2V3z',
        'M1 9h6v6H1zM3 11v2h2v-2z',
        'M9 9h6v6H9zM11 11v2h2v-2z',
    ],
    spatial: [
        'M0 3h2V2h3v2H3v1H2v7h1v-1h2v2H3v1H0z',
        'M5 2h2v1h2v1h2v10H9v-1H7v-1H5zM7 5v5h2V5z',
        'M11 4h2V3h3v10h-2v1h-3v-2h2v-1h1V5h-1v1h-2z',
    ],
    about: [
        'M4 0h8v2H4zM2 2h2v2H2zM0 4h2v8H0zM2 12h2v2H2zM4 14h8v2H4zM12 12h2v2h-2zM14 4h2v8h-2zM12 2h2v2h-2z',
        'M7 7h2v5H7z',
        'M7 4h2v2H7z',
    ],
}

const outlines = { garden: Trees, grid: LayoutGrid, spatial: Map, about: Info }
const labels = { garden: 'Garden', grid: 'Grid', spatial: 'Spatial', about: 'About' }

// Warm only the code on intent. PLY transfers still require a visit.
function preloadGarden() {
    void import('@/components/canvas/GardenScene').catch(() => {})
}

interface Props {
    active: ArchiveView
    onChange: (view: ArchiveView) => void
}

export function ArchiveTabs({ active, onChange }: Props) {
    const uid = useId()
    const list = useRef<HTMLDivElement>(null)
    const reduced = useReducedMotion()
    const index = views.indexOf(active)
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
                    <svg viewBox="-12 0 136 48" preserveAspectRatio="none" focusable="false">
                        <defs>
                            <linearGradient id={uid + '-edge'} x2="0" y2="1">
                                <stop stopColor="var(--tab-edge)" />
                                <stop offset=".12" stopColor="var(--tab-shoulder)" />
                                <stop offset=".68" stopColor="var(--tab-side)" />
                                <stop offset="1" stopColor="#2a2a2a" />
                            </linearGradient>
                            <linearGradient id={uid + '-paper'} x2="0" y2="1">
                                <stop stopColor="var(--tab-top)" />
                                <stop offset=".98" stopColor="#0a0a0a" />
                            </linearGradient>
                        </defs>
                        <path d="M-12 47.5 C-3.5 47.5 .5 43.5 .5 35 V19 C.5 6.7 6.7 .5 19 .5 H93 C105.3 .5 111.5 6.7 111.5 19 V35 C111.5 43.5 115.5 47.5 124 47.5 V51 H-12Z"
                            stroke={'url(#' + uid + '-edge)'} fill={'url(#' + uid + '-paper)'}
                            vectorEffect="non-scaling-stroke" />
                    </svg>
                </motion.div>
                {views.map(id => {
                    const Icon = outlines[id]
                    return <button key={id} type="button" role="tab" id={'tab-' + id}
                        aria-controls={'panel-' + id} aria-selected={id === active}
                        tabIndex={id === active ? 0 : -1}
                        className={styles.tab}
                        onPointerEnter={id === 'garden' ? preloadGarden : undefined}
                        onFocus={id === 'garden' ? preloadGarden : undefined}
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
                                <svg viewBox="0 0 16 16" width="16" height="16"
                                    fill="currentColor" fillRule="evenodd" focusable="false">
                                    {glyphs[id].map(d => <path key={d} d={d} />)}
                                </svg>
                            </span>
                            {labels[id]}
                        </span>
                    </button>
                })}
            </div>
        </nav>
    )
}
