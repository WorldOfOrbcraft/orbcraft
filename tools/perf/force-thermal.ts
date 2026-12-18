// Benchmark and bit-for-bit check of planet heat transport (src/simulation/planetForces/thermal.ts, docs/thermal-perf.md).
//
//   bun tools/perf/force-thermal.ts --ref .local/thermal-perf/baseline-thermal.ts [--grids 256,512,1024]
//     [--rounds 5] [--frames 60] [--only kernel|frame] [--scenario name] [--out file.jsonl]
//   bun tools/perf/force-thermal.ts --ref <path> --bundle out.mjs   then   node out.mjs [same options]
//
// Kernel: both layers run advect + exchange on identical copies of each scenario for several frames. Every call is
// compared bit for bit (f32 heat, f64 peak), then each round times the two in alternating order on fresh copies.
// Frame: two complete simulations, one per layer, take the same gestures. step(1/30) is timed in alternating order
// and every published plane is compared after each frame. A checkpoint is restored and replayed for both.
// Bun replaces the layer inside planetForces.ts by rewriting its import while loading; --bundle does the same with
// Bun.build for Node, so V8 runs the identical script.
import {appendFileSync, writeFileSync} from 'node:fs'
import {dirname, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createForceGrid, type ForceGrid} from '../../src/simulation/planetForces/grid'
import {materialModel, type PlanetMaterial} from '../../src/simulation/planetForces/materials'
import type {PlanetForceEvent, PlanetForces} from '../../src/simulation/planetForces'

type Layer = {
  boilCap: number
  advect(seconds: number, heat: Float32Array, scratch: Float32Array, wet: Uint8Array, depth: Float32Array, u: Float32Array, v: Float32Array): void
  exchange(seconds: number, heat: Float32Array, wet: Uint8Array, depth: Float32Array, fresh?: Float32Array): number
}
type Factory = (g: ForceGrid, m: ReturnType<typeof materialModel>) => Layer
interface Loaded {candidate: Factory; reference: Factory; createPlanetForces: (o: object) => PlanetForces}

const args = process.argv.slice(2)
const opt = (k: string, d?: string) => {const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d}
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..').replaceAll('\\', '/')
const box = globalThis as unknown as {__thermal?: Loaded; __thermalPick?: 'candidate' | 'reference'; __thermalHook?: (l: Layer) => Layer}

// ---- loading ------------------------------------------------------------------------------------------------
function proxySource(ref: string) {
  return `import {createThermalLayer as candidate} from ${JSON.stringify(ROOT + '/src/simulation/planetForces/thermal.ts')}
import {createThermalLayer as reference} from ${JSON.stringify(ref)}
const box = globalThis as any
box.__thermalFactories = {candidate, reference}
export function createThermalLayer(g: any, m: any) {
  const layer = (box.__thermalPick === 'reference' ? reference : candidate)(g, m)
  return box.__thermalHook ? box.__thermalHook(layer) : layer
}
`
}
const rewrite = (proxy: string) => ({
  name: 'thermal-swap',
  setup(b: {onLoad: (o: {filter: RegExp}, f: (a: {path: string}) => Promise<{loader: 'ts'; contents: string}>) => void}) {
    b.onLoad({filter: /simulation[\\/]planetForces\.ts$/}, async a => {
      const text = await Bun.file(a.path).text()
      if (!text.includes("'./planetForces/thermal'")) throw new Error('planetForces.ts no longer imports ./planetForces/thermal')
      return {loader: 'ts', contents: text.replace("'./planetForces/thermal'", JSON.stringify(proxy))}
    })
  },
})
async function prepare(ref: string) {
  const dir = ROOT + '/.local/thermal-perf'
  const proxy = dir + '/proxy.ts'
  await Bun.write(proxy, proxySource(resolve(ref).replaceAll('\\', '/')))
  return {dir, proxy}
}

