// Catalog states at many epochs (`@dajiaohuang/orbcraft/solar/epochs`), 0.50.
//
// `./solar/catalog` gives one state per body at 2026-01-01 TDB. A fixed ellipse from that one state loses an inner
// moon's phase within months (Solar measured 0.8 % of the orbit radius at 180 days and 15 % at five years). This
// entry carries the same pipeline's states at more epochs: whole TDB days within ±2048 days of 2026-01-01, as many per
// body as its motion needs (tools/solar/epochs.ts halves each piece until the interpolation below stays within 10⁻⁴
// of the distance to the parent). Each stored state is the body's SPK state minus its catalog parent's, evaluated
// through the chain Solar's kernel resolver selects at that epoch; between two epochs the state is interpolated
// (./epochInterpolation). The measured error of every body against the kernels at 64 epochs off the grid is part of
// each row. These are source ephemerides and an interpolation, not a dynamical model; outside the covered days the
// functions return undefined unless asked to extrapolate, and then mark the result.
import {propagateKepler, type StateVector, type Vector3Tuple} from './elements'
import {interpolateEpochStates, type EpochModel} from './epochInterpolation'
import {EPOCH_HEADER, EPOCH_ROWS, type EpochRow} from './epochRecords'
import {solarBody} from './catalog'

/** How a state was obtained: a stored epoch, between two stored epochs, or beyond the stored ones. */
export type SolarEpochBasis = 'epoch' | 'interpolated' | 'extrapolated'

export interface SolarEpochState {
  /** Barycentric (SSB) J2000 position in km, or relative to the parent for `solarRelativeStateAt`. */
  readonly positionKm: Vector3Tuple
  readonly velocityKmS: Vector3Tuple
  /** The TDB Julian date asked for. */
  readonly epochJd: number
  readonly naif: number
  readonly id: string
  /** The catalog parent the relative state is taken from; null for the Sun. */
  readonly parentId: string | null
  readonly basis: SolarEpochBasis
  readonly model: EpochModel
  /** The stored epochs on either side (equal at a stored epoch; one of them for an extrapolation). */
  readonly piece: readonly [number, number]
  /** Largest error of the body's relative state found against the kernels at the off-grid checks (km); not a bound. */
  readonly measuredErrorKm: number
  /** The same divided by the distance to the parent. */
  readonly measuredRelativeError: number
}

export interface SolarEpochCoverage {
  readonly id: string
  readonly model: EpochModel
  readonly firstJd: number
  readonly lastJd: number
  readonly epochs: number
  /** Pairs of TDB Julian dates between which no piece exists (the kernels do not cover them). */
  readonly gaps: readonly (readonly [number, number])[]
  readonly measuredErrorKm: number
  readonly measuredRelativeError: number
}

export interface SolarStateAtOptions {
  /**
   * Beyond the stored epochs: two-body propagation from the nearest one about the parent (bodies of the 'elements'
   * model), or the nearest state moved along its velocity (the others). The result is `basis: 'extrapolated'`.
   */
  readonly extrapolate?: boolean
}

/** Provenance and method of the stored epochs. */
export const solarEpochSources = EPOCH_HEADER

const DAY = 86400

/** A decoded table; exported for the generator and for tests, which build one from their own rows. */
export interface EpochTable {
  readonly originJd: number
  readonly rows: readonly EpochRow[]
  readonly byId: ReadonlyMap<string, number>
}

export function epochStatesFromRows(originJd: number, rows: readonly EpochRow[]): EpochTable {
  return {originJd, rows, byId: new Map(rows.map((row, i) => [row[0], i]))}
}

let table: EpochTable | undefined
const defaultTable = () => table ??= epochStatesFromRows(EPOCH_HEADER.originJd, EPOCH_ROWS)

const stateAt = (row: EpochRow, k: number): StateVector => {
  const s = row[7], o = k * 6
  return {position: [s[o], s[o + 1], s[o + 2]], velocity: [s[o + 3], s[o + 4], s[o + 5]]}
}

/** Index k with epochs[k] <= days < epochs[k + 1] (the last piece includes its end). */
function pieceIndex(epochs: readonly number[], days: number): number {
  let lo = 0, hi = epochs.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (epochs[mid] <= days) lo = mid
    else hi = mid
  }
  return lo
}

