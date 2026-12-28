export const accentKey = 'memories-relive:accent:v1'
export const colors = {
    Butter: '#f7e77d', Apricot: '#ffb58c', Rose: '#ff98b6',
    Lilac: '#c6afff', Sky: '#93caff', Mint: '#95e2bd',
}
export const original = { enabled: false, color: colors.Butter }
export type Accent = typeof original

export function readAccent(): Accent {
    try {
        const value = JSON.parse(localStorage.getItem(accentKey) ?? 'null')
        if (typeof value?.enabled === 'boolean' && typeof value.color === 'string' && /^#[\da-f]{6}$/i.test(value.color)) {
            return { enabled: value.enabled, color: value.color.toLowerCase() }
        }
    } catch {
        // Storage can be blocked or contain a partial value.
    }
    return original
}

// Preserve the chosen color in the picker. Lift very dark inks for legibility
// against the archive background and behind the dark labels on filled buttons.
export function readableInk(hex: string) {
    const rgb = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))
    for (let i = 0; i < 20; i++) {
        const mix = rgb.map(c => Math.round(c + (255 - c) * i / 20))
        const [r, g, b] = mix.map(c => c <= 10 ? c / 3294.6 : ((c / 255 + 0.055) / 1.055) ** 2.4)
        if (0.2126 * r + 0.7152 * g + 0.0722 * b >= 0.26) {
            return '#' + mix.map(c => c.toString(16).padStart(2, '0')).join('')
        }
    }
    return '#ffffff'
}
