/**
 * Builds src/solar/epochRecords.ts: catalog states at more than one epoch (0.50, `./solar/epochs`).
 *
 *   rtk bun tools/solar/epochs.ts            # write src/solar/epochRecords.ts
 *   rtk bun tools/solar/epochs.ts --check    # rebuild in memory, fail unless byte-identical
 *
 * Inputs are only read, and no dataset is downloaded: the same Solar checkout, manifest and SPK kernels that
 * tools/solar/states/build.ts evaluates (SOLAR_ROOT, default D:/repo/solar-clean), Solar's own SpkKernel reader and
 * createKernelResolver, and the identities and SPK targets of src/solar/records.ts. Each body is evaluated through
 * the chain the resolver selects at each epoch, exactly as the states builder does at 2026-01-01; the generator
 * first checks that it reproduces every 2026-01-01 row of records.ts bit for bit.
 *
 * Epochs are whole TDB days from 2026-01-01 (JD 2461041.5), within ±2048 days. For every body the interval is
 * split in halves until the interpolation of ./epochInterpolation (the code `./solar/epochs` runs) stays within
 * TOLERANCE of the distance to the parent at five interior check epochs of each piece (fractions that are not dyadic,
 * so a mean longitude off by whole turns cannot hide), or within three times the body's floor (what 2-day pieces
 * reach), or the piece is one day long; at most 1024 pieces a body. Pieces whose ends or checks the kernels do not cover are dropped. Stored states are the
 * body's state minus its catalog parent's state at that epoch (km, km/s, J2000); the Sun's is barycentric.
 * Afterwards every body is checked against the kernels at 64 epochs that are not on the grid; those maxima are
 * written into the rows as measured errors (not bounds).
 */
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { HEADER, STATE_ROWS } from '../../src/solar/records.ts'
import { solarBody } from '../../src/solar/catalog.ts'
import { solarOrbitGm } from '../../src/solar/systems.ts'
import { elementsApply, interpolateEpochStates, type EpochModel } from '../../src/solar/epochInterpolation.ts'
import type { StateVector } from '../../src/solar/elements.ts'

const ORBCRAFT = resolve(import.meta.dirname, '../..')
const SOLAR_ROOT = resolve(process.env.SOLAR_ROOT ?? 'D:/repo/solar-clean')
const OUT = join(ORBCRAFT, 'src/solar/epochRecords.ts')
const CHECK = process.argv.includes('--check')
const ORIGIN_JD = HEADER.epochJd
const HALF_SPAN_DAYS = 2048
const TOLERANCE = Number(process.env.EPOCH_TOLERANCE ?? 1e-3)
const DAY = 86400
const VERIFY_EPOCHS = 64

const { SpkKernel } = await import(join(SOLAR_ROOT, 'src/engine/ephemeris/spk.ts'))
const { createKernelResolver } = await import(join(SOLAR_ROOT, 'src/engine/ephemeris/kernelPool.ts'))
const git = (...a: string[]) => execFileSync('git', ['-C', SOLAR_ROOT, ...a], { encoding: 'utf8' }).trim()
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

const manifestPath = join(SOLAR_ROOT, 'src/data/ephemeris-manifest-full.json')
const manifestBytes = readFileSync(manifestPath)
const manifest = JSON.parse(manifestBytes.toString('utf8')) as { id: string; files: { id: string; path: string; sha256: string; bytes: number; solutionKernelIds?: string[]; dependencyOnly?: boolean }[] }
const loaded: any[] = []
for (const file of manifest.files) {
  const bytes = readFileSync(join(SOLAR_ROOT, 'public/data/ephemerides', file.path))
  if (bytes.byteLength !== file.bytes || sha256(bytes) !== file.sha256) throw new Error(`${file.id}: bytes differ from the manifest`)
  loaded.push({ id: file.id, kernel: new SpkKernel(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)), sha256: file.sha256, solutionKernelIds: file.solutionKernelIds, dependencyOnly: file.dependencyOnly })
}

