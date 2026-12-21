// Numerical-relativity (NR) waveform modes: import, physical scaling, polarisation reconstruction and flux diagnostics.
//
// This module REPLAYS recorded NR data. It does not evolve spacetime, change parameters or extrapolate beyond the data.
// Time evolution of an orbit lives in ./binary (Peters 1964, leading order, point masses) and is a different thing:
// `createNrPlayback` carries `evolved: false` and refuses to sample outside the recorded window.
//
// Conventions (SXS catalog, Boyle et al. 2019, arXiv:1904.04831, Eq. 11 and Appendix C):
//  - strain h = h+ - i h× = sum_{l,m} h_lm(t) _{-2}Y_lm(theta, phi); spin weight s = -2; time and strain in G = c = 1 units
//    scaled by the total mass M (time t/M) and by M/r (strain h r/M); r is the distance, M the total mass.
//  - _{-2}Y_22 = sqrt(5/64pi)(1+cos th)^2 e^{2i phi}, _{-2}Y_21 = sqrt(5/16pi) sin th (1+cos th) e^{i phi}, _{-2}Y_20 = sqrt(15/32pi) sin^2 th.
//  - theta is the inclination from +z, the direction of the orbital angular momentum in the data's inertial frame; phi is the
//    azimuth in that frame. The zero of phi is whatever the data frame uses; it is NOT a fixed physical direction.
//  - Radiated quantities (G = c = 1): dE/dt = (1/16pi) sum |hdot_lm|^2, dJz/dt = (1/16pi) Im sum m h_lm conj(hdot_lm),
//    dP/dt = (1/16pi) oint n |hdot(theta,phi)|^2 dOmega (Ruiz et al. 2008, Eqs. 3.1-3.3 in terms of psi4; here directly in h).
// Quadratures use the spherical-harmonic band limit, so they are exact for the supplied modes (no Clebsch-Gordan tables).
//
// Inputs are never mutated; every import copies into Float64Array.

import {GRAVITATIONAL_CONSTANT, SPEED_OF_LIGHT_MS} from '../../core/physicalConstants'
import {binaryRadiationRates} from './binary'
import {momentumCouplings} from './waveMomentum'

/** IAU 2015 Resolution B3 nominal solar mass parameter, m^3 s^-2. Exact by definition, independent of G. */
export const NOMINAL_SOLAR_GM = 1.3271244e20

export interface NrProvenance {
  /** Short human name, e.g. "SXS:BBH:0305 Lev6". */
  readonly name?: string
  readonly catalogId?: string
  /** Where the data came from (DOI or URL). */
  readonly source?: string
  readonly license?: string
  /** Citations the data licence requires or recommends. */
  readonly citations?: readonly string[]
  /** What was done to the data after download (window, decimation, quantisation). */
  readonly processing?: readonly string[]
  readonly notes?: readonly string[]
}

export interface NrModeInput { readonly ell: number; readonly m: number; readonly re: ArrayLike<number>; readonly im: ArrayLike<number> }
export interface NrMode { readonly ell: number; readonly m: number; readonly re: Float64Array; readonly im: Float64Array }

export type NrSymmetry = 'none' | 'equatorial-reflection-derived'

export interface NrWaveformModes {
  readonly kind: 'numerical-relativity-modes'
  /** Retarded times in units of the total mass M (G = c = 1), strictly increasing. */
  readonly times: Float64Array
  readonly modes: readonly NrMode[]
  readonly ellMax: number
  /** 'equatorial-reflection-derived' when m < 0 modes were generated from m > 0 modes (see expandEquatorialSymmetry). */
  readonly symmetry: NrSymmetry
  readonly provenance: NrProvenance
}

/** JSON interchange form. `scale` multiplies re and im (lets integer-quantised data stay compact). */
export interface NrModesJson {
  readonly times: readonly number[]
  readonly modes: readonly {readonly ell: number; readonly m: number; readonly re: readonly number[]; readonly im: readonly number[]; readonly scale?: number}[]
  readonly provenance?: NrProvenance
}

const modeKey = (ell: number, m: number) => ell * 256 + (m + 128)
const MAX_ELL = 20
const DEFAULT_POINTS = 6

// ---------------------------------------------------------------------------------------------------------------- import

function checkMode(ell: number, m: number): void {
  if (!Number.isInteger(ell) || !Number.isInteger(m) || ell < 2 || ell > MAX_ELL || Math.abs(m) > ell) {
    throw new RangeError(`invalid NR mode (l=${ell}, m=${m}): need integers 2 <= l <= ${MAX_ELL} and |m| <= l`)
  }
}

/** Validate and copy modes into an NrWaveformModes. Throws RangeError on any non-finite, unordered, ragged or duplicate input. */
export function createNrWaveformModes(input: {readonly times: ArrayLike<number>; readonly modes: readonly NrModeInput[]; readonly provenance?: NrProvenance; readonly symmetry?: NrSymmetry}): NrWaveformModes {
  const n = input.times.length
  if (n < 4) throw new RangeError('NR waveform needs at least 4 time samples')
  const times = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const t = input.times[i]
    if (!Number.isFinite(t)) throw new RangeError(`non-finite time at sample ${i}`)
    if (i > 0 && !(t > times[i - 1])) throw new RangeError(`times must be strictly increasing (sample ${i})`)
    times[i] = t
  }
  if (!input.modes.length) throw new RangeError('NR waveform needs at least one mode')
  const seen = new Set<number>()
  const modes: NrMode[] = []
  let ellMax = 0
  for (const src of input.modes) {
    checkMode(src.ell, src.m)
    const key = modeKey(src.ell, src.m)
    if (seen.has(key)) throw new RangeError(`duplicate mode (l=${src.ell}, m=${src.m})`)
    seen.add(key)
    if (src.re.length !== n || src.im.length !== n) throw new RangeError(`mode (l=${src.ell}, m=${src.m}) length differs from times`)
    const re = new Float64Array(n), im = new Float64Array(n)
    for (let i = 0; i < n; i++) {
      const a = src.re[i], b = src.im[i]
      if (!Number.isFinite(a) || !Number.isFinite(b)) throw new RangeError(`non-finite value in mode (l=${src.ell}, m=${src.m}) at sample ${i}`)
      re[i] = a; im[i] = b
    }
    modes.push({ell: src.ell, m: src.m, re, im})
    ellMax = Math.max(ellMax, src.ell)
  }
  modes.sort((a, b) => a.ell - b.ell || a.m - b.m)
  return {kind: 'numerical-relativity-modes', times, modes, ellMax, symmetry: input.symmetry ?? 'none', provenance: input.provenance ?? {}}
}

