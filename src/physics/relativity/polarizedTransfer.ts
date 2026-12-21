import {comovingPathLengthM, observedFromInvariant, transferStepInvariant} from './transfer'

export type Stokes = readonly [i: number, q: number, u: number, v: number]
export type Polarization = readonly [q: number, u: number, v: number]
export type MuellerMatrix = readonly [Stokes, Stokes, Stokes, Stokes]

export interface PolarizedPropagation {
  /** Isotropic absorption and signed differential absorption (Q, U, V), all in m⁻¹. */
  alphaI: number
  dichroism?: Polarization
  /** Poincaré rotation axis in m⁻¹. Its V component rotates Q/U and Q/U components convert linear/circular. */
  faraday?: Polarization
}

export interface PolarizedOperator {
  matrix: MuellerMatrix
  emission: Stokes
}

const ZERO: Stokes = [0, 0, 0, 0]
const AXES = [0, 1, 2, 3] as const
type Axis = typeof AXES[number]

function vector(f: (i: Axis) => number): Stokes {
  return [f(0), f(1), f(2), f(3)]
}

function matrix(f: (i: Axis, j: Axis) => number): MuellerMatrix {
  return [vector(j => f(0, j)), vector(j => f(1, j)), vector(j => f(2, j)), vector(j => f(3, j))]
}

function dot(a: Stokes, b: Stokes): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]
}

function multiply(a: MuellerMatrix, b: MuellerMatrix): MuellerMatrix {
  const columns = matrix((i, j) => b[j][i])
  return matrix((i, j) => dot(a[i], columns[j]))
}

/** Passive rotation of the screen axes by angleRad. */
export function rotateStokesBasis(stokes: Stokes, angleRad: number): Stokes {
  if (!Number.isFinite(angleRad)) throw new RangeError('polarized transfer: expected a finite basis angle')
  // Double-angle identities avoid overflow even for large finite angles.
  const c = Math.cos(angleRad), s = Math.sin(angleRad)
  const cosine = c * c - s * s, sine = 2 * c * s
  const [i, q, u, v] = stokes
  return [i, cosine * q + sine * u, cosine * u - sine * q, v]
}

/** dS/dℓ = j − K S. The polarization-only dispersive term is ρ × (Q,U,V). */
export function polarizedPropagationMatrix({alphaI, dichroism = [0, 0, 0], faraday = [0, 0, 0]}: PolarizedPropagation): MuellerMatrix {
  const [aQ, aU, aV] = dichroism
  const [rQ, rU, rV] = faraday
  if (!(Number.isFinite(alphaI) && alphaI >= Math.hypot(aQ, aU, aV) && faraday.every(Number.isFinite)))
    throw new RangeError('polarized transfer: expected finite coefficients and alphaI ≥ |dichroism|')
  return [
    [alphaI, aQ, aU, aV],
    [aQ, alphaI, rV, -rU],
    [aU, -rV, alphaI, rQ],
    [aV, rU, -rQ, alphaI]
  ]
}

function scalarResponse(alpha: number, pathM: number): number {
  const depth = alpha * pathM
  return depth < 1 ? transferStepInvariant(0, 1, alpha, pathM) : -Math.expm1(-depth) / alpha
}

/** Constant slab in one screen basis. Emissivity must use the same radiometric normalization as the propagated Stokes vector. */
export function polarizedSlabOperator(
  propagation: PolarizedPropagation, emissivity: Stokes, pathM: number
): PolarizedOperator {
  const k = polarizedPropagationMatrix(propagation)
  if (!(Number.isFinite(pathM) && pathM >= 0 && emissivity.every(Number.isFinite)))
    throw new RangeError('polarized transfer: expected finite emissivity and a finite nonnegative path length')
  const identity = matrix((i, j) => Number(i === j))
  if (pathM === 0) return {matrix: identity, emission: [...ZERO]}

  const alpha = propagation.alphaI
  const d = Math.hypot(k[0][1], k[0][2], k[0][3])
  const dispersive = k[1][2] !== 0 || k[1][3] !== 0 || k[2][3] !== 0
  if (!dispersive && d === 0) {
    const transmission = Math.exp(-alpha * pathM), response = scalarResponse(alpha, pathM)
    return {matrix: matrix((i, j) => i === j ? transmission : 0), emission: vector(i => emissivity[i] * response)}
  }
  if (!dispersive && alpha * pathM > 32) {
    // Evaluate the two dichroic normal modes without growing hyperbolic terms or dividing by the slow rate.
    const axis: Stokes = [0, k[0][1] / d, k[0][2] / d, k[0][3] / d]
    const slow = alpha - d, fast = alpha + d
    const fastResponse = Number.isFinite(fast)
      ? scalarResponse(fast, pathM)
      : (1 / alpha) / (1 + d / alpha)
    const modes = (slowWeight: number, fastWeight: number, transverse: number) => matrix((i, j) => {
      const longitudinal = slowWeight / 2 + fastWeight / 2
      if (i === 0 && j === 0) return longitudinal
      if (i === 0 || j === 0) return ((fastWeight - slowWeight) / 2) * axis[i === 0 ? j : i]
      return (i === j ? transverse : 0) + (longitudinal - transverse) * axis[i] * axis[j]
    })
    const response = modes(scalarResponse(slow, pathM), fastResponse, scalarResponse(alpha, pathM))
    return {
      matrix: modes(Math.exp(-slow * pathM), Math.exp(-fast * pathM), Math.exp(-alpha * pathM)),
      emission: vector(i => dot(response[i], emissivity))
    }
  }

  // Taylor-expand exp(A) and its mean integral on a substep with ||A||∞ ≤ 1/2.
  // On doubling, M → M² and mean integral B → (B + MB)/2. This works for singular K.
  const depth = Math.max(...k.map(row => row.reduce((sum, value) => sum + Math.abs(value * pathM), 0)))
  if (depth > 2 ** 24) throw new RangeError('polarized transfer: coupled slab depth exceeds 2^24, subdivide the slab')
  const halvings = Math.max(0, Math.ceil(Math.log2(depth) + 1))
  const substep = pathM / 2 ** halvings
  const a = matrix((i, j) => -k[i][j] * substep)
  let evolution = identity, response = identity, term = identity
  for (let n = 1; n <= 16; n++) {
    const product = multiply(term, a)
    term = matrix((i, j) => product[i][j] / n)
    evolution = matrix((i, j) => evolution[i][j] + term[i][j])
    response = matrix((i, j) => response[i][j] + term[i][j] / (n + 1))
  }
  for (let n = 0; n < halvings; n++) {
    const propagated = multiply(evolution, response)
    response = matrix((i, j) => (response[i][j] + propagated[i][j]) / 2)
    evolution = multiply(evolution, evolution)
  }
  return {matrix: evolution, emission: vector(i => dot(response[i], emissivity) * pathM)}
}

