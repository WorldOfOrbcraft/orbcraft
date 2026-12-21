// Shallow fluid layer of the planet-force simulation: seawater, a lava sea, or the weather layer of a gas giant
// or star (docs/planet-forces.md).
//
// Nonlinear shallow-water equations without momentum advection, on the reduced C-grid of grid.ts:
//   dh/dt = -div(h_up u)                     (mass, flux form: the total volume is conserved to rounding)
//   du/dt = -g grad(b + h) - grad(p)/rho - f k x u - C_d |u| u / h - u / tau + tau_wind / (rho max(h, 0.1 m))
// h is the column thickness over the bed b; the surface is b + h. Faces carry the depth of water above the
// higher of their two beds (the crest), taken from the upstream cell, so a dry ridge is a wall until water rises
// over it and a coast floods when the sea surface tops it. Bed drag uses that face depth itself, and drag and damping
// are solved backward in time exactly: u (1 + dt / tau) + dt C_d |u| u / h = u*, so
// u = 2 u* / (1 + dt / tau + sqrt((1 + dt / tau)^2 + 4 dt C_d |u*| / h)). That is stable at any depth and step, and
// its steady sheet flow down a slope S is the physical sqrt(g S h / C_d) whatever dt: a millimetre film on land drains
// as a real sheet does, instead of sliding at the speed of a 0.1 m layer (the earlier depth floor) or crawling at
// h / (C_d dt) (dividing by the predictor). Only the wind stress keeps a 0.1 m floor on the depth it accelerates. Outgoing fluxes of a cell are scaled down together
// when they would take more than its water (a positivity limiter that keeps the volume exact). Gravity waves
// run at sqrt(g h), so they slow over shelves, refract around islands and stop at land. Each substep is limited
// to 0.7 of the CFL bound for the fastest wave plus the flow speed, measured on the current state.
//
// Coriolis (forward-backward in time) couples each east face a with the four north faces b around it, at the
// latitude of their shared corner. The pair's weights carry the face masses m = (cell or face cosine) x (water
// depth over the crest), so the pair moves no kinetic energy into or out of the flow (an energy-conserving
// arrangement in the manner of Sadourny): u_a gains f v_b min(m_a, m_b) / m_a / 4 and v_b loses
// f u_a min(m_a, m_b) / m_b / 4, whose work sum_a m_a u_a du_a + sum_b m_b v_b dv_b cancels pair by pair because the
// pair weight min(m_a, m_b) is symmetric. Over equal depths this is the plain 4-point mean; no weight exceeds it.
// An unweighted mean lets a fast thin face (a 1 m shelf) and a slow deep face (a 60 m bay) trade velocity
// without trading energy, so a closed bay can pump itself into a growing seiche (docs/force-rest.md).
//
// The substep loop runs in native/compute/shallow_water.rs when WebAssembly is available (bit-identical, see
// src/native/shallowWater.ts and docs/shallow-water-native.md); `substep` below is the reference and the fallback.
import {WET_M} from './wet'
import {RAD} from '../../core/angles'
import {SHALLOW_WATER_PARAM_WORDS, SHALLOW_WATER_ROW_WORDS, shallowWaterSteps, useShallowWaterNative, type ShallowWaterJob, type ShallowWaterResult} from '../../native/shallowWater'
import {smoothReducedRows, type ForceGrid} from './grid'

export interface FluidSettings {
  backend?: import('../../native/compute').KernelBackend
  gravity: number
  /** Sidereal rotation, rad/s. */
  rotation: number
  density: number
  /** Quadratic bed drag coefficient (0.0025 for seawater over a natural bed). */
  drag: number
  /** e-fold of velocity for losses the grid does not resolve (breaking, radiation into internal waves), model s; 0: none. */
  dampingS: number
}

export interface FluidForcing {
  /** Surface pressure anomaly, Pa. */
  pressure: Float32Array | null
  /** Surface stress, N/m^2, east and north. */
  tauE: Float32Array | null
  tauN: Float32Array | null
}

