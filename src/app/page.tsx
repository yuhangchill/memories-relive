'use client'

import { Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { AnimatePresence, useReducedMotion } from 'framer-motion'
import dynamic from 'next/dynamic'
import { usePathname, useSearchParams } from 'next/navigation'
import Image from 'next/image'
import { useStore } from '@/store'
import { archiveURL, archiveView, gridBackdrop, views, type ArchiveView } from '@/lib/archive'
import { useArchiveMotion } from '@/components/dom/useArchiveMotion'
import { ArrowUpRight } from 'lucide-react'
import { MemoryDetailPage } from '@/components/dom/MemoryDetailPage'
import { ArchiveTabs } from '@/components/dom/ArchiveTabs'
import { Gallery } from '@/components/dom/Gallery'
import { MapboxMemoryMap } from '@/components/dom/MapboxMemoryMap'
import styles from '@/components/dom/archive.module.css'

const GardenScene = dynamic(() => import('@/components/canvas/GardenScene'), {
  ssr: false,
  loading: () => <div className={styles.loading} role="status">Loading point clouds…</div>,
})

export default function Home() {
  return <Suspense fallback={<main className="h-dvh bg-[#0a0a0a]" />}><Archive /></Suspense>
}

function Archive() {
  const params = useSearchParams()
  const pathname = usePathname()
  const detailId = pathname === '/' ? null : decodeURIComponent(pathname.slice(1))
  const returnFocus = useRef<HTMLElement | null>(null)
  const memories = useStore(s => s.memories)
  const fetchMemories = useStore(s => s.fetchMemories)
  const set = useStore(s => s.set)
  const active = archiveView(params.get(detailId ? 'from' : 'view'))
  const [visited, setVisited] = useState<ArchiveView[]>([active])
  const [origin, setOrigin] = useState(active)
  const [gardenReady, setGardenReady] = useState(false)
  const [spatialReady, setSpatialReady] = useState(false)
  const firstScan = useCallback(() => setGardenReady(true), [])
  const firstMap = useCallback(() => setSpatialReady(true), [])
  const paired = gridBackdrop(origin, active)
  const waiting = paired && active === paired && !(paired === 'garden' ? gardenReady : spatialReady)
  const shown = waiting ? 'grid' : active
  const { deck, project } = useArchiveMotion(shown)
  const [lastMemory, setLastMemory] = useState(params.get('memory'))
  const focus = active === 'garden' ? detailId ?? params.get('memory') : lastMemory
  const reduced = useReducedMotion()
  // Match the server's first frame before applying the browser's motion preference.
  const [entering, setEntering] = useState(() => active === 'garden' && !focus)
  const reveal = useCallback(() => setEntering(false), [])
  const intro = entering && active === 'garden' && !focus

  useEffect(() => {
    if (memories.length === 0) void fetchMemories().then(() => {
      const state = useStore.getState()
      if (!state.memoriesLoading && !state.memories.length) reveal()
    })
  }, [memories.length, fetchMemories, reveal])

  // The entrance plays once per archive visit. Pointer and
  // keyboard input can skip the opening without cancelling the camera move.
  useEffect(() => {
    if (!intro) return
    const timer = window.setTimeout(reveal, reduced ? 0 : 5000)
    window.addEventListener('keydown', reveal, { once: true })
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('keydown', reveal)
    }
  }, [intro, reduced, reveal])

  // A slow scene can show its own loading or fallback UI after the grace period.
  useEffect(() => {
    if (!waiting) return
    const timer = window.setTimeout(paired === 'spatial' ? firstMap : firstScan, 1800)
    return () => window.clearTimeout(timer)
  }, [waiting, paired, firstMap, firstScan])

  useEffect(() => {
    if (focus && active === 'garden') void import('@/components/canvas/Scene').catch(() => {})
  }, [focus, active])

  function changeTab(id: ArchiveView) {
    if (active === id) return
    reveal()
    setOrigin(shown)
    if (active === 'garden') setLastMemory(focus)
    setVisited(prev => prev.includes(id) ? prev : [...prev, id])
    window.history.replaceState(null, '', archiveURL(window.location.href, id, focus))
    set({ viewMode: id })
  }

  // Keep this archive mounted for in-app opens. The same URL still serves
  // the standalone detail page on reload or when shared as a deep link.
  const open = useCallback((id: string) => {
    if (window.location.pathname !== '/') return
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const from = archiveView(new URLSearchParams(window.location.search).get('view'))
    window.history.pushState(null, '', `/${encodeURIComponent(id)}?from=${from}`)
  }, [])
  const close = useCallback(() => {
    if (window.location.pathname !== '/') window.history.back()
  }, [])

  function finishExit() {
    if (window.location.pathname !== '/') return
    set({ viewMode: active, activeMemoryId: null, activeTileId: null })
    const target = returnFocus.current
    const fallback = document.getElementById('tab-' + active)
    const button = target?.isConnected && target !== document.body ? target : fallback
    button?.focus({ preventScroll: true })
  }

  return (
    <>
      <main inert={!!detailId} data-intro={intro} onPointerDownCapture={intro ? reveal : undefined}
        onWheelCapture={intro ? reveal : undefined}
        className="h-dvh w-full bg-[#0a0a0a] text-white flex flex-col overflow-hidden">
        <header className={styles.header} inert={intro}>
          <div className={styles.masthead}>
            <h1>memories relived</h1>
          </div>
          <ArchiveTabs active={active} onChange={changeTab} />
        </header>

        <div ref={deck} className={styles.deck} data-pair={paired} data-start={visited.length === 1 && active === 'grid'}>
          {/* Give the first scan a head start on thumbnail requests. Inactive
              views keep their camera and scroll position without intercepting input. */}
          {views.map((id, i) => {
            const current = active === id
            const mounted = current || visited.includes(id) || (id === 'grid' && (!intro || gardenReady))
            return (
              <section key={id} role="tabpanel" id={'panel-' + id} aria-labelledby={'tab-' + id}
                aria-hidden={!current} inert={!current} aria-busy={current && waiting} tabIndex={current ? 0 : -1}
                className={styles.panel} data-backdrop={paired === id}
                data-side={shown === id ? 'current' : i < views.indexOf(shown) ? 'left' : 'right'}>
                {mounted && id === 'grid' && <Gallery active={current} onOpen={open} />}
                {mounted && id === 'garden' && (
                  <GardenScene active={current && !detailId} focus={focus} onReady={firstScan} projection={project}
                    initialGrouped={params.get('layout') === 'creators'}
                    onComposed={intro ? reveal : undefined}
                    onFocus={(memory, grouped) => {
                      const url = archiveURL(window.location.href, 'garden', memory)
                      if (grouped) url.searchParams.set('layout', 'creators')
                      else if (grouped === false) url.searchParams.delete('layout')
                      window.history.replaceState(null, '', url)
                    }}
                    onOpen={open}
                  />
                )}
                {mounted && id === 'spatial' && (
                  <MapboxMemoryMap memories={memories} variant="spatial" activeMemoryId={null}
                    active={current && !detailId} onReady={firstMap} className="h-full w-full" onSelectMemory={open} />
                )}
                {mounted && id === 'about' && <About />}
              </section>
            )
          })}
          {waiting && <div className={styles.waiting} role="status">
            {paired === 'spatial' ? 'Loading map…' : 'Loading point clouds…'}
          </div>}
        </div>
      </main>
      <AnimatePresence onExitComplete={finishExit}>
        {detailId && <MemoryDetailPage key={detailId} memoryId={detailId} onClose={close} />}
      </AnimatePresence>
    </>
  )
}