/** Import the JSON interchange form (also what mergerSxsSample.ts stores). Applies `scale` per mode. */
export function importNrModesJson(data: NrModesJson): NrWaveformModes {
  return createNrWaveformModes({
    times: data.times,
    provenance: data.provenance,
    modes: data.modes.map(md => {
      const s = md.scale ?? 1
      if (!Number.isFinite(s) || s === 0) throw new RangeError(`bad scale for mode (l=${md.ell}, m=${md.m})`)
      return {ell: md.ell, m: md.m, re: md.re.map(v => v * s), im: md.im.map(v => v * s)}
    }),
  })
}

export interface NrAsciiOptions {
  /** 're-im': columns time, Re h, Im h (SXS/NINJA style). 'amp-phase': time, |h|, arg h. Default 're-im'. */
  readonly format?: 're-im' | 'amp-phase'
  /** Negate Im h for tables whose imaginary part has the opposite sign (the NINJA-format files differ from current SXS files this way; Boyle et al. 2019 Sec. 2.1). */
  readonly conjugate?: boolean
}

/** Parse one mode's text table. Lines starting with # or % and blank lines are skipped; extra columns are ignored. */
export function parseNrAsciiSeries(text: string, options: NrAsciiOptions = {}): {times: Float64Array; re: Float64Array; im: Float64Array} {
  const t: number[] = [], re: number[] = [], im: number[] = []
  const lines = text.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    if (!line || line[0] === '#' || line[0] === '%') continue
    const f = line.split(/[\s,;]+/).map(Number)
    if (f.length < 3 || f.slice(0, 3).some(v => !Number.isFinite(v))) throw new RangeError(`line ${i + 1}: need three finite numeric columns`)
    t.push(f[0])
    if (options.format === 'amp-phase') { re.push(f[1] * Math.cos(f[2])); im.push(f[1] * Math.sin(f[2])) } else { re.push(f[1]); im.push(f[2]) }
  }
  if (options.conjugate) for (let i = 0; i < im.length; i++) im[i] = -im[i]
  return {times: Float64Array.from(t), re: Float64Array.from(re), im: Float64Array.from(im)}
}

/** Import several per-mode text tables that share one time grid. Unequal grids throw; resample explicitly first. */
export function importNrAsciiModes(entries: readonly {readonly ell: number; readonly m: number; readonly text: string}[], options: NrAsciiOptions & {readonly provenance?: NrProvenance} = {}): NrWaveformModes {
  if (!entries.length) throw new RangeError('no mode tables given')
  const parsed = entries.map(e => ({e, s: parseNrAsciiSeries(e.text, options)}))
  const t0 = parsed[0].s.times
  for (const {e, s} of parsed) {
    if (s.times.length !== t0.length) throw new RangeError(`mode (l=${e.ell}, m=${e.m}) has ${s.times.length} samples, expected ${t0.length}; time grids differ`)
    for (let i = 0; i < t0.length; i++) if (Math.abs(s.times[i] - t0[i]) > 1e-9 * Math.max(1, Math.abs(t0[i]))) throw new RangeError(`mode (l=${e.ell}, m=${e.m}) time grid differs at sample ${i}`)
  }
  return createNrWaveformModes({times: t0, provenance: options.provenance, modes: parsed.map(({e, s}) => ({ell: e.ell, m: e.m, re: s.re, im: s.im}))})
}

export function findNrMode(w: NrWaveformModes, ell: number, m: number): NrMode | undefined {
  return w.modes.find(md => md.ell === ell && md.m === m)
}

/**
 * Add m < 0 modes from m > 0 modes with h_{l,-m} = (-1)^l conj(h_{l,m}). Valid ONLY for systems symmetric under reflection
 * through the orbital plane (non-precessing, spins aligned or zero). Existing partners are kept untouched. Returns a new object.
 */
export function expandEquatorialSymmetry(w: NrWaveformModes): NrWaveformModes {
  const have = new Set(w.modes.map(md => modeKey(md.ell, md.m)))
  const out: NrModeInput[] = w.modes.map(md => md)
  for (const md of w.modes) {
    if (md.m <= 0 || have.has(modeKey(md.ell, -md.m))) continue
    const sg = md.ell % 2 ? -1 : 1
    out.push({ell: md.ell, m: -md.m, re: md.re.map(v => sg * v), im: md.im.map(v => -sg * v)})
  }
  return createNrWaveformModes({times: w.times, modes: out, symmetry: 'equatorial-reflection-derived', provenance: {...w.provenance, processing: [...(w.provenance.processing ?? []), 'm<0 modes derived by equatorial reflection symmetry']}})
}

