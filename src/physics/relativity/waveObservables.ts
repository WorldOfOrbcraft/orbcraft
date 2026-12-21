import {createNrWaveformModes, harmonicTable, nrPhysicalScale, spinWeightedHarmonic} from './merger'
import type {NrMode, NrScaleInput} from './merger'
import type {Psi4Sphere} from './waveExtraction'
import {planWaveTransform} from './waveTransform'

export interface WaveModes<Q extends 'curvature' | 'news' | 'strain'> {
  readonly quantity: Q
  readonly times: Float64Array
  readonly modes: readonly NrMode[]
}

export interface FinitePsi4 extends WaveModes<'curvature'> {
  readonly coordinateRadius: number
}

export interface RetardedPsi4 extends WaveModes<'curvature'> {
  readonly radius: number
}

function sameModes(a: readonly NrMode[], b: readonly NrMode[]): boolean {
  return a.length === b.length && a.every(({ell, m}, i) => ell === b[i]!.ell && m === b[i]!.m)
}

/** Collect unscaled curvature at a fixed extraction sphere. */
export function collectFinitePsi4(snapshots: readonly {time: number; sphere: Psi4Sphere}[]): FinitePsi4 {
  const first = snapshots[0]?.sphere
  if (!first || !(first.radius > 0 && Number.isFinite(first.radius)) || !first.center.every(Number.isFinite)) {
    throw new RangeError('Expected snapshots on a finite extraction sphere')
  }
  const histories = snapshots.map(({sphere}) => {
    if (sphere.radius !== first.radius || !first.center.every((value, i) => sphere.center[i] === value)) {
      throw new RangeError('Extraction sphere changed across snapshots')
    }
    const modes = [...sphere.modes].sort((a, b) => a.ell - b.ell || a.m - b.m)
    return modes
  })
  const basis = histories[0]!
  if (histories.some(modes => modes.length !== basis.length || modes.some(({ell, m}, i) => ell !== basis[i]!.ell || m !== basis[i]!.m))) {
    throw new RangeError('Extraction modes changed across snapshots')
  }
  const {times, modes} = createNrWaveformModes({times: snapshots.map(({time}) => time), modes: basis.map(({ell, m}, i) => ({
    ell, m, re: histories.map(row => row[i]!.re), im: histories.map(row => row[i]!.im),
  }))})
  return {quantity: 'curvature', coordinateRadius: first.radius, times, modes}
}

/** Shift to u = t - r* and multiply curvature by the specified radius. */
export function retimePsi4(series: FinitePsi4, radius = series.coordinateRadius, mass = 0): RetardedPsi4 {
  if (!(Number.isFinite(radius) && Number.isFinite(mass) && mass >= 0 && radius > 2 * mass)) {
    throw new RangeError('Expected finite radius > 2M and nonnegative mass')
  }
  const delay = mass === 0 ? radius : radius + 2 * mass * Math.log((radius - 2 * mass) / (2 * mass))
  const {times, modes} = createNrWaveformModes({times: series.times.map(t => t - delay), modes: series.modes.map(mode => ({
    ...mode, re: mode.re.map(value => value * radius), im: mode.im.map(value => value * radius),
  }))})
  return {quantity: 'curvature', radius, times, modes}
}

