import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { PLYLoader } from 'three-stdlib'
import { decodeDetail, detailGeometry } from '../src/lib/detail-scan'
import { downsamplePlyBytes } from '../src/lib/ply'

async function model(file: string) {
    const bytes = await readFile('public/models/' + file)
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
}

test('detail and mask use original coordinates, sample order and sRGB for both archive layouts', async () => {
    const sources = [downsamplePlyBytes(await model('indoor-sofa.ply'), 1), await model('hl-indoor-sofa.ply')]
    for (const bytes of sources) {
        const original = new PLYLoader().parse(bytes)
        const scan = decodeDetail(bytes)
        const full = detailGeometry(scan, 100)
        assert.equal(full.getAttribute('position').array, scan.positions)
        assert.equal(full.getAttribute('color').array, scan.colors)
        assert.deepEqual(scan.positions, original.getAttribute('position').array)
        const sample = detailGeometry(scan, 30)
        const positions = sample.getAttribute('position')
        const colors = sample.getAttribute('color')
        assert.equal(positions.count, Math.ceil(original.getAttribute('position').count / 3))
        assert.ok(colors.normalized)
        for (let i = 0; i < positions.count; i++) {
            const vertex = i * 3
            assert.equal(positions.getZ(i), original.getAttribute('position').getZ(vertex))
            assert.ok(Math.abs(colors.getX(i) - original.getAttribute('color').getX(vertex)) < 1e-6)
            assert.ok(Math.abs(colors.getY(i) - original.getAttribute('color').getY(vertex)) < 1e-6)
            assert.ok(Math.abs(colors.getZ(i) - original.getAttribute('color').getZ(vertex)) < 1e-6)
        }
        assert.ok(sample.boundingSphere && sample.boundingSphere.radius > 0)
    }
})

test('ASCII legacy scans still open and malformed detail files reject cleanly', async () => {
    const ascii = 'ply\nformat ascii 1.0\nelement vertex 1\nproperty float x\nproperty float y\nproperty float z\nend_header\n2 3 4\n'
    const scan = decodeDetail(new TextEncoder().encode(ascii).buffer)
    assert.deepEqual([...scan.positions], [2, 3, 4])
    assert.equal(scan.colors, undefined)
    assert.throws(() => decodeDetail(new ArrayBuffer(0)), /header/)
    const bytes = await model('hl-indoor-sofa.ply')
    assert.throws(() => decodeDetail(bytes.slice(0, -1)), /shorter/)
})
