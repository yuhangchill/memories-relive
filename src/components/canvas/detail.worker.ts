import { fetchDetail } from '@/lib/detail-scan'

self.onmessage = async ({ data: url }: MessageEvent<string>) => {
    try {
        const scan = await fetchDetail(url)
        const transfer = [scan.positions.buffer]
        if (scan.colors) transfer.push(scan.colors.buffer)
        self.postMessage(scan, { transfer })
    } catch {
        self.postMessage(null)
    }
}
