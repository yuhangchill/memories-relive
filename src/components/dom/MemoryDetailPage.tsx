'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import { motion, useIsPresent, useReducedMotion } from 'framer-motion'
import { useStore } from '@/store'
import { UI } from './UI'
import { DebugPanel } from './DebugPanel'
import { DetailPanel } from './DetailPanel'
import { ArchiveButton } from './ArchiveButton'
import { MemoryImage } from './MemoryImage'
import styles from './archive.module.css'

const Scene = dynamic(() => import('@/components/canvas/Scene'), { ssr: false })

type Props = { memoryId: string; onClose?: () => void }

export function MemoryDetailPage({ memoryId, onClose }: Props) {
    const memory = useStore(s => s.memories.find(m => m.id === memoryId))
    const current = useStore(s => s.activeMemoryId === memoryId)
    const hasMemories = useStore(s => s.memories.length > 0)
    const loading = useStore(s => s.memoriesLoading)
    const failed = useStore(s => s.memoriesError)
    const fetchMemories = useStore(s => s.fetchMemories)
    const set = useStore(s => s.set)
    const reduced = useReducedMotion()
    const present = useIsPresent()
    const viewer = useRef<HTMLElement>(null)
    const [phase, setPhase] = useState<'loading' | 'drawn' | 'photo'>('loading')
    const [settled, setSettled] = useState(false)
    const [checked, setChecked] = useState(hasMemories)
    const drawn = useCallback(() => setPhase('drawn'), [])
    const fallback = useCallback(() => setPhase('photo'), [])
    const missing = !memory && checked && !loading
    const ready = missing || phase !== 'loading'

    useLayoutEffect(() => {
        set({ viewMode: 'detail', activeMemoryId: memoryId, activeTileId: null })
    }, [memoryId, set])

    useEffect(() => {
        if (!hasMemories) void fetchMemories().finally(() => setChecked(true))
    }, [hasMemories, fetchMemories])

    useEffect(() => {
        if (!onClose || !present) return
        if (ready) viewer.current?.focus({ preventScroll: true })
        function close(event: KeyboardEvent) {
            if (event.key !== 'Escape' || event.defaultPrevented || event.target instanceof HTMLInputElement) return
            onClose?.()
        }
        document.addEventListener('keydown', close)
        return () => document.removeEventListener('keydown', close)
    }, [onClose, ready, present])

    // Leave the last rendered archive frame visible until the worker, camera
    // and GPU have produced a usable replacement. Maps start after the fade.
    return (
        <>
            <motion.main ref={viewer} tabIndex={-1} inert={!ready || !present} className={styles.viewer}
                aria-label={memory?.title ?? 'Memory'}
                initial={{ opacity: 0 }} animate={{ opacity: ready ? 1 : 0 }}
                exit={{ opacity: 0, transition: { duration: reduced ? 0 : 0.3, ease: [0.3, 0, 0.25, 1] } }}
                transition={{ duration: reduced ? 0 : 0.44, ease: [0.26, 0.04, 0.22, 1] }}
                onAnimationComplete={() => { if (ready && present) setSettled(true) }}>
                {memory && current && phase !== 'photo' && (
                    <div className={styles.detailScene} data-drawn={ready && present}>
                        <Scene onReady={drawn} onError={fallback}
                            paused={!present || (ready && (!settled || !!reduced))} />
                    </div>
                )}
                {memory && phase === 'photo' && (
                    <div className={styles.photoFallback}>
                        <MemoryImage variant="detail" src={memory.thumbnail_url} alt={memory.title} />
                        <p role="status">3D scan unavailable</p>
                    </div>
                )}
                {missing && (
                    <div className={styles.photoFallback} role="status">
                        {failed ? 'Could not load this memory' : 'Memory not found'}
                    </div>
                )}
                {ready && <>
                    <UI onClose={onClose} />
                    {phase === 'drawn' && <DebugPanel />}
                    <DetailPanel settled={settled} />
                </>}
            </motion.main>
            {!ready && present && (
                <div className={styles.opening} role="status">
                    Opening memory…
                    {onClose && <ArchiveButton onClick={onClose}>Cancel</ArchiveButton>}
                </div>
            )}
        </>
    )
}
