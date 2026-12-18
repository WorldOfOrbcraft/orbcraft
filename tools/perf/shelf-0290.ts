// rtk proxy bun tools/perf/shelf-0290.ts [path/to/earth/8192.i16.gz]
// Sub-grid shelf statistics (src/terrain/cellBathymetry.ts) on force grids of 128, 256, 512 and 1024 columns, and
// what they do for the coastal tsunami amplitude of docs/sim-realism-0280.md finding 4 (docs/terrain-perf-0290.md).
//
// A. The finding's coast: 4000 m ocean, a 1° continental slope (4000 → 150 m) from 28° E, a 1° shelf (150 → 0 m) to
//    the coast at 30° E, land to 150° E. Analytic profile sampled on a 0.01° source; statistics per resolution.
// B. The unmodified solver (createPlanetForces, read only) on the same coast at each resolution, centre-sampled bed as
//    in the finding: the incident and shelf crests within 8 animation seconds (sampled every 0.01 s), and the
//    Green's-law estimate from the incident crest at 4000 m to the shelf depth the statistics of A give.
// C. With the ETOPO 2022 level of the Earth surface pack (8192 × 4096 area samples): shelf area, the share of it
//    hidden in cells whose area-mean depth is deeper than the shelf break, and the cost of the statistics.
import {readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {cellBathymetry, greenLawAmplitude} from '../../src/terrain/cellBathymetry'
import {areaMean, cellOverlap} from '../../src/data/cellOverlap'
import {createPlanetForces} from '../../src/simulation/planetForces'

const R = 6371008.8
const columns = [128, 256, 512, 1024]
const profile = (lon: number) => lon < 28 ? -4000 : lon < 29 ? -4000 + (lon - 28) * 3850 : lon < 30 ? -150 + (lon - 29) * 150 : lon < 150 ? 100 : -4000
const out = (row: object) => console.log(JSON.stringify(row))

// A. A 0.01° area-sample source of the profile (36000 × 18 rows over ±0.9° of latitude, enough for equatorial cells).
const fine = {width: 36000, height: 180, bounds: [-180, -0.9, 180, 0.9] as [number, number, number, number], registration: 'cell' as const}
const fineValues = new Float32Array(fine.width * fine.height)
for (let i = 0; i < fine.width; i++) { const v = profile(-180 + (i + .5) * .01); for (let j = 0; j < fine.height; j++) fineValues[j * fine.width + i] = v }
const source = {...fine, values: fineValues}
const statsOf = new Map<number, ReturnType<typeof cellBathymetry>>()
for (const W of columns) {
  // A band of the global grid: the rows of the 0.01° source around the equator. Shelf width summed along the row.
  const H = W / 2, dLat = 180 / H, rows = Math.max(1, Math.round(1.8 / dLat))
  const target = {width: W, height: rows, bounds: [-180, -rows * dLat / 2, 180, rows * dLat / 2] as [number, number, number, number]}
  const t0 = performance.now(), stats = cellBathymetry(source, target, {radiusM: R}), ms = performance.now() - t0
  statsOf.set(W, stats)
  const y = rows >> 1, cellM = 2 * Math.PI * R / W
  let shelfWidth = 0, depthSum = 0, distSum = 0, widest = 0, cells = 0
  for (let x = 0; x < W; x++) {
    const t = y * W + x, s = stats.shelfFraction[t]
    if (!(s > 0)) continue
    cells++
    shelfWidth += s * cellM; depthSum += s * stats.shelfDepthM[t]; distSum += s * stats.shelfCoastDistanceM[t]
    widest = Math.max(widest, stats.shelfWidthM[t])
  }
  out({part: 'A', columns: W, shelfCells: cells, shelfWidthKm: +(shelfWidth / 1000).toFixed(2), shelfDepthM: +(depthSum / (shelfWidth / cellM)).toFixed(2),
    slopeToCoast: +(depthSum / distSum).toExponential(4), widestShelfKm: +(widest / 1000).toFixed(1), ms: +ms.toFixed(1)})
}
// Analytic: shelf (≤ 200 m) = the 1° shelf plus 50/3850 of a degree of slope; mean depth of that strip.
{
  const shelfDeg = 1 + 50 / 3850, km = shelfDeg * Math.PI * R / 180 / 1000
  const meanDepth = (75 * 1 + 175 * 50 / 3850) / shelfDeg
  out({part: 'A', analytic: true, shelfWidthKm: +km.toFixed(2), shelfDepthM: +meanDepth.toFixed(2), slopeOfShelf: +(150 / (Math.PI * R / 180)).toExponential(4)})
}

// B. The solver at each resolution, then the sub-grid estimate. The incident crest is read where and when no
// reflection from the slope has come back: cells between 18° and 22° E up to 3.2 animation seconds (the crest passes
// 20° E at about 2.3 s; the reflection from 28° E reaches it after 4 s at 8.9° per second).
for (const W of columns) {
  const H = W / 2, elevation = new Float32Array(W * H)
  for (let x = 0; x < W; x++) { const v = profile(-180 + (x + .5) * 360 / W); for (let y = 0; y < H; y++) elevation[y * W + x] = v }
  const forces = createPlanetForces({width: W, height: H, elevation})
  forces.apply({kind: 'tsunami', lon: 0, lat: 0, radiusDeg: 10, strength: 1, bearingDeg: 90})
  const row = H / 2 - 1, peak = new Float32Array(W), early = new Float32Array(W)
  const t0 = performance.now()
  // Sampled every 1/100 animation second: the crest crosses a 1024-column cell in about 1/25 s (8.9° per second).
  for (let s = 0; s < 800; s++) {
    forces.step(.01)
    for (let x = 0; x < W; x++) for (const y of [row, row + 1]) {
      const v = forces.wave[y * W + x]
      if (v > peak[x]) peak[x] = v
      if (s < 320 && v > early[x]) early[x] = v
    }
  }
  const ms = performance.now() - t0
  const lonOf = (x: number) => -180 + (x + .5) * 360 / W, depth = (x: number) => -elevation[row * W + x]
  let incident = 0, shelfCrest = 0
  for (let x = 0; x < W; x++) {
    const lon = lonOf(x)
    if (lon >= 18 && lon <= 22) incident = Math.max(incident, early[x])
    if (lon > 25 && lon < 31 && depth(x) > 0 && depth(x) < 200) shelfCrest = Math.max(shelfCrest, peak[x])
  }
  // The shelf of this coast as the statistics see it: every cell between 25° and 31° E that holds shelf.
  const stats = statsOf.get(W)!, sy = stats.height >> 1
  let area = 0, weighted = 0
  for (let x = 0; x < W; x++) {
    const lon = lonOf(x), s = stats.shelfFraction[sy * W + x]
    if (lon > 25 && lon < 31 && s > 0) { area += s; weighted += s * stats.shelfDepthM[sy * W + x] }
  }
  const shelfDepth = weighted / area
  out({part: 'B', columns: W, incidentCrestM: +incident.toFixed(2), shelfCrestM: +shelfCrest.toFixed(2), solverShelfOverIncident: +(shelfCrest / incident).toFixed(2),
    statsShelfDepthM: +shelfDepth.toFixed(1), greenToStatsDepth: +(greenLawAmplitude(incident, 4000, shelfDepth) / incident).toFixed(2),
    greenTo150: +(greenLawAmplitude(incident, 4000, 150) / incident).toFixed(2), solverMs: +ms.toFixed(0)})
}
// Long-wave transmission over an abrupt step from 4000 to 150 m (Lamb 1932, § 176): 2 / (1 + √(h₂/h₁)), the bound for a
// slope much shorter than the wavelength, where Green's law (slow depth change) no longer holds.
out({part: 'B', analytic: true, green4000to150: +((4000 / 150) ** .25).toFixed(2), stepTransmission: +(2 / (1 + Math.sqrt(150 / 4000))).toFixed(2)})

// C. Earth.
const earthPath = process.argv[2] ?? 'D:/repo/orbcraft/public/packs/solar/surfaces/earth/8192.i16.gz'
let raw: Buffer | undefined
try { raw = gunzipSync(readFileSync(earthPath)) } catch { out({part: 'C', skipped: `cannot read ${earthPath}`}) }
if (raw) {
  const samples = new Int16Array(raw.buffer, raw.byteOffset, raw.byteLength / 2)
  const copy = Int16Array.from(samples.subarray(0, 4096))
  const earth = {width: 8192, height: 4096, bounds: [-180, -90, 180, 90] as [number, number, number, number], registration: 'cell' as const, values: samples, noData: -32768}
  for (const W of columns) {
    const target = {width: W, height: W / 2}
    let t0 = performance.now()
    const overlap = cellOverlap(earth, target)
    const overlapMs = performance.now() - t0
    t0 = performance.now()
    const stats = cellBathymetry(earth, target, {radiusM: R, overlap})
    const statsMs = performance.now() - t0
    t0 = performance.now()
    const bed = areaMean(earth, target, overlap)
    const meanMs = performance.now() - t0
    let shelf = 0, hidden = 0, coastal = 0
    const slopes: number[] = [], widths: number[] = [], depths: number[] = []
    for (let t = 0; t < W * W / 2; t++) {
      const a = overlap.cellArea[(t / W) | 0] * R * R * stats.knownFraction[t], s = stats.shelfFraction[t] * a
      if (!(s > 0)) continue
      shelf += s
      // The solver's bed is the area mean: where it is deeper than the break (or dry), the shelf is not resolved.
      if (!(-bed.values[t] > 0 && -bed.values[t] <= 200)) hidden += s
      if (stats.wetFraction[t] < 1) { coastal++; if (stats.slopeToCoast[t] > 0) slopes.push(stats.slopeToCoast[t]); widths.push(stats.shelfWidthM[t]); depths.push(stats.shelfDepthM[t]) }
    }
    const median = (v: number[]) => { const s = v.filter(Number.isFinite).sort((a, b) => a - b); return s[s.length >> 1] }
    out({part: 'C', columns: W, shelfAreaMkm2: +(shelf / 1e12).toFixed(3), hiddenShare: +(hidden / shelf).toFixed(3), coastalShelfCells: coastal,
      medianSlope: +median(slopes).toExponential(2), medianShelfWidthKm: +(median(widths) / 1000).toFixed(1), medianShelfDepthM: +median(depths).toFixed(1),
      overlapMs: +overlapMs.toFixed(0), statsMs: +statsMs.toFixed(0), areaMeanMs: +meanMs.toFixed(0)})
  }
  out({part: 'C', sourceUnchanged: copy.every((v, i) => v === samples[i])})
}