// NAIF ECLIPJ2000 (frame 17) -> J2000, as the states builder applies it to a link stored in frame 17.
const OBLIQUITY = (84381.448 / 3600) * Math.PI / 180
const toJ2000 = (v: number[], frame: number) => {
  if (frame === 1) return v
  if (frame !== 17) throw new Error(`Unsupported SPK frame ${frame}`)
  const c = Math.cos(OBLIQUITY), s = Math.sin(OBLIQUITY)
  return [v[0], c * v[1] - s * v[2], s * v[1] + c * v[2]]
}
const kernelById = new Map(loaded.map(k => [k.id, k]))
const resolvers = new Map<number, any>()
const etOf = (days: number) => (ORIGIN_JD - 2451545.0) * DAY + days * DAY
/** Barycentric J2000 state of an SPK target `days` after the origin, summed link by link like build.ts. */
const stateCache = new Map<string, StateVector | null>()
function kernelState(naif: number, days: number): StateVector | null {
  const key = `${naif}@${days}`
  if (stateCache.has(key)) return stateCache.get(key)!
  const et = etOf(days)
  let resolver = resolvers.get(days)
  if (!resolver) resolvers.set(days, resolver = createKernelResolver(loaded, et))
  const chain = resolver.sourceChain(naif)
  let out: StateVector | null = null
  if (chain?.length && chain[chain.length - 1].center === 0) {
    const p = [0, 0, 0], v = [0, 0, 0]
    for (const link of chain) {
      const s = kernelById.get(link.kernelId)!.kernel.evaluate(link.target, et)
      const dp = toJ2000([s.position.x, s.position.y, s.position.z], s.frame)
      const dv = toJ2000([s.velocity.x, s.velocity.y, s.velocity.z], s.frame)
      for (let i = 0; i < 3; i++) { p[i] += dp[i]; v[i] += dv[i] }
    }
    out = { position: p as any, velocity: v as any }
  }
  if (stateCache.size > 2_000_000) stateCache.clear()
  stateCache.set(key, out)
  return out
}

// ---------------------------------------------------------------- reproduction of records.ts at the origin
let reproduced = 0
for (const [id, naif, x, y, z, vx, vy, vz] of STATE_ROWS) {
  const s = kernelState(naif, 0)
  const want = [x, y, z, vx, vy, vz], got = s && [...s.position, ...s.velocity]
  if (!got || got.some((value, i) => value !== want[i])) throw new Error(`${id}: the kernels do not reproduce the records.ts state at the origin`)
  reproduced++
}

// ---------------------------------------------------------------- rows
const rowIndex = new Map(STATE_ROWS.map((row, i) => [row[0], i]))
/** Parent with a state; a body whose parent has none (Menoetius has no state itself) falls back to the Sun. */
const parentRow = (id: string) => {
  const parentId = solarBody(id)?.parentId
  return parentId && rowIndex.has(parentId) ? rowIndex.get(parentId)! : id === 'sun' ? -1 : rowIndex.get('sun')!
}
const relative = (i: number, days: number): StateVector | null => {
  const self = kernelState(STATE_ROWS[i][1], days)
  const p = parentRow(STATE_ROWS[i][0])
  if (!self || p < 0) return self
  const parent = kernelState(STATE_ROWS[p][1], days)
  if (!parent) return null
  return {
    position: [self.position[0] - parent.position[0], self.position[1] - parent.position[1], self.position[2] - parent.position[2]],
    velocity: [self.velocity[0] - parent.velocity[0], self.velocity[1] - parent.velocity[1], self.velocity[2] - parent.velocity[2]],
  }
}
const gmKm3S2 = (id: string) => (solarBody(id)?.gmM3S2 ?? 0) * 1e-9
/**
 * Interpolation centre. A moon whose parent has a heavy satellite (above 1 % of the parent's GM: Charon) moves about
 * the barycentre of the two, and relative to the parent alone it carries the parent's wobble (±2100 km every 6.39 days
 * for Pluto). Such a moon is interpolated relative to parent + w·sibling, w = GM_s / (GM_p + GM_s); what is stored
 * stays relative to the parent.
 */
const centreOf = (i: number): { sibling: number; weight: number } => {
  const p = parentRow(STATE_ROWS[i][0])
  if (p < 0) return { sibling: -1, weight: 0 }
  const parentId = STATE_ROWS[p][0], gmParent = gmKm3S2(parentId)
  let sibling = -1, gmSibling = 0
  STATE_ROWS.forEach((row, k) => {
    if (k === i || parentRow(row[0]) !== p) return
    const gm = gmKm3S2(row[0])
    if (gm > gmSibling) { sibling = k; gmSibling = gm }
  })
  if (sibling < 0 || !(gmParent > 0) || gmSibling < 0.01 * gmParent || gmKm3S2(STATE_ROWS[i][0]) >= gmSibling) return { sibling: -1, weight: 0 }
  return { sibling, weight: gmSibling / (gmParent + gmSibling) }
}
const muKm3S2 = (i: number) => (solarOrbitGm(STATE_ROWS[i][0])?.gmM3S2 ?? 0) * 1e-9 + (centreOf(i).sibling >= 0 ? gmKm3S2(STATE_ROWS[centreOf(i).sibling][0]) : 0)
/** State relative to the interpolation centre. */
const centred = (i: number, days: number): StateVector | null => {
  const self = relative(i, days)
  const { sibling, weight } = centreOf(i)
  if (!self || sibling < 0) return self
  const s = relative(sibling, days)
  if (!s) return null
  return {
    position: [self.position[0] - weight * s.position[0], self.position[1] - weight * s.position[1], self.position[2] - weight * s.position[2]],
    velocity: [self.velocity[0] - weight * s.velocity[0], self.velocity[1] - weight * s.velocity[1], self.velocity[2] - weight * s.velocity[2]],
  }
}
/** Check fractions of a piece: not dyadic, so a mean longitude off by whole turns shows at one of them. */
const CHECKS = [0.1909, 0.382, 0.5, 0.618, 0.8091]
const CAP = 1024