// ---- scenarios -----------------------------------------------------------------------------------------------
interface State {heat: Float32Array; scratch: Float32Array; wet: Uint8Array; depth: Float32Array; u: Float32Array; v: Float32Array; fresh?: Float32Array}
interface Kernel {name: string; material: PlanetMaterial; seconds: number; frames?: number; make(g: ForceGrid): State}
const RADIUS: Record<PlanetMaterial, number> = {ocean: 6371008.8, rock: 3389500, ice: 2634100, magma: 6371008.8, gas: 69911e3, star: 695700e3}
const DEG = Math.PI / 180
const lonOf = (g: ForceGrid, x: number) => -180 + (x + .5) * 360 / g.W
const latOf = (g: ForceGrid, y: number) => 90 - (y + .5) * 180 / g.H
function relief(g: ForceGrid) {
  const e = new Float32Array(g.N)
  for (let y = 0; y < g.H; y++) for (let x = 0; x < g.W; x++) {
    const lon = lonOf(g, x) * DEG, lat = latOf(g, y) * DEG
    const v = Math.sin(2 * lon + 1) * Math.cos(lat * 3) + .6 * Math.sin(5 * lon - 2 * lat) + .4 * Math.cos(3 * lat + lon * 7) - .55
    e[y * g.W + x] = v > 0 ? 2500 * v : 4500 * v - 200
  }
  return e
}
function base(g: ForceGrid, speed: number, global: boolean, column?: (i: number, x: number, y: number) => number): State {
  const e = relief(g), s: State = {heat: new Float32Array(g.N), scratch: new Float32Array(g.N), wet: new Uint8Array(g.N),
    depth: new Float32Array(g.N), u: new Float32Array(g.N), v: new Float32Array(g.N)}
  for (let y = 0; y < g.H; y++) for (let x = 0; x < g.W; x++) {
    const i = y * g.W + x, lon = lonOf(g, x) * DEG, lat = latOf(g, y) * DEG
    const wet = global || e[i] < 0
    s.wet[i] = wet ? 1 : 0
    s.depth[i] = global ? 8000 : column ? column(i, x, y) : wet ? -e[i] : 0
    // a jet and an eddy field; dry cells carry no current
    s.u[i] = wet ? speed * (Math.cos(3 * lat) + .4 * Math.sin(5 * lon + 2 * lat)) : 0
    s.v[i] = wet ? speed * .6 * Math.sin(4 * lon - lat) * Math.cos(lat) : 0
    s.scratch[i] = .123 // the host's earlier use of its scratch plane
  }
  return s
}
function disc(g: ForceGrid, s: State, lon0: number, lat0: number, r: number, peak: number) {
  const c0 = Math.cos(lat0 * DEG)
  for (let y = 0; y < g.H; y++) for (let x = 0; x < g.W; x++) {
    const lat = latOf(g, y) * DEG, lon = lonOf(g, x) * DEG
    const d = Math.acos(Math.min(1, Math.sin(lat) * Math.sin(lat0 * DEG) + Math.cos(lat) * c0 * Math.cos(lon - lon0 * DEG))) / DEG
    if (d < r) s.heat[y * g.W + x] += peak * (1 - d / r * .7)
  }
}
const sweepAll = (g: ForceGrid, s: State, f: (lat: number, lon: number) => number) => {
  for (let y = 0; y < g.H; y++) for (let x = 0; x < g.W; x++) s.heat[y * g.W + x] = f(latOf(g, y), lonOf(g, x))
}
const bitsTo = (b: number) => new Float32Array(new Uint32Array([b]).buffer)[0]
const SEC = 10000 / 30
const kernels: Kernel[] = [
  {name: 'sparse-ocean', material: 'ocean', seconds: SEC, make: g => {const s = base(g, 2, false); disc(g, s, 120, -5, 3, .9); disc(g, s, -30, -30, 4, .5); return s}},
  {name: 'sparse-gas', material: 'gas', seconds: SEC, make: g => {const s = base(g, 60, true); disc(g, s, 120, -5, 3, .9); return s}},
  {name: 'hemisphere-gas', material: 'gas', seconds: SEC, make: g => {const s = base(g, 60, true); sweepAll(g, s, (lat, lon) => lat > 0 ? .3 + .2 * Math.sin(lon * DEG * 3) : 0); return s}},
  {name: 'dense-gas', material: 'gas', seconds: SEC, make: g => {const s = base(g, 60, true); sweepAll(g, s, (lat, lon) => .4 + .3 * Math.sin(lon * DEG * 2 + lat * DEG)); return s}},
  {name: 'dense-star', material: 'star', seconds: SEC, make: g => {const s = base(g, 2e4, true); sweepAll(g, s, (lat, lon) => .5 + .4 * Math.cos(lon * DEG + lat * DEG * 3)); return s}},
  {name: 'dense-ocean', material: 'ocean', seconds: SEC, make: g => {const s = base(g, 2, false); sweepAll(g, s, (lat, lon) => .2 + .1 * Math.sin(lon * DEG * 5)); return s}},
  // two anomalies meet across the north pole and the date line
  ...(['gas', 'ocean'] as const).map(material => ({name: 'pole-dateline-' + material, material, seconds: SEC, make: (g: ForceGrid) => {
    const s = base(g, material === 'gas' ? 80 : 3, material === 'gas', material === 'gas' ? undefined : () => 3000)
    if (material === 'ocean') s.wet.fill(1)
    for (let i = 0; i < g.N; i++) {const lon = lonOf(g, i % g.W); s.u[i] = lon > 0 ? 40 : -40; s.v[i] = Math.abs(lon) > 170 ? 25 : -5}
    if (material === 'ocean') for (let i = 0; i < g.N; i++) {s.u[i] /= 20; s.v[i] /= 20}
    disc(g, s, 179.5, 87, 4, .8); disc(g, s, -179.5, 86, 4, -.6); disc(g, s, 0, -88.5, 3, .7); return s}})),
  {name: 'shallow-magma', material: 'magma', seconds: SEC, make: g => {
    const s = base(g, 1.5, false, (i, x, y) => [.01, .4, 3, 9, 20][(x * 7 + y * 3) % 5]); disc(g, s, 20, 10, 6, .95); return s}},
  {name: 'depth-contrast', material: 'ocean', seconds: SEC, make: g => {
    const s = base(g, 2.5, false, (i, x, y) => (x + y) % 2 ? .05 : 4000); disc(g, s, -150, -20, 6, .7); return s}},
  {name: 'signed-ocean', material: 'ocean', seconds: SEC, make: g => {const s = base(g, 2, false); disc(g, s, 60, 5, 5, .8); disc(g, s, 66, 5, 5, -.9); return s}},
  {name: 'fast16-gas', material: 'gas', seconds: SEC, make: g => {const s = base(g, 9e4, true); disc(g, s, 10, 60, 8, .9); disc(g, s, -100, -70, 8, -.5); return s}},
  {name: 'fast16-ocean', material: 'ocean', seconds: SEC, make: g => {const s = base(g, 300, false); disc(g, s, -150, -20, 8, .9); return s}},
  {name: 'empty', material: 'gas', seconds: SEC, make: g => base(g, 40, true)},
  {name: 'still', material: 'ocean', seconds: SEC, make: g => {const s = base(g, 0, false); disc(g, s, 120, -5, 3, .9); return s}},
  {name: 'dry-heat', material: 'ocean', seconds: SEC, make: g => {const s = base(g, 2, false); for (let i = 0; i < g.N; i += 97) if (!s.wet[i]) s.heat[i] = .9; return s}},
  {name: 'nan-heat', material: 'ocean', seconds: SEC, make: g => {
    const s = base(g, 2, false); disc(g, s, -150, -20, 5, .6)
    const wet = [...s.wet.keys()].filter(i => s.wet[i]), dry = [...s.wet.keys()].filter(i => !s.wet[i])
    const odd = [bitsTo(0x7fc00001), bitsTo(0x7f800001), bitsTo(0xffc00000), Infinity, -Infinity, 3e38, -3e38, 1e-45, -0]
    odd.forEach((x, k) => {s.heat[wet[1000 + 37 * k]] = x; s.heat[dry[500 + 41 * k]] = x}); return s}},
  {name: 'nan-wind', material: 'gas', seconds: SEC, make: g => {const s = base(g, 30, true); disc(g, s, 0, 0, 5, .5); s.u[g.N >> 1] = NaN; s.v[g.N >> 2] = Infinity; return s}},
  {name: 'fresh-deposit', material: 'magma', seconds: SEC, make: g => {
    const s = base(g, 1, false); disc(g, s, 20, 10, 4, .5); s.fresh = new Float32Array(g.N)
    for (let i = 0; i < g.N; i += 13) s.fresh[i] = (i % 7) * .002
    s.fresh[17 * 13] = NaN; s.fresh[19 * 13] = -.1; return s}},
  ...([Infinity, NaN, 0, -5, 1e300, 1e-9] as const).map(seconds => ({name: 'seconds-' + seconds, material: 'gas' as const, seconds, frames: 2,
    make: (g: ForceGrid) => {const s = base(g, 30, true); disc(g, s, 30, 30, 5, .5); return s}})),
]

