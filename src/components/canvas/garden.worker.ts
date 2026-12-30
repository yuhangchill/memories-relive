import { loadScan } from '@/lib/garden-scan'
import type { GardenAsset, Scan } from '@/lib/garden'

export type GardenResult = { id: string; scan?: Scan }

// Parse off the UI thread. Two concurrent fetches bound in-flight PLY data.
// Terminating this worker cancels the queue when the user leaves the garden.
self.onmessage = ({ data }: MessageEvent<GardenAsset[]>) => {
    const limit = Math.min(160000, Math.max(8000, Math.floor(1600000 / data.length)))
    async function consume() {
        while (data.length) {
            const asset = data.shift()!
            try {
                const scan = await loadScan(asset, limit)
                const transfer = [scan.positions.buffer, scan.colors.buffer]
                if (scan.highlight) transfer.push(scan.highlight.positions.buffer, scan.highlight.colors.buffer)
                self.postMessage({ id: asset.id, scan }, { transfer })
            } catch {
                self.postMessage({ id: asset.id })
            }
        }
    }
    void consume()
    void consume()
}