function About() {
  return (
    <div className={styles.about}>
      <article>
        <Image src="/about/hurry-pigeon.webp" unoptimized width={1440} height={1368}
          alt="An angled point cloud of glowing pigeon tracks and names etched into a sidewalk" />
        <div>
          <h2>A pigeon crossed wet concrete. The footprints stayed.</h2>
          <p>Memories Relived collects the marks we leave on the things around us.
            A name cut into a sidewalk, a patch of leather worn through by a cat’s claws.
            Each scan holds a small part of a much longer story.</p>
          <p>In the garden, bring these fragments together. Move around them, follow the
            glints on their surfaces and open a memory to read about its traces.</p>
          <footer className={styles.credits}>
            <div>Memories Relived <span>by</span> <a href="https://yuhangqiu.net/" target="_blank"
              rel="noopener noreferrer">Yuhang Qiu<ArrowUpRight aria-hidden="true" /></a></div>
            <div>MS Computational Design Practices · Columbia GSAPP · 2026</div>
            <div>Advisor · Chris Woebken</div>
            <a href="https://gsapp-cdp.github.io/archive/projects/2026/memories-relived/" target="_blank"
              rel="noopener noreferrer">GSAPP Project Archive<ArrowUpRight aria-hidden="true" /></a>
          </footer>
        </div>
      </article>
    </div>
  )
}