const clone = (s: State): State => ({heat: s.heat.slice(), scratch: s.scratch.slice(), wet: s.wet.slice(), depth: s.depth.slice(),
  u: s.u.slice(), v: s.v.slice(), fresh: s.fresh?.slice()})
// Every bit must match, except that NaN equals NaN: JSC changes the sign and payload of a NaN that the reference
// itself writes depending on which compiler tier ran the loop (docs/thermal-perf.md). Those cases are counted apart.
let nanPayloads = 0
function sameBits(a: Float32Array, b: Float32Array) {
  const x = new Uint32Array(a.buffer, a.byteOffset, a.length), y = new Uint32Array(b.buffer, b.byteOffset, b.length)
  let n = 0
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) {
    if (a[i] !== a[i] && b[i] !== b[i]) nanPayloads++
    else n++
  }
  return n
}
const samePeak = (a: number, b: number) => Object.is(a, b) || (a !== a && b !== b)

function frame(layer: Layer, s: State, seconds: number) {
  layer.advect(seconds, s.heat, s.scratch, s.wet, s.depth, s.u, s.v)
  return layer.exchange(seconds, s.heat, s.wet, s.depth, s.fresh)
}
const median = (a: number[]) => {const s = [...a].sort((x, y) => x - y); return s[s.length >> 1] ?? 0}