export function applyPolarizedOperator(operator: PolarizedOperator, input: Stokes): Stokes {
  return vector(i => dot(operator.matrix[i], input) + operator.emission[i])
}

/** Compose two affine maps in propagation order, with their interface expressed in the same basis and units. */
export function composePolarizedOperators(first: PolarizedOperator, second: PolarizedOperator): PolarizedOperator {
  return {matrix: multiply(second.matrix, first.matrix), emission: applyPolarizedOperator(second, first.emission)}
}

export interface PolarizedRaySegment {
  /** Affine length in metres, with k normalized to unit observer-frame frequency as in comovingPathLengthM. */
  affineStepM: number
  /** Observer/comoving frequency ratio, e.g. from redshiftFactor. */
  redshift: number
  /** Passive screen rotation from the shared transport basis into the local coefficient basis. */
  basisAngleRad?: number
  coefficients(nuComovingHz: number): PolarizedPropagation & {emissivity: Stokes}
}

/** Propagate observed specific Stokes along segments ordered from the boundary toward the observer. */
export function propagatePolarizedRay(
  nuObserverHz: number, segments: readonly PolarizedRaySegment[], incident: Stokes = ZERO
): Stokes {
  if (!(nuObserverHz > 0 && Number.isFinite(nuObserverHz) && incident.every(Number.isFinite)))
    throw new RangeError('polarized transfer: expected positive finite observer frequency and finite incident Stokes')
  let state: Stokes = [...incident]
  for (const segment of segments) {
    const pathM = comovingPathLengthM(segment.affineStepM, segment.redshift)
    const frequency = nuObserverHz / segment.redshift
    if (!(Number.isFinite(pathM) && Number.isFinite(frequency) && frequency > 0))
      throw new RangeError('polarized transfer: comoving path or frequency out of range')
    if (pathM === 0) continue
    const coefficients = segment.coefficients(frequency)
    // Evolve ν_obs³ times invariant Stokes. Only the comoving emissivity needs conversion.
    const g = segment.redshift
    const cube = g ** 3
    const emissivity = vector(i => {
      const value = coefficients.emissivity[i]
      return Number.isFinite(cube) && cube >= 2 ** -1022
        ? observedFromInvariant(value, g)
        : ((value * g) * g) * g
    })
    const local = polarizedSlabOperator(coefficients, emissivity, pathM)
    const angle = segment.basisAngleRad ?? 0
    state = rotateStokesBasis(applyPolarizedOperator(local, rotateStokesBasis(state, angle)), -angle)
  }
  return state
}

/** Cone check with relative tolerance, plus signed circular fraction and EVPA in radians modulo π. */
export function stokesDiagnostics(stokes: Stokes, relativeTolerance = 32 * Number.EPSILON) {
  if (!(stokes.every(Number.isFinite) && Number.isFinite(relativeTolerance) && relativeTolerance >= 0 && relativeTolerance < 1))
    throw new RangeError('polarized transfer: expected finite Stokes and relative tolerance in [0, 1)')
  const [i, q, u, v] = stokes
  const linear = Math.hypot(q, u), polarized = Math.hypot(q, u, v)
  const totalFraction = i > 0 ? Math.hypot(q / i, u / i, v / i) : null
  return {
    physical: totalFraction === null ? i === 0 && polarized === 0 : totalFraction <= 1 + relativeTolerance,
    totalFraction,
    linearFraction: i > 0 ? Math.hypot(q / i, u / i) : null,
    circularFraction: i > 0 ? v / i : null,
    evpaRad: linear > 0 ? Math.atan2(u, q) / 2 : null
  }
}
