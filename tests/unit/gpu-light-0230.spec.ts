import {describe, expect, test} from 'bun:test'
import {glslLight, light, lightContract, shade, space, spaceColor, starHash, wgslLight} from '../../src/production/light.ts'
import {compactSurface, octDecode, octEncode} from '../../src/production/gpuVertices.ts'
import {prepare} from '../../src/production/scene.ts'

describe('production light table', () => {
  test('pins the 0.22 look', () => {
    expect(lightContract).toEqual({
      light: {sun: [-0.68, 0.44, 0.586], ambient: 0.13, diffuse: 1.03, rim: {color: [85, 149, 218], power: 3, base: 0.13, sun: 0.87},
        glint: {direction: [-0.382, 0.247, 0.89], power: 60, gain: 90, water: 1.5}},
      space: {base: [3, 7, 17], glow: [10, 32, 64], falloff: 18, star: {threshold: 6500000, base: 35, mask: 127}, hash: [0x7feb352d, 0x846ca68b]},
    })
  })
  test('GLSL and WGSL are written from the table', () => {
    for (const source of [glslLight, wgslLight]) {
      for (const v of [...light.sun, light.ambient, light.diffuse, ...light.glint.direction, light.rim.base, light.rim.sun]) expect(source).toContain(String(v))
      for (const v of [...light.rim.color, light.glint.gain, light.glint.power, space.falloff]) expect(source).toContain(v.toFixed(1))
      expect(source).toContain(`${space.hash[0]}u`)
      expect(source).toContain(`${space.star.threshold}u`)
    }
  })
  // The Rust raster's LIGHT table is compared with this one in tests/unit/production-light.spec.ts.
  test('star hash is lowbias32 of seed ^ index', () => {
    // Reference values computed with 64-bit integer arithmetic.
    const ref = (seed: number, index: number) => {
      let h = BigInt((seed ^ index) >>> 0)
      h = ((h ^ (h >> 16n)) * 0x7feb352dn) & 0xffffffffn
      h = ((h ^ (h >> 15n)) * 0x846ca68bn) & 0xffffffffn
      return Number(h ^ (h >> 16n))
    }
    for (const [s, i] of [[0, 0], [42, 1], [4294967295, 123456], [38, 1920 * 1080 - 1]]) expect(starHash(s, i)).toBe(ref(s, i))
    let stars = 0
    for (let i = 0; i < 1e5; i++) if (starHash(7, i) < space.star.threshold) stars++
    expect(stars / 1e5).toBeCloseTo(6500000 / 2 ** 32, 3)
  })
  test('reference shading and backdrop', () => {
    expect(shade(0, 0, 1, 100, 100, 100, 1)).toEqual([100 * (0.13 + 1.03 * Math.sqrt(0.586)), 100 * (0.13 + 1.03 * Math.sqrt(0.586)), 100 * (0.13 + 1.03 * Math.sqrt(0.586))])
    const [r, g, b] = spaceColor(1, 0, 0, 640, 360, 100)
    expect(g - r).toBeGreaterThan(3)
    expect(b).toBeGreaterThan(g)
  })
})

describe('compact vertices', () => {
  test('octahedral normals stay within 0.005°', () => {
    const out = new Int16Array(2)
    let worst = 0
    for (let k = 0; k < 20000; k++) {
      const z = 2 * ((k * 0.618034) % 1) - 1, a = k * 2.399963, r = Math.sqrt(1 - z * z)
      const v = [r * Math.cos(a), r * Math.sin(a), z]
      octEncode(v[0], v[1], v[2], out, 0)
      const d = octDecode(out[0], out[1])
      worst = Math.max(worst, Math.acos(Math.min(1, v[0] * d[0] + v[1] * d[1] + v[2] * d[2])) * 180 / Math.PI)
    }
    expect(worst).toBeLessThan(0.005)
  })
  test('positions within extent / 65534, indices uint16 when they fit, source untouched', () => {
    const scene = prepare({segments: 128, width: 64, height: 64})
    const before = scene.mesh.positions.slice()
    const c = compactSurface(scene.mesh, scene.extentM)
    expect(c.indices).toBeInstanceOf(Uint16Array)
    expect([...c.indices]).toEqual([...scene.mesh.indices])
    const s16 = new Int16Array(c.vertices)
    let worst = 0
    for (let i = 0; i < c.count; i++) for (let k = 0; k < 3; k++) worst = Math.max(worst, Math.abs(s16[8 * i + k] / 32767 * scene.extentM - scene.mesh.positions[3 * i + k]))
    expect(worst).toBeLessThanOrEqual(scene.extentM / 65534 + 1e-6)
    expect(c.vertices.byteLength).toBe(c.count * 16)
    expect(scene.mesh.positions).toEqual(before)
    const big = prepare({segments: 384, width: 64, height: 64})
    expect(compactSurface(big.mesh, big.extentM).indices).toBeInstanceOf(Uint32Array)
  })
})
