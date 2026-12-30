// The approved Natural (A) treatment at full strength. Work in display RGB
// and spend only the point's own color range, never the light around it.
const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b

function smooth(low: number, high: number, value: number) {
    const t = Math.max(0, Math.min(1, (value - low) / (high - low)))
    return t * t * (3 - 2 * t)
}

function room(value: number, glow: number, delta: number) {
    if (delta > 0) return (255 - value) / delta
    if (delta < 0) return Math.max(0, value - glow) / -delta
    return Infinity
}

export function naturalPoint(
    pixels: Buffer, lit: Buffer, base: Float32Array, glow: Float32Array, graded: Buffer, i: number,
) {
    const r = lit[i], g = lit[i + 1], b = lit[i + 2]
    graded[i] = r
    graded[i + 1] = g
    graded[i + 2] = b

    const red = pixels[i], green = pixels[i + 1], blue = pixels[i + 2]
    const chroma = Math.max(red, green, blue) - Math.min(red, green, blue)
    if (chroma <= 1) return // Includes every gap in the cloud, even inside a halo.

    const y = luma(red, green, blue)
    const strength = smooth(5, 42, y) * (1 - smooth(206, 252, y)) * (1 - smooth(214, 251, luma(r, g, b)))
    if (!strength) return

    // Favor muted colors. Mix the source hue with the softened point color
    // before any bloom, protecting the white traces and bright surfaces.
    const gain = smooth(1.5, 17, chroma) * (0.32 + 0.39 * (1 - smooth(24, 108, chroma)))
    const baseY = luma(base[0], base[1], base[2])
    const dr = gain * ((red - y) * 0.57 + (base[0] - baseY) * 0.43)
    const db = gain * ((blue - y) * 0.57 + (base[2] - baseY) * 0.43)
    const dg = -(0.2126 * dr + 0.0722 * db) / 0.7152
    const k = Math.min(strength, room(r, glow[0], dr), room(g, glow[1], dg), room(b, glow[2], db))
    graded[i] = Math.round(r + k * dr)
    graded[i + 1] = Math.round(g + k * dg)
    graded[i + 2] = Math.round(b + k * db)
}

// The original preview was displayed through JPEG. Keep its decoded luma
// and copy unchanged pixels verbatim, then save once in a lossless format.
export function matchCloudLight(reference: Buffer, lit: Buffer, graded: Buffer) {
    for (let i = 0; i < reference.length; i += 3) {
        const r = graded[i], g = graded[i + 1], b = graded[i + 2]
        if (r === lit[i] && g === lit[i + 1] && b === lit[i + 2]) continue
        const y = luma(reference[i], reference[i + 1], reference[i + 2])
        const original = luma(r, g, b)
        const dr = r - original, dg = g - original, db = b - original
        const k = Math.min(1, room(y, 0, dr), room(y, 0, dg), room(y, 0, db))
        reference[i] = Math.round(y + k * dr)
        reference[i + 1] = Math.round(y + k * dg)
        reference[i + 2] = Math.round(y + k * db)
    }
    return reference
}
