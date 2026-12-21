// General (inclined) Kerr null and timelike geodesic integrator, Boyer–Lindquist coordinates, geometric units G = c = M = 1.
//
// Equations (Carter 1968; Bardeen 1973, §3; Mino 2003 for the time parameter). With Σ = r² + a² cos²θ, Δ = r² − 2r + a²,
// P = E (r² + a²) − a L, K = μ² r² + (L − aE)² + Q and Mino time dλ = dτ / Σ:
//   (dr/dλ)² = R(r) = P² − Δ K                                          (μ = 1 timelike, μ = 0 null)
//   (dθ/dλ)² = Θ(θ) = Q − cos²θ [a² (μ² − E²) + L² / sin²θ]
//   dφ/dλ = L / sin²θ − aE + a P / Δ
//   dt/dλ = a (L − aE sin²θ) + (r² + a²) P / Δ
//   dτ/dλ = Σ
// The first-order radial and polar equations change sign at turning points, so the integrator advances the equivalent
// second-order system d²r/dλ² = R′(r)/2 and d²θ/dλ² = Θ′(θ)/2 together with (t, φ, τ); turning points then need no special
// case. E, L, Q are parameters of the right-hand side, so they cannot drift. What can drift is the first integral
// (dr/dλ)² = R, (dθ/dλ)² = Θ, the metric normalisation g_μν u^μ u^ν = −μ² and the covariant momentum p_t = −E, p_φ = L
// recomputed from the metric. Those are reported as scaled relative errors in every sample (`invariants`), so the quality of
// the integration is measured against independent quantities and not assumed.
//
// Stepper: Dormand–Prince 5(4) with FSAL (Dormand & Prince 1980) and the standard step-size controller with safety factor
// 0.9, growth ≤ 5 and shrink ≥ 0.2 (Hairer, Nørsett & Wanner 1993, §II.4); the starting step follows II.4's heuristic.
// Event times (equatorial crossing, horizon margin, escape radius, axis, affine and coordinate-time end) are located by an
// Illinois regula-falsi search on single Runge–Kutta steps from the start of the accepted step, to 4 ulp of the step.
//
// Layers: this is the exact Kerr geodesic integrated numerically for a test particle or photon of an isolated hole,
// not a simulation of matter. Input is never mutated. See docs/relativity/kerrTrace.md for limits.

export type KerrTraceKind = 'null' | 'timelike'
export type KerrTraceStop =
  | 'interval' | 'horizon' | 'escape' | 'axis' | 'equator-crossings'
  | 'callback' | 'max-steps' | 'invariant-drift' | 'step-underflow'
export type KerrTraceEvent = 'start' | 'step' | 'equator' | 'end'

/** Upper limits of the integration; the first one reached ends it. Mino time λ, affine parameter τ, coordinate time t (all in M). */
export interface KerrTraceInterval {
  mino?: number
  affine?: number
  time?: number
}

/** Scaled relative first-integral errors of one state (0 = exact); each is |error| / (sum of the terms' magnitudes). */
export interface KerrTraceInvariants {
  /** g_μν dx^μ/dλ dx^ν/dλ + μ² Σ². */
  normalization: number
  /** (dr/dλ)² − R(r). */
  radial: number
  /** (dθ/dλ)² − Θ(θ). */
  polar: number
  /** p_t + E recomputed from the metric. */
  energy: number
  /** p_φ − L recomputed from the metric. */
  angularMomentum: number
  /** max of the five. */
  max: number
}

export interface KerrTraceSample {
  event: KerrTraceEvent
  /** Accepted steps taken so far (0 at the start). */
  step: number
  /** Mino time λ = ∫ dτ / Σ. */
  mino: number
  /** Proper time (timelike) or affine parameter (null), τ. */
  affine: number
  /** Coordinate time t. */
  time: number
  /** Boyer–Lindquist radius, polar angle (colatitude from +spin axis, rad) and unwrapped azimuth (rad). */
  r: number
  theta: number
  /** θ − π/2, resolved far below the float spacing of θ near the equator; position[2] = −r sin(polarOffset). */
  polarOffset: number
  phi: number
  /** Mino-time derivatives dr/dλ, dθ/dλ, dt/dλ, dφ/dλ. */
  dr: number
  dtheta: number
  dt: number
  dphi: number
  /** Covariant momentum per unit mass or energy scale (p_t, p_r, p_θ, p_φ) = (−E, (dr/dλ)/Δ, dθ/dλ, L). */
  momentum: [number, number, number, number]
  /** Oblate-spheroidal Cartesian position (√(r² + a²) sinθ cosφ, √(r² + a²) sinθ sinφ, r cosθ). */
  position: [number, number, number]
  /** Number of equatorial crossings (θ = π/2) so far, including this sample for `equator` events. */
  equatorCrossings: number
  invariants: KerrTraceInvariants
}