interface Relative {
  state: StateVector
  basis: SolarEpochBasis
  piece: [number, number]
}

function relativeAt(t: EpochTable, i: number, jd: number, extrapolate: boolean): Relative | undefined {
  const row = t.rows[i]
  const epochs = row[5]
  if (!epochs.length) return undefined
  const days = jd - t.originJd
  const model: EpochModel = row[3] === 0 ? 'elements' : 'hermite'
  const first = epochs[0], last = epochs[epochs.length - 1]
  const toJd = (d: number) => t.originJd + d
  if (days < first || days > last) {
    if (!extrapolate) return undefined
    const k = days < first ? 0 : epochs.length - 1
    const from = stateAt(row, k)
    const dt = (days - epochs[k]) * DAY
    const state = model === 'elements' && row[4] > 0 ? propagateKepler(from, row[4], dt) : {
      position: [from.position[0] + from.velocity[0] * dt, from.position[1] + from.velocity[1] * dt, from.position[2] + from.velocity[2] * dt] as const,
      velocity: from.velocity,
    }
    return {state, basis: 'extrapolated', piece: [toJd(epochs[k]), toJd(epochs[k])]}
  }
  const k = pieceIndex(epochs, days)
  if (epochs[k] === days) return {state: stateAt(row, k), basis: 'epoch', piece: [jd, jd]}
  if (k + 1 < epochs.length && epochs[k + 1] === days) return {state: stateAt(row, k + 1), basis: 'epoch', piece: [jd, jd]}
  if (row[6].includes(k)) {
    if (!extrapolate) return undefined
    const near = days - epochs[k] <= epochs[k + 1] - days ? k : k + 1
    const from = stateAt(row, near)
    const dt = (days - epochs[near]) * DAY
    const state = model === 'elements' && row[4] > 0 ? propagateKepler(from, row[4], dt) : from
    return {state, basis: 'extrapolated', piece: [toJd(epochs[near]), toJd(epochs[near])]}
  }
  const t0 = epochs[k] * DAY, t1 = epochs[k + 1] * DAY, tt = days * DAY
  const sibling = row[10]
  if (sibling < 0) {
    const state = interpolateEpochStates(model, stateAt(row, k), t0, stateAt(row, k + 1), t1, tt, row[4])
    return {state, basis: 'interpolated', piece: [toJd(epochs[k]), toJd(epochs[k + 1])]}
  }
  // Interpolated about parent + w·sibling (Pluto–Charon), stored and returned relative to the parent.
  const w = row[11]
  const at = (d: number) => relativeAt(t, sibling, t.originJd + d, true)?.state
  const c0 = at(epochs[k]), c1 = at(epochs[k + 1]), c = at(days)
  if (!c0 || !c1 || !c) return undefined
  const shift = (s: StateVector, by: StateVector, f: number): StateVector => ({
    position: [s.position[0] + f * by.position[0], s.position[1] + f * by.position[1], s.position[2] + f * by.position[2]],
    velocity: [s.velocity[0] + f * by.velocity[0], s.velocity[1] + f * by.velocity[1], s.velocity[2] + f * by.velocity[2]],
  })
  const state = shift(interpolateEpochStates(model, shift(stateAt(row, k), c0, -w), t0, shift(stateAt(row, k + 1), c1, -w), t1, tt, row[4]), c, w)
  return {state, basis: 'interpolated', piece: [toJd(epochs[k]), toJd(epochs[k + 1])]}
}

const worse = (a: SolarEpochBasis, b: SolarEpochBasis): SolarEpochBasis =>
  a === 'extrapolated' || b === 'extrapolated' ? 'extrapolated' : a === 'interpolated' || b === 'interpolated' ? 'interpolated' : 'epoch'

function result(t: EpochTable, i: number, jd: number, rel: Relative, position: Vector3Tuple, velocity: Vector3Tuple, basis = rel.basis): SolarEpochState {
  const row = t.rows[i]
  return Object.freeze({
    positionKm: position, velocityKmS: velocity, epochJd: jd, naif: row[1], id: row[0],
    parentId: row[2] < 0 ? null : t.rows[row[2]][0], basis, model: row[3] === 0 ? 'elements' : 'hermite',
    piece: rel.piece, measuredErrorKm: row[8], measuredRelativeError: row[9],
  } as SolarEpochState)
}