/** Largest |h_{l,-m} - (-1)^l conj(h_{l,m})| / max|h_{l,m}| over mode pairs present in both signs; 0 when none. A precession/asymmetry gauge. */
export function nrEquatorialSymmetryDeviation(w: NrWaveformModes): number {
  let worst = 0
  for (const a of w.modes) {
    if (a.m <= 0) continue
    const b = findNrMode(w, a.ell, -a.m)
    if (!b) continue
    const sg = a.ell % 2 ? -1 : 1
    let dev = 0, amp = 0
    for (let i = 0; i < a.re.length; i++) {
      dev = Math.max(dev, Math.hypot(b.re[i] - sg * a.re[i], b.im[i] + sg * a.im[i]))
      amp = Math.max(amp, Math.hypot(a.re[i], a.im[i]))
    }
    worst = Math.max(worst, amp > 0 ? dev / amp : 0)
  }
  return worst
}

/** New waveform with times shifted by `deltaM` (units of M). */
export function shiftNrTimes(w: NrWaveformModes, deltaM: number): NrWaveformModes {
  if (!Number.isFinite(deltaM)) throw new RangeError('deltaM must be finite')
  return {...w, times: w.times.map(t => t + deltaM)}
}

// ------------------------------------------------------------------------------------- spin-weighted spherical harmonics

const FACT: number[] = [1]
for (let i = 1; i <= 60; i++) FACT[i] = FACT[i - 1] * i
const binom = (n: number, k: number) => (k < 0 || k > n || n < 0 ? 0 : FACT[n] / (FACT[k] * FACT[n - k]))

/** Real polar factor of _sY_lm(theta, phi) = swshPolar(...) e^{i m phi} (Goldberg et al. 1967 sum, SXS sign convention). */
export function spinWeightedPolar(s: number, ell: number, m: number, theta: number): number {
  if (!Number.isInteger(s) || !Number.isInteger(ell) || !Number.isInteger(m) || ell < Math.abs(s) || Math.abs(m) > ell || ell > MAX_ELL) {
    throw new RangeError(`invalid spin-weighted harmonic (s=${s}, l=${ell}, m=${m})`)
  }
  const sn = Math.sin(theta / 2), cs = Math.cos(theta / 2)
  const pref = (m % 2 ? -1 : 1) * Math.sqrt(FACT[ell + m] * FACT[ell - m] * (2 * ell + 1) / (4 * Math.PI * FACT[ell + s] * FACT[ell - s]))
  let sum = 0
  for (let r = Math.max(0, m - s); r <= Math.min(ell - s, ell + m); r++) {
    const p = 2 * r + s - m
    const sign = (ell - r - s) % 2 ? -1 : 1
    sum += sign * binom(ell - s, r) * binom(ell + s, r + s - m) * sn ** (2 * ell - p) * cs ** p
  }
  return pref * sum
}

/** _sY_lm(theta, phi) as {re, im}. s = -2 is the gravitational-wave strain weight. */
export function spinWeightedHarmonic(s: number, ell: number, m: number, theta: number, phi: number): {re: number; im: number} {
  const a = spinWeightedPolar(s, ell, m, theta)
  return {re: a * Math.cos(m * phi), im: a * Math.sin(m * phi)}
}

// ------------------------------------------------------------------------------------------------------- interpolation

function stencilStart(times: Float64Array, t: number, n: number): number {
  const N = times.length
  let lo = 0, hi = N - 1
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (times[mid] <= t) lo = mid; else hi = mid }
  return Math.min(Math.max(lo - (n >> 1) + 1, 0), N - n)
}

/** Lagrange value (d = 0) and first-derivative (d = 1) weights on nodes times[start .. start+n-1] at t. */
function lagrangeWeights(times: Float64Array, start: number, n: number, t: number, d: 0 | 1, out: Float64Array): void {
  const x = new Float64Array(n)
  for (let k = 0; k < n; k++) x[k] = times[start + k] - t
  for (let j = 0; j < n; j++) {
    let acc = 0
    if (d === 0) {
      acc = 1
      for (let k = 0; k < n; k++) if (k !== j) acc *= -x[k] / (x[j] - x[k])
    } else {
      for (let k = 0; k < n; k++) {
        if (k === j) continue
        let p = 1 / (x[j] - x[k])
        for (let i = 0; i < n; i++) if (i !== j && i !== k) p *= -x[i] / (x[j] - x[i])
        acc += p
      }
    }
    out[j] = acc
  }
}

function checkRange(w: NrWaveformModes, t: number): void {
  const a = w.times[0], b = w.times[w.times.length - 1], eps = 1e-9 * (b - a)
  if (!(t >= a - eps && t <= b + eps)) throw new RangeError(`time ${t} outside recorded NR window [${a}, ${b}]; NR playback does not extrapolate`)
}

export interface NrEvalOptions {
  /** Lagrange stencil size (even, 2..12). Default 6: local degree-5 polynomial. */
  readonly points?: number
}

function stencilSize(w: NrWaveformModes, o?: NrEvalOptions): number {
  let n = o?.points ?? DEFAULT_POINTS
  if (!Number.isInteger(n) || n < 2 || n > 12 || n % 2) throw new RangeError('points must be an even integer in 2..12')
  return Math.min(n, w.times.length - (w.times.length % 2))
}

/** All modes at time t (derivative 0) or their time derivative (1). Throws RangeError outside the window. */
export function nrModesAt(w: NrWaveformModes, t: number, derivative: 0 | 1 = 0, options?: NrEvalOptions, into?: {re: Float64Array; im: Float64Array}): {re: Float64Array; im: Float64Array} {
  checkRange(w, t)
  const n = stencilSize(w, options), start = stencilStart(w.times, Math.min(Math.max(t, w.times[0]), w.times[w.times.length - 1]), n)
  const wt = new Float64Array(n)
  lagrangeWeights(w.times, start, n, t, derivative, wt)
  const re = into?.re ?? new Float64Array(w.modes.length), im = into?.im ?? new Float64Array(w.modes.length)
  for (let q = 0; q < w.modes.length; q++) {
    const md = w.modes[q]
    let a = 0, b = 0
    for (let k = 0; k < n; k++) { a += wt[k] * md.re[start + k]; b += wt[k] * md.im[start + k] }
    re[q] = a; im[q] = b
  }
  return {re, im}
}

