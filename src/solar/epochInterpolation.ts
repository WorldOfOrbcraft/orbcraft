// Interpolation between two catalog states of one body (0.50), shared by `./solar/epochs` and its generator
// (tools/solar/epochs.ts), so the error the generator measures is the error of the code that ships.
//
// 'elements': both relative states are turned into osculating elements (./elements); a, e, i, the node, the longitude
// of periapsis and the mean longitude run linearly from one epoch to the other, with the whole turns of the mean
// longitude counted from the mean motion. The node and apsis precession and the real mean motion are therefore those
// the two states show, not a two-body guess: a fixed ellipse from one state loses an inner moon's phase within days.
// 'hermite': a Hermite curve through both positions and velocities, for the Moon-like orbits that whole days resolve,
// the Sun about the barycentre and bodies with no bound relative orbit. With a parent (mu > 0) the curve is quintic and
// also matches the two-body acceleration −μr/|r|³ at both ends, which leaves only the perturbing part to the h⁴
// term; the Sun (mu = 0) gets the cubic curve. Neither model claims dynamics between the epochs; the generator measures them.
import {osculatingElements, stateOnConic, trueFromMean, type StateVector, type Vector3Tuple} from './elements'

export type EpochModel = 'elements' | 'hermite'

const TAU = 2 * Math.PI
const shortTurn = (from: number, to: number) => { const d = (to - from) % TAU; return d > Math.PI ? d - TAU : d < -Math.PI ? d + TAU : d }

/**
 * State at `t` between states `s0` at `t0` and `s1` at `t1` (seconds), relative to the same centre. `mu` is in the
 * states' units (km³/s² with km and km/s). Returns `s0` or `s1` unchanged at the end points.
 */
export function interpolateEpochStates(model: EpochModel, s0: StateVector, t0: number, s1: StateVector, t1: number, t: number, mu: number): StateVector {
  if (t === t0) return s0
  if (t === t1) return s1
  const dt = t1 - t0
  const u = (t - t0) / dt
  if (model === 'hermite') return mu > 0 ? quinticHermite(s0, s1, dt, u, mu) : hermite(s0, s1, dt, u)
  const e0 = osculatingElements(s0, mu), e1 = osculatingElements(s1, mu)
  const a0 = e0.semiMajorAxis, a1 = e1.semiMajorAxis
  const varpi0 = e0.node + e0.argument, varpi1 = e1.node + e1.argument
  const lambda0 = varpi0 + e0.meanAnomaly, lambda1 = varpi1 + e1.meanAnomaly
  // Whole turns: the mean motion predicts the advance; the states fix it to the last fraction of a turn.
  const predicted = 0.5 * (e0.meanMotion + e1.meanMotion) * dt
  const observed = shortTurn(lambda0, lambda1)
  const advance = observed + TAU * Math.round((predicted - observed) / TAU)
  const a = a0 + (a1 - a0) * u
  const e = e0.eccentricity + (e1.eccentricity - e0.eccentricity) * u
  const inclination = e0.inclination + (e1.inclination - e0.inclination) * u
  const node = e0.node + shortTurn(e0.node, e1.node) * u
  const varpi = varpi0 + shortTurn(varpi0, varpi1) * u
  const lambda = lambda0 + advance * u
  const nu = trueFromMean(lambda - varpi, e)
  return stateOnConic(a * (1 - e), e, inclination, node, varpi - node, nu, mu)
}

/** Whether the 'elements' model applies to a pair: both relative orbits bound. */
export function elementsApply(s0: StateVector, s1: StateVector, mu: number): boolean {
  if (!(mu > 0)) return false
  try {
    return osculatingElements(s0, mu).eccentricity < 0.95 && osculatingElements(s1, mu).eccentricity < 0.95
  } catch {
    return false
  }
}

function hermite(s0: StateVector, s1: StateVector, dt: number, u: number): StateVector {
  const u2 = u * u, u3 = u2 * u
  const h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = -2 * u3 + 3 * u2, h11 = u3 - u2
  const d00 = (6 * u2 - 6 * u) / dt, d10 = 3 * u2 - 4 * u + 1, d01 = (-6 * u2 + 6 * u) / dt, d11 = 3 * u2 - 2 * u
  const position = [0, 0, 0], velocity = [0, 0, 0]
  for (let i = 0; i < 3; i++) {
    const p0 = s0.position[i], p1 = s1.position[i], v0 = s0.velocity[i], v1 = s1.velocity[i]
    position[i] = h00 * p0 + h10 * dt * v0 + h01 * p1 + h11 * dt * v1
    velocity[i] = d00 * p0 + d10 * v0 + d01 * p1 + d11 * v1
  }
  return {position: position as unknown as Vector3Tuple, velocity: velocity as unknown as Vector3Tuple}
}

const gravity = (r: Vector3Tuple, mu: number) => {
  const d = Math.hypot(r[0], r[1], r[2])
  const k = -mu / (d * d * d)
  return [k * r[0], k * r[1], k * r[2]]
}

function quinticHermite(s0: StateVector, s1: StateVector, dt: number, u: number, mu: number): StateVector {
  const a0 = gravity(s0.position, mu), a1 = gravity(s1.position, mu)
  const u2 = u * u, u3 = u2 * u, u4 = u3 * u, u5 = u4 * u
  const h0 = 1 - 10 * u3 + 15 * u4 - 6 * u5, h1 = u - 6 * u3 + 8 * u4 - 3 * u5, h2 = (u2 - 3 * u3 + 3 * u4 - u5) / 2
  const h3 = (u3 - 2 * u4 + u5) / 2, h4 = -4 * u3 + 7 * u4 - 3 * u5, h5 = 10 * u3 - 15 * u4 + 6 * u5
  const d0 = -30 * u2 + 60 * u3 - 30 * u4, d1 = 1 - 18 * u2 + 32 * u3 - 15 * u4, d2 = (2 * u - 9 * u2 + 12 * u3 - 5 * u4) / 2
  const d3 = (3 * u2 - 8 * u3 + 5 * u4) / 2, d4 = -12 * u2 + 28 * u3 - 15 * u4, d5 = 30 * u2 - 60 * u3 + 30 * u4
  const dt2 = dt * dt
  const position = [0, 0, 0], velocity = [0, 0, 0]
  for (let i = 0; i < 3; i++) {
    const p0 = s0.position[i], p1 = s1.position[i], v0 = s0.velocity[i], v1 = s1.velocity[i]
    position[i] = h0 * p0 + h1 * dt * v0 + h2 * dt2 * a0[i] + h3 * dt2 * a1[i] + h4 * dt * v1 + h5 * p1
    velocity[i] = (d0 * p0 + d5 * p1) / dt + d1 * v0 + d4 * v1 + dt * (d2 * a0[i] + d3 * a1[i])
  }
  return {position: position as unknown as Vector3Tuple, velocity: velocity as unknown as Vector3Tuple}
}