/**
 * Callback for every start, accepted-step, equator-crossing and end sample. The object is reused between calls: copy what you
 * need (or set `record`). Return `false` to stop the trace (stop reason `callback`).
 */
export type KerrTraceCallback = (sample: Readonly<KerrTraceSample>) => boolean | void

export interface KerrTraceInput {
  /** Dimensionless spin a/M in [0, 1]; the spin axis is +z (a retrograde orbit has L < 0). */
  spin: number
  /** Initial Boyer–Lindquist radius, units of M. Must be outside the stopping radius. */
  radius: number
  /** Initial colatitude θ in (0, π), rad. */
  thetaRad: number
  /** E = −p_t (specific energy at infinity; free scale for null rays). */
  energy: number
  /** L = p_φ, units of M × energy scale. */
  angularMomentum: number
  /** Carter constant Q (the θ-motion one: Q = p_θ² + cos²θ [a²(μ²−E²) + L²/sin²θ]); Q ≥ 0 unless the motion hugs the axis. */
  carter: number
  kind: KerrTraceKind
  /** Mino-time extent (number) or any of mino/affine/time limits. */
  interval: number | KerrTraceInterval
  /** Initial azimuth and coordinate time (default 0). */
  phi?: number
  time?: number
  /** Initial sense of dr/dλ: −1 inward (default), +1 outward. Irrelevant at a radial turning point. */
  radialDirection?: -1 | 1
  /** Initial sense of dθ/dλ: +1 toward larger θ, i.e. southward (default), −1 toward the north pole. */
  polarDirection?: -1 | 1
  /** Called for every sample. */
  onSample?: KerrTraceCallback
  /** Keep a copy of every sample in the result. */
  record?: boolean
  /** Step control (defaults: relative 1e-11, absolute 1e-13). */
  tolerance?: {relative?: number; absolute?: number}
  /** Starting step in Mino time (default: automatic). */
  initialStep?: number
  /** Largest step in Mino time (default ∞); also the sampling density of `onSample`. */
  maxStep?: number
  /** A step may change θ by at most this much (rad, default 0.2), which also keeps equator crossings separate. */
  maxThetaStep?: number
  /** Stop when r ≤ r₊ + horizonMargin (default 1e-6); t and φ diverge logarithmically at the horizon. */
  horizonMargin?: number
  /** Stop with `escape` when r > escapeRadius while moving outward (default 1e4). */
  escapeRadius?: number
  /** Stop with `axis` when sinθ ≤ axisSine (default 1e-6): the BL chart is singular on the axis. */
  axisSine?: number
  /** Stop after this many equatorial crossings (default: never). */
  stopAfterEquatorCrossings?: number
  /** Stop with `invariant-drift` if any scaled invariant error exceeds this (default 1e-6; Infinity disables). */
  invariantTolerance?: number
  /** Cap on accepted steps (default 1e6). */
  maxSteps?: number
}

export interface KerrTraceResult {
  stop: KerrTraceStop
  /** Last state (a copy). */
  final: KerrTraceSample
  /** Every sample when `record` is set. */
  samples?: KerrTraceSample[]
  steps: number
  rejectedSteps: number
  /** Right-hand-side evaluations (events included). */
  evaluations: number
  equatorCrossings: number
  /** Largest scaled invariant errors seen at any sample, including the start. */
  maxInvariants: KerrTraceInvariants
  constants: {spin: number; energy: number; angularMomentum: number; carter: number; mu: 0 | 1; horizonRadius: number}
}

// ---------------------------------------------------------------------------------------------------------------------
// Potentials (also exported: they define the allowed regions and the turning points).

const muOf = (kind: KerrTraceKind): 0 | 1 => (kind === 'null' ? 0 : 1)

/** Radial potential R(r) = [E (r²+a²) − aL]² − Δ [μ² r² + (L − aE)² + Q]. */
export function kerrRadialPotential(spin: number, r: number, energy: number, angularMomentum: number, carter: number, kind: KerrTraceKind): number {
  const a2 = spin * spin, mu2 = muOf(kind)
  const p = energy * (r * r + a2) - spin * angularMomentum
  const k = mu2 * r * r + (angularMomentum - spin * energy) ** 2 + carter
  return p * p - (r * r - 2 * r + a2) * k
}

