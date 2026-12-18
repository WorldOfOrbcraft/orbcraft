import {surfaceBatch, surfacePainter} from '../../dist/terrain.js'
import {mulberry32 as rng} from './random'

// 0.30 (docs/terrain-perf-0300.md): the surface compositor built with WebAssembly SIMD against the streaming
// TypeScript painter, in the browser's own engine, on random layers with no-data, wrap, odd counts and edge alpha.
type Layers = Parameters<typeof surfacePainter>[0]
function compare(rounds = 40) {
  const random = rng(3004)
  let pixels = 0, different = 0, simd = 0, ts = 0
  for (let round = 0; round < rounds; round++) {
    const width = 2 + Math.floor(random() * 30), height = 2 + Math.floor(random() * 20)
    const bounds: [number, number, number, number] = round % 2 ? [-180, -90, 180, 90] : [100, -10, 260, 70]
    const values = Float32Array.from({length: width * height}, () => {const r = random(); return r < .06 ? NaN : r < .1 ? -9999 : random() * 10000 - 5000})
    const grid = {width, height, bounds, values, noData: -9999}
    const layers: Layers = [
      {id: 's', kind: 'scalar', grid, domain: [-5000, 5000], palette: ['#123', '#0bf', '#fad'], opacity: .6, ...(round % 3 ? {} : {blend: {grid: {...grid, values: values.map(v => v / 2)}, mix: .3}})},
      {id: 'c', kind: 'classes', grid: {...grid, values: values.map(v => Math.abs(Math.round(v / 3000)) % 3)}, opacity: .3, colors: {0: '#abc', 1: '#7c1', 2: '#050'}},
      {id: 'i', kind: 'imagery', grid: {width, height, bounds, rgba: Uint8Array.from({length: width * height * 4}, () => random() < .2 ? 0 : Math.floor(random() * 256))}, opacity: .8},
    ]
    const n = 1 + Math.floor(random() * 4000), a = new Uint8ClampedArray(n * 4)
    for (let i = 0; i < a.length; i++) a[i] = Math.floor(random() * 256)
    const b = a.slice(), points = Array.from({length: n}, (): [number, number] => [random() * 1080 - 540, random() * 200 - 100])
    let start = performance.now()
    const reference = surfacePainter(layers)
    for (let i = 0; i < n; i++) reference(a, i * 4, points[i])
    ts += performance.now() - start
    start = performance.now()
    const batch = surfaceBatch(b, layers)
    for (let i = 0; i < n; i++) batch.paint(b, i * 4, points[i])
    batch.finish()
    simd += performance.now() - start
    pixels += n
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) different++
  }
  const probe = Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11)
  return {pixels, different, simd128: WebAssembly.validate(probe), simdMs: simd, tsMs: ts}
}

Object.assign(window, {surfaceSimdFixture: {compare}})
document.body.dataset.ready = 'true'

declare global {interface Window {surfaceSimdFixture: {compare: typeof compare}}}
