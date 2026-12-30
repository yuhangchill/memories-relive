import sharp from 'sharp'
import { Matrix4, Quaternion, Vector3 } from 'three'
import { matchCloudLight, naturalPoint } from './naturalColor'
import { binaryPlyLayout } from './ply'

// Only the three hand-aligned models have lost their original camera space.
// Approximate capture poses recovered from the scan lines, in model units.
const poses = new Map([
    ['/models/indoor-sofa.ply', [0.572744, -0.002720, -0.000939, -0.244124, 0.033315, -0.010326, 0.969117]],
    ['/models/concrete-surface.ply', [1.423554, -3.196305, 0.016901, -0.367990, 0.043970, 0.030888, 0.928276]],
    ['/models/GSAPP-making.ply', [0.142169, 0.689278, 15.974010, -0.003541, -0.006435, -0.002339, 0.999970]],
])

const width = 960, height = 600
const raw = { width, height, channels: 3 as const }
const clamp = (x: number) => Math.max(0, Math.min(1, x))

// A fixed shuffle breaks up both the sensor grid and regular web PLY strides.
function noise(i: number) {
    i = Math.imul(i ^ i >>> 16, 0x7feb352d)
    i = Math.imul(i ^ i >>> 15, 0x846ca68b)
    return ((i ^ i >>> 16) >>> 0) / 4294967296
}

function range(values: number[], trim = 0.015) {
    if (values.length < 12) throw Error('Too few points to frame')
    values.sort((a, b) => a - b)
    const k = Math.floor(values.length * trim)
    const lo = values[k], hi = values[values.length - 1 - k]
    return { mid: (hi + lo) / 2, span: Math.max(hi - lo, 1e-7), median: values[values.length >> 1] }
}

function readCloud(buffer: ArrayBuffer, path: string, limit: number) {
    const { properties, vertexCount, vertexRecordSize, vertexDataStart, vertexElementIndex, lines } = binaryPlyLayout(buffer)
    if (vertexElementIndex !== lines.findIndex(line => line.startsWith('element ')) || vertexCount > 5000000) {
        throw Error('Unsupported cloud layout')
    }
    const [x, y, z, r, g, b] = ['x', 'y', 'z', 'red', 'green', 'blue'].map((name, i) => {
        const field = properties.get(name)
        if (!field || !(i < 3 ? ['float', 'float32'] : ['uchar', 'uint8']).includes(field.type)) {
            throw Error('Expected RGB points with XYZ coordinates')
        }
        return field.offset
    })
    const camera = new Matrix4(), pose = poses.get(path)
    if (pose) camera.makeRotationFromQuaternion(new Quaternion().fromArray(pose, 3).normalize())
        .setPosition(new Vector3().fromArray(pose)).invert()
    const bytes = new DataView(buffer), p = new Vector3()
    const count = Math.min(vertexCount, limit)
    const xyz = new Float32Array(count * 3), rgb = new Uint8Array(count * 3)
    const stride = Math.max(1, Math.floor(count / 4600)) * 3
    const depths = []
    let n = 0
    for (let i = 0; i < count; i++) {
        const offset = vertexDataStart + Math.floor((i + noise(i + 1)) * vertexCount / count) * vertexRecordSize
        p.set(bytes.getFloat32(offset + x, true), bytes.getFloat32(offset + y, true), bytes.getFloat32(offset + z, true))
        if (pose) p.applyMatrix4(camera)
        if (!Number.isFinite(p.x + p.y + p.z) || Math.abs(p.z) < 1e-6) continue
        if (n % stride === 0) depths.push(-p.z)
        xyz[n] = p.x
        xyz[n + 1] = p.y
        xyz[n + 2] = -p.z
        rgb[n] = bytes.getUint8(offset + r)
        rgb[n + 1] = bytes.getUint8(offset + g)
        rgb[n + 2] = bytes.getUint8(offset + b)
        n += 3
    }
    const { median } = range(depths)
    // Before the WebGL export convention the same models used OpenCV axes.
    const sign = Math.sign(median)
    const u = [], v = []
    for (let i = 0; i < n; i += 3) {
        xyz[i + 1] *= sign
        const d = xyz[i + 2] *= sign
        if (d > 0 && i % stride === 0) {
            u.push(xyz[i] / d)
            v.push(xyz[i + 1] / d)
        }
    }
    return { xyz, rgb, n, stride, depth: Math.abs(median), u: range(u), v: range(v) }
}