function pieceError(i: number, model: EpochModel, a: number, b: number, mu: number): number {
  const s0 = centred(i, a), s1 = centred(i, b)
  if (!s0 || !s1) return NaN
  if (model === 'elements' && !elementsApply(s0, s1, mu)) return Infinity
  let worst = 0
  for (const f of CHECKS) {
    const days = a + (b - a) * f
    const truth = centred(i, days)
    if (!truth) return NaN
    const got = interpolateEpochStates(model, s0, a * DAY, s1, b * DAY, days * DAY, mu)
    const d = Math.hypot(got.position[0] - truth.position[0], got.position[1] - truth.position[1], got.position[2] - truth.position[2])
    worst = Math.max(worst, d / Math.hypot(...truth.position))
  }
  return worst
}

/**
 * The error below which halving does not go for this body and model: the 75th percentile of the error of 2-day
 * pieces at 16 places over the span. Short-period terms of an inner moon (period under a day, J2 of its planet)
 * are not resolved by whole-day epochs; refining to them would only add epochs, so the piece tolerance is the larger
 * of TOLERANCE and three times this floor.
 */
function floorError(i: number, model: EpochModel, mu: number): number {
  const errors: number[] = []
  for (let k = 0; k < 16; k++) {
    const a = -HALF_SPAN_DAYS + Math.round((2 * HALF_SPAN_DAYS - 2) * (k + 0.5) / 16)
    const e = pieceError(i, model, a, a + 2, mu)
    if (e === e) errors.push(e)
  }
  if (!errors.length) return 0
  errors.sort((x, y) => x - y)
  return errors[Math.floor(errors.length * 0.75)]
}

/** Leaf pieces [a, b] (days) covering what the kernels cover of [a, b], each within `tolerance`. */
function pieces(i: number, model: EpochModel, a: number, b: number, mu: number, tolerance: number): [number, number][] {
  const error = pieceError(i, model, a, b, mu)
  if (b - a <= 1) return error === error ? [[a, b]] : []
  if (error <= tolerance) return [[a, b]]
  const mid = (a + b) / 2
  return [...pieces(i, model, a, mid, mu, tolerance), ...pieces(i, model, mid, b, mu, tolerance)]
}

type Built = { model: EpochModel; epochs: number[]; breaks: number[]; worst: number; floor: number }
function build(i: number): Built {
  const mu = muKm3S2(i)
  const candidates: EpochModel[] = mu > 0 && STATE_ROWS[i][0] !== 'sun' ? ['elements', 'hermite'] : ['hermite']
  let best: Built | undefined
  for (const model of candidates) {
    const floor = floorError(i, model, mu)
    let tolerance = Math.max(TOLERANCE, 3 * floor), leaves: [number, number][]
    // At most CAP pieces a body: the tolerance doubles until they fit.
    while ((leaves = [...pieces(i, model, -HALF_SPAN_DAYS, 0, mu, tolerance), ...pieces(i, model, 0, HALF_SPAN_DAYS, mu, tolerance)]).length > CAP) tolerance *= 2
    const epochs: number[] = [], breaks: number[] = []
    let worst = 0
    for (const [a, b] of leaves) {
      if (epochs.length && epochs[epochs.length - 1] !== a) { breaks.push(epochs.length - 1); epochs.push(a) }
      else if (!epochs.length) epochs.push(a)
      epochs.push(b)
      const e = pieceError(i, model, a, b, mu)
      if (e === e) worst = Math.max(worst, e)
    }
    const built = { model, epochs, breaks, worst, floor }
    // The more accurate model wins; within a factor 1.5 (or both within the tolerance) the one with fewer epochs.
    const close = (x: number, y: number) => (x <= TOLERANCE && y <= TOLERANCE) || (x <= 1.5 * y && y <= 1.5 * x)
    if (!best || (close(worst, best.worst) ? epochs.length < best.epochs.length : worst < best.worst)) best = built
  }
  return best!
}

