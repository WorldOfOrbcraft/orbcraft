// Formula and quadrature adapted from d3-geo-projection 4.0.1 (ISC).
import {geoProjectionMutator, type GeoProjection, type GeoRawProjection} from 'd3-geo'
import {asin} from '../formulaMath'

const {abs, PI, pow, sign, sin} = Math

// Adaptive Simpson quadrature. Carry the sampled endpoints into each subdivision.
function simpson(
  f: (x: number) => number,
  a: number, b: number, fa: number, fm: number, fb: number,
  estimate: number, tolerance: number, depth: number,
): number {
  const h = b - a
  const f1 = f(a + h * 0.25)
  const f2 = f(b - h * 0.25)
  if (Number.isNaN(f1) || Number.isNaN(f2)) return NaN
  const left = h * (fa + 4 * f1 + fm) / 12
  const right = h * (fm + 4 * f2 + fb) / 12
  const sum = left + right
  const error = (sum - estimate) / 15
  if (depth > 20 || abs(error) < tolerance) return sum + error
  const midpoint = a + h * 0.5
  const leftIntegral = simpson(f, a, midpoint, fa, f1, fm, left, tolerance * 0.5, depth + 1)
  if (Number.isNaN(leftIntegral)) return NaN
  return leftIntegral + simpson(f, midpoint, b, fm, f2, fb, right, tolerance * 0.5, depth + 1)
}

function buildShape(alpha: number, k: number) {
  const elliptic = (t: number) => alpha + (1 - alpha) * pow(1 - pow(t, k), 1 / k)
  const fa = elliptic(0)
  const integral = (t: number) => {
    const fm = elliptic(0.5 * t)
    const fb = elliptic(t)
    return simpson(elliptic, 0, t, fa, fm, fb, (fa + 4 * fm + fb) * t / 6, 1e-4, 1)
  }

  const normalization = 1 / integral(1)
  const intervals = 1000
  const factor = (1 + 1e-8) * normalization
  const samples = new Float64Array(intervals + 1)
  for (let i = 0; i <= intervals; i++) samples[i] = integral(i / intervals) * factor

  function ordinate(sinPhi: number): number {
    let lower = 0
    let upper = intervals
    let i = intervals >> 1
    do {
      if (samples[i] > sinPhi) upper = i
      else lower = i
      i = (lower + upper) >> 1
    } while (i > lower)
    let fraction = samples[i + 1] - samples[i]
    if (fraction) fraction = (sinPhi - samples[i + 1]) / fraction
    return (i + 1 + fraction) / intervals
  }

  // Gamma changes the aspect ratio only. Keep it out of the quadrature key,
  // and capture a distinct ratio in each raw so live instances stay independent.
  const scale = 2 * ordinate(1) / PI * normalization
  function raw(gamma: number): GeoRawProjection {
    const ratio = scale / gamma
    // Allocate only for sustained use. The slot is a hint, never a rounded
    // coordinate: collisions fall through to the original double calculation.
    let forwardRows: Float64Array | undefined, inverseRows: Float64Array | undefined
    // Probe again after a run of unique points, so changing from vector to
    // raster work restores row reuse without a new projection instance.
    let forwardMisses = -31, inverseMisses = -31
    const forward: GeoRawProjection = (lambda, phi) => {
      if (forwardMisses < 0) {
        forwardMisses++
        const value = ordinate(abs(sin(phi)))
        const y = value / ratio
        return [elliptic(value) * lambda, phi >= 0 ? y : -y]
      }
      forwardRows ??= new Float64Array(256 * 3).fill(NaN)
      const i = ((phi * 80) & 255) * 3
      if (forwardRows[i] === phi) {
        forwardMisses = 0
        return [forwardRows[i + 1] * lambda, forwardRows[i + 2]]
      }
      const value = ordinate(abs(sin(phi)))
      const width = elliptic(value), y = phi >= 0 ? value / ratio : -(value / ratio)
      forwardRows[i] = phi
      forwardRows[i + 1] = width
      forwardRows[i + 2] = y
      if (++forwardMisses === 128) forwardMisses = -1024
      return [width * lambda, y]
    }
    forward.invert = (x, y) => {
      y *= ratio
      if (inverseMisses < 0) {
        inverseMisses++
        const t = abs(y)
        return [x / elliptic(t), t < 1 ? sign(y) * asin(integral(t) * normalization) : NaN]
      }
      inverseRows ??= new Float64Array(128 * 3).fill(NaN)
      const absY = abs(y), i = ((absY * 128) & 127) * 3
      if (inverseRows[i] === absY) {
        inverseMisses = 0
        return [x / inverseRows[i + 1], sign(y) * inverseRows[i + 2]]
      }
      const phi = absY < 1 ? asin(integral(absY) * normalization) : NaN
      const width = elliptic(absY)
      inverseRows[i] = absY
      inverseRows[i + 1] = width
      inverseRows[i + 2] = phi
      if (++inverseMisses === 128) inverseMisses = -1024
      return [x / width, sign(y) * phi]
    }
    return forward
  }
  return {alpha, k, raw}
}

const defaultAlpha = 0
const defaultK = 2.5
const defaultGamma = 1.183136
let defaultRaw: GeoRawProjection | undefined
type Shape = ReturnType<typeof buildShape>
let defaultShape: Shape | undefined
// Bound retained sample storage to 9 × 1001 doubles, independent of slider history.
const recent: Shape[] = []

function rawForSettings(alpha: number, k: number, gamma: number): GeoRawProjection {
  if (Object.is(alpha, defaultAlpha) && k === defaultK) {
    const shape = defaultShape ??= buildShape(alpha, k)
    if (gamma === defaultGamma) return defaultRaw ??= shape.raw(gamma)
    return shape.raw(gamma)
  }
  for (let i = 0; i < recent.length; i++) {
    const shape = recent[i]
    if (!Object.is(shape.alpha, alpha) || !Object.is(shape.k, k)) continue
    if (i) {
      recent.splice(i, 1)
      recent.unshift(shape)
    }
    return shape.raw(gamma)
  }
  const shape = buildShape(alpha, k)
  if (recent.length === 8) recent.pop()
  recent.unshift(shape)
  return shape.raw(gamma)
}

interface Hyperelliptical extends GeoProjection {
  alpha(): number
  alpha(value: number): Hyperelliptical
  k(): number
  k(value: number): Hyperelliptical
  gamma(): number
  gamma(value: number): Hyperelliptical
}

export function geoHyperelliptical(): Hyperelliptical {
  const mutate: (alpha: number, k: number, gamma: number) => GeoProjection = geoProjectionMutator(rawForSettings)
  let alpha = defaultAlpha
  let k = defaultK
  let gamma = defaultGamma
  const projection = mutate(alpha, k, gamma).scale(152.63) as Hyperelliptical

  function setAlpha(): number
  function setAlpha(value: number): Hyperelliptical
  function setAlpha(value?: number) {
    if (!arguments.length) return alpha
    alpha = Number(value)
    mutate(alpha, k, gamma)
    return projection
  }

  function setK(): number
  function setK(value: number): Hyperelliptical
  function setK(value?: number) {
    if (!arguments.length) return k
    k = Number(value)
    mutate(alpha, k, gamma)
    return projection
  }

  function setGamma(): number
  function setGamma(value: number): Hyperelliptical
  function setGamma(value?: number) {
    if (!arguments.length) return gamma
    gamma = Number(value)
    mutate(alpha, k, gamma)
    return projection
  }

  projection.alpha = setAlpha
  projection.k = setK
  projection.gamma = setGamma
  return projection
}
