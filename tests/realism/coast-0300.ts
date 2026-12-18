// Coastal tsunami estimate of docs/sim-0300.md §7 on the coast of docs/sim-realism-0280.md finding 4, at 128, 256,
// 512 and 1024 columns. Same coast, solver run and sampling as part B of tools/perf/shelf-0290.ts (docs/terrain-perf-0290.md).
//
//   rtk proxy bun tests/realism/coast-0300.ts
import {cellBathymetry, greenLawAmplitude} from '../../src/terrain/cellBathymetry'
import {createPlanetForces} from '../../src/simulation/planetForces'
import {coastalWave} from '../../src/simulation/coastalWave'

const R = 6371008.8
const columns = (process.argv[2] ?? '128,256,512,1024').split(',').map(Number)
const profile = (lon: number) => lon < 28 ? -4000 : lon < 29 ? -4000 + (lon - 28) * 3850 : lon < 30 ? -150 + (lon - 29) * 150 : lon < 150 ? 100 : -4000
const out = (row: object) => console.log(JSON.stringify(row))

// 0.01° area samples of the profile over ±0.9° of latitude, as in tools/perf/shelf-0290.ts part A.
const fine = {width: 36000, height: 180, bounds: [-180, -0.9, 180, 0.9] as [number, number, number, number], registration: 'cell' as const}
const values = new Float32Array(fine.width * fine.height)
for (let i = 0; i < fine.width; i++) {const v = profile(-180 + (i + .5) * .01); for (let j = 0; j < fine.height; j++) values[j * fine.width + i] = v}
const source = {...fine, values}
const copy = values.slice()

for (const W of columns) {
  const H = W / 2, elevation = new Float32Array(W * H)
  for (let x = 0; x < W; x++) {const v = profile(-180 + (x + .5) * 360 / W); for (let y = 0; y < H; y++) elevation[y * W + x] = v}
  const forces = createPlanetForces({width: W, height: H, elevation})
  forces.apply({kind: 'tsunami', lon: 0, lat: 0, radiusDeg: 10, strength: 1, bearingDeg: 90})
  const row = H / 2 - 1, peak = new Float32Array(W * H), early = new Float32Array(W)
  for (let s = 0; s < 800; s++) {
    forces.step(.01)
    for (const y of [row, row + 1]) for (let x = 0; x < W; x++) {
      const t = y * W + x, v = forces.wave[t]
      if (v > peak[t]) peak[t] = v
      if (s < 320 && v > early[x]) early[x] = v
    }
  }
  const lonOf = (x: number) => -180 + (x + .5) * 360 / W, depth = (x: number) => -elevation[row * W + x]
  let incident = 0, solverShelf = 0
  for (let x = 0; x < W; x++) {
    const lon = lonOf(x)
    if (lon >= 18 && lon <= 22) incident = Math.max(incident, early[x])
    if (lon > 25 && lon < 31 && depth(x) > 0 && depth(x) < 200) solverShelf = Math.max(solverShelf, peak[row * W + x])
  }
  // Statistics on the solver's own grid; only the rows the source covers are known.
  const t0 = performance.now()
  const stats = cellBathymetry(source, {width: W, height: H}, {radiusM: R})
  const statsMs = performance.now() - t0
  // The coastal cells of the solver's rows, between 25° and 31° E. The coast's estimate is the shelf-area-weighted mean
  // of the cells' estimates (each at its own shelf depth), the coast's shelf depth the same mean of their depths.
  const coastOf = (field: Float32Array, amplitude: 'peak' | 'incident') => {
    const c = coastalWave(field, elevation, stats, {amplitude})
    let area = 0, green = 0, step = 0, depth = 0, cells = 0, runup = 0, breaking = 0
    for (let x = 0; x < W; x++) {
      const t = row * W + x, lon = lonOf(x)
      if (!(lon > 25 && lon < 31) || !(c.greenM[t] > 0)) continue
      const s = stats.shelfFraction[t]
      cells++; area += s; green += s * c.greenM[t]; step += s * c.stepM[t]; depth += s * c.targetDepthM[t]
      if (c.runupM[t] > runup) {runup = c.runupM[t]; breaking = c.breaking[t]}
    }
    return {green: green / area, step: step / area, depth: depth / area, cells, runup, breaking}
  }
  const t1 = performance.now(), fromPeak = coastOf(peak, 'peak'), rawPeak = coastOf(peak, 'incident'), coastMs = performance.now() - t1
  // The incident wave alone: the same run over the open ocean (no slope, no reflection), its running peak.
  const open = createPlanetForces({width: W, height: H, elevation: new Float32Array(W * H).fill(-4000)})
  open.apply({kind: 'tsunami', lon: 0, lat: 0, radiusDeg: 10, strength: 1, bearingDeg: 90})
  const incidentField = new Float32Array(W * H)
  for (let s = 0; s < 800; s++) {
    open.step(.01)
    for (const y of [row, row + 1]) for (let x = 0; x < W; x++) {const t = y * W + x; if (open.wave[t] > incidentField[t]) incidentField[t] = open.wave[t]}
  }
  const fromIncident = coastOf(incidentField, 'incident')
  const r2 = (v: number) => +v.toFixed(2)
  out({columns: W, incidentM: r2(incident), solverShelfM: r2(solverShelf), solverRatio: r2(solverShelf / incident), coastalCells: fromPeak.cells,
    shelfDepthM: +fromPeak.depth.toFixed(1), greenFromIncidentRatio: r2(greenLawAmplitude(incident, 4000, fromPeak.depth) / incident),
    peak: {greenRatio: r2(fromPeak.green / incident), stepRatio: r2(fromPeak.step / incident), runupM: +fromPeak.runup.toFixed(0), breaking: fromPeak.breaking},
    peakAsIncident: {greenRatio: r2(rawPeak.green / incident), stepRatio: r2(rawPeak.step / incident)},
    incidentField: {greenRatio: r2(fromIncident.green / incident), stepRatio: r2(fromIncident.step / incident)},
    statsMs: +statsMs.toFixed(0), coastMs: +coastMs.toFixed(2)})
}
out({sourceUnchanged: copy.every((v, i) => Object.is(v, values[i])), green4000to150: +((4000 / 150) ** .25).toFixed(2), step4000to150: +(2 / (1 + Math.sqrt(150 / 4000))).toFixed(2)})