const DEBUG = process.env.EPOCH_DEBUG?.split(',')
if (DEBUG) {
  for (const id of DEBUG) {
    const i = rowIndex.get(id)!
    const b = build(i)
    console.log(id, b.model, 'epochs', b.epochs.length, 'worst', b.worst.toExponential(2), 'floor', b.floor.toExponential(2))
  }
  process.exit(0)
}
const t0 = performance.now()
const rows = STATE_ROWS.map((row, i) => {
  const built = build(i)
  const states: number[] = []
  for (const days of built.epochs) {
    const s = relative(i, days)!
    // 12 significant digits (relative rounding 5e-13, under a metre at Neptune's distance).
    for (const x of [...s.position, ...s.velocity]) states.push(Number(x.toPrecision(12)))
  }
  return { id: row[0], naif: row[1], parent: parentRow(row[0]), mu: muKm3S2(i), ...centreOf(i), ...built, states }
})
const buildMs = performance.now() - t0

// ---------------------------------------------------------------- independent check off the grid
// Fixed pseudo-random fractional epochs (golden-ratio sequence), so the check is reproducible.
const { epochStatesFromRows, epochStateFromRows, epochRelativeFromRows } = await import('../../src/solar/epochs.ts')
const table = epochStatesFromRows(ORIGIN_JD, rows.map(r => [r.id, r.naif, r.parent, r.model === 'elements' ? 0 : 1, r.mu, r.epochs, r.breaks, r.states, 0, 0, r.sibling, r.weight] as const))
const verify = rows.map((r, i) => {
  let worstKm = 0, worstRelative = 0, worstBarycentricKm = 0, checked = 0
  const lo = r.epochs[0], hi = r.epochs[r.epochs.length - 1]
  for (let k = 1; k <= VERIFY_EPOCHS; k++) {
    const days = lo + (hi - lo) * ((k * 0.6180339887498949) % 1)
    const truth = relative(i, days), truthBary = kernelState(r.naif, days)
    const got = epochRelativeFromRows(table, r.id, ORIGIN_JD + days), gotBary = epochStateFromRows(table, r.id, ORIGIN_JD + days)
    if (!truth || !got) continue
    const d = Math.hypot(got.positionKm[0] - truth.position[0], got.positionKm[1] - truth.position[1], got.positionKm[2] - truth.position[2])
    worstKm = Math.max(worstKm, d)
    worstRelative = Math.max(worstRelative, d / Math.hypot(...truth.position))
    if (truthBary && gotBary) worstBarycentricKm = Math.max(worstBarycentricKm, Math.hypot(gotBary.positionKm[0] - truthBary.position[0], gotBary.positionKm[1] - truthBary.position[1], gotBary.positionKm[2] - truthBary.position[2]))
    checked++
  }
  return { worstKm, worstRelative, worstBarycentricKm, checked }
})

