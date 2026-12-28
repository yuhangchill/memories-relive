'use client'

import { memo, useRef, useState, useEffect, useCallback } from 'react'
import { ArchiveButton } from './ArchiveButton'
import { MemoryImage } from './MemoryImage'
import { useRouter } from 'next/navigation'
import { useStore } from '@/store'
import gsap from 'gsap'
import { Upload, X, Loader2, AlertCircle } from 'lucide-react'
import { useReducedMotion } from 'framer-motion'
import dynamic from 'next/dynamic'
import controls from './archiveControls.module.css'

const UploadPreviewModal = dynamic(() => import('./UploadPreviewModal').then(m => m.UploadPreviewModal), { ssr: false })

// Keep the card tree stable while tabs animate and upload progress changes.
const MemoryTiles = memo(function MemoryTiles() {
    const router = useRouter()
    const memories = useStore(s => s.memories)
    const set = useStore(s => s.set)
    return (
        <div data-grid-scroll className="h-full bg-[#0a0a0a] overflow-y-auto px-8 pt-10 pb-24">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6 max-w-6xl mx-auto">
                {memories.map((mem, index) => (
                    <button
                        key={mem.id}
                        data-memory-id={mem.id}
                        style={{ animationDelay: Math.min(index, 6) * 28 + 'ms' }}
                        onClick={() => {
                            set({ activeMemoryId: mem.id })
                            router.push(`/${encodeURIComponent(mem.id)}`)
                        }}
                        className="tile group relative aspect-[4/3] overflow-hidden rounded-lg bg-black/50 border border-white/5 hover:border-white/20 transition-colors duration-500 cursor-pointer text-left"
                    >
                        <MemoryImage variant="grid"
                            src={mem.thumbnail_url}
                            alt=""
                            loading={index < 9 ? 'eager' : 'lazy'}
                            className="absolute inset-0 w-full h-full object-cover opacity-70 group-hover:opacity-100 motion-safe:group-hover:scale-105 transition-[opacity,scale] duration-700 motion-reduce:transition-none ease-out"
                        />

                        {/* Gradient Overlay */}
                        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent" />

                        {/* Label */}
                        <div className="absolute bottom-0 left-0 right-0 p-5">
                            <h2
                                className="text-lg font-medium tracking-wide text-white/90 group-hover:text-white transition-colors"
                                style={{ fontFamily: 'var(--font-space-grotesk), sans-serif' }}
                            >
                                {mem.title}
                            </h2>
                            <span className="text-[11px] text-white/40 group-hover:text-white/60 transition-colors mt-1 inline-block">
                                by {mem.creator_name || 'Anonymous'}
                            </span>
                        </div>

                        {/* Hover glow */}
                        <div className="absolute inset-0 opacity-0 group-hover:opacity-100 transition-opacity duration-500 bg-gradient-to-br from-blue-500/5 via-transparent to-purple-500/5 pointer-events-none" />
                    </button>
                ))}
            </div>
        </div>
    )
})

