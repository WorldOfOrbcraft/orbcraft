// Surface transport hot path (src/simulation/transport/*) on 256 x 128 and 512 x 256: frame time of the engine per scene
// (cold first frame, steady median and p95), the share of each pass, the bytes an engine holds, and an idle frame.
// docs/transport-hot.md explains the numbers; .local/transport-hot/ holds the comparison with the pre-split engine and the
// measured Rust/WASM variant that was not kept.
// Run: rtk proxy bun tools/perf/transport-hot.ts [--json out.json]   (REPEATS=n, default 3; best run by median)
import {cpus} from 'node:os'
import {writeFileSync} from 'node:fs'
import {createPlanetForces, type PlanetForceEvent} from '../../src/simulation/planetForces'
import {createSurfaceTransport, SURFACE_TRANSPORT_TUNING as T} from '../../src/simulation/surfaceTransport'
import {advectSweep} from '../../src/simulation/transport/advect'
import {transportGrid} from '../../src/simulation/transport/grid'
import {publish, relaxAndEncode, smoothStrain} from '../../src/simulation/transport/mix'
import {allocateTransport, createTransportState, markWindRows, scanWind} from '../../src/simulation/transport/state'
import {transportSubsteps} from '../../src/simulation/transport/tuning'

const RAD = Math.PI / 180, R = 6371008.8, DT = 1 / 60
const REPEATS = Number(process.env.REPEATS ?? 3)
type Winds = (readonly [Float32Array, Float32Array])[]

function jets(w: number, h: number, frames: number): Winds {
  const u = new Float32Array(w * h), v = new Float32Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const lat = (90 - (y + .5) * 180 / h) * RAD
    u[y * w + x] = 60 * Math.cos(4 * lat) * Math.cos(lat); v[y * w + x] = 6 * Math.sin(x / w * 31.4) * Math.cos(lat)
  }
  return Array.from({length: frames}, () => [u, v] as const)
}
function forced(w: number, h: number, events: PlanetForceEvent[], frames: number, calm: number): Winds {
  const f = createPlanetForces({width: w, height: h})
  for (const e of events) f.apply(e)
  const out: Winds = []
  for (let k = 0; k < frames; k++) {f.step(DT); out.push([f.windEast.slice(), f.windNorth.slice()])}
  const z = new Float32Array(w * h)
  for (let k = 0; k < calm; k++) out.push([z, z])
  return out
}
const scenes = (w: number, h: number): Record<string, Winds> => ({
  'global jets': jets(w, h, 360),
  'three storms': forced(w, h, [
    {kind: 'storm', lon: 150, lat: 20, radiusDeg: 18, strength: 1.5}, {kind: 'storm', lon: -40, lat: -25, radiusDeg: 14, strength: 1},
    {kind: 'storm', lon: 60, lat: 45, radiusDeg: 10, strength: 1}], 360, 0),
  'polar + seam, then calm': forced(w, h, [{kind: 'storm', lon: 179, lat: 82, radiusDeg: 12, strength: 1.5}, {kind: 'impact', lon: -179.5, lat: -80, radiusDeg: 8, strength: 1}], 300, 120),
})
const quantile = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]

/** The engine, frame by frame. */
function engineRun(w: number, h: number, winds: Winds) {
  const e = createSurfaceTransport({width: w, height: h}), ms: number[] = []
  for (const [u, v] of winds) {const t = performance.now(); e.advance(u, v, DT); ms.push(performance.now() - t)}
  const steady = ms.slice(60).sort((a, b) => a - b)
  return {firstMs: ms[0], medianMs: quantile(steady, .5), p95Ms: quantile(steady, .95), revision: e.revision, active: e.active}
}