// ---------------------------------------------------------------- output
const num = (x: number) => Object.is(x, -0) ? '0' : String(x)
const header = {
  format: 'orbcraft.solar.epochs/v1',
  originJd: ORIGIN_JD,
  originIso: HEADER.epochIso,
  timeScale: 'TDB', frame: 'J2000', units: { position: 'km', velocity: 'km/s', epochs: 'whole days after originJd', mu: 'km^3/s^2' },
  halfSpanDays: HALF_SPAN_DAYS,
  tolerance: TOLERANCE,
  verifyEpochs: VERIFY_EPOCHS,
  solar: { branch: git('rev-parse', '--abbrev-ref', 'HEAD'), manifest: { id: manifest.id, sha256: sha256(manifestBytes) }, kernels: loaded.length },
  method: 'Each body: Solar createKernelResolver chain at each epoch, links summed in J2000 (as tools/solar/states/build.ts); stored minus the catalog parent state at the same epoch. Pieces halved until ./epochInterpolation stays within the tolerance of the parent distance at five non-dyadic fractions of each piece, or within three times the body floor (2-day pieces), at most 1024 pieces a body. Moons of Pluto other than Charon are interpolated about parent + w Charon.',
  generator: 'tools/solar/epochs.ts',
}
const lines = [
  '// GENERATED by tools/solar/epochs.ts. Do not edit; rebuild with `rtk bun tools/solar/epochs.ts`.',
  '// Catalog states at whole-day epochs around 2026-01-01 TDB for `./solar/epochs`; see docs/guides/dynamics.md (solar-epochs).',
  '/* eslint-disable */',
  '',
  '/** [id, SPK target, parent row (-1: barycentric), model 0 elements | 1 hermite, mu km³/s², epochs (days), breaks (index k: no piece from epoch k to k+1), states (x, y, z km, vx, vy, vz km/s per epoch, minus the parent), measured max error km, measured max error / parent distance, interpolation centre sibling row (-1: the parent), its weight] */',
  'export type EpochRow = readonly [string, number, number, 0 | 1, number, readonly number[], readonly number[], readonly number[], number, number, number, number]',
  '',
  `export const EPOCH_HEADER = ${JSON.stringify(header, null, 1)} as const`,
  '',
  'export const EPOCH_ROWS: readonly EpochRow[] = [',
  ...rows.map((r, i) => ` [${JSON.stringify(r.id)},${r.naif},${r.parent},${r.model === 'elements' ? 0 : 1},${num(r.mu)},[${r.epochs.join(',')}],[${r.breaks.join(',')}],[${r.states.map(num).join(',')}],${num(Number(verify[i].worstKm.toPrecision(3)))},${num(Number(verify[i].worstRelative.toPrecision(3)))},${r.sibling},${num(r.weight)}],`),
  ']',
  '',
]
const text = lines.join('\n')
const epochTotal = rows.reduce((s, r) => s + r.epochs.length, 0)
const sorted = [...verify].map(v => v.worstRelative).sort((a, b) => a - b)
console.log(`reproduced ${reproduced} origin states; ${rows.length} bodies, ${epochTotal} epochs (elements ${rows.filter(r => r.model === 'elements').length}, hermite ${rows.filter(r => r.model === 'hermite').length}); build ${(buildMs / 1000).toFixed(1)} s; ${(text.length / 1024).toFixed(0)} KiB`)
console.log(`off-grid relative error: median ${sorted[sorted.length >> 1].toExponential(2)}, p95 ${sorted[Math.floor(sorted.length * 0.95)].toExponential(2)}, max ${sorted[sorted.length - 1].toExponential(2)}`)
for (const [k, v] of verify.map((v, i) => [i, v] as const).sort((a, b) => b[1].worstRelative - a[1].worstRelative).slice(0, 12))
  console.log(`  ${rows[k].id} ${rows[k].model} epochs ${rows[k].epochs.length} km ${v.worstKm.toPrecision(3)} rel ${v.worstRelative.toExponential(2)} grid-worst ${rows[k].worst.toExponential(2)}`)
// The fixed ellipse a site drew before: two-body propagation of the one 2026-01-01 state, against these epochs.
if (process.argv.includes('--compare')) {
  const { propagateKepler } = await import('../../src/solar/elements.ts')
  for (const kind of ['moon', 'planet', 'asteroid'] as const) {
    for (const dtDays of [30.37, 180.37, 365.37, 1825.37]) {
      const fixed: number[] = [], epochs: number[] = []
      rows.forEach((r, i) => {
        if (solarBody(r.id)?.kind !== kind || !(r.mu > 0)) return
        const truth = relative(i, dtDays), origin = relative(i, 0)
        const got = epochRelativeFromRows(table, r.id, ORIGIN_JD + dtDays)
        if (!truth || !origin || !got) return
        const dist = Math.hypot(...truth.position)
        const k = propagateKepler(origin, r.mu, dtDays * DAY)
        fixed.push(Math.hypot(k.position[0] - truth.position[0], k.position[1] - truth.position[1], k.position[2] - truth.position[2]) / dist)
        epochs.push(Math.hypot(got.positionKm[0] - truth.position[0], got.positionKm[1] - truth.position[1], got.positionKm[2] - truth.position[2]) / dist)
      })
      const pct = (xs: number[], q: number) => { const v = [...xs].sort((a, b) => a - b); return (100 * v[Math.min(v.length - 1, Math.floor(v.length * q))]).toPrecision(3) + '%' }
      console.log(`${kind} n=${fixed.length} +${dtDays} d: fixed ellipse median ${pct(fixed, 0.5)} p90 ${pct(fixed, 0.9)}; epochs median ${pct(epochs, 0.5)} p90 ${pct(epochs, 0.9)}`)
    }
  }
}
if (CHECK) {
  if (readFileSync(OUT, 'utf8') !== text) { console.error('src/solar/epochRecords.ts is stale or edited: rebuild with rtk bun tools/solar/epochs.ts'); process.exit(1) }
  console.log('epochRecords.ts is current')
} else writeFileSync(OUT, text)