function runKernel(L: Loaded, k: Kernel, W: number, rounds: number, frames: number, record: (r: object) => void) {
  const g = createForceGrid(W, W / 2, RADIUS[k.material]), m = materialModel(k.material)
  const ref = L.reference(g, m), cand = L.candidate(g, m)
  const init = k.make(g)
  const n = k.frames ?? frames
  // equivalence: every call, then a replay of the second half from a saved state
  const a = clone(init), b = clone(init)
  let differ = 0, peaks = 0, live = 0, saved: State | undefined
  nanPayloads = 0
  const trail: Float32Array[] = []
  for (let f = 0; f < n; f++) {
    if (f === n >> 1) saved = clone(b)
    ref.advect(k.seconds, a.heat, a.scratch, a.wet, a.depth, a.u, a.v)
    cand.advect(k.seconds, b.heat, b.scratch, b.wet, b.depth, b.u, b.v)
    differ += sameBits(a.heat, b.heat)
    if (!samePeak(ref.exchange(k.seconds, a.heat, a.wet, a.depth, a.fresh), cand.exchange(k.seconds, b.heat, b.wet, b.depth, b.fresh))) peaks++
    differ += sameBits(a.heat, b.heat)
    if (f >= n >> 1) trail.push(b.heat.slice())
  }
  for (let i = 0; i < g.N; i++) if (b.heat[i] !== 0) live++
  let replay = 0
  for (let f = n >> 1, t = 0; f < n; f++, t++) {frame(cand, saved!, k.seconds); replay += sameBits(saved!.heat, trail[t])}
  // timing, alternating order on fresh copies
  const time = {ref: [] as number[], cand: [] as number[], refA: [] as number[], candA: [] as number[]}
  for (let r = 0; r <= rounds; r++) for (const which of r % 2 ? ['cand', 'ref'] as const : ['ref', 'cand'] as const) {
    const layer = which === 'ref' ? ref : cand, s = clone(init)
    let all = 0, adv = 0
    for (let f = 0; f < n; f++) {
      const t0 = performance.now()
      layer.advect(k.seconds, s.heat, s.scratch, s.wet, s.depth, s.u, s.v)
      const t1 = performance.now()
      layer.exchange(k.seconds, s.heat, s.wet, s.depth, s.fresh)
      const t2 = performance.now()
      all += t2 - t0; adv += t1 - t0
    }
    if (r) {time[which].push(all / n); time[which === 'ref' ? 'refA' : 'candA'].push(adv / n)}
  }
  const row = {kind: 'kernel', engine: ENGINE, grid: `${W}x${W / 2}`, scenario: k.name, frames: n, differ, peaks, replay, nonzero: live, nanPayloads,
    refMs: median(time.ref), candMs: median(time.cand), refAdvectMs: median(time.refA), candAdvectMs: median(time.candA)}
  record(row)
  return differ + peaks + replay
}

