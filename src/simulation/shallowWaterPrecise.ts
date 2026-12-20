// High-precision (offline) shallow-water layer: the substep of planetForces/fluid.ts with Float64 state and scratch.
//
// The realtime layer stores u, v and the bed in Float32 and may step in native/compute/shallow_water.rs, which widens
// those fields, computes in Float64 and narrows u and v back every call. This module keeps h, u, v, the crests, the
// face fluxes, the limiters and the Coriolis face masses in Float64 for the whole run: nothing is rounded to Float32
// between substeps and a Float32 bed or forcing array passed in is read as it is (a Float32 value is exact in Float64).
// It never calls the native kernel (that one narrows u and v every call), so choosing this path is the bypass, and the
// realtime defaults in fluid.ts are untouched. The equations, the CFL rule, the limiters and the row smoothing are those
// of fluid.ts line by line; docs/precision/waves.md lists what is not ported (rest signal, `live`, surface display).
import type {ForceGrid} from './planetForces/grid'
import type {FluidSettings} from './planetForces/fluid'

export interface PreciseFluidForcing {
  pressure: ArrayLike<number> | null
  tauE: ArrayLike<number> | null
  tauN: ArrayLike<number> | null
}

const DRY_M = 1e-3
const CFL = .7

export interface PreciseFluidLayer {
  readonly h: Float64Array
  readonly u: Float64Array
  readonly v: Float64Array
  readonly dtMax: number
  /** Fill cells below the datum with water, still. */
  rest(bed: ArrayLike<number>, level: number | ArrayLike<number>, connected?: Uint8Array): void
  /** Advances by `modelSeconds` in at most `maxSubsteps` CFL-limited substeps; returns the model time integrated. */
  step(modelSeconds: number, bed: ArrayLike<number>, forcing: PreciseFluidForcing | null, maxSubsteps: number): number
  /** Total volume, m^3. */
  volume(): number
  snapshot(): () => void
}

