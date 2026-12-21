import {createKerrFluidMetricSample, sphericalKerrSchildMetric, sqrtGamma3D} from './kerrFluidMetric'
import {evaluateKerrFluid, KerrFluidError, KerrFluidWork} from './kerrFluidPhysics'
import type {KerrFluid3D, KerrFluidPrimitiveInput} from './kerrFluidSolver'

export interface KerrTorusOptions {
  mass: number
  /** Dimensionless Kerr spin a/M. */
  spin: number
  innerRadius: number
  pressureMaximumRadius: number
  gamma: number
  /** Sign of the angular velocity. Defaults to the spin sign, or +1 at zero spin. */
  rotation?: -1 | 1
  peakDensity?: number
  atmosphere?: {density: number, pressure: number}
  /** Covariant A_phi amplitude in code units. Defaults to zero. */
  magneticAmplitude?: number
  magneticDensityCutoff?: number
}

export function createKerrTorus(options: KerrTorusOptions) {
  const {
    mass, spin, innerRadius, pressureMaximumRadius, gamma,
    rotation = spin < 0 ? -1 : 1, peakDensity = 1,
    atmosphere: {density: atmosphereDensity, pressure: atmospherePressure} = {density: 1e-5, pressure: 1e-7},
    magneticAmplitude = 0, magneticDensityCutoff = 0.2,
  } = options
  const metric = sphericalKerrSchildMetric(mass, spin)
  const horizonRadius = mass * (1 + Math.sqrt(1 - spin * spin))
  if (!(innerRadius > horizonRadius && pressureMaximumRadius > innerRadius
    && Number.isFinite(pressureMaximumRadius) && gamma > 1 && gamma <= 2
    && (rotation === -1 || rotation === 1)
    && Number.isFinite(peakDensity) && peakDensity > atmosphereDensity
    && Number.isFinite(atmosphereDensity) && atmosphereDensity > 0
    && Number.isFinite(atmospherePressure) && atmospherePressure > 0
    && Number.isFinite(magneticAmplitude) && magneticDensityCutoff >= 0 && magneticDensityCutoff < 1)) {
    throw new KerrFluidError('invalid-input', 'Invalid equilibrium torus parameters')
  }

  const a = mass * spin
  const geodesicOmega = (r: number) =>
    rotation / (mass * ((r / mass) ** 1.5 + rotation * spin))
  const metricBlock = (r: number, theta: number) => {
    const sin2 = Math.sin(theta) ** 2
    const z = 2 * mass * r / (r * r + (a * Math.cos(theta)) ** 2)
    return {tt: z - 1, tp: -a * z * sin2, pp: (r * r + a * a + a * a * z * sin2) * sin2, sin2,
      alpha: 1 / Math.sqrt(1 + z), betaR: z / (1 + z)}
  }
  const equator = Math.PI / 2
  const center = metricBlock(pressureMaximumRadius, equator)
  const omegaCenter = geodesicOmega(pressureMaximumRadius)
  const ell = -(center.tp + center.pp * omegaCenter) / (center.tt + center.tp * omegaCenter)
  const potential = (r: number, g: ReturnType<typeof metricBlock>) => {
    const denominator = g.pp + 2 * ell * g.tp + ell * ell * g.tt
    const determinant = (r - horizonRadius) * (r - (2 * mass - horizonRadius)) * g.sin2
    return denominator > 0 && determinant > 0
      ? 0.5 * Math.log(determinant / denominator)
      : Infinity
  }
  const edge = metricBlock(innerRadius, equator)
  const edgePotential = potential(innerRadius, edge)
  const peakLogH = edgePotential - potential(pressureMaximumRadius, center)
  const edgeOmega = geodesicOmega(innerRadius)
  const edgeEll = -(edge.tp + edge.pp * edgeOmega) / (edge.tt + edge.tp * edgeOmega)
  if (!(edgePotential < 0 && Number.isFinite(peakLogH) && peakLogH > 0
    && rotation * (ell - edgeEll) > 0
    && center.tt + 2 * center.tp * omegaCenter + center.pp * omegaCenter ** 2 < 0
    && edge.tt + 2 * edge.tp * edgeOmega + edge.pp * edgeOmega ** 2 < 0)) {
    throw new KerrFluidError('invalid-input', 'Radii must select a bound torus with its inner edge outside the cusp')
  }

  const peakHMinusOne = Math.expm1(peakLogH)
  if (!(Number.isFinite(peakHMinusOne) && atmospherePressure < (gamma - 1) / gamma * peakHMinusOne * peakDensity)) {
    throw new KerrFluidError('invalid-input', 'Atmosphere pressure must be below the finite torus peak pressure')
  }
  const density = (r: number, g: ReturnType<typeof metricBlock>) =>
    (Math.max(0, Math.expm1(edgePotential - potential(r, g))) / peakHMinusOne) ** (1 / (gamma - 1))
  const fluid = (r: number, theta: number): KerrFluidPrimitiveInput => {
    const ambient = {rho: atmosphereDensity, p: atmospherePressure, v1: 0, v2: 0, v3: 0}
    if (r <= innerRadius || theta <= 0 || theta >= Math.PI) return ambient
    const g = metricBlock(r, theta)
    const fraction = density(r, g)
    const rho = peakDensity * fraction
    if (rho <= atmosphereDensity) return ambient
    const omega = -(g.tp + ell * g.tt) / (g.pp + ell * g.tp)
    const pressure = (gamma - 1) / gamma * peakHMinusOne * rho * fraction ** (gamma - 1)
    return {rho, p: Math.max(atmospherePressure, pressure), v1: g.betaR / g.alpha, v2: 0, v3: omega / g.alpha}
  }
  const vectorPotential = (r: number, theta: number): readonly [number, number, number] => {
    if (magneticAmplitude === 0 || r <= innerRadius || theta <= 0 || theta >= Math.PI) return [0, 0, 0]
    const excess = Math.max(0, density(r, metricBlock(r, theta)) - magneticDensityCutoff)
    return [0, 0, magneticAmplitude * excess ** 2]
  }
  return {metric, horizonRadius, gamma, specificAngularMomentum: ell, fluid, vectorPotential}
}

