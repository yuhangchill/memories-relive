declare module 'heic-decode' {
    interface Frame {
        width: number
        height: number
        decode(): Promise<{ width: number; height: number; data: Uint8ClampedArray }>
    }

    const decode: {
        all(options: { buffer: Buffer }): Promise<Frame[] & { dispose(): void }>
    }
    export = decode
}
