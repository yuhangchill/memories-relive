'use client'

import { Suspense, useEffect } from 'react'
import dynamic from 'next/dynamic'
import { useRouter, useSearchParams } from 'next/navigation'
import { useStore } from '@/store'
import { Gallery } from '@/components/dom/Gallery'
import { MapboxMemoryMap } from '@/components/dom/MapboxMemoryMap'
import { AnimatePresence, motion } from 'framer-motion'
import { LayoutGrid, Map, Trees, type LucideIcon } from 'lucide-react'

const GardenScene = dynamic(() => import('@/components/canvas/GardenScene'), { ssr: false })

type HomeViewMode = 'garden' | 'grid' | 'spatial' | 'about'

const HOME_TABS: Array<{
  id: HomeViewMode
  label: string
  Icon?: LucideIcon
}> = [
  { id: 'garden', label: 'Garden', Icon: Trees },
  { id: 'grid', label: 'Grid', Icon: LayoutGrid },
  { id: 'spatial', label: 'Spatial', Icon: Map },
  { id: 'about', label: 'About' },
]

export default function Home() {
  return <Suspense fallback={<main className="h-dvh bg-[#0a0a0a]" />}><Archive /></Suspense>
}

function Archive() {
  const params = useSearchParams()
  const { viewMode, memories, fetchMemories, set } = useStore((s) => s)
  const router = useRouter()

  useEffect(() => {
    if (memories.length === 0) fetchMemories()
  }, [memories.length, fetchMemories])

  const activeHomeView: HomeViewMode = params.get('view') === 'garden' ? 'garden'
    : viewMode === 'detail' || viewMode === 'garden' ? 'grid' : viewMode

  function changeTab(id: HomeViewMode) {
    const url = new URL(window.location.href)
    if (id === 'garden') url.searchParams.set('view', 'garden')
    else url.searchParams.delete('view')
    url.searchParams.delete('memory')
    window.history.replaceState(null, '', url)
    set({ viewMode: id })
  }

  return (
    <main className="h-dvh w-full bg-[#0a0a0a] text-white flex flex-col overflow-hidden">
      <header className="z-40 bg-[#0a0a0a]/85 px-6 pt-5 backdrop-blur-md sm:px-8">
        <h1
          className="text-3xl text-white/90"
          style={{ fontFamily: 'VcrEas, sans-serif' }}
        >
          memories relived
        </h1>
        <nav className="archive-tabs mt-5" aria-label="Layout modes">
          {HOME_TABS.map(({ id, label, Icon }) => {
            const active = activeHomeView === id

            return (
              <button
                key={id}
                type="button"
                data-active={active}
                data-view={id}
                aria-pressed={active}
                onClick={() => changeTab(id)}
                className="archive-tab"
              >
                {Icon && <Icon size={15} strokeWidth={1.7} aria-hidden="true" />}
                <span>{label}</span>
              </button>
            )
          })}
        </nav>
      </header>

      <section className="relative min-h-0 flex-1 overflow-hidden">
        <AnimatePresence mode="wait">
          {activeHomeView === 'grid' && (
            <motion.div
              key="grid"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.35 }}
              className="absolute inset-0 z-20"
            >
              <Gallery />
            </motion.div>
          )}

          {activeHomeView === 'garden' && (
            <motion.div
              key="garden"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.6 }}
              className="absolute inset-0 z-10"
            >
              <GardenScene
                focus={params.get('memory')}
                onFocus={id => {
                  const url = new URL(window.location.href)
                  if (id) url.searchParams.set('memory', id)
                  else url.searchParams.delete('memory')
                  window.history.replaceState(null, '', url)
                }}
                onOpen={id => {
                  set({ activeMemoryId: id })
                  router.push(`/${encodeURIComponent(id)}?from=garden`)
                }}
              />
            </motion.div>
          )}

          {activeHomeView === 'spatial' && (
            <motion.div
              key="spatial"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.35 }}
              className="absolute inset-0 bg-[#0a0a0a]"
            >
              <MapboxMemoryMap
                memories={memories}
                variant="spatial"
                activeMemoryId={null}
                className="h-full w-full"
                onSelectMemory={(id) => {
                  set({ activeMemoryId: id, viewMode: 'detail' })
                  router.push(`/${encodeURIComponent(id)}`)
                }}
              />
            </motion.div>
          )}

          {activeHomeView === 'about' && (
            <motion.div
              key="about"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.35 }}
              className="absolute inset-0 bg-[#0a0a0a]"
            />
          )}
        </AnimatePresence>
      </section>
    </main>
  )
}