// ---- complete frames --------------------------------------------------------------------------------------------
interface Scene {name: string; material: PlanetMaterial; events: PlanetForceEvent[]}
const ev = (kind: PlanetForceEvent['kind'], lon: number, lat: number, radiusDeg: number, strength = 1, bearingDeg?: number): PlanetForceEvent =>
  ({kind, lon, lat, radiusDeg, strength, bearingDeg})
const local = [ev('volcano', 120, -5, 3), ev('heat', -30, -30, 4), ev('tsunami', -150, -20, 12, 1, 60), ev('storm', -60, 18, 8)]
const scenes: Scene[] = [
  {name: 'local', material: 'ocean', events: local},
  {name: 'local', material: 'magma', events: local},
  {name: 'local', material: 'gas', events: [ev('heat', 120, -5, 4, 2), ev('impact', -30, 40, 3), ev('storm', -60, 18, 8, 2)]},
  {name: 'local', material: 'star', events: [ev('heat', 120, -5, 4, 2), ev('impact', -30, 40, 3)]},
  {name: 'local', material: 'rock', events: [ev('volcano', 120, -5, 3), ev('heat', -30, -30, 4)]},
  {name: 'hemisphere', material: 'gas', events: [ev('heat', 0, 90, 90, 2), ev('storm', 40, 30, 15, 3)]},
  {name: 'sphere', material: 'gas', events: [ev('heat', 0, 90, 90, 2), ev('heat', 0, -90, 90, 2), ev('storm', 40, 30, 15, 3)]},
  {name: 'sphere', material: 'ocean', events: [ev('heat', 0, 90, 90, 2), ev('heat', 0, -90, 90, 2), ev('tsunami', 20, 0, 20, 2)]},
  {name: 'pole-dateline', material: 'gas', events: [ev('heat', 179.5, 86, 5, 2), ev('heat', -179.5, 85, 5, 2), ev('storm', 180, 80, 10, 3)]},
  {name: 'pole-dateline', material: 'ocean', events: [ev('heat', 179.5, -66, 5, 2), ev('tsunami', -179.5, -64, 8, 2, 10), ev('volcano', 179.8, -65, 2)]},
]
const PLANES = ['heat', 'wave', 'water', 'windEast', 'windNorth', 'heightDelta', 'shake'] as const
function planes(f: PlanetForces) {
  const out: Float32Array[] = PLANES.map(p => (f as unknown as Record<string, Float32Array>)[p].slice())
  if (f.groundElevationM) out.push(f.groundElevationM.slice())
  return out
}
function diffPlanes(a: Float32Array[], b: Float32Array[]) {let n = 0; for (let i = 0; i < a.length; i++) n += sameBits(a[i], b[i]); return n}
const motionKey = (f: PlanetForces) => JSON.stringify(f.motion(), (_, v) => typeof v === 'number' && !Number.isFinite(v) ? String(v) : v)

