import { Box3, BufferAttribute, BufferGeometry, Sphere, Vector3 } from 'three'
import { PLYLoader } from 'three-stdlib'
import { scanBounds, type Point } from './garden'
import { binaryPlyLayout } from './ply'

type Attributes = { positions: Float32Array; colors?: Uint8Array }

export type DetailScan = Attributes & {
    bounds: ReturnType<typeof scanBounds>
    sphere: { center: Point; radius: number }
}

// Scans from the renderer, CloudCompare and the seed archive all use XYZ
// floats with byte RGB. Skip normals/extra fields and avoid an intermediate
// JS object per vertex. The shaders expect sRGB, so retain the source bytes.
function binaryPoints(bytes: ArrayBuffer): Attributes | undefined {
    const { properties, lines, vertexElementIndex, vertexCount, vertexRecordSize, vertexDataStart } = binaryPlyLayout(bytes)
    if (lines.findIndex(line => line.startsWith('element ')) !== vertexElementIndex) return
    const [x, y, z, r, g, b] = ['x', 'y', 'z', 'red', 'green', 'blue'].map(name => properties.get(name))
    if (!x || !y || !z || !r || !g || !b) return
    if (![x, y, z].every(p => p.type === 'float' || p.type === 'float32')) return
    if (![r, g, b].every(p => p.type === 'uchar' || p.type === 'uint8')) return

    const view = new DataView(bytes)
    const positions = new Float32Array(vertexCount * 3)
    const colors = new Uint8Array(positions.length)
    for (let i = 0, j = vertexDataStart; i < positions.length; i += 3, j += vertexRecordSize) {
        positions[i] = view.getFloat32(j + x.offset, true)
        positions[i + 1] = view.getFloat32(j + y.offset, true)
        positions[i + 2] = view.getFloat32(j + z.offset, true)
        colors[i] = view.getUint8(j + r.offset)
        colors[i + 1] = view.getUint8(j + g.offset)
        colors[i + 2] = view.getUint8(j + b.offset)
    }
    return { positions, colors }
}

function legacyPoints(bytes: ArrayBuffer): Attributes {
    const geometry = new PLYLoader().parse(bytes)
    const positions = geometry.getAttribute('position').array as Float32Array
    const color = geometry.getAttribute('color')
    const colors = color && Uint8Array.from(color.array, value => Math.round(value * 255))
    return { positions, colors }
}

export function decodeDetail(bytes: ArrayBuffer): DetailScan {
    const header = new TextDecoder().decode(new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 16384)))
    if (!/^ply\r?\n/.test(header) || !header.includes('end_header')) throw new Error('Invalid scan header')
    const binary = header.includes('format binary_little_endian 1.0')
    const data = (binary && binaryPoints(bytes)) || legacyPoints(bytes)
    const position = new BufferAttribute(data.positions, 3)
    const bounds = scanBounds(position)
    // Compute the culling sphere once in the worker. Camera framing ignores
    // outliers, but frustum and raycaster checks must include every point.
    const sphere = new Box3().setFromBufferAttribute(position).getBoundingSphere(new Sphere())
    if (!Number.isFinite(sphere.radius)) throw new Error('Invalid scan coordinates')
    return { ...data, bounds, sphere: { center: sphere.center.toArray(), radius: sphere.radius } }
}

export async function fetchDetail(url: string, signal?: AbortSignal) {
    const response = await fetch(url, { signal })
    if (!response.ok) throw new Error('Unavailable scan')
    return decodeDetail(await response.arrayBuffer())
}

export function detailGeometry(scan: DetailScan, percent: number) {
    const stride = Math.max(1, Math.round(100 / percent))
    const count = Math.ceil(scan.positions.length / (3 * stride))
    let { positions, colors } = scan
    if (stride > 1) {
        positions = new Float32Array(count * 3)
        if (colors) colors = new Uint8Array(positions.length)
        for (let i = 0, j = 0; i < positions.length; i += 3, j += 3 * stride) {
            positions[i] = scan.positions[j]
            positions[i + 1] = scan.positions[j + 1]
            positions[i + 2] = scan.positions[j + 2]
            if (colors && scan.colors) {
                colors[i] = scan.colors[j]
                colors[i + 1] = scan.colors[j + 1]
                colors[i + 2] = scan.colors[j + 2]
            }
        }
    }
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(positions, 3))
    if (colors) geometry.setAttribute('color', new BufferAttribute(colors, 3, true))
    geometry.boundingSphere = new Sphere(new Vector3(...scan.sphere.center), scan.sphere.radius)
    return geometry
}