/** Polar potential Θ(θ) = Q − cos²θ [a² (μ² − E²) + L² / sin²θ]. */
export function kerrPolarPotential(spin: number, theta: number, energy: number, angularMomentum: number, carter: number, kind: KerrTraceKind): number {
  const s = Math.sin(theta), c = Math.cos(theta)
  return carter - c * c * (spin * spin * (muOf(kind) - energy * energy) + angularMomentum * angularMomentum / (s * s))
}

/**
 * Constants of a spherical (constant-r) photon orbit of Kerr: ξ = L/E and η = Q/E², from R = R′ = 0
 * (Bardeen 1973; Teo 2003, Gen. Relativ. Gravit. 35, 1909). Needs a > 0 and r ≠ 1; the orbit is real (η ≥ 0) only between the
 * retrograde and prograde equatorial photon orbits, which the caller must respect. Spherical orbits are unstable in r.
 */
export function kerrSphericalPhotonConstants(spin: number, radius: number): {xi: number; eta: number} {
  if (!(Number.isFinite(spin) && spin > 0 && spin <= 1) || !Number.isFinite(radius) || radius === 1)
    throw new RangeError(`Kerr: spherical photon orbit needs 0 < spin ≤ 1 and a finite radius ≠ 1 (spin ${spin}, r ${radius})`)
  const a = spin, r = radius, a2 = a * a, d = r - 1
  return {
    xi: (r * r * (3 - r) - a2 * (r + 1)) / (a * d),
    eta: r * r * r * (4 * a2 - r * (r - 3) ** 2) / (a2 * d * d)
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Right-hand side, state y = [t, r, δ, φ, τ, dr/dλ, dθ/dλ] with δ = θ − π/2 (the offset from the equatorial plane). Storing δ
// instead of θ keeps near-equatorial motion resolved far below the 2e-16 spacing of floats around π/2: sinθ = cosδ, cosθ = −sinδ.

const N = 7
const T = 0, R = 1, TH = 2, PH = 3, TAU = 4, PR = 5, PTH = 6

interface Params {a: number; a2: number; e: number; l: number; q: number; mu2: number}

// Null rays use u=1/r internally. Integrating r directly from large radii
// amplifies errors in R ~ E²r⁴ as the ray falls toward the disk.
function radiusOf(p:Params,y:Float64Array) { return p.mu2 ? y[R]! : 1/y[R]! }
function drOf(p:Params,y:Float64Array) { return p.mu2 ? y[PR]! : -y[PR]!/(y[R]!*y[R]!) }

function rhs(p: Params, y: Float64Array, dy: Float64Array): void {
  const {a, a2, e, l, q, mu2} = p
  const r = radiusOf(p,y), dl = y[TH]!
  const s = Math.cos(dl), c = -Math.sin(dl), s2 = s * s
  const r2a = r * r + a2, delta = r * r - 2 * r + a2
  const pp = e * r2a - a * l
  const k = mu2 * r * r + (l - a * e) ** 2 + q
  dy[T] = a * (l - a * e * s2) + r2a * pp / delta
  dy[R] = y[PR]!
  dy[TH] = y[PTH]!
  dy[PH] = l / s2 - a * e + a * pp / delta
  dy[TAU] = r * r + a2 * c * c
  // For null geodesics u'' = 1/2 d[u⁴R(1/u)]/du.
  const u=y[R]!
  dy[PR] = mu2 ? 2*r*e*pp - (r-1)*k - delta*r
    : u*(a2*e*e-l*l-q + u*(3*k-2*a2*q*u))
  dy[PTH] = c * s * (a2 * (mu2 - e * e)) + l * l * c / (s2 * s)
}

// Dormand–Prince 5(4) tableau.
const A21 = 1 / 5
const A31 = 3 / 40, A32 = 9 / 40
const A41 = 44 / 45, A42 = -56 / 15, A43 = 32 / 9
const A51 = 19372 / 6561, A52 = -25360 / 2187, A53 = 64448 / 6561, A54 = -212 / 729
const A61 = 9017 / 3168, A62 = -355 / 33, A63 = 46732 / 5247, A64 = 49 / 176, A65 = -5103 / 18656
const B1 = 35 / 384, B3 = 500 / 1113, B4 = 125 / 192, B5 = -2187 / 6784, B6 = 11 / 84
const E1 = 71 / 57600, E3 = -71 / 16695, E4 = 71 / 1920, E5 = -17253 / 339200, E6 = 22 / 525, E7 = -1 / 40

/** Scratch space of one stepper. */
class Stepper {
  readonly k = Array.from({length: 7}, () => new Float64Array(N))
  readonly tmp = new Float64Array(N)
  evaluations = 0
  constructor(readonly p: Params) {}
  f(y: Float64Array, dy: Float64Array): void { this.evaluations++; rhs(this.p, y, dy) }
  /** One DP5 step of size h from y0 (with k1 = f(y0) in this.k[0]) into y1; returns the scaled error (max norm) if `err`. */
  step(y0: Float64Array, h: number, y1: Float64Array, rtol: number, atol: number, withError: boolean): number {
    const {k, tmp} = this
    const [k1, k2, k3, k4, k5, k6, k7] = k as [Float64Array, Float64Array, Float64Array, Float64Array, Float64Array, Float64Array, Float64Array]
    for (let i = 0; i < N; i++) tmp[i] = y0[i]! + h * A21 * k1[i]!
    this.f(tmp, k2)
    for (let i = 0; i < N; i++) tmp[i] = y0[i]! + h * (A31 * k1[i]! + A32 * k2[i]!)
    this.f(tmp, k3)
    for (let i = 0; i < N; i++) tmp[i] = y0[i]! + h * (A41 * k1[i]! + A42 * k2[i]! + A43 * k3[i]!)
    this.f(tmp, k4)
    for (let i = 0; i < N; i++) tmp[i] = y0[i]! + h * (A51 * k1[i]! + A52 * k2[i]! + A53 * k3[i]! + A54 * k4[i]!)
    this.f(tmp, k5)
    for (let i = 0; i < N; i++) tmp[i] = y0[i]! + h * (A61 * k1[i]! + A62 * k2[i]! + A63 * k3[i]! + A64 * k4[i]! + A65 * k5[i]!)
    this.f(tmp, k6)
    for (let i = 0; i < N; i++) y1[i] = y0[i]! + h * (B1 * k1[i]! + B3 * k3[i]! + B4 * k4[i]! + B5 * k5[i]! + B6 * k6[i]!)
    if (!withError) return 0
    this.f(y1, k7)
    let err = 0
    for (let i = 0; i < N; i++) {
      const e = h * (E1 * k1[i]! + E3 * k3[i]! + E4 * k4[i]! + E5 * k5[i]! + E6 * k6[i]! + E7 * k7[i]!)
      const sc = atol + rtol * Math.max(Math.abs(y0[i]!), Math.abs(y1[i]!))
      err = Math.max(err, Math.abs(e) / sc)
    }
    return Number.isFinite(err) ? err : Infinity
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Samples and invariants.

function emptyInvariants(): KerrTraceInvariants {
  return {normalization: 0, radial: 0, polar: 0, energy: 0, angularMomentum: 0, max: 0}
}

function fillInvariants(p: Params, y: Float64Array, out: KerrTraceInvariants): void {
  const {a, a2, e, l, q, mu2} = p
  const r = radiusOf(p,y), dl = y[TH]!, pr = drOf(p,y), pth = y[PTH]!
  const s = Math.cos(dl), c = -Math.sin(dl), s2 = s * s
  const sigma = r * r + a2 * c * c, delta = r * r - 2 * r + a2
  const dt = a * (l - a * e * s2) + (r * r + a2) * (e * (r * r + a2) - a * l) / delta
  const dph = l / s2 - a * e + a * (e * (r * r + a2) - a * l) / delta
  const gtt = -(1 - 2 * r / sigma), gtp = -2 * a * r * s2 / sigma
  const gpp = (r * r + a2 + 2 * a2 * r * s2 / sigma) * s2
  const grr = sigma / delta
  const norm = gtt * dt * dt + 2 * gtp * dt * dph + gpp * dph * dph + grr * pr * pr + sigma * pth * pth
  const normScale = Math.abs(gtt * dt * dt) + 2 * Math.abs(gtp * dt * dph) + Math.abs(gpp * dph * dph) + Math.abs(grr * pr * pr) + sigma * pth * pth + mu2 * sigma * sigma
  out.normalization = Math.abs(norm + mu2 * sigma * sigma) / normScale
  const pp = e * (r * r + a2) - a * l
  const k = mu2 * r * r + (l - a * e) ** 2 + q
  const radial = pp * pp - delta * k
  const radialScale = pp * pp + Math.abs(delta) * k + pr * pr
  out.radial = Math.abs(pr * pr - radial) / (radialScale + 1e-24 * (1 + l * l + e * e + q * q))
  const polar = q - c * c * (a2 * (mu2 - e * e) + l * l / s2)
  const polarScale = Math.abs(q) + c * c * (Math.abs(a2 * (mu2 - e * e)) + l * l / s2) + pth * pth
  out.polar = Math.abs(pth * pth - polar) / (polarScale + 1e-24 * (1 + l * l + e * e + q * q))
  const pt = (gtt * dt + gtp * dph) / sigma, pphi = (gtp * dt + gpp * dph) / sigma
  const ptScale = (Math.abs(gtt * dt) + Math.abs(gtp * dph)) / sigma + Math.abs(e)
  const plScale = (Math.abs(gtp * dt) + Math.abs(gpp * dph)) / sigma + Math.abs(l)
  out.energy = Math.abs(pt + e) / ptScale
  out.angularMomentum = Math.abs(pphi - l) / (plScale > 0 ? plScale : 1)
  out.max = Math.max(out.normalization, out.radial, out.polar, out.energy, out.angularMomentum)
}

function newSample(): KerrTraceSample {
  return {
    event: 'start', step: 0, mino: 0, affine: 0, time: 0, r: 0, theta: 0, polarOffset: 0, phi: 0, dr: 0, dtheta: 0, dt: 0, dphi: 0,
    momentum: [0, 0, 0, 0], position: [0, 0, 0], equatorCrossings: 0, invariants: emptyInvariants()
  }
}

function fillSample(p: Params, out: KerrTraceSample, y: Float64Array, event: KerrTraceEvent, step: number, mino: number, crossings: number): void {
  const {a, a2, e, l} = p
  const r = radiusOf(p,y), dl = y[TH]!, s = Math.cos(dl), s2 = s * s
  const delta = r * r - 2 * r + a2, pp = e * (r * r + a2) - a * l
  out.event = event
  out.step = step
  out.mino = mino
  out.affine = y[TAU]!
  out.time = y[T]!
  out.r = r
  out.theta = Math.PI / 2 + dl
  out.polarOffset = dl
  out.phi = y[PH]!
  out.dr = drOf(p,y)
  out.dtheta = y[PTH]!
  out.dt = a * (l - a * e * s2) + (r * r + a2) * pp / delta
  out.dphi = l / s2 - a * e + a * pp / delta
  out.momentum[0] = -e
  out.momentum[1] = out.dr / delta
  out.momentum[2] = y[PTH]!
  out.momentum[3] = l
  const rho = Math.sqrt(r * r + a2)
  out.position[0] = rho * s * Math.cos(y[PH]!)
  out.position[1] = rho * s * Math.sin(y[PH]!)
  out.position[2] = -r * Math.sin(dl)
  out.equatorCrossings = crossings
  fillInvariants(p, y, out.invariants)
}

function copySample(s: Readonly<KerrTraceSample>): KerrTraceSample {
  return {...s, momentum: [...s.momentum], position: [...s.position], invariants: {...s.invariants}}
}

// ---------------------------------------------------------------------------------------------------------------------
// Event functions: a sign change of g between the start and the end of a step brackets the event.

interface TraceEvent {
  kind: 'equator' | 'horizon' | 'escape' | 'axis' | 'affine' | 'time'
  g: (y: Float64Array) => number
  /** true if the event can occur (given the state at the start of the step). */
  armed: () => boolean
}

/**
 * Integrate a Kerr geodesic from the given initial data until the interval, the horizon margin, the escape radius, the axis,
 * a requested number of equatorial crossings, a callback request or a failure ends it.
 * Throws RangeError for invalid or forbidden initial data; physical outcomes are reported in `stop`.
 */
export function traceKerr(input: KerrTraceInput): KerrTraceResult {
  const {spin: a, radius: r0, thetaRad: th0, energy: e, angularMomentum: l, carter: q, kind} = input
  if (!(Number.isFinite(a) && a >= 0 && a <= 1)) throw new RangeError(`Kerr trace: spin must be in [0, 1] (got ${a})`)
  if (kind !== 'null' && kind !== 'timelike') throw new RangeError(`Kerr trace: kind must be 'null' or 'timelike' (got ${String(kind)})`)
  for (const [name, v] of [['radius', r0], ['thetaRad', th0], ['energy', e], ['angularMomentum', l], ['carter', q]] as const)
    if (!Number.isFinite(v)) throw new RangeError(`Kerr trace: ${name} must be finite (got ${v})`)
  const horizonMargin = input.horizonMargin ?? 1e-6
  const axisSine = input.axisSine ?? 1e-6
  const escapeRadius = input.escapeRadius ?? 1e4
  const invariantTolerance = input.invariantTolerance ?? 1e-6
  const maxSteps = input.maxSteps ?? 1e6
  const maxThetaStep = input.maxThetaStep ?? 0.2
  const maxStep = input.maxStep ?? Infinity
  const rtol = input.tolerance?.relative ?? 1e-11, atol = input.tolerance?.absolute ?? 1e-13
  for (const [name, v, ok] of [
    ['horizonMargin', horizonMargin, horizonMargin >= 0], ['axisSine', axisSine, axisSine >= 0 && axisSine < 1],
    ['escapeRadius', escapeRadius, escapeRadius > 0], ['maxStep', maxStep, maxStep > 0], ['maxThetaStep', maxThetaStep, maxThetaStep > 0],
    ['rtol', rtol, rtol > 0], ['atol', atol, atol > 0], ['maxSteps', maxSteps, maxSteps >= 1]
  ] as const) if (!(ok && !Number.isNaN(v))) throw new RangeError(`Kerr trace: invalid ${name} (${v})`)

  const lim: Required<KerrTraceInterval> = {mino: Infinity, affine: Infinity, time: Infinity}
  const iv: KerrTraceInterval = typeof input.interval === 'number' ? {mino: input.interval} : input.interval
  for (const key of ['mino', 'affine', 'time'] as const) {
    const v = iv[key]
    if (v === undefined) continue
    if (!(v > 0) || Number.isNaN(v)) throw new RangeError(`Kerr trace: interval.${key} must be > 0 (got ${v})`)
    lim[key] = v
  }
  if (lim.mino === Infinity && lim.affine === Infinity && lim.time === Infinity)
    throw new RangeError('Kerr trace: interval needs a finite mino, affine or time limit')

  const mu = muOf(kind)
  const p: Params = {a, a2: a * a, e, l, q, mu2: mu}
  const rPlus = 1 + Math.sqrt((1 - a) * (1 + a)), rStop = rPlus + horizonMargin
  if (!(r0 > rStop)) throw new RangeError(`Kerr trace: radius ${r0} must exceed the stopping radius ${rStop}`)
  const s0 = Math.cos(th0 - Math.PI / 2)
  if (!(th0 > 0 && th0 < Math.PI && s0 > axisSine)) throw new RangeError(`Kerr trace: thetaRad ${th0} must lie in (0, π) off the axis`)

  // Initial velocities from the potentials; a slightly negative one is rounding, a clearly negative one is forbidden.
  const floor = 1e-24 * (1 + l * l + e * e + q * q)
  // A potential at rounding level (≤ 16 ε × its terms) is zero: its square root would only amplify noise into a velocity.
  const potScale = (v: number, terms: number) => (v < -(1e-10 * terms + floor) ? NaN : v <= 16 * Number.EPSILON * terms ? 0 : v)
  const delta0 = r0 * r0 - 2 * r0 + a * a
  const pp0 = e * (r0 * r0 + a * a) - a * l
  const k0 = mu * r0 * r0 + (l - a * e) ** 2 + q
  const rad0 = pp0 * pp0 - delta0 * k0
  const radTerms = pp0 * pp0 + Math.abs(delta0) * k0
  const delta0Pol = th0 - Math.PI / 2 // exact for θ near π/2; 0 for θ = Math.PI / 2
  const c0 = -Math.sin(delta0Pol)
  const pol0 = q - c0 * c0 * (a * a * (mu - e * e) + l * l / (s0 * s0))
  const polTerms = Math.abs(q) + c0 * c0 * (Math.abs(a * a * (mu - e * e)) + l * l / (s0 * s0))
  const rr = potScale(rad0, radTerms), pt = potScale(pol0, polTerms)
  if (Number.isNaN(rr)) throw new RangeError(`Kerr trace: radial motion forbidden at r = ${r0} (R = ${rad0})`)
  if (Number.isNaN(pt)) throw new RangeError(`Kerr trace: polar motion forbidden at θ = ${th0} (Θ = ${pol0})`)

  const y = new Float64Array(N), y1 = new Float64Array(N), ys = new Float64Array(N)
  y[T] = input.time ?? 0
  y[R] = mu ? r0 : 1/r0
  y[TH] = delta0Pol
  y[PH] = input.phi ?? 0
  y[TAU] = 0
  y[PR] = (input.radialDirection === 1 ? 1 : -1) * Math.sqrt(rr) * (mu ? 1 : -1/(r0*r0))
  y[PTH] = (input.polarDirection === -1 ? -1 : 1) * Math.sqrt(pt)
  if (!Number.isFinite(y[T]!) || !Number.isFinite(y[PH]!)) throw new RangeError('Kerr trace: phi and time must be finite')

  const st = new Stepper(p)
  const tmp0 = new Float64Array(N)
  st.f(y, tmp0)
  if (!(tmp0[T]! > 0)) throw new RangeError(`Kerr trace: initial dt/dλ = ${tmp0[T]} is not future-directed`)
  st.k[0]!.set(tmp0)

  const sample = newSample()
  const samples: KerrTraceSample[] | undefined = input.record ? [] : undefined
  const maxInv = emptyInvariants()
  let steps = 0, rejected = 0, crossings = 0, mino = 0
  let stop: KerrTraceStop | null = null
  let lastSign = Math.sign(y[TH]!) // 0 on the equator: the start is not a crossing

  const emit = (yy: Float64Array, event: KerrTraceEvent, lam: number): boolean => {
    fillSample(p, sample, yy, event, steps, lam, crossings)
    for (const key of ['normalization', 'radial', 'polar', 'energy', 'angularMomentum', 'max'] as const)
      if (sample.invariants[key] > maxInv[key]) maxInv[key] = sample.invariants[key]
    if (samples) samples.push(copySample(sample))
    return input.onSample?.(sample) !== false
  }

  if (r0 > escapeRadius && drOf(p,y) > 0) stop = 'escape'
  else if (!emit(y, 'start', 0)) stop = 'callback'
  else if (sample.invariants.max > invariantTolerance) stop = 'invariant-drift'

  // Starting step (Hairer, Nørsett & Wanner, II.4).
  let h = 0
  if (!stop) {
    const f0 = st.k[0]!
    const sc = (i: number) => atol + rtol * Math.abs(y[i]!)
    let d0 = 0, d1 = 0
    for (let i = 0; i < N; i++) { d0 = Math.max(d0, Math.abs(y[i]!) / sc(i)); d1 = Math.max(d1, Math.abs(f0[i]!) / sc(i)) }
    let h0 = d0 < 1e-5 || d1 < 1e-5 ? 1e-6 : 0.01 * d0 / d1
    for (let i = 0; i < N; i++) y1[i] = y[i]! + h0 * f0[i]!
    const f1 = new Float64Array(N)
    st.f(y1, f1)
    let d2 = 0
    for (let i = 0; i < N; i++) d2 = Math.max(d2, Math.abs(f1[i]! - f0[i]!) / sc(i))
    d2 /= h0
    const dm = Math.max(d1, d2)
    const hHairer = dm <= 1e-15 ? Math.max(1e-6, h0 * 1e-3) : (0.01 / dm) ** (1 / 6)
    h0 = Math.min(100 * h0, hHairer)
    h = input.initialStep !== undefined ? input.initialStep : h0
    if (!(h > 0 && Number.isFinite(h))) throw new RangeError(`Kerr trace: invalid initialStep ${input.initialStep}`)
  }

  // One RK step from (y, k[0]) of size hs, solution only (events); result in ys.
  const solve = (hs: number) => { st.step(y, hs, ys, rtol, atol, false) }
  const events: TraceEvent[] = [
    {kind: 'equator', g: v => v[TH]!, armed: () => true},
    {kind: 'horizon', g: v => radiusOf(p,v) - rStop, armed: () => true},
    {kind: 'escape', g: v => radiusOf(p,v) - escapeRadius, armed: () => drOf(p,y) > 0},
    {kind: 'axis', g: v => Math.cos(v[TH]!) - axisSine, armed: () => true},
    {kind: 'affine', g: v => v[TAU]! - lim.affine, armed: () => Number.isFinite(lim.affine)},
    {kind: 'time', g: v => v[T]! - lim.time, armed: () => Number.isFinite(lim.time)}
  ]

  /** Step size in [0, hFull] at which g(step(y, h')) = 0 (Illinois), given g at 0 and at hFull of opposite sign. */
  const locate = (g: (v: Float64Array) => number, hFull: number, gLo: number, gHi: number): number => {
    let lo = 0, hi = hFull, fl = gLo, fh = gHi, side = 0
    for (let it = 0; it < 80; it++) {
      const mid = fh === fl ? 0.5 * (lo + hi) : (lo * fh - hi * fl) / (fh - fl)
      const x = mid > lo && mid < hi ? mid : 0.5 * (lo + hi)
      solve(x)
      const fx = g(ys)
      if (fx === 0) return x
      if (Math.sign(fx) === Math.sign(fl)) {
        lo = x; fl = fx
        if (side === -1) fh *= 0.5
        side = -1
      } else {
        hi = x; fh = fx
        if (side === 1) fl *= 0.5
        side = 1
      }
      if (hi - lo <= 4 * Number.EPSILON * Math.max(hi, 1e-300)) break
    }
    return hi
  }

  while (!stop) {
    if (steps >= maxSteps) { stop = 'max-steps'; break }
    let hTry = Math.min(h, maxStep)
    const remaining = lim.mino - mino
    const landsOnMino = hTry >= remaining
    if (landsOnMino) hTry = remaining

    const err = st.step(y, hTry, y1, rtol, atol, true)
    const dTheta = Math.abs(y1[TH]! - y[TH]!)
    if (!(err <= 1) || !(dTheta <= maxThetaStep) || !(y1[R]! > 0) || !(Math.cos(y1[TH]!) > 0)) {
      rejected++
      const fac = Number.isFinite(err) ? Math.max(0.2, 0.9 * err ** -0.2) : 0.2
      const thetaFac = dTheta > maxThetaStep ? 0.9 * maxThetaStep / dTheta : 1
      h = hTry * Math.min(fac, thetaFac, 0.9)
      if (!(h > 16 * Number.EPSILON * Math.max(mino, 1e-300))) { stop = 'step-underflow'; break }
      continue
    }
    steps++

    // Events inside this step, earliest first.
    const found: {kind: TraceEvent['kind']; h: number}[] = []
    for (const ev of events) {
      if (!ev.armed()) continue
      const g0 = ev.g(y), g1 = ev.g(y1)
      let crossed: boolean
      switch (ev.kind) {
        case 'equator': {
          crossed = lastSign !== 0 && Math.sign(g1) === -lastSign
          break
        }
        case 'horizon': case 'axis': crossed = g0 > 0 && g1 <= 0; break
        default: crossed = g0 < 0 && g1 >= 0
      }
      if (!crossed) continue
      found.push({kind: ev.kind, h: g1 === 0 ? hTry : g0 * g1 > 0 ? 0 : locate(ev.g, hTry, g0, g1)})
    }
    found.sort((x, z) => x.h - z.h)

    let terminal = false
    for (const f of found) {
      solve(f.h)
      const lamEvent = mino + f.h
      if (f.kind === 'equator') {
        crossings++
        const ok = emit(ys, 'equator', lamEvent)
        if (!ok) stop = 'callback'
        else if (input.stopAfterEquatorCrossings !== undefined && crossings >= input.stopAfterEquatorCrossings) stop = 'equator-crossings'
        if (stop) { y.set(ys); mino = lamEvent; break }
        continue
      }
      stop = f.kind === 'horizon' ? 'horizon' : f.kind === 'escape' ? 'escape' : f.kind === 'axis' ? 'axis' : 'interval'
      y.set(ys); mino = lamEvent; terminal = true
      break
    }
    if (terminal) { emit(y, 'end', mino); break }
    if (stop) break

    // Accept the whole step.
    y.set(y1)
    st.k[0]!.set(st.k[6]!) // FSAL
    mino += hTry
    if (y[TH]! !== 0) lastSign = Math.sign(y[TH]!)
    if (landsOnMino) stop = 'interval'
    else h = hTry * Math.min(5, Math.max(0.2, err > 0 ? 0.9 * err ** -0.2 : 5))
    const ok = emit(y, stop ? 'end' : 'step', mino)
    if (!ok && !stop) stop = 'callback'
    else if (!stop && sample.invariants.max > invariantTolerance) stop = 'invariant-drift'
  }

  const finalSample = newSample()
  fillSample(p, finalSample, y, 'end', steps, mino, crossings)
  for (const key of ['normalization', 'radial', 'polar', 'energy', 'angularMomentum', 'max'] as const)
    if (finalSample.invariants[key] > maxInv[key]) maxInv[key] = finalSample.invariants[key]
  const result: KerrTraceResult = {
    stop: stop ?? 'interval', final: finalSample, steps, rejectedSteps: rejected, evaluations: st.evaluations,
    equatorCrossings: crossings, maxInvariants: maxInv,
    constants: {spin: a, energy: e, angularMomentum: l, carter: q, mu, horizonRadius: rPlus}
  }
  if (samples) result.samples = samples
  return result
}
