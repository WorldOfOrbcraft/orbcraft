import {expect, test} from 'bun:test'
import {compiler} from '../../src/native/compute'
import productionBinary from '../../src/native/productionBinary'
import {valueNoiseHeight, valueNoiseTerrain} from '../../src/terrain/valueNoise'

// 0.41: the value-noise entry runs a TypeScript port of native/compute/production.rs `generate`; the kernel stays the
// reference. Heights are compared as doubles at random directions and seeds, and the grid as the kernel's grid was made.
interface Surface extends WebAssembly.Exports {memory: WebAssembly.Memory; allocate(n: number): number; heights(): number; generate(seed: number): void}
const kernel = compiler<Surface>(productionBinary)()
let seed = 41
const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648

/** The kernel's heights for n longitudes of the given sines and cosines and n / 2 + 1 latitudes. */
function kernelHeights(n: number, angles: Float64Array, s: number) {
  const pointer = kernel.allocate(n)
  new Float64Array(kernel.memory.buffer, pointer, 3 * n + 2).set(angles)
  kernel.generate(s >>> 0)
  return new Float64Array(kernel.memory.buffer, kernel.heights(), 2 + n * (n / 2 - 1)).slice()
}

test('valueNoiseHeight gives the kernel\'s doubles at random directions, seeds and lattice edges', () => {
  let compared = 0
  for (let round = 0; round < 40; round++) {
    const n = 12 + 2 * Math.floor(random() * 60), angles = new Float64Array(3 * n + 2)
    // Random sines and cosines (not unit pairs: the kernel takes them as given), some on lattice edges.
    for (let i = 0; i < angles.length; i++) angles[i] = round % 4 === 0 ? Math.round((random() - .5) * 8) / 4 : (random() - .5) * 2.2
    const s = round % 5 === 0 ? 0xffffffff - round : Math.floor(random() * 2 ** 32)
    const heights = kernelHeights(n, angles, s)
    let index = 0
    for (let j = 0; j <= n / 2; j++) {
      const y = angles[2 * (n + j)], r = angles[2 * (n + j) + 1]
      for (let i = 0, len = j === 0 || j === n / 2 ? 1 : n; i < len; i++, index++) {
        expect(Object.is(valueNoiseHeight(r * angles[2 * i], y, r * angles[2 * i + 1], s | 0), heights[index])).toBe(true)
        compared++
      }
    }
  }
  expect(compared).toBeGreaterThan(20_000)
})

test('valueNoiseTerrain lays out the kernel\'s surface as before', () => {
  for (const [n, s] of [[12, 0], [48, 7], [96, 0xdeadbeef], [360, 123456789], [768, 42]] as const) {
    const angles = new Float64Array(3 * n + 2)
    for (let i = 0; i < n; i++) {const a = (i * 360 / n - 180) * Math.PI / 180; angles[2 * i] = Math.sin(a); angles[2 * i + 1] = Math.cos(a)}
    for (let j = 0; j <= n / 2; j++) {const a = (90 - j * 180 / (n / 2)) * Math.PI / 180; angles[2 * (n + j)] = Math.sin(a); angles[2 * (n + j) + 1] = Math.cos(a)}
    const heights = kernelHeights(n, angles, s), rows = n / 2 + 1, width = n + 1, expected = new Float32Array(width * rows)
    expected.fill(heights[0], 0, width)
    for (let j = 1; j < rows - 1; j++) {
      const row = j * width, ring = 1 + (j - 1) * n
      for (let i = 0; i < n; i++) expected[row + i] = heights[ring + i]
      expected[row + n] = heights[ring]
    }
    expected.fill(heights[heights.length - 1], (rows - 1) * width)
    const grid = valueNoiseTerrain({seed: s, segments: n})
    expect(grid.width).toBe(width); expect(grid.height).toBe(rows)
    expect(Buffer.from(grid.values.buffer).equals(Buffer.from(expected.buffer))).toBe(true)
  }
})
