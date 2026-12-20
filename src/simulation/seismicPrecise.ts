// High-precision (offline) seismic field: the substep of planetForces/seismic.ts with Float64 w and wt.
//
// The realtime field stores w and wt in Float32 (and on grids from 64 x 32 cells steps in native/compute/seismic.rs,
// which also stores Float32). Over thousands of substeps the Float32 rounding of the displacement (about 6e-8 relative
// per addition of a small increment) accumulates and a tiny w is lost next to a large one. Here w, wt, the row constants
// and the smoothing run in Float64 for the whole run, with no cast back, and the native kernel is never called, so
// this path is the high-precision bypass. Equations, CFL rule, source queue and rest threshold are those of seismic.ts.
import type {ForceGrid} from './planetForces/grid'
import type {SeismicSource} from './planetForces/seismic'

export interface PreciseSeismicField {
  readonly w: Float64Array
  readonly wt: Float64Array
  readonly live: boolean
  readonly pending: number
  readonly clock: number
  add(sources: readonly SeismicSource[]): void
  step(modelSeconds: number, maxSubsteps: number): number
  /** shake = min(1, |ground velocity| / referenceMs). Returns the peak. */
  shake(out: ArrayLike<number> & {[i: number]: number}, referenceMs: number): number
  reset(): void
  snapshot(): () => void
}

const REFERENCE_HZ = .01

export function createPreciseSeismicField(g: ForceGrid, speedMs: number, q: number): PreciseSeismicField {
  const {W, H, N, northM, stride, dxE, faceCos, meanCos} = g
  const w = new Float64Array(N), wt = new Float64Array(N)
  const cE = new Float64Array(H), cNorth = new Float64Array(H), cSouth = new Float64Array(H)
  const c2 = speedMs * speedMs
  for (let y = 0; y < H; y++) {
    cE[y] = c2 / (dxE[y] * dxE[y])
    cNorth[y] = c2 * faceCos[y] / (northM * northM * meanCos[y])
    cSouth[y] = c2 * faceCos[y + 1] / (northM * northM * meanCos[y])
  }
  const dtMax = speedMs > 0 ? .8 / (speedMs * Math.sqrt(1 / (g.minDx * g.minDx) + 1 / (northM * northM))) : Infinity
  const gamma = Math.PI * REFERENCE_HZ / Math.max(q, 1)
  let pending: SeismicSource[] = [], clock = 0

  function substep(dt: number) {
    const keep = 1 - Math.min(1, 2 * gamma * dt)
    let peak = 0
    for (let y = 0; y < H; y++) {
      const row = y * W, k = stride[y], e2 = cE[y], cn = cNorth[y], cs = cSouth[y], last = y === H - 1
      for (let x = 0; x < W; x++) {
        const i = row + x, f = w[i]
        const e = x + k < W ? i + k : i + k - W, wv = x - k < 0 ? i - k + W : i - k
        let lap = e2 * (w[e] + w[wv] - 2 * f)
        if (y > 0) lap += cn * (w[i - W] - f)
        if (!last) lap += cs * (w[i + W] - f)
        const vel = wt[i] * keep + dt * lap
        wt[i] = vel === vel ? vel : 0
      }
    }
    for (let i = 0; i < N; i++) {
      const vel = wt[i]
      w[i] += dt * vel
      const a = vel < 0 ? -vel : vel
      if (a > peak) peak = a
    }
    return peak
  }

  /** grid.ts smoothReducedRows (no bed) on a Float64 field. */
  function smooth(field: Float64Array) {
    for (let y = 0; y < H; y++) {
      const k = stride[y]
      if (k <= 1) continue
      const wk = .125 * (1 - 1 / k), row = y * W, last = row + W - 1
      const first = wk * (field[last] - field[row])
      let carry = first
      for (let i = row; i < last; i++) {const f = wk * (field[i] - field[i + 1]); field[i] += carry - f; carry = f}
      field[last] += carry - first
    }
  }

  const field: PreciseSeismicField = {
    w, wt, live: false,
    get pending() {return pending.length},
    get clock() {return clock},
    add(sources) {
      for (const s of sources) {
        if (!(s.dv === s.dv) || s.i < 0 || s.i >= N) continue
        if (s.atS <= 0) wt[s.i] += s.dv
        else pending.push({i: s.i, atS: clock + s.atS, dv: s.dv})
      }
      pending.sort((a, b) => a.atS - b.atS)
      ;(field as {live: boolean}).live = true
    },
    step(modelSeconds, maxSubsteps) {
      if (!field.live || !(modelSeconds > 0) || !(speedMs > 0)) return 0
      const n = Math.min(maxSubsteps, Math.max(1, Math.ceil(modelSeconds / dtMax)))
      const dt = Math.min(dtMax, modelSeconds / n)
      let peak = 0
      for (let s = 0; s < n; s++) {
        clock += dt
        let fired = 0
        while (fired < pending.length && pending[fired].atS <= clock) {wt[pending[fired].i] += pending[fired].dv; fired++}
        if (fired) pending = pending.slice(fired)
        peak = substep(dt)
      }
      smooth(wt); smooth(w)
      if (peak < 1e-4 && !pending.length) field.reset()
      return n * dt
    },
    shake(out, ref) {
      let peak = 0
      const inv = 1 / ref
      for (let i = 0; i < N; i++) {
        let s = wt[i] * inv
        if (s < 0) s = -s
        if (s > 1) s = 1
        out[i] = s
        if (s > peak) peak = s
      }
      return peak
    },
    reset() {w.fill(0); wt.fill(0); pending = []; clock = 0; (field as {live: boolean}).live = false},
    snapshot() {
      const ww = w.slice(), vv = wt.slice(), queue = pending.map(p => ({...p})), time = clock, live = field.live
      return () => {w.set(ww); wt.set(vv); pending = queue.map(p => ({...p})); clock = time; (field as {live: boolean}).live = live}
    },
  }
  return field
}