/** Prepare a single-mode evaluator for repeated, changing times. The waveform arrays must not be edited while it is in use. */
export function prepareNrMode(w: NrWaveformModes, ell: number, m: number, options?: NrEvalOptions): {
  at(timeM: number, derivative?: 0 | 1): {re: number; im: number}
  frequency(timeM: number): number
} {
  const md = findNrMode(w, ell, m)
  if (!md) throw new RangeError(`mode (l=${ell}, m=${m}) not present`)
  const n = stencilSize(w, options), wt = new Float64Array(n)
  const at = (t: number, derivative: 0 | 1 = 0) => {
    checkRange(w, t)
    const start = stencilStart(w.times, Math.min(Math.max(t, w.times[0]), w.times[w.times.length - 1]), n)
    lagrangeWeights(w.times, start, n, t, derivative, wt)
    let re = 0, im = 0
    for (let k = 0; k < n; k++) { re += wt[k] * md.re[start + k]; im += wt[k] * md.im[start + k] }
    return {re, im}
  }
  return {at, frequency(t) {
    const h = at(t), d = at(t, 1)
    return -(h.re * d.im - h.im * d.re) / (h.re ** 2 + h.im ** 2)
  }}
}

// ------------------------------------------------------------------------------------------------ physical scaling

export interface NrPhysicalScale {
  readonly totalMassKg: number
  readonly distanceM: number
  /** GM/c^3 in seconds: one unit of NR time. */
  readonly timeUnitS: number
  /** GM/c^2 in metres: one unit of NR length. */
  readonly lengthUnitM: number
  /** GM/(c^2 r): multiply the NR strain (h r / M) by this to get the dimensionless strain at distance r. */
  readonly strainScale: number
}

export interface NrScaleInput {
  /** Total mass M of the binary in kg, or in solar masses via NOMINAL_SOLAR_GM (give exactly one). */
  readonly totalMassKg?: number
  readonly totalMassSolar?: number
  readonly distanceM: number
  readonly G?: number
  readonly c?: number
}

export function nrPhysicalScale(o: NrScaleInput): NrPhysicalScale {
  const G = o.G ?? GRAVITATIONAL_CONSTANT, c = o.c ?? SPEED_OF_LIGHT_MS
  if ((o.totalMassKg === undefined) === (o.totalMassSolar === undefined)) throw new RangeError('give exactly one of totalMassKg and totalMassSolar')
  const GM = o.totalMassKg !== undefined ? G * o.totalMassKg : o.totalMassSolar! * NOMINAL_SOLAR_GM
  if (!(GM > 0) || !Number.isFinite(GM)) throw new RangeError('total mass must be positive and finite')
  if (!(o.distanceM > 0) || !Number.isFinite(o.distanceM)) throw new RangeError('distanceM must be positive and finite')
  if (!(G > 0) || !(c > 0)) throw new RangeError('G and c must be positive')
  return {totalMassKg: GM / G, distanceM: o.distanceM, timeUnitS: GM / c ** 3, lengthUnitM: GM / c ** 2, strainScale: GM / c ** 2 / o.distanceM}
}

/** Frequency in Hz of an NR angular frequency (rad per M). */
export const nrAngularFrequencyToHz = (omegaPerM: number, s: NrPhysicalScale) => omegaPerM / (2 * Math.PI * s.timeUnitS)

// --------------------------------------------------------------------------------------------- polarisations

export interface NrOrientation {
  /** Inclination from the data frame's +z axis (orbital angular momentum direction), radians, 0..pi. */
  readonly inclination: number
  /** Azimuth in the data frame, radians. */
  readonly azimuth: number
  /** Polarisation-basis rotation psi: h -> h e^{2 i psi}, radians. Default 0 (basis of the data frame, SXS Appendix C). */
  readonly polarizationAngle?: number
}

export interface NrPolarizationSeries {
  /** Times in units of M. */
  readonly timesM: Float64Array
  /** Times in seconds when a physical scale was given, otherwise undefined. */
  readonly timesS?: Float64Array
  readonly hPlus: Float64Array
  readonly hCross: Float64Array
  readonly physical: boolean
}

export function harmonicTable(w: {readonly modes: readonly Pick<NrMode,'ell'|'m'>[]}, theta: number, phi: number): {re: Float64Array; im: Float64Array} {
  const re = new Float64Array(w.modes.length), im = new Float64Array(w.modes.length)
  w.modes.forEach((md, q) => { const y = spinWeightedHarmonic(-2, md.ell, md.m, theta, phi); re[q] = y.re; im[q] = y.im })
  return {re, im}
}

/** h+ and h× at one time for one observer direction: h = sum h_lm _{-2}Y_lm, h+ = Re h, h× = -Im h, then rotated by psi. */
export function nrStrainAt(w: NrWaveformModes, timeM: number, orientation: NrOrientation, options?: NrEvalOptions): {hPlus: number; hCross: number} {
  const y = harmonicTable(w, orientation.inclination, orientation.azimuth)
  const v = nrModesAt(w, timeM, 0, options)
  let hr = 0, hi = 0
  for (let q = 0; q < v.re.length; q++) { hr += v.re[q] * y.re[q] - v.im[q] * y.im[q]; hi += v.re[q] * y.im[q] + v.im[q] * y.re[q] }
  return rotate(hr, hi, orientation.polarizationAngle ?? 0)
}