function project(buffer: ArrayBuffer, path: string, mask?: ArrayBuffer) {
    const base = readCloud(buffer, path, 108000)
    const { depth, u, v } = base
    // A few archive pieces have a manually annotated, co-registered scan.
    // Keep its points in the same view and depth test as the base cloud.
    const trace = mask && readCloud(mask, path, 4500)
    const n = base.n + (trace?.n ?? 0)
    const xyz = trace ? new Float32Array(n) : base.xyz
    const rgb = trace ? new Uint8Array(n) : base.rgb
    if (trace) {
        xyz.set(base.xyz.subarray(0, base.n))
        rgb.set(base.rgb.subarray(0, base.n))
        xyz.set(trace.xyz.subarray(0, trace.n), base.n)
        rgb.set(trace.rgb.subarray(0, trace.n), base.n)
    }
    const wall = path === '/models/GSAPP-making.ply'
    const yaw = wall ? -0.71 : -0.38
    const pitch = wall ? -0.42 : 0.19
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cx = Math.cos(pitch), sx = Math.sin(pitch)
    const xs = [], ys = []
    // Orbit the median surface instead of projecting every ray straight back
    // into its original pixel. Keep the distant background light and porous.
    for (let i = 0; i < n; i += 3) {
        const x = xyz[i], y = xyz[i + 1], d = xyz[i + 2]
        xyz[i + 2] = 0
        if (d < depth * 0.12) continue
        const a = (x / d - u.mid) * 2 / u.span
        const b = (y / d - v.mid) * 2 / v.span
        const edge = a * a * (0.55 + 0.45 * a * a) + b * b * (0.55 + 0.45 * b * b)
        const keep = (wall ? 1 : clamp((1.65 - edge) / 1.46) ** 1.5) * Math.min(1, (1.18 * depth / d) ** 2)
        if (i < base.n && noise(i + 23456) >= keep) continue
        const dz = d - depth
        const z = x * sy + dz * cy
        const distance = 1.32 * depth + cx * z + sx * y
        if (distance < 0.25 * depth) continue
        const px = (x * cy - dz * sy) / distance
        const py = (y * cx - z * sx) / distance
        xyz[i] = px
        xyz[i + 1] = py
        xyz[i + 2] = distance
        if (i < base.n && i % base.stride === 0) { xs.push(px); ys.push(py) }
    }
    const X = range(xs, 0.007), Y = range(ys, 0.007)
    if (Math.max(X.span, Y.span) < 1e-6) throw Error('Empty point-cloud projection')
    const scale = Math.min(width * 0.68 / X.span, height * 0.76 / Y.span)
    const pixels = Buffer.alloc(width * height * 3, 10)
    const zBuffer = new Float32Array(width * height).fill(Infinity)
    for (let i = 0; i < n; i += 3) {
        const distance = xyz[i + 2]
        if (!distance) continue
        const x = (xyz[i] - X.mid) * scale + width / 2
        const y = (Y.mid - xyz[i + 1]) * scale + height / 2
        const fade = Math.min(x, y, width - x, height - y) / 38
        if (fade < noise(i + 8832)) continue
        const traced = i >= base.n
        if (traced && noise(i + 421) * rgb[i + 1] > 100) continue
        const radius = traced ? 0.83 : (0.57 + 1.27 * noise(i + 143)) * Math.min(1.65, 1.32 * depth / distance)
        const gain = (0.81 + noise(i + 9812) * 0.33) * Math.min(1, 1.9 * depth / distance)
        for (let yy = Math.max(0, Math.ceil(y - radius)); yy <= Math.min(height - 1, y + radius); yy++) {
            for (let xx = Math.max(0, Math.ceil(x - radius)); xx <= Math.min(width - 1, x + radius); xx++) {
                const j = yy * width + xx
                if (distance - (traced ? depth * 0.006 : 0) >= zBuffer[j] || (x - xx) ** 2 + (y - yy) ** 2 > radius ** 2) continue
                zBuffer[j] = distance
                for (let c = 0; c < 3; c++) {
                    const value = rgb[i + c]
                    pixels[3 * j + c] = Math.min(255, traced ? 184 + 0.22 * value : value * gain)
                }
            }
        }
    }
    return pixels
}

// Render once on the server. The map uses the same framing as the gallery.
export async function renderCloudThumbnail(buffer: ArrayBuffer, path = '', mask?: ArrayBuffer) {
    const pixels = project(buffer, path, mask)
    const light = Buffer.allocUnsafe(pixels.length)
    for (let i = 0; i < pixels.length; i++) light[i] = Math.max(0, pixels[i] - 93)
    const [soft, near, far] = await Promise.all([
        sharp(pixels, { raw }).blur(1.3).raw().toBuffer(),
        sharp(light, { raw }).blur(3).raw().toBuffer(),
        sharp(light, { raw }).blur(21).raw().toBuffer(),
    ])
    const output = Buffer.allocUnsafe(pixels.length)
    const graded = Buffer.allocUnsafe(pixels.length)
    const surface = new Float32Array(3), bloom = new Float32Array(3)
    for (let j = 0; j < width * height; j++) {
        const x = (j % width) / width - 0.5, y = Math.floor(j / width) / height - 0.5
        const radial = x * x + y * y
        const blur = 0.18 + Math.min(0.67, radial * 3.6)
        // Sub-pixel color separation at the margins. Protect bright surfaces
        // from clipping while letting isolated points glow into dark space.
        const shift = (x < 0 ? -3 : 3) + (y < 0 ? -width : width) * 3
        const fringe = Math.min(0.60, radial * 3.8)
        for (let c = 0; c < 3; c++) {
            const i = j * 3 + c
            const color = pixels[i] + ((pixels[i + (c - 1) * shift] ?? pixels[i]) - pixels[i]) * fringe
            const base = color + (soft[i] - color) * blur
            const glow = (1 - base / 255) ** 2 * (0.98 * near[i] + 1.48 * far[i])
            surface[c] = base
            bloom[c] = glow
            output[i] = Math.min(255, base + glow)
        }
        naturalPoint(pixels, output, surface, bloom, graded, 3 * j)
    }

    // Preserve each size's own original JPEG appearance, including light
    // between points. A new JPEG encode would change that light a second time.
    const mapRaw = { width: 384, height: 240, channels: 3 as const }
    const mapPixels = (data: Buffer) => sharp(data, { raw }).resize(mapRaw.width).raw().toBuffer()
    const [small, smallGraded] = await Promise.all([mapPixels(output), mapPixels(graded)])
    const encode = async (lit: Buffer, color: Buffer, size: typeof raw, quality: number) => {
        const original = await sharp(lit, { raw: size }).jpeg({ quality }).toBuffer()
        const reference = await sharp(original).raw().toBuffer()
        const result = matchCloudLight(reference, lit, color)
        return sharp(result, { raw: size }).webp({ lossless: true, effort: 1 }).toBuffer()
    }
    const [grid, map] = await Promise.all([
        encode(output, graded, raw, 86),
        encode(small, smallGraded, mapRaw, 80),
    ])
    return { grid, map }
}