export type KerrTorus = ReturnType<typeof createKerrTorus>

export function initializeKerrTorus(solver: KerrFluid3D, torus: KerrTorus): void {
  const coordinates = solver.coordinatesAt(0, 0, 0)
  const actual = solver.metricAt(0, 0, 0)
  const expected = torus.metric.sample(...coordinates, createKerrFluidMetricSample())
  const keys = ['alpha', 'beta1', 'beta2', 'beta3', 'g11', 'g12', 'g13', 'g22', 'g23', 'g33'] as const
  if (solver.eos.gamma !== torus.gamma || solver.divergenceControl === 'none'
    || keys.some(key => actual[key] !== expected[key])) {
    throw new KerrFluidError('invalid-input', 'Torus requires its spherical Kerr–Schild metric, matching gamma and constrained transport')
  }
  solver.initializeWithVectorPotential(torus.fluid, torus.vectorPotential)
}

/** Instantaneous midpoint quadrature over the simulated angular extent, oriented toward increasing r. */
export function measureKerrTorusFlux(solver: KerrFluid3D, radialCell: number, polarHalfAngle?: number) {
  if (polarHalfAngle !== undefined && !(polarHalfAngle > 0 && polarHalfAngle <= Math.PI / 2)) {
    throw new KerrFluidError('invalid-input', 'Polar half angle must be in (0, pi/2]')
  }
  const [radius] = solver.coordinatesAt(radialCell, 0, 0)
  const [, dTheta, dPhi] = solver.dx
  const [, nTheta, nPhi] = solver.cells
  const work = new KerrFluidWork()
  let massInflow = 0, massOutflow = 0, matterPower = 0, electromagneticPower = 0
  let matterAngularMomentum = 0, electromagneticAngularMomentum = 0, unsignedMagneticFlux = 0
  for (let j = 0; j < nTheta; j++) {
    const [, theta] = solver.coordinatesAt(radialCell, j, 0)
    const lo = theta - dTheta / 2, hi = theta + dTheta / 2
    const width = polarHalfAngle === undefined ? dTheta
      : Math.max(0, Math.min(hi, polarHalfAngle) - lo)
        + Math.max(0, hi - Math.max(lo, Math.PI - polarHalfAngle))
    if (width === 0) continue
    for (let k = 0; k < nPhi; k++) {
      const p = solver.primitive(radialCell, j, k)
      const g = solver.metricAt(radialCell, j, k)
      if (!evaluateKerrFluid(p, g, solver.eos, work)) {
        throw new KerrFluidError('invalid-state', 'Cannot measure radial flux of invalid fluid state')
      }
      const area = g.alpha * sqrtGamma3D(g) * width * dPhi
      const mass = area * p.rho * work.u[1]!
      massInflow += Math.max(0, -mass)
      massOutflow += Math.max(0, mass)
      const gTr = g.g11 * g.beta1 + g.g12 * g.beta2 + g.g13 * g.beta3
      const gTTheta = g.g12 * g.beta1 + g.g22 * g.beta2 + g.g23 * g.beta3
      const gTPhi = g.g13 * g.beta1 + g.g23 * g.beta2 + g.g33 * g.beta3
      const gTT = -(g.alpha ** 2) + gTr * g.beta1 + gTTheta * g.beta2 + gTPhi * g.beta3
      const uT = gTT * work.u[0]! + gTr * work.u[1]! + gTTheta * work.u[2]! + gTPhi * work.u[3]!
      const uPhi = gTPhi * work.u[0]! + g.g13 * work.u[1]! + g.g23 * work.u[2]! + g.g33 * work.u[3]!
      matterPower -= mass * (work.rhoh / p.rho) * uT
      matterAngularMomentum += mass * (work.rhoh / p.rho) * uPhi
      const bT = gTT * work.bc[0]! + gTr * work.bc[1]! + gTTheta * work.bc[2]! + gTPhi * work.bc[3]!
      const bPhi = gTPhi * work.bc[0]! + g.g13 * work.bc[1]! + g.g23 * work.bc[2]! + g.g33 * work.bc[3]!
      electromagneticPower += area * (work.bc[1]! * bT - work.b2 * work.u[1]! * uT)
      electromagneticAngularMomentum += area * (work.b2 * work.u[1]! * uPhi - work.bc[1]! * bPhi)
      unsignedMagneticFlux += area / g.alpha * Math.abs(p.b1)
    }
  }
  return {radius, massInflow, massOutflow, matterPower, electromagneticPower, matterAngularMomentum,
    electromagneticAngularMomentum, unsignedMagneticFlux,
    powerWithoutRestMass: matterPower + electromagneticPower - massOutflow + massInflow}
}

/** Evaluate the first cell-centre shell at or outside a radially resolved horizon. */
export function measureKerrTorusHorizonFlux(solver: KerrFluid3D, torus: KerrTorus, polarHalfAngle?: number) {
  const [first] = solver.coordinatesAt(0, 0, 0)
  const [dr] = solver.dx
  const radialCell = Math.max(0, Math.ceil((torus.horizonRadius - first) / dr))
  if (solver.domain.x1[0] > torus.horizonRadius || radialCell >= solver.cells[0]) {
    throw new KerrFluidError('invalid-input', 'The horizon must lie in the domain with a resolved exterior shell')
  }
  return {...measureKerrTorusFlux(solver, radialCell, polarHalfAngle), horizonRadius: torus.horizonRadius}
}