/** Depth below which a cell or face counts as dry, metres. */
export const DRY_M = 1e-3
/** Depth at which a cell is shown as wet, metres. */
export {WET_M} from './wet'
const CFL = .7
/** Isobath down to which a moving face's signal is shoaled by Green's law (a 1 m film breaks and drags), metres. */
export const SHOAL_M = 1
/** Shoaled signal below which the fluid is at rest, metres (100 times under the default display quantum). */
export const FLUID_REST_M = 1e-5
/** Face speed below which the fluid is at rest whatever its depth, m/s (the earlier, depth-blind criterion). */
export const REST_SPEED = 1e-5

/**
 * Largest surface height the motion of one face could still produce at the coast: the long-wave amplitude
 * |u| sqrt(D / g) of the face, raised by Green's law (D / SHOAL_M)^(1/4) when it runs into shallower water. D is
 * the deeper of the two cells, an upper bound on the depth over the crest.
 */
export const shoaledSignal = (speed: number, depth: number, gravity: number) =>
  depth > SHOAL_M ? speed * Math.sqrt(depth / gravity) * Math.sqrt(Math.sqrt(depth / SHOAL_M)) : speed * Math.sqrt(depth / gravity)

export interface FluidLayer<T extends Float32Array | Float64Array = Float32Array> {
  /** Column thickness, metres (float64 so the volume sums exactly). */
  readonly h: Float64Array
  /** Velocity on east faces (cell i to i + stride) and north faces (row y to row y - 1), m/s. */
  readonly u: T
  readonly v: T
  /** True while the layer is moving or forced: some face moves faster than 1e-5 m/s or carries a shoaled signal
   * above FLUID_REST_M (see `signal`). */
  live: boolean
  /** Largest shoaled signal (`shoaledSignal`) over all faces after the last step, metres; 0 at rest. */
  readonly signal: number
  /** Fill cells below the datum, optionally restricted to initially connected water.
   * The mask applies only at rest. Later flow can cross a breached or overtopped sill. */
  rest(bed: ArrayLike<number>, level: number | Float32Array, connected?: Uint8Array): void
  /**
   * Advances by `modelSeconds`, in at most `maxSubsteps` CFL-limited substeps. Returns the model time actually
   * integrated (less than asked when the substep cap is reached: the layer then runs in slow motion).
   */
  step(modelSeconds: number, bed: Float32Array, forcing: FluidForcing | null, maxSubsteps: number): number
  /** Total volume, m^3. */
  volume(): number
  /** Writes the surface displacement relative to the rest surface max(bed, level) on wet cells, 0 on dry ones. */
  surface(bed: Float32Array, level: number | Float32Array, out: Float32Array, wet: Uint8Array, depth: Float32Array): number
  /** Last stable substep, model seconds. */
  readonly dtMax: number
  /** Set whenever the bed changes, so face crests are recomputed before the next step. */
  bedChanged: boolean
  /** Captures the complete state; the returned function puts it back (any number of times). */
  snapshot(): () => void
}