/** Reuse observer harmonics and scratch arrays across samples. Recreate after editing waveform arrays or orientation. */
export function prepareNrStrain(w: NrWaveformModes, orientation: NrOrientation, options?: NrEvalOptions): (timeM: number) => {hPlus: number; hCross: number} {
  stencilSize(w, options)
  const preparedOptions = {points: options?.points}
  const y = harmonicTable(w, orientation.inclination, orientation.azimuth)
  const psi = orientation.polarizationAngle ?? 0
  const v = {re: new Float64Array(w.modes.length), im: new Float64Array(w.modes.length)}
  return timeM => {
    nrModesAt(w, timeM, 0, preparedOptions, v)
    let hr = 0, hi = 0
    for (let q = 0; q < v.re.length; q++) { hr += v.re[q] * y.re[q] - v.im[q] * y.im[q]; hi += v.re[q] * y.im[q] + v.im[q] * y.re[q] }
    return rotate(hr, hi, psi)
  }
}

function rotate(hr: number, hi: number, psi: number): {hPlus: number; hCross: number} {
  if (psi) { const c = Math.cos(2 * psi), s = Math.sin(2 * psi); const a = hr * c - hi * s, b = hr * s + hi * c; hr = a; hi = b }
  return {hPlus: hr, hCross: -hi}
}

/**
 * h+(t), h×(t) for one observer. Default times are the recorded nodes (exact, no interpolation). With `scale` the strain is
 * multiplied by GM/(c^2 r) and `timesS` is given in seconds; the time origin is unchanged.
 */
export function nrPolarizations(w: NrWaveformModes, orientation: NrOrientation, options: NrEvalOptions & {readonly timesM?: ArrayLike<number>; readonly scale?: NrPhysicalScale} = {}): NrPolarizationSeries {
  const y = harmonicTable(w, orientation.inclination, orientation.azimuth)
  const psi = orientation.polarizationAngle ?? 0
  const T = options.timesM ? Float64Array.from(options.timesM) : w.times
  const hPlus = new Float64Array(T.length), hCross = new Float64Array(T.length)
  const buf = {re: new Float64Array(w.modes.length), im: new Float64Array(w.modes.length)}
  const k = options.scale?.strainScale ?? 1
  for (let i = 0; i < T.length; i++) {
    let hr = 0, hi = 0
    if (!options.timesM) {
      for (let q = 0; q < w.modes.length; q++) { const md = w.modes[q]; hr += md.re[i] * y.re[q] - md.im[i] * y.im[q]; hi += md.re[i] * y.im[q] + md.im[i] * y.re[q] }
    } else {
      nrModesAt(w, T[i], 0, options, buf)
      for (let q = 0; q < buf.re.length; q++) { hr += buf.re[q] * y.re[q] - buf.im[q] * y.im[q]; hi += buf.re[q] * y.im[q] + buf.im[q] * y.re[q] }
    }
    const p = rotate(hr, hi, psi)
    hPlus[i] = k * p.hPlus; hCross[i] = k * p.hCross
  }
  const timesS = options.scale ? T.map(t => t * options.scale!.timeUnitS) : undefined
  return {timesM: T, timesS, hPlus, hCross, physical: !!options.scale}
}

// --------------------------------------------------------------------------------------- peak, frequency, ringdown

/** Time of the maximum of sum_lm |h_lm|^2 (the usual NR "merger time"), refined on the interpolant, and the strain norm there. */
export function nrPeak(w: NrWaveformModes, options?: NrEvalOptions): {timeM: number; amplitude: number} {
  const N = w.times.length
  let best = 0, bv = -1
  for (let i = 0; i < N; i++) { let s = 0; for (const md of w.modes) s += md.re[i] ** 2 + md.im[i] ** 2; if (s > bv) { bv = s; best = i } }
  if (best === 0 || best === N - 1) return {timeM: w.times[best], amplitude: Math.sqrt(bv)}
  const dP = (t: number) => { const h = nrModesAt(w, t, 0, options), d = nrModesAt(w, t, 1, options); let s = 0; for (let q = 0; q < h.re.length; q++) s += h.re[q] * d.re[q] + h.im[q] * d.im[q]; return s }
  let a = w.times[best - 1], b = w.times[best + 1]
  if (!(dP(a) > 0 && dP(b) < 0)) return {timeM: w.times[best], amplitude: Math.sqrt(bv)}
  for (let it = 0; it < 80; it++) { const m = 0.5 * (a + b); if (dP(m) > 0) a = m; else b = m }
  const t = 0.5 * (a + b), h = nrModesAt(w, t, 0, options)
  let s = 0; for (let q = 0; q < h.re.length; q++) s += h.re[q] ** 2 + h.im[q] ** 2
  return {timeM: t, amplitude: Math.sqrt(s)}
}

/** Instantaneous angular frequency of mode (l, m): -d arg(h_lm)/dt in rad per M (positive for a prograde m > 0 mode). */
export function nrModeFrequency(w: NrWaveformModes, ell: number, m: number, timeM: number, options?: NrEvalOptions): number {
  const q = w.modes.findIndex(md => md.ell === ell && md.m === m)
  if (q < 0) throw new RangeError(`mode (l=${ell}, m=${m}) not present`)
  const h = nrModesAt(w, timeM, 0, options), d = nrModesAt(w, timeM, 1, options)
  const a2 = h.re[q] ** 2 + h.im[q] ** 2
  return -(h.re[q] * d.im[q] - h.im[q] * d.re[q]) / a2
}

export interface NrRingdownFit {
  /** Angular frequency of the mode, rad per M (sign as nrModeFrequency). */
  readonly omega: number
  /** Amplitude e-folding rate, 1/M. */
  readonly decayRate: number
  readonly nSamples: number
  /** RMS residual of ln|h| about the exponential fit. */
  readonly rmsLogAmplitude: number
  readonly windowM: readonly [number, number]
}