/** Fit r Psi4 in inverse radius. Keep the linear model as the default. */
export function extrapolatePsi4(shells: readonly RetardedPsi4[], grid: ArrayLike<number>, degree: 1 | 2 = 1): ExtrapolatedPsi4 {
  const first = shells[0]
  if (!first || shells.length < 2 || shells.some(shell => !sameModes(first.modes, shell.modes))) {
    throw new RangeError('Expected at least two spheres with matching modes')
  }
  const radii = shells.map(shell => shell.radius)
  if (new Set(radii).size !== radii.length || radii.some(radius => !(radius > 0 && Number.isFinite(radius)))) {
    throw new RangeError('Extrapolation requires distinct positive finite radii')
  }
  const smallest = Math.min(...radii)
  const x = radii.map(radius => smallest / radius)
  const mean = x.reduce((sum, value) => sum + value, 0) / x.length
  const variance = x.reduce((sum, value) => sum + (value - mean) ** 2, 0)
  if (variance <= Number.EPSILON ** 2 * x.length) throw new RangeError('Inverse radii are too close to fit')
  const weights = x.map(value => 1 / x.length - mean * (value - mean) / variance)
  if (degree !== 1 && degree !== 2) throw new RangeError('Expected degree 1 or 2')
  if (degree === 2) {
    if (x.length < 3) throw new RangeError('Quadratic fit requires at least three spheres')
    // Orthogonalize (x-mean)^2 against 1 and x-mean. Evaluate the resulting
    // basis at x=0 once for every time and complex mode.
    const z = x.map(v => v - mean)
    const slope = z.reduce((sum,v) => sum + v ** 3, 0) / variance
    const q = z.map(v => v * (v - slope) - variance / x.length)
    const norm = q.reduce((sum,v) => sum + v * v, 0)
    if (!(norm > Number.EPSILON ** 2 * x.length)) throw new RangeError('Inverse radii are too close for quadratic fit')
    const intercept = mean * (mean + slope) - variance / x.length
    for (let i = 0; i < x.length; i++) weights[i]! += intercept * q[i]! / norm
  }
  const times = Float64Array.from(grid)
  const output = first.modes.map(({ell, m}) => ({ell, m, re: new Float64Array(times.length), im: new Float64Array(times.length)}))
  shells.forEach((shell, s) => {
    const weight = weights[s]!
    if (shell.times.length < 2 || shell.times.some((t,i) => !Number.isFinite(t) || (i > 0 && t <= shell.times[i-1]!))
      || shell.modes.some(m => m.re.length !== shell.times.length || m.im.length !== shell.times.length)) {
      throw new RangeError('Invalid retarded time series')
    }
    let left = 0
    times.forEach((time, i) => {
      if (!(time >= shell.times[0]! && time <= shell.times[shell.times.length - 1]!) || (i > 0 && time <= times[i - 1]!)) {
        throw new RangeError('Retarded grid must increase within the overlap of all spheres')
      }
      while (shell.times[left + 1]! < time) left++
      const fraction = (time - shell.times[left]!) / (shell.times[left + 1]! - shell.times[left]!)
      output.forEach((mode, j) => {
        const source = shell.modes[j]!
        mode.re[i]! += weight * ((1 - fraction) * source.re[left]! + fraction * source.re[left + 1]!)
        mode.im[i]! += weight * ((1 - fraction) * source.im[left]! + fraction * source.im[left + 1]!)
      })
    })
  })
  const result = createNrWaveformModes({times, modes: output})
  return {quantity: 'curvature', extrapolated: true, times: result.times, modes: result.modes,
    fit: {degree, noiseGain: Math.sqrt(weights.reduce((sum,w) => sum + w*w, 0))}}
}

export interface WavePolarizations {
  readonly times: Float64Array
  readonly plus: Float64Array
  readonly cross: Float64Array
}