/** The same frames pass by pass (the engine's sequence, called directly), summed over the steady frames. */
function passRun(w: number, h: number, winds: Winds) {
  const s = createTransportState(transportGrid(w, h)), calm2 = T.calmWindMs ** 2, sum = {scan: 0, advect: 0, strain: 0, settle: 0}
  allocateTransport(s)
  winds.forEach(([u, v], f) => {
    const t0 = performance.now(), maxS2 = scanWind(s, u, v, calm2)
    s.liveWind = maxS2 > 0
    const t1 = performance.now()
    if (s.liveWind) {
      const tau = DT * T.timeScale, n = transportSubsteps(T, maxS2, tau, R, s.grid.dLatR)
      markWindRows(s)
      const reach = Math.ceil(Math.SQRT2 * Math.sqrt(maxS2) * (tau / n) / R / s.grid.dLatR) + 3
      for (let k = 0; k < n; k++) advectSweep(s, u, v, tau / n, R, calm2, reach)
    }
    const t2 = performance.now()
    smoothStrain(s, DT, T.maxStrain, T.strainTimeS)
    const t3 = performance.now()
    const delta = relaxAndEncode(s, DT, 1 / T.mixTimeS, calm2, T, u, v)
    if (delta >= T.settleRad || (s.dirtyRows === 0 && !s.liveWind && s.publishedRows > 0)) publish(s)
    const t4 = performance.now()
    if (f >= 60) {sum.scan += t1 - t0; sum.advect += t2 - t1; sum.strain += t3 - t2; sum.settle += t4 - t3}
  })
  const frames = winds.length - 60
  return Object.fromEntries(Object.entries(sum).map(([k, v]) => [k, +(v / frames).toFixed(3)]))
}

const rows: Record<string, unknown>[] = []
for (const [w, h] of [[256, 128], [512, 256]] as const) {
  for (const [scene, winds] of Object.entries(scenes(w, h))) {
    const runs = Array.from({length: REPEATS}, () => engineRun(w, h, winds)), best = runs.reduce((a, b) => b.medianMs < a.medianMs ? b : a)
    const row = {grid: `${w}x${h}`, scene, firstMs: +best.firstMs.toFixed(2), medianMs: +best.medianMs.toFixed(3), p95Ms: +best.p95Ms.toFixed(3),
      repeatMedians: runs.map(r => +r.medianMs.toFixed(3)), passMs: passRun(w, h, winds), revisions: best.revision, activeAtEnd: best.active}
    rows.push(row)
    console.log(`${row.grid} ${scene.padEnd(24)} median ${String(row.medianMs).padStart(6)} ms  p95 ${String(row.p95Ms).padStart(6)}  first ${String(row.firstMs).padStart(6)}  passes ${JSON.stringify(row.passMs)}`)
  }
  // idle: no wind, nothing displaced; nothing is published or allocated
  const e = createSurfaceTransport({width: w, height: h}), z = new Float32Array(w * h), ms: number[] = []
  for (let k = 0; k < 600; k++) {const t = performance.now(); e.advance(z, z, DT); if (k >= 60) ms.push(performance.now() - t)}
  ms.sort((a, b) => a - b)
  const state = createTransportState(transportGrid(w, h)), bytes = () => Object.values(state).reduce((n: number, v) => n + (ArrayBuffer.isView(v) ? v.byteLength : 0), 0)
  const idleBytes = bytes(); allocateTransport(state)
  const idle = {grid: `${w}x${h}`, scene: 'idle', medianMs: +quantile(ms, .5).toFixed(4), revisions: e.revision, engineBytesIdle: idleBytes, engineBytesLive: bytes()}
  rows.push(idle)
  console.log(`${idle.grid} idle median ${idle.medianMs} ms, revisions ${idle.revisions}; engine holds ${(idleBytes / 2 ** 20).toFixed(2)} MiB idle, ${(idle.engineBytesLive / 2 ** 20).toFixed(2)} MiB after the first wind`)
}
const out = process.argv.indexOf('--json')
if (out > 0) writeFileSync(process.argv[out + 1], JSON.stringify({date: new Date().toISOString().slice(0, 10), bun: Bun.version, cpu: cpus()[0]?.model, repeats: REPEATS, rows}, null, 1))