export function createPreciseFluidLayer(g: ForceGrid, settings: Omit<FluidSettings, 'backend'>): PreciseFluidLayer {
  const {W, H, N, northM, stride, dxE, faceCos, faceSin, meanCos} = g
  const h = new Float64Array(N), u = new Float64Array(N), v = new Float64Array(N)
  const fu = new Float64Array(N), fv = new Float64Array(N), out = new Float64Array(N)
  const mE = new Float64Array(N), mN = new Float64Array(N), crest = new Float64Array(N)
  let crestOf: ArrayLike<number> | null = null
  const cS = new Float64Array(H), cN = new Float64Array(H), fFace = new Float64Array(H), area = new Float64Array(H)
  for (let y = 1; y < H; y++) {cS[y] = faceCos[y] / (northM * meanCos[y]); cN[y] = faceCos[y] / (northM * meanCos[y - 1])}
  for (let y = 0; y < H; y++) {fFace[y] = 2 * settings.rotation * faceSin[y]; area[y] = g.R * g.R * g.dLon * Math.PI / 180 * g.dLatR * meanCos[y]}
  const invSpan = Math.sqrt(1 / (g.minDx * g.minDx) + 1 / (northM * northM))
  let dtMax = Infinity

  function updateCrests(bed: ArrayLike<number>) {
    for (let y = 0; y < H; y++) {
      const row = y * W, k = stride[y]
      for (let x = 0; x < W; x++) {
        let m = bed[row + x]
        for (let j = 1; j <= k; j++) {const b = bed[row + (x + j) % W]; if (b > m) m = b}
        crest[row + x] = m
      }
    }
    crestOf = bed
  }

  function faceMasses(bed: ArrayLike<number>) {
    for (let y = 0; y < H; y++) {
      const row = y * W, k = stride[y], mc = meanCos[y], fc = faceCos[y]
      for (let x = 0; x < W; x++) {
        const i = row + x, e = x + k < W ? i + k : i + k - W
        const si = bed[i] + h[i], se = bed[e] + h[e], top = (si > se ? si : se) - crest[i]
        mE[i] = top > DRY_M ? mc * top : 0
        if (y === 0) {mN[i] = 0; continue}
        const j = i - W, bi = bed[i], bj = bed[j], sj = bj + h[j], tn = (si > sj ? si : sj) - (bi > bj ? bi : bj)
        mN[i] = tn > DRY_M ? fc * tn : 0
      }
    }
  }

  /** fluid.ts smoothReducedRows with a Float64 bed of any array type. */
  function smooth(bed: ArrayLike<number>, scale: number) {
    for (let y = 0; y < H; y++) {
      const k = stride[y]
      if (k <= 1) continue
      const w = .125 * (1 - 1 / k) * scale, row = y * W, last = row + W - 1
      const flux = (a: number, b: number) => {
        const ha = h[a], hb = h[b]
        if (ha <= DRY_M || hb <= DRY_M) return 0
        const f = w * (bed[a] + ha - bed[b] - hb)
        return f > 0 ? Math.min(f, .25 * ha) : Math.max(f, -.25 * hb)
      }
      const first = flux(last, row)
      let carry = first
      for (let i = row; i < last; i++) {const f = flux(i, i + 1); h[i] += carry - f; carry = f}
      h[last] += carry - first
    }
  }

  function substep(dt: number, bed: ArrayLike<number>, forcing: PreciseFluidForcing | null) {
    const G = settings.gravity, rho = settings.density, Cd = settings.drag
    const lin = settings.dampingS > 0 ? 1 / settings.dampingS : 0
    const p = forcing?.pressure ?? null, tE = forcing?.tauE ?? null, tN = forcing?.tauN ?? null
    const rotate = settings.rotation !== 0, damp = 1 + dt * lin
    let umax = 0
    out.fill(0)
    if (rotate) faceMasses(bed)
    for (let y = 0; y < H; y++) {
      const row = y * W, k = stride[y], dx = dxE[y], fN = fFace[y], south = y < H - 1, fS = south ? fFace[y + 1] : 0, c = dt / dx
      for (let x = 0; x < W; x++) {
        const i = row + x, e = x + k < W ? i + k : i + k - W
        const si = bed[i] + h[i], se = bed[e] + h[e], bf = crest[i]
        const top = (si > se ? si : se) - bf
        if (top <= DRY_M) {u[i] = 0; fu[i] = 0; continue}
        let acc = -G * (se - si) / dx
        if (p) acc -= (p[e] - p[i]) / (rho * dx)
        if (rotate) {
          const ma = mE[i], mi = mN[i], me = mN[e]
          let cor = fN * (v[i] * (ma < mi ? ma : mi) + v[e] * (ma < me ? ma : me))
          if (south) {const mi2 = mN[i + W], me2 = mN[e + W]; cor += fS * (v[i + W] * (ma < mi2 ? ma : mi2) + v[e + W] * (ma < me2 ? ma : me2))}
          acc += .25 * cor / ma
        }
        const hf = top > .1 ? top : .1
        if (tE) acc += .5 * (tE[i] + tE[e]) / (rho * hf)
        let un = u[i] + dt * acc
        const ua = un < 0 ? -un : un, kd = dt * Cd / top
        un = 2 * un / (damp + Math.sqrt(damp * damp + 4 * kd * ua))
        const up = (un > 0 ? si : se) - bf
        if (up <= DRY_M || !(un === un)) {u[i] = 0; fu[i] = 0; continue}
        u[i] = un
        const F = un * up
        fu[i] = F
        if (F > 0) {out[i] += c * F; if (un > umax) umax = un} else {out[e] -= c * F; if (-un > umax) umax = -un}
      }
    }
    for (let y = 1; y < H; y++) {
      const row = y * W, n = row - W, kS = stride[y], kN = stride[y - 1], f = fFace[y], cs = dt * cS[y], cn = dt * cN[y]
      for (let x = 0; x < W; x++) {
        const i = row + x, j = i - W
        const bi = bed[i], bj = bed[j], si = bi + h[i], sj = bj + h[j]
        const bf = bi > bj ? bi : bj
        const top = (si > sj ? si : sj) - bf
        if (top <= DRY_M) {v[i] = 0; fv[i] = 0; continue}
        let acc = -G * (sj - si) / northM
        if (p) acc -= (p[j] - p[i]) / (rho * northM)
        if (rotate) {
          const ws = row + (x - kS < 0 ? x - kS + W : x - kS), wn = n + (x - kN < 0 ? x - kN + W : x - kN), mb = mN[i]
          const m1 = mE[i], m2 = mE[ws], m3 = mE[j], m4 = mE[wn]
          acc -= f * .25 * (u[i] * (m1 < mb ? m1 : mb) + u[ws] * (m2 < mb ? m2 : mb) + u[j] * (m3 < mb ? m3 : mb) + u[wn] * (m4 < mb ? m4 : mb)) / mb
        }
        const hf = top > .1 ? top : .1
        if (tN) acc += .5 * (tN[i] + tN[j]) / (rho * hf)
        let vn = v[i] + dt * acc
        const va = vn < 0 ? -vn : vn, kd = dt * Cd / top
        vn = 2 * vn / (damp + Math.sqrt(damp * damp + 4 * kd * va))
        const up = (vn > 0 ? si : sj) - bf
        if (up <= DRY_M || !(vn === vn)) {v[i] = 0; fv[i] = 0; continue}
        v[i] = vn
        const F = vn * up
        fv[i] = F
        if (F > 0) {out[i] += cs * F; if (vn > umax) umax = vn} else {out[j] -= cn * F; if (-vn > umax) umax = -vn}
      }
    }
    for (let i = 0; i < N; i++) {const o = out[i]; out[i] = o > h[i] ? (o > 0 ? h[i] / o : 0) : 1}
    for (let y = 0; y < H; y++) {
      const row = y * W, k = stride[y], c = dt / dxE[y]
      for (let x = 0; x < W; x++) {
        const i = row + x
        let F = fu[i]
        if (F === 0) continue
        const e = x + k < W ? i + k : i + k - W
        const t = F > 0 ? out[i] : out[e]
        if (t < 1) {F *= t; u[i] *= t}
        h[i] -= c * F; h[e] += c * F
      }
    }
    for (let y = 1; y < H; y++) {
      const row = y * W, s = dt * cS[y], nn = dt * cN[y]
      for (let x = 0; x < W; x++) {
        const i = row + x
        let F = fv[i]
        if (F === 0) continue
        const j = i - W, t = F > 0 ? out[i] : out[j]
        if (t < 1) {F *= t; v[i] *= t}
        h[i] -= s * F; h[j] += nn * F
      }
    }
    let hmax = 0
    for (let i = 0; i < N; i++) {const d = h[i]; if (!(d > 0)) h[i] = 0; else if (d > hmax) hmax = d}
    const speed = Math.sqrt(G * hmax) + umax
    dtMax = speed > 0 ? CFL / (speed * invSpan) : Infinity
  }

  const layer: PreciseFluidLayer = {
    h, u, v,
    get dtMax() {return dtMax},
    rest(bed, level, connected) {
      let hmax = 0
      for (let i = 0; i < N; i++) {
        const d = (typeof level === 'number' ? level : level[i]) - bed[i]
        h[i] = d > 0 && (!connected || connected[i]) ? d : 0
        if (h[i] > hmax) hmax = h[i]
      }
      u.fill(0); v.fill(0); crestOf = null
      const speed = Math.sqrt(settings.gravity * hmax)
      dtMax = speed > 0 ? CFL / (speed * invSpan) : Infinity
    },
    step(modelSeconds, bed, forcing, maxSubsteps) {
      if (crestOf !== bed) updateCrests(bed)
      if (!(modelSeconds > 0)) return 0
      let done = 0, n = 0
      while (done < modelSeconds * (1 - 1e-9) && n < maxSubsteps) {
        const left = modelSeconds - done
        const parts = Math.max(1, Math.ceil(left / (dtMax > 0 ? dtMax : left)))
        const dt = left / parts, bound = dtMax
        substep(dt, bed, forcing)
        smooth(bed, Math.min(1, dt / bound))
        done += dt; n++
      }
      return done
    },
    volume() {
      let total = 0
      for (let y = 0; y < H; y++) {let s = 0; for (let i = y * W; i < (y + 1) * W; i++) s += h[i]; total += s * area[y]}
      return total
    },
    snapshot() {
      const hh = h.slice(), uu = u.slice(), vv = v.slice(), dt = dtMax
      return () => {h.set(hh); u.set(uu); v.set(vv); dtMax = dt; crestOf = null}
    },
  }
  return layer
}