/** Barycentric state of a row (generator and tests use this with their own table). */
export function epochStateFromRows(t: EpochTable, id: string, jd: number, extrapolate = false): SolarEpochState | undefined {
  const i = t.byId.get(id)
  if (i === undefined) return undefined
  const rel = relativeAt(t, i, jd, extrapolate)
  if (!rel) return undefined
  const parentIndex = t.rows[i][2]
  if (parentIndex < 0) return result(t, i, jd, rel, rel.state.position, rel.state.velocity)
  const parent = epochStateFromRows(t, t.rows[parentIndex][0], jd, extrapolate)
  if (!parent) return undefined
  const p = rel.state.position, v = rel.state.velocity, P = parent.positionKm, V = parent.velocityKmS
  return result(t, i, jd, rel, [P[0] + p[0], P[1] + p[1], P[2] + p[2]], [V[0] + v[0], V[1] + v[1], V[2] + v[2]], worse(rel.basis, parent.basis))
}

/** State relative to the catalog parent of a row (generator and tests). */
export function epochRelativeFromRows(t: EpochTable, id: string, jd: number, extrapolate = false): SolarEpochState | undefined {
  const i = t.byId.get(id)
  if (i === undefined) return undefined
  const rel = relativeAt(t, i, jd, extrapolate)
  return rel && result(t, i, jd, rel, rel.state.position, rel.state.velocity)
}

const rowIdOf = (idOrNaif: string | number) => {
  const t = defaultTable()
  if (typeof idOrNaif === 'string' && t.byId.has(idOrNaif)) return idOrNaif
  return solarBody(idOrNaif)?.id
}

/**
 * Barycentric J2000 state (km, km/s) of a catalog body at a TDB Julian date. At 2026-01-01 (JD 2461041.5) it equals
 * `solarState` to rounding (the stored states are relative to the parent and summed back). Undefined outside the
 * covered days (see `solarEpochCoverage`) unless `extrapolate` is set, and for the three bodies with no state.
 */
export function solarStateAt(idOrNaif: string | number, jd: number, options: SolarStateAtOptions = {}): SolarEpochState | undefined {
  const id = rowIdOf(idOrNaif)
  return id === undefined ? undefined : epochStateFromRows(defaultTable(), id, jd, options.extrapolate === true)
}

/** State of a body relative to its catalog parent (the Sun's is barycentric), without the parent's own error. */
export function solarRelativeStateAt(idOrNaif: string | number, jd: number, options: SolarStateAtOptions = {}): SolarEpochState | undefined {
  const id = rowIdOf(idOrNaif)
  return id === undefined ? undefined : epochRelativeFromRows(defaultTable(), id, jd, options.extrapolate === true)
}

/** Which days a body's stored epochs cover, and the error measured for it. */
export function solarEpochCoverage(idOrNaif: string | number): SolarEpochCoverage | undefined {
  const id = rowIdOf(idOrNaif)
  if (id === undefined) return undefined
  const t = defaultTable()
  const row = t.rows[t.byId.get(id)!]
  const epochs = row[5]
  const jd = (d: number) => t.originJd + d
  return Object.freeze({
    id, model: row[3] === 0 ? 'elements' : 'hermite', firstJd: jd(epochs[0]), lastJd: jd(epochs[epochs.length - 1]), epochs: epochs.length,
    gaps: Object.freeze(row[6].map(k => Object.freeze([jd(epochs[k]), jd(epochs[k + 1])] as const))),
    measuredErrorKm: row[8], measuredRelativeError: row[9],
  } as SolarEpochCoverage)
}

/** The stored epochs of a body: TDB Julian dates and states relative to its parent (km, km/s). */
export function solarEpochStates(idOrNaif: string | number): readonly {readonly jd: number; readonly state: StateVector}[] | undefined {
  const id = rowIdOf(idOrNaif)
  if (id === undefined) return undefined
  const t = defaultTable()
  const row = t.rows[t.byId.get(id)!]
  return row[5].map((d, k) => Object.freeze({jd: t.originJd + d, state: stateAt(row, k)}))
}
