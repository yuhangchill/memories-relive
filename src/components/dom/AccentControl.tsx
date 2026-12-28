'use client'

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Palette, Pipette } from 'lucide-react'
import { accentKey, colors, readAccent, readableInk, type Accent } from '@/lib/accent'
import styles from './accent.module.css'

export function AccentControl() {
    const [accent, setAccent] = useState(readAccent)
    const [open, setOpen] = useState(false)
    const root = useRef<HTMLDivElement>(null)
    const trigger = useRef<HTMLButtonElement>(null)
    const id = useId()

    // Scope the theme to the archive. Recoloring must not remount the WebGL scene.
    useLayoutEffect(() => {
        const archive = root.current?.closest('main')
        if (!archive) return
        archive.toggleAttribute('data-accent', accent.enabled)
        if (accent.enabled) archive.style.setProperty('--archive-ink', readableInk(accent.color))
        else archive.style.removeProperty('--archive-ink')
    }, [accent])

    useEffect(() => {
        if (!open) return
        function dismiss(event: PointerEvent) {
            if (!root.current?.contains(event.target as Node)) setOpen(false)
        }
        document.addEventListener('pointerdown', dismiss)
        return () => document.removeEventListener('pointerdown', dismiss)
    }, [open])

    function apply(next: Accent) {
        setAccent(next)
        try { localStorage.setItem(accentKey, JSON.stringify(next)) } catch { /* Session only. */ }
    }

    return (
        <div ref={root} className={styles.control}
            onBlur={e => {
                if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false)
            }}
            onKeyDown={e => {
                if (open && e.key === 'Escape') {
                    setOpen(false)
                    trigger.current?.focus()
                }
            }}>
            <button type="button" ref={trigger} className={styles.trigger} aria-expanded={open}
                aria-controls={id} aria-label="Choose accent color" title="Choose accent color"
                onClick={() => setOpen(v => !v)}>
                <Palette size={16} strokeWidth={1.65} aria-hidden="true" />
                <span>Accent</span>
                <ChevronDown size={12} aria-hidden="true" />
            </button>
            <button type="button" role="switch" aria-checked={accent.enabled} aria-label="Accent color"
                className={styles.toggle} title={accent.enabled ? 'Use monochrome' : 'Use accent color'}
                onClick={() => {
                    apply({ ...accent, enabled: !accent.enabled })
                    setOpen(false)
                }}>
                <span />
            </button>
            <div className={styles.picker} id={id} role="group" aria-label="Accent colors" inert={!open}>
                <div className={styles.swatches}>
                    {Object.entries(colors).map(([label, color]) => (
                        <button type="button" key={color} title={label} aria-label={label}
                            aria-pressed={accent.enabled && accent.color === color}
                            onClick={() => apply({ color, enabled: true })}>
                            <span style={{ background: color }}>
                                {accent.enabled && accent.color === color && <Check size={14} strokeWidth={2.5} />}
                            </span>
                        </button>
                    ))}
                </div>
                <label className={styles.custom}>
                    <Pipette size={14} aria-hidden="true" /> Custom
                    <span>{accent.color.toUpperCase()}</span>
                    <input type="color" aria-label="Custom accent color" value={accent.color}
                        onChange={event => apply({ color: event.target.value, enabled: true })} />
                </label>
            </div>
        </div>
    )
}