export function Gallery({ active }: { active: boolean }) {
    const generating = useStore(s => s.generating)
    const generatingProgress = useStore(s => s.generatingProgress)
    const generateMemory = useStore(s => s.generateMemory)
    const pendingMemory = useStore(s => s.pendingMemory)
    const discardPendingMemory = useStore(s => s.discardPendingMemory)
    const [uploadOpen, setUploadOpen] = useState(false)
    const [dragOver, setDragOver] = useState(false)
    const [uploadError, setUploadError] = useState<string | null>(null)
    const fileInputRef = useRef<HTMLInputElement>(null)
    const popoverRef = useRef<HTMLDivElement>(null)
    const reduceMotion = useReducedMotion()

    // GSAP animate popover in
    useEffect(() => {
        if (uploadOpen && popoverRef.current && !reduceMotion) {
            gsap.fromTo(popoverRef.current,
                { opacity: 0, scale: 0.96, y: 6 },
                { opacity: 1, scale: 1, y: 0, duration: 0.26, ease: 'power3.out' }
            )
        }
    }, [uploadOpen, reduceMotion])

    // Close popover with GSAP out animation
    const closePopover = useCallback(() => {
        if (popoverRef.current && !reduceMotion) {
            gsap.to(popoverRef.current, {
                opacity: 0, scale: 0.96, y: 6, overwrite: true,
                duration: 0.15, ease: 'power2.in',
                onComplete: () => {
                    setUploadOpen(false)
                    setUploadError(null)
                },
            })
        } else {
            setUploadOpen(false)
            setUploadError(null)
        }
    }, [reduceMotion])

    // Handle file selection — generates assets, then shows preview modal
    const handleFile = useCallback(async (file: File) => {
        const validTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'image/bmp', 'image/tiff', 'image/avif']
        if (!validTypes.includes(file.type) && !file.name.match(/\.(jpe?g|png|webp|heic|heif|bmp|tiff?|avif)$/i)) {
            setUploadError('Unsupported image format')
            return
        }

        setUploadError(null)

        try {
            // This now returns PendingMemory (assets only, no DB record)
            await generateMemory(file)
            // Preview modal will auto-show because pendingMemory is now set
        } catch (err) {
            setUploadError(err instanceof Error ? err.message : 'Generation failed')
        }
    }, [generateMemory])

    // Drag-drop handlers
    const onDragOver = useCallback((e: React.DragEvent) => {
        e.preventDefault()
        setDragOver(true)
    }, [])

    const onDragLeave = useCallback(() => {
        setDragOver(false)
    }, [])

    const onDrop = useCallback((e: React.DragEvent) => {
        e.preventDefault()
        setDragOver(false)
        const file = e.dataTransfer.files[0]
        if (file) handleFile(file)
    }, [handleFile])

    return (
        <div className="relative h-full">
            <MemoryTiles />

            {/* Save Memory FAB + Popover */}
            <div className={controls.save} onKeyDown={event => {
                if (event.key === 'Escape' && uploadOpen && !generating) closePopover()
            }}>
                {/* Popover — appears above button */}
                {uploadOpen && (
                    <div
                        ref={popoverRef}
                        className={controls.popover}
                    >
                        <div className="flex items-center justify-between mb-4">
                            <h3 className="text-sm font-medium text-white/90">
                                {generating ? 'Generating...' : 'Upload Photo'}
                            </h3>
                            {!generating && (
                                <ArchiveButton kind="icon"
                                    onClick={closePopover} aria-label="Close upload"
                                >
                                    <X />
                                </ArchiveButton>
                            )}
                        </div>

                        {/* Generating state */}
                        {generating && (
                            <div className="flex flex-col items-center gap-3 py-6">
                                <Loader2 size={28} className="motion-safe:animate-spin text-[var(--archive-ink)]" />
                                <p className="text-xs text-white/50 text-center">{generatingProgress}</p>
                                <p className="text-[10px] text-white/25 text-center">This may take 30-60 seconds</p>
                            </div>
                        )}

                        {/* Upload area — default state */}
                        {!generating && (
                            <>
                                <button
                                    type="button"
                                    onDragOver={onDragOver}
                                    onDragLeave={onDragLeave}
                                    onDrop={onDrop}
                                    onClick={() => fileInputRef.current?.click()}
                                    className={controls.drop}
                                    data-drag={dragOver}
                                >
                                    <Upload size={24} strokeWidth={1.5} />
                                    <span className="text-xs">Drag or click to select</span>
                                    <span className="text-[11px] text-white/55">JPEG, PNG, WebP, HEIC, HEIF, AVIF</span>
                                </button>

                                <input
                                    ref={fileInputRef}
                                    type="file"
                                    accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/avif,image/bmp,image/tiff,.heic,.heif,.avif"
                                    className="hidden"
                                    onChange={(e) => {
                                        const file = e.target.files?.[0]
                                        if (file) handleFile(file)
                                        e.target.value = '' // reset for re-upload
                                    }}
                                />

                                {/* Error message */}
                                {uploadError && (
                                    <div className="flex items-center gap-2 mt-3 text-red-400/80">
                                        <AlertCircle size={14} />
                                        <p className="text-xs">{uploadError}</p>
                                    </div>
                                )}
                            </>
                        )}
                    </div>
                )}

                {/* Button */}
                <ArchiveButton kind="primary"
                    onClick={() => {
                        if (uploadOpen) {
                            closePopover()
                        } else {
                            setUploadOpen(true)
                        }
                    }}
                    disabled={generating}
                    aria-expanded={uploadOpen}
                >
                    {generating ? (
                        <>
                            <Loader2 className="motion-safe:animate-spin" />
                            <span>Generating...</span>
                        </>
                    ) : (
                        <>
                            <Upload />
                            <span>Save Memory</span>
                        </>
                    )}
                </ArchiveButton>
            </div>

            {/* Click-away backdrop for popover */}
            {uploadOpen && !generating && (
                <div
                    className="absolute inset-0 z-30"
                    onClick={closePopover}
                />
            )}

            {/* Upload Preview Modal — shown after generation completes */}
            {active && pendingMemory && (
                <UploadPreviewModal
                    pending={pendingMemory}
                    onClose={() => {
                        discardPendingMemory()
                        closePopover()
                    }}
                />
            )}
        </div>
    )
}
