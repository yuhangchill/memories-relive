'use client'

import { useState, useRef, useEffect } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { ArchiveButton } from './ArchiveButton'
import controls from './archiveControls.module.css'
import { useStore } from '@/store'
import { motion, AnimatePresence } from 'framer-motion'
import { ArrowLeft, Pencil, Check } from 'lucide-react'

export function UI({ onClose }: { onClose?: () => void }) {
    const viewMode = useStore(s => s.viewMode)
    const activeMemoryId = useStore(s => s.activeMemoryId)
    const activeMemory = useStore(s => s.memories.find(m => m.id === s.activeMemoryId))
    const updateMemory = useStore(s => s.updateMemory)
    const set = useStore(s => s.set)
    const router = useRouter()
    const from = useSearchParams().get('from')
    // Keep the return label stable while the departing viewer fades out.
    const [origin] = useState<'garden' | 'grid' | 'spatial'>(() => from === 'garden' || from === 'spatial' ? from : 'grid')

    // 编辑状态
    const [editingId, setEditingId] = useState<string | null>(null)
    const editing = editingId !== null && editingId === activeMemoryId
    const [editValue, setEditValue] = useState('')
    const inputRef = useRef<HTMLInputElement>(null)

    // 进入编辑模式
    const startEdit = () => {
        if (!activeMemory) return
        setEditValue(activeMemory.title)
        setEditingId(activeMemoryId)
    }

    // 保存编辑
    const commitEdit = () => {
        if (activeMemory && editValue.trim()) {
            updateMemory(activeMemory.id, { title: editValue.trim() })
        }
        setEditingId(null)
    }

    // 编辑模式下自动聚焦
    useEffect(() => {
        if (editing && inputRef.current) {
            inputRef.current.focus()
            inputRef.current.select()
        }
    }, [editing])

    if (viewMode !== 'detail') return null

    return (
        <div className="absolute inset-0 pointer-events-none flex flex-col justify-between px-5 pt-5 pb-8 z-10">
            {/* 顶部 – 返回按钮 */}
            <div className="flex justify-start items-start">
                <ArchiveButton
                    onClick={() => {
                        if (onClose) return onClose()
                        set({ viewMode: origin, activeMemoryId: null })
                        router.replace(origin === 'garden' ? '/?view=garden&memory=' + encodeURIComponent(activeMemoryId ?? '')
                            : origin === 'spatial' ? '/?view=spatial' : '/?view=grid')
                    }}
                >
                    <ArrowLeft size={16} />
                    <span>{origin === 'garden' ? 'Garden' : origin === 'spatial' ? 'Spatial' : 'Grid'}</span>
                </ArchiveButton>
            </div>

            {/* 底部 – 物品名称（可编辑） */}
            <div className="flex flex-col items-center pb-8">
                <AnimatePresence>
                    {activeMemory && (
                        <motion.div
                            initial={{ opacity: 0, y: 10 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0 }}
                            className="max-w-full text-center"
                        >
                            <div className="flex items-center justify-center gap-2 pointer-events-auto">
                                {editing ? (
                                    <div className="flex items-center gap-2">
                                        <input
                                            ref={inputRef}
                                            value={editValue}
                                            onChange={(e) => setEditValue(e.target.value)}
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter') commitEdit()
                                                if (e.key === 'Escape') setEditingId(null)
                                            }}
                                            onBlur={commitEdit}
                                            className={`${controls.memoryName} bg-transparent border-b border-white/30 focus:border-white/70 outline-none text-white text-center transition-colors duration-300 min-w-[120px] max-w-[calc(100vw-64px)]`}
                                            style={{ width: `${Math.max(4, editValue.length) * 1.1}ch` }}
                                        />
                                        <button
                                            onMouseDown={(e) => { e.preventDefault(); commitEdit() }}
                                            className="text-white/40 hover:text-emerald-400 transition-colors duration-200"
                                            title="Save title"
                                        >
                                            <Check size={16} strokeWidth={1.5} />
                                        </button>
                                    </div>
                                ) : (
                                    <>
                                        <h2 className={`${controls.memoryName} text-white wrap-anywhere`}>
                                            {activeMemory.title}
                                        </h2>
                                        <button
                                            onClick={startEdit}
                                            className="text-white/20 hover:text-white/60 transition-colors duration-300"
                                            title="Edit title"
                                        >
                                            <Pencil size={14} strokeWidth={1.5} />
                                        </button>
                                    </>
                                )}
                            </div>
                        </motion.div>
                    )}
                </AnimatePresence>
            </div>
        </div>
    )
}
