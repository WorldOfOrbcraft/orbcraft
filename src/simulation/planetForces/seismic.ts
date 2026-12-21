// Seismic surface waves of the planet-force simulation (docs/planet-forces.md).
//
// The vertical ground motion of long-period surface waves obeys, to first order, a 2-D damped wave equation on
// the sphere: w_tt + 2 gamma w_t = c^2 lap(w), with c the Rayleigh speed of the material and gamma = pi f0 / Q
// the amplitude loss at the reference period 1 / f0 = 100 s that a planet-scale grid resolves. Sources add
// ground velocity: a whole patch at once (impact, eruption) or cell by cell as a rupture front runs along a
// fault at 0.9 c, so shaking is stronger ahead of the rupture (directivity). Waves superpose, spread, focus at
// the antipode and run around the planet until Q takes them. Integration is symplectic Euler on the reduced grid,
// each substep at most 0.8 of the CFL bound. Grids from 64 x 32 cells run the substeps in native/compute/seismic.rs
// (src/native/seismic.ts), bit-identical to the TypeScript substep below, which stays the reference and fallback.
import {smoothReducedRows, type ForceGrid} from './grid'
import {seismicRows, seismicSteps, useSeismicNative, type SeismicResult} from '../../native/seismic'
import type {KernelBackend} from '../../native/compute'

export interface SeismicSource {i: number; atS: number; dv: number}

export interface SeismicField<T extends Float32Array | Float64Array = Float32Array> {
  /** Ground displacement (m) and velocity (m/s). */
  readonly w: T
  readonly wt: T
  live: boolean
  /** Sources whose start time has not come yet (a rupture still running). */
  readonly pending: number
  /** Model time since the field was last quiet, seconds. */
  readonly clock: number
  /** Adds ground velocity to cells, now or at later model times (seconds from now). */
  add(sources: readonly SeismicSource[]): void
  /** Advances up to `modelSeconds` in at most `maxSubsteps` substeps; returns the time integrated. */
  step(modelSeconds: number, maxSubsteps: number): number
  /** shake = min(1, |ground velocity| / referenceMs). Returns the peak. */
  shake(out: Float32Array | Float64Array, referenceMs: number): number
  reset(): void
  /** Captures the complete state; the returned function puts it back (any number of times). */
  snapshot(): () => void
}

const REFERENCE_HZ = .01

/** `backend` overrides the module preference of src/native/seismic.ts for this field (as the fluid layer's option). */
export function createSeismicField(g: ForceGrid, speedMs: number, q: number, backend?: KernelBackend): SeismicField {
  const {W, H, N, northM, stride, dxE, faceCos, meanCos} = g
  const w = new Float32Array(N), wt = new Float32Array(N)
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
  // native path: row constants built on first use, a reusable source queue and result
  let rows: Float64Array | null = null, queue = new Float64Array(0)
  const result: SeismicResult = {peak: 0, fired: 0, clock: 0}

  // <wave-kernel>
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
  // </wave-kernel>

  /** The substeps in the kernel; false when it is unavailable (nothing touched). */
  function stepNative(n: number, dt: number) {
    // as many substeps as the TypeScript loop `for (s = 0; s < n; s++)` runs, also for a fractional or NaN cap
    const substeps = n > 0 ? Math.ceil(n) : 0
    let end = clock
    for (let s = 0; s < substeps; s++) end += dt
    let due = 0
    while (due < pending.length && pending[due].atS <= end) due++
    if (queue.length < due * 3) queue = new Float64Array(Math.max(due * 3, queue.length * 2))
    for (let j = 0; j < due; j++) {const p = pending[j]; queue[3 * j] = p.i; queue[3 * j + 1] = p.atS; queue[3 * j + 2] = p.dv}
    rows ??= seismicRows(W, H, stride, cE, cNorth, cSouth)
    const keep = 1 - Math.min(1, 2 * gamma * dt)
    if (!seismicSteps({W, H, rows, w, wt}, {substeps, dt, keep, clock, sources: queue, sourceCount: due}, result)) return false
    clock = result.clock
    if (result.fired) pending = pending.slice(result.fired)
    if (result.peak < 1e-4 && !pending.length) {field.reset()}
    return true
  }

  const field: SeismicField = {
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
      field.live = true
    },
    step(modelSeconds, maxSubsteps) {
      if (!field.live || !(modelSeconds > 0) || !(speedMs > 0)) return 0
      const n = Math.min(maxSubsteps, Math.max(1, Math.ceil(modelSeconds / dtMax)))
      const dt = Math.min(dtMax, modelSeconds / n)
      if (useSeismicNative(N, backend) && stepNative(n, dt)) return n * dt
      let peak = 0
      for (let s = 0; s < n; s++) {
        clock += dt
        let fired = 0
        while (fired < pending.length && pending[fired].atS <= clock) {wt[pending[fired].i] += pending[fired].dv; fired++}
        if (fired) pending = pending.slice(fired)
        peak = substep(dt)
      }
      // below 0.1 mm/s (the threshold of human perception) the field is dropped
      smoothReducedRows(g, wt)
      smoothReducedRows(g, w)
      if (peak < 1e-4 && !pending.length) {field.reset()}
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
    reset() {w.fill(0); wt.fill(0); pending = []; clock = 0; field.live = false},
    snapshot() {
      const ww = w.slice(), vv = wt.slice(), queue = pending.map(p => ({...p})), time = clock, live = field.live
      return () => {w.set(ww); wt.set(vv); pending = queue.map(p => ({...p})); clock = time; field.live = live}
    },
  }
  return field
}