/** Least-squares fit of ln|h_lm| (linear in t) and unwrapped arg h_lm (linear in t) over [peak + afterPeak0, peak + afterPeak1]. */
export function nrFitRingdown(w: NrWaveformModes, options: {readonly ell?: number; readonly m?: number; readonly afterPeakM?: readonly [number, number]} = {}): NrRingdownFit {
  const ell = options.ell ?? 2, m = options.m ?? 2, [d0, d1] = options.afterPeakM ?? [20, 80]
  const md = findNrMode(w, ell, m)
  if (!md) throw new RangeError(`mode (l=${ell}, m=${m}) not present`)
  const tp = nrPeak(w).timeM
  const ts: number[] = [], la: number[] = [], ph: number[] = []
  let last = 0
  for (let i = 0; i < w.times.length; i++) {
    const t = w.times[i] - tp
    if (t < d0 || t > d1) continue
    const a = Math.hypot(md.re[i], md.im[i])
    if (!(a > 0)) continue
    let p = Math.atan2(md.im[i], md.re[i])
    if (ts.length) p += 2 * Math.PI * Math.round((last - p) / (2 * Math.PI))
    last = p; ts.push(w.times[i]); la.push(Math.log(a)); ph.push(p)
  }
  if (ts.length < 8) throw new RangeError('ringdown window holds fewer than 8 samples')
  const fit = (y: number[]) => {
    const n = ts.length; let sx = 0, sy = 0, sxx = 0, sxy = 0
    for (let i = 0; i < n; i++) { sx += ts[i]; sy += y[i]; sxx += ts[i] * ts[i]; sxy += ts[i] * y[i] }
    const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx), icpt = (sy - slope * sx) / n
    return {slope, icpt}
  }
  const fa = fit(la), fp = fit(ph)
  let rss = 0; for (let i = 0; i < ts.length; i++) rss += (la[i] - fa.icpt - fa.slope * ts[i]) ** 2
  return {omega: -fp.slope, decayRate: -fa.slope, nSamples: ts.length, rmsLogAmplitude: Math.sqrt(rss / ts.length), windowM: [tp + d0, tp + d1]}
}

/**
 * Fundamental l = m = 2, n = 0 quasinormal mode of a Kerr black hole from the Berti, Cardoso & Will (2006) fit
 * (Phys. Rev. D 73, 064030, Table VIII, arXiv:gr-qc/0512160): M w_R = f1 + f2 (1-j)^f3, Q = q1 + q2 (1-j)^q3, w_I = w_R / 2Q.
 * Fit error is up to 1.85% in the frequency and 0.88% in Q for j in [0, 0.99]. `massM` and the results share one time unit.
 */
export function kerrFundamentalQnm22(massM: number, spin: number): {omega: number; decayRate: number; quality: number} {
  if (!(massM > 0) || !(spin >= 0 && spin < 1)) throw new RangeError('need mass > 0 and 0 <= spin < 1')
  const u = 1 - spin
  const omega = (1.5251 - 1.1568 * u ** 0.1292) / massM
  const quality = 0.7 + 1.4187 * u ** -0.4990
  return {omega, decayRate: omega / (2 * quality), quality}
}

// ------------------------------------------------------------------------------------------- radiated quantities

function gaussLegendre(n: number): {x: Float64Array; w: Float64Array} {
  const x = new Float64Array(n), w = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    let z = Math.cos(Math.PI * (i + 0.75) / (n + 0.5)), dp = 1
    for (let it = 0; it < 100; it++) {
      let p0 = 1, p1 = z
      for (let k = 2; k <= n; k++) { const p2 = ((2 * k - 1) * z * p1 - (k - 1) * p0) / k; p0 = p1; p1 = p2 }
      dp = n * (z * p1 - p0) / (z * z - 1)
      const dz = p1 / dp; z -= dz
      if (Math.abs(dz) < 1e-15) break
    }
    x[i] = z; w[i] = 2 / ((1 - z * z) * dp * dp)
  }
  return {x, w}
}

export interface NrRadiated {
  /** Radiated energy in units of M (G = c = 1). */
  readonly energy: number
  /** Radiated angular momentum about +z in units of M^2. */
  readonly angularMomentumZ: number
  /** Radiated linear momentum in units of M; the remnant recoils with minus this over its mass. */
  readonly linearMomentum: readonly [number, number, number]
  readonly windowM: readonly [number, number]
  readonly modeCount: number
  readonly symmetry: NrSymmetry
}

/**
 * Energy, z angular momentum and linear momentum carried off by the supplied modes between startM and endM (default the whole
 * record). Only radiation in the given modes and window is counted: modes left out, junk radiation before the window and the
 * pre-window inspiral are not included. The time quadrature uses at least five nodes per cell.
 */
export function nrRadiatedQuantities(w: NrWaveformModes, options: NrEvalOptions & {readonly startM?: number; readonly endM?: number; readonly momentumMethod?: 'multipole' | 'quadrature'} = {}): NrRadiated {
  return integrateRadiation(w,options)
}

/** Snapshot the weighted integrands for many playback windows. Endpoints
 * are native sample indices, inclusive. No prefix subtraction or reordering. */