export function createFluidLayer(g: ForceGrid, settings: FluidSettings): FluidLayer {
  const {W, H, N, northM, stride, dxE, faceCos, faceSin, meanCos} = g
  const h = new Float64Array(N), u = new Float32Array(N), v = new Float32Array(N)
  // scratch of the TypeScript substep, allocated on its first use (the native path keeps its own, shared by all layers)
  let fu: Float32Array, fv: Float32Array, out: Float64Array
  // face masses of the Coriolis weights (see the header), on the state a substep starts from
  let mE: Float64Array, mN: Float64Array
  // crest of each east face: the highest bed between i and i + stride, so a strided face near a pole cannot step
  // over a ridge narrower than its stride
  let crest: Float32Array
  let crestOf: Float32Array | null = null
  // bed generation: bumped whenever the crests go stale, for the copy the native kernel keeps
  let bedSeen: Float32Array | null = null, bedKey = 0
  function syncBed(bed: Float32Array) {
    if (layer.bedChanged || bedSeen !== bed) {bedKey++; bedSeen = bed; crestOf = null; layer.bedChanged = false}
  }
  function updateCrests(bed: Float32Array) {
    if (!crest) {crest = new Float32Array(N); fu = new Float32Array(N); fv = new Float32Array(N); out = new Float64Array(N); mE = new Float64Array(N); mN = new Float64Array(N)}
    for (let y = 0; y < H; y++) {
      const row = y * W, k = stride[y]
      for (let x = 0; x < W; x++) {
        let m = bed[row + x]
        for (let j = 1; j <= k; j++) {const b = bed[row + (x + j) % W]; if (b > m) m = b}
        crest[row + x] = m
      }
    }
    crestOf = bed; layer.bedChanged = false
  }
  const area = rowAreas(g)
  // depth change of the south cell (row y) and the north cell (row y - 1) per unit flux through the north face of row y
  const cS = new Float64Array(H), cN = new Float64Array(H)
  for (let y = 1; y < H; y++) {cS[y] = faceCos[y] / (northM * meanCos[y]); cN[y] = faceCos[y] / (northM * meanCos[y - 1])}
  const fFace = new Float64Array(H)
  for (let y = 0; y < H; y++) fFace[y] = 2 * settings.rotation * faceSin[y]
  const invSpan = Math.sqrt(1 / (g.minDx * g.minDx) + 1 / (northM * northM))
  let dtMax = Infinity, speed = 0, signal = 0
  /** Fastest face and largest shoaled signal of the current state (deterministic: reads bed, h, u, v). */
  function motion(bed: Float32Array) {
    const m = fluidMotion(g, settings.gravity, bed, h, u, v)
    signal = m.signal
    return m.fastest
  }
  let job: ShallowWaterJob | null = null
  const result: ShallowWaterResult = {done: 0, substeps: 0, umax: 0, dtMax: 0, speed: 0}
  function nativeJob(bed: Float32Array, forcing: FluidForcing | null): ShallowWaterJob {
    if (!job) {
      const rows = new Float64Array(SHALLOW_WATER_ROW_WORDS * H)
      for (let y = 0; y < H; y++) rows[y] = stride[y]
      rows.set(dxE.subarray(0, H), H); rows.set(cS, 2 * H); rows.set(cN, 3 * H); rows.set(meanCos.subarray(0, H), 4 * H)
      rows.set(fFace.subarray(0, H), 5 * H); rows.set(faceCos.subarray(0, H), 6 * H)
      const params = new Float64Array(SHALLOW_WATER_PARAM_WORDS)
      params.set([W, H, 0, 0, 0, settings.gravity, settings.density, settings.drag, settings.dampingS > 0 ? 1 / settings.dampingS : 0,
        settings.rotation !== 0 ? 1 : 0, invSpan, northM])
      job = {owner: layer, bedKey: 0, W, H, rows, params, h, u, v, bed, pressure: null, tauE: null, tauN: null}
    }
    job.bedKey = bedKey; job.bed = bed
    job.pressure = forcing?.pressure ?? null; job.tauE = forcing?.tauE ?? null; job.tauN = forcing?.tauN ?? null
    return job
  }

  function rest(bed: ArrayLike<number>, level: number | Float32Array, connected?: Uint8Array) {
    let hmax = 0
    for (let i = 0; i < N; i++) {
      const d = (typeof level === 'number' ? level : level[i]) - bed[i]
      h[i] = d > 0 && (!connected || connected[i]) ? d : 0
      if (h[i] > hmax) hmax = h[i]
    }
    u.fill(0); v.fill(0); signal = 0
    speed = Math.sqrt(settings.gravity * hmax)
    dtMax = speed > 0 ? CFL / (speed * invSpan) : Infinity
    layer.live = false
    layer.bedChanged = true
  }

  /** Coriolis face masses of the current state: cosine x depth over the crest, 0 on dry faces and on row 0. */
  // <wave-kernel>
  function faceMasses(bed: Float32Array) {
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

  function substep(dt: number, bed: Float32Array, forcing: FluidForcing | null) {
    const G = settings.gravity, rho = settings.density, Cd = settings.drag
    const lin = settings.dampingS > 0 ? 1 / settings.dampingS : 0
    const p = forcing?.pressure ?? null, tE = forcing?.tauE ?? null, tN = forcing?.tauN ?? null
    const rotate = settings.rotation !== 0, damp = 1 + dt * lin
    let umax = 0
    out.fill(0)
    if (rotate) faceMasses(bed)
    // ---- east faces: velocity, then the flux it carries and the water the draining cell would lose
    for (let y = 0; y < H; y++) {
      const row = y * W, k = stride[y], dx = dxE[y], fN = fFace[y], south = y < H - 1, fS = south ? fFace[y + 1] : 0, c = dt / dx
      for (let x = 0; x < W; x++) {
        const i = row + x, e = x + k < W ? i + k : i + k - W
        const bi = bed[i], be = bed[e], si = bi + h[i], se = be + h[e]
        const bf = crest[i]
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
    // ---- north faces (row 0 has none: no flux crosses the pole)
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
    // ---- apply: each face scaled by the limiter of the cell it drains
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
    let hmax = 0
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
    for (let i = 0; i < N; i++) {const d = h[i]; if (!(d > 0)) h[i] = 0; else if (d > hmax) hmax = d}
    speed = Math.sqrt(G * hmax) + umax
    dtMax = speed > 0 ? CFL / (speed * invSpan) : Infinity
    return umax
  }
  // </wave-kernel>

  const layer: FluidLayer = {
    h, u, v, live: false, rest,
    get dtMax() {return dtMax},
    get signal() {return signal},
    bedChanged: true,
    snapshot() {
      const hh = h.slice(), uu = u.slice(), vv = v.slice(), live = layer.live, dt = dtMax, sp = speed, sg = signal
      return () => {h.set(hh); u.set(uu); v.set(vv); layer.live = live; dtMax = dt; speed = sp; signal = sg; layer.bedChanged = true}
    },
    step(modelSeconds, bed, forcing, maxSubsteps) {
      syncBed(bed)
      const native = useShallowWaterNative(N,settings.backend)
      if (!native && crestOf !== bed) updateCrests(bed)
      if (!(modelSeconds > 0)) return 0
      let done = 0, n = 0
      if (native && shallowWaterSteps(nativeJob(bed, forcing), modelSeconds, maxSubsteps, dtMax, result)) {
        done = result.done; n = result.substeps
        if (n) {dtMax = result.dtMax; speed = result.speed}
      } else if (crestOf !== bed) updateCrests(bed)
      while (done < modelSeconds * (1 - 1e-9) && n < maxSubsteps) {
        const left = modelSeconds - done
        // split what is left into equal steps under the current bound, so the last step is not a sliver
        const parts = Math.max(1, Math.ceil(left / (dtMax > 0 ? dtMax : left)))
        const dt = left / parts, bound = dtMax
        substep(dt, bed, forcing)
        // reduced-grid rows: damp the column checkerboard the strided faces leave, moving water only between wet
        // cells, every substep in proportion to it (a fixed diffusivity). Once per call it was a periodic kick whose
        // strength followed the frame rate: with 12 substeps per call it rang a polar mode up (docs/force-rest.md).
        smoothReducedRows(g, h, bed, DRY_M, Math.min(1, dt / bound))
        done += dt; n++
      }
      // rest needs every face slow AND unable to raise a visible-scale wave on reaching the coast: a 1e-5 m/s
      // drift in a 4 km ocean still carries ~1.6 mm once shoaled, so speed alone would call a moving sea still
      const fastest = motion(bed)
      layer.live = fastest > REST_SPEED || signal > FLUID_REST_M || !!(forcing && (forcing.pressure || forcing.tauE))
      return done
    },
    volume() {
      let total = 0
      for (let y = 0; y < H; y++) {let s = 0; for (let i = y * W; i < (y + 1) * W; i++) s += h[i]; total += s * area[y]}
      return total
    },
    surface(bed, level, wave, wet, depth) {return fluidSurface(h, bed, level, wave, wet, depth)},
  }
  return layer
}

/** Depth over a face: the higher surface over the crest (`k` > 1: the highest bed of the k + 1 cells an east face
 * spans, as the crest of the layer), 0 when dry. */
function faceDepth(W: number, bed: ArrayLike<number>, h: ArrayLike<number>, a: number, b: number, k = 1, row = 0, x = 0) {
  const ba = bed[a], bb = bed[b], sa = ba + h[a], sb = bb + h[b]
  let crestAt = ba > bb ? ba : bb
  for (let j = 1; j < k; j++) {const c = bed[row + (x + j) % W]; if (c > crestAt) crestAt = c}
  const d = (sa > sb ? sa : sb) - crestAt
  return d > 0 ? d : 0
}

/**
 * Fastest face speed and largest shoaled signal (`shoaledSignal`) of a state, deterministic (reads bed, h, u, v). Shared
 * by the Float32 layer and the Float64 offline layer (shallowWaterPrecise.ts), which differ only in the array types.
 */
export function fluidMotion(g: ForceGrid, gravity: number, bed: ArrayLike<number>, h: ArrayLike<number>, u: ArrayLike<number>, v: ArrayLike<number>) {
  const {W, N, stride} = g
  // pass 1: the fastest face and the deepest cell bound every face's signal by fastest * reach
  let fastest = 0, at = -1, deepest = 0
  for (let i = 0; i < N; i++) {
    const d = h[i]; if (d > deepest) deepest = d
    const a = u[i] < 0 ? -u[i] : u[i]; if (a > fastest) {fastest = a; at = i}
    if (i >= W) {const b = v[i] < 0 ? -v[i] : v[i]; if (b > fastest) {fastest = b; at = -1 - i}}
  }
  let peak = 0
  if (fastest > 0) {
    const reach = shoaledSignal(1, deepest, gravity)
    const east = (i: number) => {
      const y = (i / W) | 0, x = i - y * W, k = stride[y], row = y * W, e = x + k < W ? i + k : i + k - W
      const a = u[i] < 0 ? -u[i] : u[i], s = shoaledSignal(a, faceDepth(W, bed, h, i, e, k, row, x), gravity)
      if (s > peak) peak = s
    }
    const north = (i: number) => {
      const a = v[i] < 0 ? -v[i] : v[i], s = shoaledSignal(a, faceDepth(W, bed, h, i, i - W), gravity)
      if (s > peak) peak = s
    }
    // seed with the fastest face, then visit only faces that could still beat the peak
    if (at >= 0) east(at); else north(-1 - at)
    for (let i = 0; i < N; i++) {
      const a = u[i] < 0 ? -u[i] : u[i]
      if (a * reach > peak) east(i)
      if (i >= W) {const b = v[i] < 0 ? -v[i] : v[i]; if (b * reach > peak) north(i)}
    }
  }
  return {fastest, signal: peak}
}

/** Surface displacement of a column-thickness field (`FluidLayer.surface`), for either array type. Returns the peak |w|. */
export function fluidSurface(h: ArrayLike<number>, bed: ArrayLike<number>, level: number | ArrayLike<number>,
    wave: {[i: number]: number}, wet: {[i: number]: number}, depth: {[i: number]: number}) {
  let peak = 0
  for (let i = 0; i < h.length; i++) {
    const d = h[i]
    depth[i] = d
    if (d > WET_M) {
      const ref = typeof level === 'number' ? level : level[i]
      const b = bed[i], w = b + d - (b > ref ? b : ref)
      wave[i] = w; wet[i] = 1
      const a = w < 0 ? -w : w
      if (a > peak) peak = a
    } else {wave[i] = 0; wet[i] = 0}
  }
  return peak
}

/** Cell areas per row, m^2. */
export function rowAreas(g: ForceGrid) {
  const a = new Float64Array(g.H)
  for (let y = 0; y < g.H; y++) a[y] = g.R * g.R * g.dLon * RAD * g.dLatR * g.meanCos[y]
  return a
}
