#!/usr/bin/env bun
// Benchmarks of src/simulation/planetForces (docs/planet-forces.md): cost of step(1/30) and of each gesture on a
// synthetic planet with continents, on the CPU in the current runtime (TypeScript reference, no worker, no GPU),
// plus the checks that show the timings come from a working simulation: front speed against sqrt(g h) and the
// fluid volume kept to rounding.
//
//   bun tools/perf/planet-forces.ts [--size 512x256] [--frames 240] [--material ocean|rock|ice|magma|gas|star]
//
// Prints the median and 95th percentile per step for a quiet planet, a typical scene and a crowded one, the
// resulting steps per second, the cost of each event kind, the measured tsunami front speed and the volume drift.
import {quantile, median as medianOf} from '../../src/perf/stats'
import {createPlanetForces, PLANET_MATERIALS, type PlanetForceEvent, type PlanetForceKind, type PlanetMaterial} from '../../src/simulation/planetForces'

const args = process.argv.slice(2)
const option = (name: string) => args.includes(name) ? args[args.indexOf(name) + 1] : undefined
const [W, H] = (option('--size') ?? '512x256').split('x').map(Number)
const frames = Number(option('--frames')) || 240
const material = (option('--material') ?? 'ocean') as PlanetMaterial
if (!PLANET_MATERIALS.includes(material)) throw new Error(`--material must be one of ${PLANET_MATERIALS.join(', ')}`)
const radiusM = material === 'gas' ? 69911e3 : material === 'star' ? 695700e3 : 6371008.8

function planet(w: number, h: number) {
  // ridged continents from a few harmonic-like terms: deterministic, about 30 % land
  const e = new Float32Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const lon = (-180 + (x + .5) * 360 / w) * Math.PI / 180, lat = (90 - (y + .5) * 180 / h) * Math.PI / 180
    const v = Math.sin(2 * lon + 1) * Math.cos(lat * 3) + .6 * Math.sin(5 * lon - 2 * lat) + .4 * Math.cos(3 * lat + lon * 7) - .55
    e[y * w + x] = v > 0 ? 2500 * v : 4500 * v - 200
  }
  return e
}
const elevation = planet(W, H)
const create = () => createPlanetForces({width: W, height: H, elevation, material, radiusM})
const pct = (xs: number[], p: number) => quantile(xs, p)!
function frameTimes(setup: (f: ReturnType<typeof createPlanetForces>) => void) {
  const f = create()
  setup(f)
  for (let i = 0; i < 20; i++) f.step(1 / 30)
  const out: number[] = []
  for (let i = 0; i < frames; i++) {const t = performance.now(); f.step(1 / 30); out.push(performance.now() - t)}
  return out
}
const typical = (f: ReturnType<typeof createPlanetForces>) => {
  f.apply({kind: 'impact', lon: 20, lat: 10, radiusDeg: 5, strength: 1})
  f.apply({kind: 'tsunami', lon: -150, lat: -20, radiusDeg: 12, strength: 1, bearingDeg: 60})
  f.apply({kind: 'storm', lon: -60, lat: 18, radiusDeg: 8, strength: 1})
  f.apply({kind: 'volcano', lon: 120, lat: -5, radiusDeg: 3, strength: 1})
}
const crowded = (f: ReturnType<typeof createPlanetForces>) => {
  const kinds: PlanetForceKind[] = ['impact', 'rift', 'tsunami', 'storm', 'volcano', 'uplift', 'erode', 'cool', 'heat', 'quake']
  for (let k = 0; k < 30; k++) f.apply({kind: kinds[k % 10], lon: k * 37 - 180, lat: (k * 23) % 140 - 70, radiusDeg: 4 + k % 9, strength: 1.5, bearingDeg: k * 41})
  for (let k = 0; k < 6; k++) f.apply({kind: 'storm', lon: k * 60 - 170, lat: k % 2 ? 22 : -22, radiusDeg: 10, strength: 1.5})
}
console.log(`planet forces ${W}x${H} ${material}, ${frames} frames of step(1/30), ${typeof Bun === 'undefined' ? 'node' : 'bun ' + Bun.version}`)
for (const [name, setup] of [['quiet', () => {}], ['typical', typical], ['crowded', crowded]] as const) {
  const t = frameTimes(setup)
  const m = medianOf(t)!
  console.log(`  ${name.padEnd(8)} median ${m.toFixed(2)} ms  p95 ${pct(t, .95).toFixed(2)} ms  -> ${m < .01 ? 'idle (nothing to integrate)' : (1000 / m).toFixed(0) + ' steps/s'}`)
}
const events: PlanetForceEvent[] = [
  {kind: 'impact', lon: 20, lat: 10, radiusDeg: 8, strength: 1}, {kind: 'rift', lon: 0, lat: 0, radiusDeg: 30, strength: 1, bearingDeg: 70},
  {kind: 'tsunami', lon: -150, lat: -20, radiusDeg: 15, strength: 1, bearingDeg: 60}, {kind: 'storm', lon: -60, lat: 18, radiusDeg: 8, strength: 1},
  {kind: 'volcano', lon: 120, lat: -5, radiusDeg: 3, strength: 1}, {kind: 'uplift', lon: 60, lat: 40, radiusDeg: 10, strength: 1, bearingDeg: 20},
  {kind: 'erode', lon: 60, lat: 40, radiusDeg: 10, strength: 1}, {kind: 'cool', lon: 20, lat: 10, radiusDeg: 10, strength: 1},
  {kind: 'heat', lon: 20, lat: 10, radiusDeg: 10, strength: 1}, {kind: 'quake', lon: 140, lat: 35, radiusDeg: 10, strength: 1, bearingDeg: 30},
]
const f = create()
const line = events.map(e => {
  const t: number[] = []
  for (let i = 0; i < 7; i++) {const s = performance.now(); f.apply(e); t.push(performance.now() - s)}
  f.reset()
  return `${e.kind} ${medianOf(t)!.toFixed(2)}`
})
console.log(`  apply (ms, radius as listed): ${line.join(', ')}`)
if (material === 'ocean') {
  // check: leading crest of a 4 km deep aqua-planet push, 1 s and 4 s after launch
  const g = createPlanetForces({width: W, height: H})
  g.apply({kind: 'tsunami', lon: 0, lat: 0, radiusDeg: 15, strength: 1, bearingDeg: 90})
  const v0 = g.fluidVolume()
  const crest = () => {
    const y = H >> 1
    for (let x = W - 2; x > W / 2; x--) {
      const v = g.wave[y * W + x], l = g.wave[y * W + x - 1], r = g.wave[y * W + x + 1]
      if (v > .3 && v >= l && v >= r) {const c = l - 2 * v + r; return -180 + (x + .5 + (c < 0 ? .5 * (l - r) / c : 0)) * 360 / W}
    }
    return NaN
  }
  for (let i = 0; i < 30; i++) g.step(1 / 30)
  const a = crest()
  for (let i = 0; i < 90; i++) g.step(1 / 30)
  const speed = (crest() - a) / 3, expected = Math.sqrt(9.81 * 4000) * 5000 / 6371008.8 * 180 / Math.PI
  console.log(`  check: front ${speed.toFixed(2)} deg/s against sqrt(g h) ${expected.toFixed(2)} (${((speed / expected - 1) * 100).toFixed(1)} %), volume drift ${((g.fluidVolume() - v0) / v0).toExponential(1)}`)
}