export function prepareNrRadiationWindows(w: NrWaveformModes, options: NrEvalOptions = {}) {
  const times = w.times.slice()
  const stride = 5 * Math.max(5,stencilSize(w,options)-1)
  const data = new Float64Array((times.length-1)*stride)
  const {modeCount,symmetry} = integrateRadiation(w,{points:options.points},data)
  return (first:number,last:number):NrRadiated => {
    if (!Number.isInteger(first)||!Number.isInteger(last)||first<0||last>=times.length||first>=last)
      throw new RangeError('Invalid radiation window indices')
    let e=0,j=0,x=0,y=0,z=0
    for (let k=first*stride;k<last*stride;k+=5) {
      e+=data[k]; j+=data[k+1]; x+=data[k+2]; y+=data[k+3]; z+=data[k+4]
    }
    const scale=1/(16*Math.PI)
    return {energy:e*scale,angularMomentumZ:j*scale,linearMomentum:[x*scale,y*scale,z*scale],
      windowM:[times[first],times[last]],modeCount,symmetry}
  }
}

function integrateRadiation(w: NrWaveformModes, options: NrEvalOptions & {readonly startM?: number; readonly endM?: number; readonly momentumMethod?: 'multipole' | 'quadrature'}, data?:Float64Array): NrRadiated {
  const T = w.times, N = T.length
  const t0 = Math.max(options.startM ?? T[0], T[0]), t1 = Math.min(options.endM ?? T[N - 1], T[N - 1])
  if (!(t1 > t0)) throw new RangeError('empty integration window')
  const gl = gaussLegendre(Math.max(5,stencilSize(w,options)-1))
  const coupled = options.momentumMethod === 'quadrature' ? undefined : momentumCouplings(w.modes)
  const nTh = coupled ? 0 : w.ellMax + 2, nPh = 2 * w.ellMax + 3, glT = gaussLegendre(nTh)
  const Q = w.modes.length
  const pts = nTh * nPh
  const yre = new Float64Array(pts * Q), yim = new Float64Array(pts * Q), nx = new Float64Array(pts), ny = new Float64Array(pts), nz = new Float64Array(pts), wq = new Float64Array(pts)
  let k = 0
  for (let a = 0; a < nTh; a++) {
    const c = glT.x[a], th = Math.acos(c), sn = Math.sin(th)
    const polar = w.modes.map(md => spinWeightedPolar(-2, md.ell, md.m, th))
    for (let b = 0; b < nPh; b++, k++) {
      const ph = 2 * Math.PI * b / nPh
      nx[k] = sn * Math.cos(ph); ny[k] = sn * Math.sin(ph); nz[k] = c; wq[k] = glT.w[a] * 2 * Math.PI / nPh
      for (let q = 0; q < Q; q++) { const md = w.modes[q]; yre[k * Q + q] = polar[q] * Math.cos(md.m * ph); yim[k * Q + q] = polar[q] * Math.sin(md.m * ph) }
    }
  }
  const h = {re: new Float64Array(Q), im: new Float64Array(Q)}, d = {re: new Float64Array(Q), im: new Float64Array(Q)}
  let E = 0, J = 0, Px = 0, Py = 0, Pz = 0
  for (let i = 0; i < N - 1; i++) {
    const a = Math.max(T[i], t0), b = Math.min(T[i + 1], t1)
    if (!(b > a)) continue
    for (let g = 0; g < gl.x.length; g++) {
      const t = 0.5 * (b - a) * gl.x[g] + 0.5 * (a + b), wt = 0.5 * (b - a) * gl.w[g]
      nrModesAt(w, t, 0, options, h); nrModesAt(w, t, 1, options, d)
      let e = 0, j = 0
      for (let q = 0; q < Q; q++) { e += d.re[q] ** 2 + d.im[q] ** 2; j += w.modes[q].m * (h.im[q] * d.re[q] - h.re[q] * d.im[q]) }
      E += wt * e; J += wt * j
      if (coupled) {
        const f = coupled(d.re,d.im)
        if (data) {
          const k=5*(i*gl.x.length+g)
          data[k]=wt*e; data[k+1]=wt*j; data[k+2]=wt*f.x; data[k+3]=wt*f.y; data[k+4]=wt*f.z
        }
        Px += wt*f.x; Py += wt*f.y; Pz += wt*f.z
        continue
      }
      // Im(h conj(hdot)) = h.im*d.re - h.re*d.im
      let fx = 0, fy = 0, fz = 0
      for (let p = 0; p < pts; p++) {
        let sr = 0, si = 0
        for (let q = 0; q < Q; q++) { const yr = yre[p * Q + q], yi = yim[p * Q + q]; sr += d.re[q] * yr - d.im[q] * yi; si += d.re[q] * yi + d.im[q] * yr }
        const f = wq[p] * (sr * sr + si * si)
        fx += f * nx[p]; fy += f * ny[p]; fz += f * nz[p]
      }
      Px += wt * fx; Py += wt * fy; Pz += wt * fz
    }
  }
  const k16 = 1 / (16 * Math.PI)
  return {energy: E * k16, angularMomentumZ: J * k16, linearMomentum: [Px * k16, Py * k16, Pz * k16], windowM: [t0, t1], modeCount: Q, symmetry: w.symmetry}
}

/**
 * Remnant estimate from conservation: M_f = M_i - E_rad, J_f = J_i - J_rad, chi_f = J_f / M_f^2, v_kick = -P_rad / M_f.
 * Only as complete as the radiated quantities: missing early inspiral, junk, left-out modes or precession bias it. NR playback,
 * not a prediction: for a new system use a fit calibrated to NR, not this.
 */
export function nrRemnantFromBalance(initial: {readonly massM: number; readonly angularMomentumZ: number}, radiated: NrRadiated): {massM: number; spinZ: number; kick: readonly [number, number, number]; kickSpeed: number} {
  const M = initial.massM - radiated.energy, J = initial.angularMomentumZ - radiated.angularMomentumZ
  const kick = radiated.linearMomentum.map(p => -p / M) as [number, number, number]
  return {massM: M, spinZ: J / (M * M), kick, kickSpeed: Math.hypot(...kick)}
}