function runFrame(L: Loaded, sc: Scene, W: number, frames: number, record: (r: object) => void) {
  const elevation = relief(createForceGrid(W, W / 2, 1))
  const make = (pick: 'candidate' | 'reference') => {
    box.__thermalPick = pick
    const t = {ms: 0, advect: 0, fresh: 0}
    box.__thermalHook = l => ({boilCap: l.boilCap,
      advect(...x) {const s = performance.now(); l.advect(...x); const d = performance.now() - s; t.ms += d; t.advect += d},
      exchange(...x) {const s = performance.now(); const r = l.exchange(...x); t.ms += performance.now() - s; if (x[4]) t.fresh++; return r}})
    const f = L.createPlanetForces({width: W, height: W / 2, elevation, material: sc.material, radiusM: RADIUS[sc.material]})
    box.__thermalHook = undefined
    for (const e of sc.events) f.apply(e)
    return {f, t}
  }
  const ref = make('reference'), cand = make('candidate')
  let differ = 0, motion = 0
  nanPayloads = 0
  const step = (x: typeof ref) => {const s = performance.now(); x.f.step(1 / 30); return performance.now() - s}
  for (let i = 0; i < 10; i++) {step(ref); step(cand)}
  differ += diffPlanes(planes(ref.f), planes(cand.f))
  const back = [ref.f.checkpoint(), cand.f.checkpoint()]
  const tr = {ref: [] as number[], cand: [] as number[], refHeat: [] as number[], candHeat: [] as number[], refAdvect: [] as number[], candAdvect: [] as number[]}
  const trail: Float32Array[][] = []
  for (let i = 0; i < frames; i++) {
    for (const [name, x] of (i % 2 ? [['cand', cand], ['ref', ref]] : [['ref', ref], ['cand', cand]]) as ['ref' | 'cand', typeof ref][]) {
      const before = x.t.ms, adv = x.t.advect, ms = step(x)
      tr[name].push(ms); tr[name === 'ref' ? 'refHeat' : 'candHeat'].push(x.t.ms - before)
      tr[name === 'ref' ? 'refAdvect' : 'candAdvect'].push(x.t.advect - adv)
    }
    const p = planes(cand.f)
    differ += diffPlanes(planes(ref.f), p)
    if (motionKey(ref.f) !== motionKey(cand.f)) motion++
    if (i < 12) trail.push(p)
  }
  // restore both, replay twelve frames, and compare with the first pass and with each other
  let replay = 0
  back[0](); back[1]()
  for (let i = 0; i < trail.length; i++) {
    ref.f.step(1 / 30); cand.f.step(1 / 30)
    const p = planes(cand.f)
    replay += diffPlanes(trail[i], p) + diffPlanes(planes(ref.f), p)
  }
  let nonzero = 0
  for (const h of cand.f.heat) if (h !== 0) nonzero++
  const row = {kind: 'frame', engine: ENGINE, grid: `${W}x${W / 2}`, scenario: `${sc.name}-${sc.material}`, frames, differ, motion, replay, nonzero, nanPayloads,
    refMs: median(tr.ref), candMs: median(tr.cand), refHeatMs: median(tr.refHeat), candHeatMs: median(tr.candHeat),
    refAdvectMs: median(tr.refAdvect), candAdvectMs: median(tr.candAdvect), deposits: cand.t.fresh}
  record(row)
  return differ + motion + replay
}