/** Snapshot angular weights only. Project fresh modal amplitudes at each call. */
export function prepareWaveObserver(basis: readonly Pick<NrMode, 'ell'|'m'>[], theta: number, phi: number) {
  if (!(theta >= 0 && theta <= Math.PI && Number.isFinite(phi))) throw new RangeError('Invalid observer angles')
  const modes = basis.map(({ell,m}) => ({ell,m}))
  const {re:yr, im:yi} = harmonicTable({modes},theta,phi)
  return {
    /** One native time sample, packed in the original mode order. */
    sample(re: Float64Array, im: Float64Array) {
      if (re.length !== yr.length || im.length !== yr.length) throw new RangeError('Wave basis length mismatch')
      let plus = 0, cross = 0
      for (let j = 0; j < yr.length; j++) {
        plus += re[j]! * yr[j]! - im[j]! * yi[j]!
        cross -= re[j]! * yi[j]! + im[j]! * yr[j]!
      }
      return {plus, cross}
    },
    /** Reuse this orientation across independent offline records. */
    project(series: WaveModes<'curvature' | 'news' | 'strain'>): WavePolarizations {
      if (series.modes.length !== modes.length) throw new RangeError('Wave basis length mismatch')
      const plus = new Float64Array(series.times.length), cross = new Float64Array(series.times.length)
      for (let j = 0; j < modes.length; j++) {
        const mode = series.modes[j]!
        if (mode.ell !== modes[j]!.ell || mode.m !== modes[j]!.m ||
            mode.re.length !== plus.length || mode.im.length !== plus.length) throw new RangeError('Wave mode mismatch')
        const a = yr[j]!, b = yi[j]!
        for (let i = 0; i < plus.length; i++) {
          plus[i]! += mode.re[i]! * a - mode.im[i]! * b
          cross[i]! -= mode.re[i]! * b + mode.im[i]! * a
        }
      }
      return {times: series.times.slice(), plus, cross}
    },
  }
}

/** Synthesize the spin -2 field as plus minus i cross, at native time samples. */
export function synthesizeWave(series: WaveModes<'curvature' | 'news' | 'strain'>, theta: number, phi: number): WavePolarizations {
  if (!(theta >= 0 && theta <= Math.PI && Number.isFinite(phi))) throw new RangeError('Invalid observer angles')
  const plus = new Float64Array(series.times.length), cross = new Float64Array(series.times.length)
  for (const mode of series.modes) {
    const y = spinWeightedHarmonic(-2, mode.ell, mode.m, theta, phi)
    for (let i = 0; i < plus.length; i++) {
      plus[i]! += mode.re[i]! * y.re - mode.im[i]! * y.im
      cross[i]! -= mode.re[i]! * y.im + mode.im[i]! * y.re
    }
  }
  return {times: series.times.slice(), plus, cross}
}

export type WaveTransform = 'auto' | 'direct'

function directTransform(re: Float64Array, im: Float64Array, inverse: boolean): [Float64Array, Float64Array] {
  const n = re.length
  const outRe = new Float64Array(n), outIm = new Float64Array(n)
  const direction = inverse ? 1 : -1
  const scale = inverse ? 1 / n : 1
  const cos = Float64Array.from({length: n}, (_, i) => Math.cos(2 * Math.PI * i / n))
  const sin = Float64Array.from({length: n}, (_, i) => direction * Math.sin(2 * Math.PI * i / n))
  for (let k = 0; k < n; k++) {
    let real = 0, imaginary = 0, phase = 0
    for (let j = 0; j < n; j++) {
      real += re[j]! * cos[phase]! - im[j]! * sin[phase]!
      imaginary += re[j]! * sin[phase]! + im[j]! * cos[phase]!
      phase = (phase + k) % n
    }
    outRe[k] = scale * real
    outIm[k] = scale * imaginary
  }
  return [outRe, outIm]
}