// ------------------------------------------------------------------------------- quadrupole (Peters) cross-check

/**
 * Compare the NR (2,2) chirp rate dOmega/dt, Omega = omega_22 / 2, with the leading-order circular Peters (1964) rate at the same
 * Omega (Kepler a = (M/Omega^2)^(1/3), G = c = 1, masses in units of the total mass). Ratio -> 1 as the binary widens
 * (PN parameter x = (M Omega)^(2/3) -> 0); the difference at finite x is exactly what evolveBinary() misses. `halfWindowM`
 * is the half width of the centred difference used for the NR rate (default half an orbital period, which damps the eccentricity ripple).
 */
export function nrQuadrupoleChirpComparison(w: NrWaveformModes, timeM: number, masses: {readonly m1: number; readonly m2: number}, halfWindowM?: number, options?: NrEvalOptions): {orbitalFrequency: number; pnParameterX: number; nrChirp: number; petersChirp: number; ratio: number; halfWindowM: number} {
  const M = masses.m1 + masses.m2
  const omega = (t: number) => nrModeFrequency(w, 2, 2, t, options) / 2
  const Om = omega(timeM)
  // one orbital period of total width cancels the first harmonic of the eccentricity ripple in omega(t); clipped to the record
  const T0 = w.times[0], T1 = w.times[w.times.length - 1]
  const h = Math.min(halfWindowM ?? Math.PI / Om, timeM - T0, T1 - timeM)
  if (!(h > 0)) throw new RangeError('no room for a centred difference at this time')
  const nr = (omega(timeM + h) - omega(timeM - h)) / (2 * h)
  const a = (M / (Om * Om)) ** (1 / 3)
  const r = binaryRadiationRates({m1Kg: masses.m1, m2Kg: masses.m2, semiMajorAxisM: a, eccentricity: 0, G: 1, c: 1})
  const peters = -1.5 * Om / a * r.dadt
  return {orbitalFrequency: Om, pnParameterX: (M * Om) ** (2 / 3), nrChirp: nr, petersChirp: peters, ratio: nr / peters, halfWindowM: h}
}

// ------------------------------------------------------------------------------------------------------- playback

/** Capabilities of NR playback. Fixed on purpose: recorded data cannot do any of these. */
export const NR_PLAYBACK_CAPABILITIES = Object.freeze({
  replaysRecordedWaveform: true,
  evolvesSpacetime: false,
  extrapolatesBeyondRecord: false,
  changesMassRatioOrSpinInRecord: false,
  rescalesTotalMassAndDistance: true,
  rotatesObserver: true,
})

export type NrPlaybackStage = 'inspiral' | 'merger' | 'ringdown'
export type NrPlaybackStatus = 'before-record' | 'in-record' | 'after-record'

export interface NrPlaybackSample {
  readonly status: NrPlaybackStatus
  /** null outside the record. */
  readonly stage: NrPlaybackStage | null
  readonly timeM: number
  /** NaN outside the record: nothing is extrapolated or held. */
  readonly hPlus: number
  readonly hCross: number
}

export interface NrPlayback {
  readonly kind: 'numerical-relativity-playback'
  /** Always false: the waveform is replayed from recorded NR data, no equations are integrated. */
  readonly evolved: false
  readonly capabilities: typeof NR_PLAYBACK_CAPABILITIES
  readonly provenance: NrProvenance
  readonly startM: number
  readonly endM: number
  readonly peakM: number
  /** Half width of the 'merger' stage around the peak, in M. */
  readonly mergerHalfWidthM: number
  readonly waveform: NrWaveformModes
  sample(timeM: number, orientation: NrOrientation): NrPlaybackSample
  /** Bind an observer once for repeated samples; recreate after changing its orientation or the waveform arrays. */
  prepare(orientation: NrOrientation): (timeM: number) => NrPlaybackSample
  /** Plain-language statement of what this object is, for UI labels. */
  describe(): string
}

export function createNrPlayback(w: NrWaveformModes, options: NrEvalOptions & {readonly mergerHalfWidthM?: number} = {}): NrPlayback {
  const half = options.mergerHalfWidthM ?? 10
  if (!(half >= 0)) throw new RangeError('mergerHalfWidthM must be >= 0')
  const peak = nrPeak(w, options).timeM, a = w.times[0], b = w.times[w.times.length - 1]
  const nan = Number.NaN
  const sampleWith = (timeM: number, strain: (timeM: number) => {hPlus: number; hCross: number}): NrPlaybackSample => {
    if (!Number.isFinite(timeM)) throw new RangeError('timeM must be finite')
    if (timeM < a) return {status: 'before-record', stage: null, timeM, hPlus: nan, hCross: nan}
    if (timeM > b) return {status: 'after-record', stage: null, timeM, hPlus: nan, hCross: nan}
    return {status: 'in-record', stage: timeM < peak - half ? 'inspiral' : timeM <= peak + half ? 'merger' : 'ringdown', timeM, ...strain(timeM)}
  }
  return {
    kind: 'numerical-relativity-playback', evolved: false, capabilities: NR_PLAYBACK_CAPABILITIES, provenance: w.provenance,
    startM: a, endM: b, peakM: peak, mergerHalfWidthM: half, waveform: w,
    sample(timeM, orientation) {
      return sampleWith(timeM, t => nrStrainAt(w, t, orientation, options))
    },
    prepare(orientation) { const strain = prepareNrStrain(w, orientation, options); return timeM => sampleWith(timeM, strain) },
    describe: () => `Numerical-relativity playback${w.provenance.name ? ` of ${w.provenance.name}` : ''}: recorded waveform on [${a.toFixed(1)}, ${b.toFixed(1)}] M, replayed not evolved; not extrapolated outside that window.`,
  }
}
