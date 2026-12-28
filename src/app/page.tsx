'use client'

import { Suspense, useCallback, useEffect, useState } from 'react'
import dynamic from 'next/dynamic'
import { useRouter, useSearchParams } from 'next/navigation'
import Image from 'next/image'
import { useStore } from '@/store'
import { archiveURL, archiveView, connectsScans, views, type ArchiveView } from '@/lib/archive'
import { useArchiveMotion } from '@/components/dom/useArchiveMotion'
import { ArrowUpRight } from 'lucide-react'
import { AccentControl } from '@/components/dom/AccentControl'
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
  const router = useRouter()
  const memories = useStore(s => s.memories)
  const fetchMemories = useStore(s => s.fetchMemories)
  const set = useStore(s => s.set)
  const active = archiveView(params.get('view'))
  const [visited, setVisited] = useState<ArchiveView[]>([active])
  const [origin, setOrigin] = useState(active)
  const [gardenReady, setGardenReady] = useState(false)
  const ready = useCallback(() => setGardenReady(true), [])
  const paired = connectsScans(origin, active)
  const waiting = paired && active === 'garden' && !gardenReady
  const shown = waiting ? 'grid' : active
  const { deck, project } = useArchiveMotion(shown)
  const [lastMemory, setLastMemory] = useState(params.get('memory'))
  const focus = active === 'garden' ? params.get('memory') : lastMemory

  useEffect(() => {
    if (memories.length === 0) fetchMemories()
  }, [memories.length, fetchMemories])

  // Keep the grid up until the first points have formed. On a slow connection
  // or a device without WebGL, let Garden display its own loading/error UI.
  useEffect(() => {
    if (!waiting) return
    const timer = window.setTimeout(ready, 1800)
    return () => window.clearTimeout(timer)
  }, [waiting, ready])

  function changeTab(id: ArchiveView) {
    if (active === id) return
    setOrigin(active)
    if (active === 'garden') setLastMemory(focus)
    setVisited(prev => prev.includes(id) ? prev : [...prev, id])
    window.history.replaceState(null, '', archiveURL(window.location.href, id, focus))
    set({ viewMode: id })
  }

  const selectOnMap = useCallback((id: string) => {
    set({ activeMemoryId: id, viewMode: 'detail' })
    router.push(`/${encodeURIComponent(id)}`)
  }, [router, set])

  return (
    <main className="h-dvh w-full bg-[#0a0a0a] text-white flex flex-col overflow-hidden">
      <header className={styles.header}>
        <div className={styles.masthead}>
          <h1>memories relived</h1>
          <AccentControl />
        </div>
        <ArchiveTabs active={active} onChange={changeTab} />
      </header>

      <div ref={deck} className={styles.deck} data-pair={paired} data-start={visited.length === 1 && active === 'grid'}>
        {/* Prime the first grid thumbnails while Garden loads. Inactive views
            retain their camera and scroll position without intercepting input. */}
        {views.map((id, i) => {
          const current = active === id
          const mounted = current || visited.includes(id) || (id === 'grid' && visited.includes('garden'))
          return (
            <section key={id} role="tabpanel" id={'panel-' + id} aria-labelledby={'tab-' + id}
              aria-hidden={!current} inert={!current} aria-busy={current && waiting} tabIndex={current ? 0 : -1}
              className={styles.panel}
              data-side={shown === id ? 'current' : i < views.indexOf(shown) ? 'left' : 'right'}>
              {mounted && id === 'grid' && <Gallery active={current} />}
              {mounted && id === 'garden' && (
                <GardenScene active={current} focus={focus} onReady={ready} projection={project}
                  onFocus={memory => {
                    window.history.replaceState(null, '', archiveURL(window.location.href, 'garden', memory))
                  }}
                  onOpen={memory => {
                    set({ activeMemoryId: memory })
                    router.push(`/${encodeURIComponent(memory)}?from=garden`)
                  }}
                />
              )}
              {mounted && id === 'spatial' && (
                <MapboxMemoryMap memories={memories} variant="spatial" activeMemoryId={null}
                  className="h-full w-full" onSelectMemory={selectOnMap} />
              )}
              {mounted && id === 'about' && <About />}
            </section>
          )
        })}
        <div className={styles.waiting} aria-hidden={!waiting} role="status">Loading point clouds…</div>
      </div>
    </main>
  )
}

function About() {
  return (
    <div className={styles.about}>
      <article>
        <Image src="/thumbnails/concrete-surface.jpg" unoptimized width={1360} height={871}
          alt="A point cloud of the sidewalk where a pigeon left its footprints" />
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