// ---- main ---------------------------------------------------------------------------------------------------------
const ENGINE = typeof Bun === 'undefined' ? 'node ' + process.version : 'bun ' + Bun.version
export async function main(L: Loaded) {
  const grids = (opt('--grids', '256,512,1024') as string).split(',').map(Number)
  const rounds = Number(opt('--rounds', '5')), frames = Number(opt('--frames', '60')), only = opt('--only'), out = opt('--out')
  const pick = opt('--scenario')
  if (out) writeFileSync(out, '')
  const record = (r: object) => {
    const x = r as Record<string, number | string>
    const ratio = (Number(x.refMs) / Number(x.candMs)).toFixed(2)
    console.log(`${String(x.kind).padEnd(6)} ${String(x.grid).padEnd(9)} ${String(x.scenario).padEnd(22)} ref ${Number(x.refMs).toFixed(3).padStart(8)} ms  cand ${Number(x.candMs).toFixed(3).padStart(8)} ms  x${ratio}` +
      (x.kind === 'frame' ? `  heat ${Number(x.refHeatMs).toFixed(3)} -> ${Number(x.candHeatMs).toFixed(3)} (advect ${Number(x.refAdvectMs).toFixed(3)} -> ${Number(x.candAdvectMs).toFixed(3)})` : `  advect ${Number(x.refAdvectMs).toFixed(3)} -> ${Number(x.candAdvectMs).toFixed(3)}`) +
      `  nonzero ${x.nonzero}  differ ${x.differ}${x.kind === 'frame' ? ` motion ${x.motion}` : ` peaks ${x.peaks}`} replay ${x.replay}${x.nanPayloads ? ` nan-payload ${x.nanPayloads}` : ''}`)
    if (out) appendFileSync(out, JSON.stringify(r) + '\n')
  }
  console.log(`thermal transport, ${ENGINE}, rounds ${rounds}, frames ${frames}`)
  let bad = 0
  for (const W of grids) {
    if (only !== 'frame') for (const k of kernels) if (!pick || pick === k.name) bad += runKernel(L, k, W, rounds, frames, record)
    if (only !== 'kernel') for (const sc of scenes) if (!pick || pick === `${sc.name}-${sc.material}`) bad += runFrame(L, sc, W, Math.max(24, frames), record)
  }
  console.log(bad ? `MISMATCH: ${bad} differences` : 'all outputs bit-identical')
  if (bad) process.exitCode = 1
}

if (!box.__thermal && typeof Bun !== 'undefined' && import.meta.main) {
  const ref = opt('--ref')
  if (!ref) throw new Error('--ref path/to/reference-thermal.ts is required')
  const {dir, proxy} = await prepare(ref)
  const bundle = opt('--bundle')
  if (bundle) {
    const entry = dir + '/node-entry.ts'
    await Bun.write(entry, `import ${JSON.stringify(proxy)}
import {createPlanetForces} from ${JSON.stringify(ROOT + '/src/simulation/planetForces.ts')}
import {main} from ${JSON.stringify(ROOT + '/tools/perf/force-thermal.ts')}
const f = (globalThis as any).__thermalFactories
;(globalThis as any).__thermal = {candidate: f.candidate, reference: f.reference, createPlanetForces}
await main((globalThis as any).__thermal)
`)
    const built = await Bun.build({entrypoints: [entry], target: 'node', format: 'esm', plugins: [rewrite(proxy) as never]})
    if (!built.success) throw new AggregateError(built.logs, 'bundle failed')
    await Bun.write(bundle, built.outputs[0])
    console.log('wrote ' + bundle)
  } else {
    Bun.plugin(rewrite(proxy) as never)
    await import(proxy)
    const {createPlanetForces} = await import('../../src/simulation/planetForces')
    const f = (globalThis as unknown as {__thermalFactories: {candidate: Factory; reference: Factory}}).__thermalFactories
    box.__thermal = {candidate: f.candidate, reference: f.reference, createPlanetForces: createPlanetForces as never}
    await main(box.__thermal)
  }
}
