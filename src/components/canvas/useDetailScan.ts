import { useEffect, useState } from 'react'
import { fetchDetail, type DetailScan } from '@/lib/detail-scan'

// Keep a few recent CPU buffers for a quick return, never the WebGL resources.
const recent = new Map<string, DetailScan>()
const budget = 36 * 1024 * 1024
const size = (scan: DetailScan) => scan.positions.byteLength + (scan.colors?.byteLength ?? 0)

function remember(url: string, scan: DetailScan) {
    if (size(scan) > budget) return
    recent.delete(url)
    recent.set(url, scan)
    let bytes = [...recent.values()].reduce((total, item) => total + size(item), 0)
    for (const [key, item] of recent) {
        if (bytes <= budget && recent.size <= 6) break
        recent.delete(key)
        bytes -= size(item)
    }
}

function load(url: string, signal: AbortSignal, done: (scan: DetailScan | null) => void) {
    let worker: Worker | undefined
    function fallback() {
        worker?.terminate()
        if (!signal.aborted) void fetchDetail(url, signal).then(done, () => done(null))
    }
    try {
        worker = new Worker(new URL('./detail.worker.ts', import.meta.url), { type: 'module' })
        worker.onmessage = ({ data }: MessageEvent<DetailScan | null>) => done(data)
        worker.onerror = fallback
        signal.addEventListener('abort', () => worker?.terminate(), { once: true })
        worker.postMessage(new URL(url, document.baseURI).href)
    } catch {
        fallback()
    }
}

// The parent is keyed by source URL. Null marks a failed scan, undefined a
// pending request. Each mask loads independently of the model and its camera.
export function useDetailScan(url?: string) {
    const [scan, setScan] = useState(() => url ? recent.get(url) : null)
    useEffect(() => {
        if (!url || scan !== undefined) return
        const controller = new AbortController()
        const finish = (result: DetailScan | null) => {
            if (controller.signal.aborted) return
            controller.abort()
            if (result) remember(url, result)
            setScan(result)
        }
        const timer = window.setTimeout(() => finish(null), 30000)
        load(url, controller.signal, finish)
        return () => {
            clearTimeout(timer)
            controller.abort()
        }
    }, [url, scan])
    return scan
}