function integrate<Q extends 'news' | 'strain'>(series: WaveModes<'curvature'>, cutoff: number, quantity: Q,method:WaveTransform): WaveModes<Q> {
  const n = series.times.length
  const dt = series.times[1]! - series.times[0]!
  if (!(n >= 4 && dt > 0 && Number.isFinite(dt)) || series.times.some((t, i) => !Number.isFinite(t) ||
    (i > 0 && Math.abs(t - series.times[i - 1]! - dt) > 1e-8 * dt))) {
    throw new RangeError('Fixed-frequency integration requires uniformly spaced samples')
  }
  if (!(cutoff > 0 && Number.isFinite(cutoff) && cutoff <= Math.PI / dt)) throw new RangeError('Cutoff must be positive and at most Nyquist')
  const transform = method === 'auto' && n >= 16 && ((n & (n - 1)) === 0 || n >= 128)
    ? planWaveTransform(n) : directTransform
  const modes = series.modes.map(mode => {
    if(mode.re.length!==n || mode.im.length!==n) throw new RangeError('Wave mode length mismatch')
    const [re, im] = transform(mode.re, mode.im, false)
    re[0] = im[0] = 0
    for (let k = 1; k < n; k++) {
      const bin = k <= n / 2 ? k : k - n
      const omega = Math.sign(bin) * Math.max(cutoff, (2 * Math.PI / dt) * Math.abs(bin) / n)
      const real = re[k]!, imaginary = im[k]!
      re[k] = quantity === 'news' ? imaginary / omega : -real / omega ** 2
      im[k] = quantity === 'news' ? -real / omega : -imaginary / omega ** 2
    }
    const [real, imaginary] = transform(re, im, true)
    return {ell: mode.ell, m: mode.m, re: real, im: imaginary}
  })
  return {quantity, times: series.times.slice(), modes}
}

export function psi4ToNews(series: RetardedPsi4 | ExtrapolatedPsi4, cutoff: number,method:WaveTransform='auto'): WaveModes<'news'> {
  return integrate(series, cutoff, 'news',method)
}

export function psi4ToStrain(series: RetardedPsi4 | ExtrapolatedPsi4, cutoff: number,method:WaveTransform='auto'): WaveModes<'strain'> {
  return integrate(series, cutoff, 'strain',method)
}

export interface ExtrapolatedPsi4 extends WaveModes<'curvature'> {
  /** Standard deviation multiplier for independent equal-variance shell errors. */
  readonly fit?: {readonly degree: 1 | 2; readonly noiseGain: number}
  readonly extrapolated: true
}

export function waveEnergyFlux(news: WaveModes<'news'>): Float64Array {
  return news.times.map((_, i) => news.modes.reduce((sum, mode) => sum + mode.re[i]! ** 2 + mode.im[i]! ** 2, 0) / (16 * Math.PI))
}

/** Outward angular momentum flux along the extraction frame's +z axis. */
export function waveAngularMomentumZFlux(strain: WaveModes<'strain'>, news: WaveModes<'news'>): Float64Array {
  if (!sameModes(strain.modes, news.modes) || strain.times.length !== news.times.length || strain.times.some((t, i) => t !== news.times[i])) {
    throw new RangeError('Strain and news must share times and modes')
  }
  return strain.times.map((_, i) => strain.modes.reduce((sum, h, j) => {
    const n = news.modes[j]!
    return sum + h.m * (h.im[i]! * n.re[i]! - h.re[i]! * n.im[i]!)
  }, 0) / (16 * Math.PI))
}

/** Apply constant antenna factors in the same polarization basis as the wave. */
export function projectDetectorStrain(strain: WavePolarizations, fPlus: number, fCross: number): Float64Array {
  if (!Number.isFinite(fPlus) || !Number.isFinite(fCross) || strain.times.length !== strain.plus.length || strain.plus.length !== strain.cross.length) {
    throw new RangeError('Expected finite antenna factors and matched polarization arrays')
  }
  return strain.plus.map((plus, i) => fPlus * plus + fCross * strain.cross[i]!)
}

/** Convert u/M to seconds and r h/M to dimensionless strain at distance. */
export function scaleWaveStrainToSI(strain: WavePolarizations, input: NrScaleInput): WavePolarizations {
  const {timeUnitS, strainScale} = nrPhysicalScale(input)
  if (!(timeUnitS > 0 && Number.isFinite(timeUnitS) && strainScale > 0 && Number.isFinite(strainScale))) {
    throw new RangeError('Nonfinite physical scale')
  }
  return {times: strain.times.map(t => t * timeUnitS), plus: strain.plus.map(h => h * strainScale), cross: strain.cross.map(h => h * strainScale)}
}
