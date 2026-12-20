// Standalone 1-D ideal-gas Euler shock-tube toolkit in SI units: no DOM, React, database or other orbcraft imports.
/** Shock-tube validation tools for impact hydrodynamics.
 *
 * The governing system is the 1-D Euler equations for a calorically perfect gas, p = (γ−1)·(E − ρu²/2),
 * in SI units: density kg/m³, velocity m/s, pressure Pa, total energy density J/m³, length m, time s. The tube has unit
 * cross-section, so mass is kg/m², momentum kg/(m·s) and energy J/m².
 *
 * Model assumptions, all explicit:
 * 1. One ideal gas with a constant γ per problem. No viscosity, heat conduction, gravity, strength, phase change or
 *    real equation of state. It checks the hydrodynamic solver of an impact code, not the material model.
 * 2. The exact solver is Toro's pressure-function solver, solved with a bracketed Newton iteration. Vacuum generation
 *    by two receding rarefactions is supported. States with zero density or pressure on either side are rejected.
 * 3. Benchmarks are the classic dimensionless Riemann problems (Sod 1978, Lax 1954, Toro 2009 and Woodward–Colella
 *    1984 half-problems) scaled by `SI_REFERENCE_SCALE`. The Euler equations are scale invariant, so scaling by a
 *    density, a pressure and a length is exact and keeps every wave pattern. They are not measurements of air.
 * 4. The finite-volume solver is conservative on a uniform grid. Fluxes are Rusanov, HLL, HLLC or the exact Godunov
 *    flux. Order 2 is MUSCL on primitives with a minmod or van Leer limiter and SSP-RK2 time stepping. Initial cells
 *    that contain the discontinuity hold the exact volume-weighted average.
 * 5. Ghost cells provide transmissive, reflective or periodic boundaries. Boundary fluxes are integrated with the same
 *    stage weights as the update, so total mass, momentum and energy change exactly by the net boundary inflow, up to
 *    rounding.
 * 6. Errors are measured against the exact solution averaged over every cell, not sampled at the cell centre, so the
 *    jump cell does not contribute a spurious first-order error.
 * Invalid input (non-finite or non-positive density or pressure, γ ≤ 1, bad CFL) throws a RangeError. A run that
 * produces a non-physical state stops and reports `ok: false`; it never returns NaN as a result. Inputs are never
 * mutated. */

/** Boundary treatment of one end of the tube. */
export type BoundaryKind = 'transmissive' | 'reflective' | 'periodic'
/** Numerical flux at a cell interface. */
export type NumericalFluxScheme = 'rusanov' | 'hll' | 'hllc' | 'godunov'
/** Slope limiter of the second-order reconstruction. */
export type SlopeLimiter = 'minmod' | 'vanleer'

/** Primitive gas state: density kg/m³, velocity m/s, pressure Pa. */
export interface GasState { density: number; velocity: number; pressure: number }
/** Conserved gas state: mass density kg/m³, momentum density kg/(m²·s), total energy density J/m³. */
export interface ConservedState { density: number; momentum: number; energy: number }
/** Flux of the conserved variables in +x: kg/(m²·s), Pa, W/m². */
export interface Flux { mass: number; momentum: number; energy: number }

function checkGamma(gamma: number): void {
  if (!Number.isFinite(gamma) || gamma <= 1) throw new RangeError(`gamma must be finite and > 1, got ${gamma}`)
}

/** Throw unless the state has finite velocity and finite positive density and pressure. */
export function assertGasState(state: GasState, gamma: number): void {
  checkGamma(gamma)
  if (!Number.isFinite(state.velocity) || !Number.isFinite(state.density) || !Number.isFinite(state.pressure)
    || state.density <= 0 || state.pressure <= 0) {
    throw new RangeError(`non-physical gas state ${JSON.stringify(state)}`)
  }
}

/** Adiabatic sound speed √(γp/ρ), m/s. */
export function soundSpeed(state: GasState, gamma: number): number {
  return Math.sqrt(gamma*state.pressure/state.density)
}

/** Primitive to conserved variables, total energy E = p/(γ−1) + ρu²/2. */
export function toConserved(state: GasState, gamma: number): ConservedState {
  return {
    density: state.density,
    momentum: state.density*state.velocity,
    energy: state.pressure/(gamma - 1) + .5*state.density*state.velocity*state.velocity
  }
}

/** Conserved to primitive variables. A non-positive density is read as vacuum: all three values zero. */
export function toPrimitive(state: ConservedState, gamma: number): GasState {
  if (!(state.density > 0)) return {density: 0, velocity: 0, pressure: 0}
  const velocity = state.momentum/state.density
  return {density: state.density, velocity, pressure: (gamma - 1)*(state.energy - .5*state.density*velocity*velocity)}
}

/** Physical Euler flux of a gas state. Vacuum (density 0) has zero flux. */
export function eulerFlux(state: GasState, gamma: number): Flux {
  const e = toConserved(state, gamma).energy
  return {
    mass: state.density*state.velocity,
    momentum: state.density*state.velocity*state.velocity + state.pressure,
    energy: (e + state.pressure)*state.velocity
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Exact Riemann solver

/** One nonlinear wave: `head` is the leading edge speed, `tail` the trailing edge, both m/s. A shock has head = tail. */
export interface RiemannWave { kind: 'shock' | 'rarefaction'; head: number; tail: number }

export interface RiemannSolution {
  gamma: number
  left: GasState
  right: GasState
  /** True when two receding rarefactions leave a vacuum between them. */
  vacuum: boolean
  /** Star-region pressure, Pa. Zero in a vacuum. */
  pressure: number
  /** Contact speed, m/s. In a vacuum, the midpoint of the two rarefaction tails (nominal). */
  velocity: number
  /** Density between the left wave and the contact, kg/m³. Zero in a vacuum. */
  leftDensity: number
  /** Density between the contact and the right wave, kg/m³. Zero in a vacuum. */
  rightDensity: number
  leftWave: RiemannWave
  rightWave: RiemannWave
  /** Newton or bisection iterations spent on the star pressure. */
  iterations: number
}

export type RiemannRegion = 'left' | 'left-fan' | 'left-star' | 'right-star' | 'right-fan' | 'right' | 'vacuum'
export interface RiemannSample extends GasState { region: RiemannRegion }

function pressureFunction(p: number, k: GasState, a: number, gamma: number): [number, number] {
  if (p > k.pressure) {
    const A = 2/((gamma + 1)*k.density), B = (gamma - 1)/(gamma + 1)*k.pressure
    const q = Math.sqrt(A/(p + B))
    return [(p - k.pressure)*q, q*(1 - (p - k.pressure)/(2*(B + p)))]
  }
  const ratio = p/k.pressure
  return [2*a/(gamma - 1)*(Math.pow(ratio, (gamma - 1)/(2*gamma)) - 1), Math.pow(ratio, -(gamma + 1)/(2*gamma))/(k.density*a)]
}

/** Exact solution of the ideal-gas Riemann problem for a left and a right constant state. */
export function solveRiemann(left: GasState, right: GasState, gamma: number): RiemannSolution {
  assertGasState(left, gamma)
  assertGasState(right, gamma)
  const aL = soundSpeed(left, gamma), aR = soundSpeed(right, gamma)
  const du = right.velocity - left.velocity
  const g1 = gamma - 1
  if (du >= 2*(aL + aR)/g1) {
    const tailL = left.velocity + 2*aL/g1, tailR = right.velocity - 2*aR/g1
    return {
      gamma, left, right, vacuum: true, pressure: 0, velocity: .5*(tailL + tailR), leftDensity: 0, rightDensity: 0,
      leftWave: {kind: 'rarefaction', head: left.velocity - aL, tail: tailL},
      rightWave: {kind: 'rarefaction', head: right.velocity + aR, tail: tailR}, iterations: 0
    }
  }
  const total = (p: number): [number, number] => {
    const l = pressureFunction(p, left, aL, gamma), r = pressureFunction(p, right, aR, gamma)
    return [l[0] + r[0] + du, l[1] + r[1]]
  }
  let lo = 0, hi = Math.max(left.pressure, right.pressure)
  for (let k = 0; k < 200 && total(hi)[0] < 0; k++) { lo = hi; hi *= 2 }
  const pvrs = .5*(left.pressure + right.pressure) - .125*du*(left.density + right.density)*(aL + aR)
  let p = pvrs > lo && pvrs < hi ? pvrs : .5*(lo + hi)
  let iterations = 0
  for (; iterations < 200; iterations++) {
    const [f, df] = total(p)
    if (f === 0) break
    if (f > 0) hi = p
    else lo = p
    let next = p - f/df
    if (!(next > lo && next < hi)) next = .5*(lo + hi)
    const done = Math.abs(next - p) <= 1e-15*next
    p = next
    if (done) break
  }
  const fl = pressureFunction(p, left, aL, gamma)[0], fr = pressureFunction(p, right, aR, gamma)[0]
  const u = .5*(left.velocity + right.velocity) + .5*(fr - fl)
  const g = g1/(gamma + 1)
  const side = (k: GasState, a: number, sign: 1 | -1): {density: number, wave: RiemannWave} => {
    const ratio = p/k.pressure
    if (p > k.pressure) {
      const speed = k.velocity + sign*a*Math.sqrt((gamma + 1)/(2*gamma)*ratio + g1/(2*gamma))
      return {density: k.density*(ratio + g)/(g*ratio + 1), wave: {kind: 'shock', head: speed, tail: speed}}
    }
    const aStar = a*Math.pow(ratio, g1/(2*gamma))
    return {
      density: k.density*Math.pow(ratio, 1/gamma),
      wave: {kind: 'rarefaction', head: k.velocity + sign*a, tail: u + sign*aStar}
    }
  }
  const l = side(left, aL, -1), r = side(right, aR, 1)
  return {
    gamma, left, right, vacuum: false, pressure: p, velocity: u, leftDensity: l.density, rightDensity: r.density,
    leftWave: l.wave, rightWave: r.wave, iterations: iterations + 1
  }
}

/** Sample the self-similar exact solution at ξ = (x − x0)/t, m/s. */
export function sampleRiemann(solution: RiemannSolution, xi: number): RiemannSample {
  const {gamma, left, right} = solution
  const g1 = gamma - 1, g2 = 2/(gamma + 1)
  const aL = soundSpeed(left, gamma), aR = soundSpeed(right, gamma)
  const fanLeft = (): RiemannSample => {
    const a = g2*(aL + g1/2*(left.velocity - xi))
    return {
      density: left.density*Math.pow(a/aL, 2/g1), velocity: g2*(aL + g1/2*left.velocity + xi),
      pressure: left.pressure*Math.pow(a/aL, 2*gamma/g1), region: 'left-fan'
    }
  }
  const fanRight = (): RiemannSample => {
    const a = g2*(aR - g1/2*(right.velocity - xi))
    return {
      density: right.density*Math.pow(a/aR, 2/g1), velocity: g2*(-aR + g1/2*right.velocity + xi),
      pressure: right.pressure*Math.pow(a/aR, 2*gamma/g1), region: 'right-fan'
    }
  }
  const lw = solution.leftWave, rw = solution.rightWave
  if (solution.vacuum) {
    if (xi <= lw.head) return {...left, region: 'left'}
    if (xi <= lw.tail) return fanLeft()
    if (xi < rw.tail) return {density: 0, velocity: solution.velocity, pressure: 0, region: 'vacuum'}
    if (xi < rw.head) return fanRight()
    return {...right, region: 'right'}
  }
  if (xi < solution.velocity) {
    if (lw.kind === 'shock') {
      return xi <= lw.head ? {...left, region: 'left'}
        : {density: solution.leftDensity, velocity: solution.velocity, pressure: solution.pressure, region: 'left-star'}
    }
    if (xi <= lw.head) return {...left, region: 'left'}
    if (xi >= lw.tail) return {density: solution.leftDensity, velocity: solution.velocity, pressure: solution.pressure, region: 'left-star'}
    return fanLeft()
  }
  if (rw.kind === 'shock') {
    return xi >= rw.head ? {...right, region: 'right'}
      : {density: solution.rightDensity, velocity: solution.velocity, pressure: solution.pressure, region: 'right-star'}
  }
  if (xi >= rw.head) return {...right, region: 'right'}
  if (xi <= rw.tail) return {density: solution.rightDensity, velocity: solution.velocity, pressure: solution.pressure, region: 'right-star'}
  return fanRight()
}

export interface ExactProfile { density: Float64Array; velocity: Float64Array; pressure: Float64Array }

/** Exact primitive profile at positions `x` (m) and time `t` (s) for a discontinuity initially at `x0` (m).
 * At t ≤ 0 it is the initial step: the left state for x < x0 and the right state otherwise. */
export function exactProfile(solution: RiemannSolution, x: ArrayLike<number>, x0: number, t: number): ExactProfile {
  const n = x.length
  const out: ExactProfile = {density: new Float64Array(n), velocity: new Float64Array(n), pressure: new Float64Array(n)}
  for (let i = 0; i < n; i++) {
    const s = t > 0 ? sampleRiemann(solution, (x[i] - x0)/t) : x[i] < x0 ? solution.left : solution.right
    out.density[i] = s.density
    out.velocity[i] = s.velocity
    out.pressure[i] = s.pressure
  }
  return out
}

export interface WavePositions {
  leftKind: 'shock' | 'rarefaction'
  rightKind: 'shock' | 'rarefaction'
  /** Leading and trailing edge of the left wave, m. Equal for a shock. */
  leftHead: number
  leftTail: number
  /** Contact position, m. In a vacuum, the middle of the vacuum region. */
  contact: number
  rightTail: number
  rightHead: number
  vacuum: boolean
}

/** Positions at time `t` of the wave edges and the contact for a discontinuity initially at `x0`, in metres. */
export function wavePositions(solution: RiemannSolution, x0: number, t: number): WavePositions {
  const at = (speed: number) => x0 + speed*t
  return {
    leftKind: solution.leftWave.kind, rightKind: solution.rightWave.kind,
    leftHead: at(solution.leftWave.head), leftTail: at(solution.leftWave.tail), contact: at(solution.velocity),
    rightTail: at(solution.rightWave.tail), rightHead: at(solution.rightWave.head), vacuum: solution.vacuum
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Numerical flux

/** Numerical flux across an interface between a left and a right primitive state. */
export function numericalFlux(scheme: NumericalFluxScheme, left: GasState, right: GasState, gamma: number): Flux {
  const aL = soundSpeed(left, gamma), aR = soundSpeed(right, gamma)
  const fL = eulerFlux(left, gamma), fR = eulerFlux(right, gamma)
  if (scheme === 'godunov') return eulerFlux(sampleRiemann(solveRiemann(left, right, gamma), 0), gamma)
  const uL = toConserved(left, gamma), uR = toConserved(right, gamma)
  if (scheme === 'rusanov') {
    const s = Math.max(Math.abs(left.velocity) + aL, Math.abs(right.velocity) + aR)
    return {
      mass: .5*(fL.mass + fR.mass) - .5*s*(uR.density - uL.density),
      momentum: .5*(fL.momentum + fR.momentum) - .5*s*(uR.momentum - uL.momentum),
      energy: .5*(fL.energy + fR.energy) - .5*s*(uR.energy - uL.energy)
    }
  }
  const sL = Math.min(left.velocity - aL, right.velocity - aR), sR = Math.max(left.velocity + aL, right.velocity + aR)
  if (sL >= 0) return fL
  if (sR <= 0) return fR
  if (scheme === 'hll') {
    const w = 1/(sR - sL)
    return {
      mass: (sR*fL.mass - sL*fR.mass + sL*sR*(uR.density - uL.density))*w,
      momentum: (sR*fL.momentum - sL*fR.momentum + sL*sR*(uR.momentum - uL.momentum))*w,
      energy: (sR*fL.energy - sL*fR.energy + sL*sR*(uR.energy - uL.energy))*w
    }
  }
  const dL = left.density*(sL - left.velocity), dR = right.density*(sR - right.velocity)
  const sM = (right.pressure - left.pressure + left.velocity*dL - right.velocity*dR)/(dL - dR)
  const star = (k: GasState, u: ConservedState, f: Flux, s: number): Flux => {
    const c = k.density*(s - k.velocity)/(s - sM)
    const e = c*(u.energy/k.density + (sM - k.velocity)*(sM + k.pressure/(k.density*(s - k.velocity))))
    return {
      mass: f.mass + s*(c - u.density), momentum: f.momentum + s*(c*sM - u.momentum), energy: f.energy + s*(e - u.energy)
    }
  }
  return sM >= 0 ? star(left, uL, fL, sL) : star(right, uR, fR, sR)
}

// ---------------------------------------------------------------------------------------------------------------
// Finite-volume state

/** Uniform finite-volume tube of `cells` cells starting at `xMin`. Fields hold cell averages. */
export interface ShockTubeState {
  gamma: number
  xMin: number
  dx: number
  time: number
  density: Float64Array
  momentum: Float64Array
  energy: Float64Array
}

export interface ShockTubeFields {
  density: Float64Array
  velocity: Float64Array
  pressure: Float64Array
  momentum: Float64Array
  energy: Float64Array
}

export type ShockTubeField = keyof ShockTubeFields

export interface ShockTubeConfig {
  gamma: number
  left: GasState
  right: GasState
  /** Tube length, m. */
  length: number
  cells: number
  /** Position of the initial discontinuity, m, measured from `xMin`. */
  discontinuity: number
  /** Position of the left end, m. Default 0. */
  xMin?: number
}

function checkGrid(cells: number, length: number): void {
  if (!Number.isInteger(cells) || cells < 4) throw new RangeError(`cells must be an integer ≥ 4, got ${cells}`)
  if (!Number.isFinite(length) || length <= 0) throw new RangeError(`length must be finite and > 0, got ${length}`)
}

/** Build the cell-averaged initial state of a two-state tube. A cell cut by the discontinuity holds the exact
 * volume-weighted mean of the two conserved states. */
export function createShockTube(config: ShockTubeConfig): ShockTubeState {
  const {gamma, left, right, length, cells, discontinuity} = config
  checkGrid(cells, length)
  assertGasState(left, gamma)
  assertGasState(right, gamma)
  const xMin = config.xMin ?? 0
  const dx = length/cells
  const uL = toConserved(left, gamma), uR = toConserved(right, gamma)
  const state: ShockTubeState = {
    gamma, xMin, dx, time: 0,
    density: new Float64Array(cells), momentum: new Float64Array(cells), energy: new Float64Array(cells)
  }
  for (let i = 0; i < cells; i++) {
    const w = Math.min(1, Math.max(0, (xMin + discontinuity - (xMin + i*dx))/dx))
    state.density[i] = w*uL.density + (1 - w)*uR.density
    state.momentum[i] = w*uL.momentum + (1 - w)*uR.momentum
    state.energy[i] = w*uL.energy + (1 - w)*uR.energy
  }
  return state
}

/** Build a tube from a point function sampled at cell centres, for smooth tests such as an advected density wave. */
export function createShockTubeFromFunction(gamma: number, xMin: number, length: number, cells: number,
  at: (x: number) => GasState): ShockTubeState {
  checkGrid(cells, length)
  const dx = length/cells
  const state: ShockTubeState = {
    gamma, xMin, dx, time: 0,
    density: new Float64Array(cells), momentum: new Float64Array(cells), energy: new Float64Array(cells)
  }
  for (let i = 0; i < cells; i++) {
    const s = at(xMin + (i + .5)*dx)
    assertGasState(s, gamma)
    const c = toConserved(s, gamma)
    state.density[i] = c.density
    state.momentum[i] = c.momentum
    state.energy[i] = c.energy
  }
  return state
}

/** Cell-centre positions, m. */
export function cellCentres(state: ShockTubeState): Float64Array {
  const x = new Float64Array(state.density.length)
  for (let i = 0; i < x.length; i++) x[i] = state.xMin + (i + .5)*state.dx
  return x
}

/** Primitive and conserved fields of a state, as fresh arrays. */
export function stateFields(state: ShockTubeState): ShockTubeFields {
  const n = state.density.length
  const out: ShockTubeFields = {
    density: Float64Array.from(state.density), momentum: Float64Array.from(state.momentum),
    energy: Float64Array.from(state.energy), velocity: new Float64Array(n), pressure: new Float64Array(n)
  }
  for (let i = 0; i < n; i++) {
    const p = toPrimitive({density: state.density[i], momentum: state.momentum[i], energy: state.energy[i]}, state.gamma)
    out.velocity[i] = p.velocity
    out.pressure[i] = p.pressure
  }
  return out
}

/** Domain integrals: mass kg/m², momentum kg/(m·s), energy J/m². */
export function conservedTotals(state: ShockTubeState): Flux {
  let mass = 0, momentum = 0, energy = 0
  for (let i = 0; i < state.density.length; i++) {
    mass += state.density[i]
    momentum += state.momentum[i]
    energy += state.energy[i]
  }
  return {mass: mass*state.dx, momentum: momentum*state.dx, energy: energy*state.dx}
}

function isPhysical(state: ShockTubeState): boolean {
  for (let i = 0; i < state.density.length; i++) {
    const rho = state.density[i]
    const p = (state.gamma - 1)*(state.energy[i] - .5*state.momentum[i]*state.momentum[i]/rho)
    if (!(rho > 0) || !(p > 0) || !Number.isFinite(state.momentum[i])) return false
  }
  return true
}

// ---------------------------------------------------------------------------------------------------------------
// Boundaries, CFL and stepping

/** Number of ghost cells per side used by the second-order reconstruction. */
export const GHOST_CELLS = 2

export interface PaddedFields { density: Float64Array; momentum: Float64Array; energy: Float64Array }

/** Conserved fields extended by `ghosts` cells on each side. Transmissive copies the edge cell, reflective mirrors the
 * cells and flips the momentum (a rigid wall), periodic wraps around. The input is not modified. */
export function fillGhostCells(state: ShockTubeState, left: BoundaryKind, right: BoundaryKind, ghosts = GHOST_CELLS): PaddedFields {
  const n = state.density.length
  if (!Number.isInteger(ghosts) || ghosts < 1 || ghosts > n) throw new RangeError(`ghosts must be in 1..${n}, got ${ghosts}`)
  if ((left === 'periodic') !== (right === 'periodic')) throw new RangeError('periodic boundaries must be set on both ends')
  const pad: PaddedFields = {
    density: new Float64Array(n + 2*ghosts), momentum: new Float64Array(n + 2*ghosts), energy: new Float64Array(n + 2*ghosts)
  }
  for (let i = 0; i < n; i++) {
    pad.density[ghosts + i] = state.density[i]
    pad.momentum[ghosts + i] = state.momentum[i]
    pad.energy[ghosts + i] = state.energy[i]
  }
  const copy = (dst: number, src: number, flip: boolean) => {
    pad.density[dst] = pad.density[src]
    pad.energy[dst] = pad.energy[src]
    pad.momentum[dst] = flip ? -pad.momentum[src] : pad.momentum[src]
  }
  for (let k = 0; k < ghosts; k++) {
    const lg = ghosts - 1 - k, rg = ghosts + n + k
    if (left === 'periodic') {
      copy(lg, ghosts + n - 1 - k, false)
      copy(rg, ghosts + k, false)
    } else {
      copy(lg, left === 'reflective' ? ghosts + k : ghosts, left === 'reflective')
      copy(rg, right === 'reflective' ? ghosts + n - 1 - k : ghosts + n - 1, right === 'reflective')
    }
  }
  return pad
}

export interface CflStep {
  /** Time step, s. */
  dt: number
  /** Largest |u| + a over the cells, m/s. */
  maxSpeed: number
  limit: 'cfl' | 'remaining'
}

/** Largest signal speed |u| + a over the cells, m/s. */
export function maxSignalSpeed(state: ShockTubeState): number {
  let best = 0
  for (let i = 0; i < state.density.length; i++) {
    const s = toPrimitive({density: state.density[i], momentum: state.momentum[i], energy: state.energy[i]}, state.gamma)
    best = Math.max(best, Math.abs(s.velocity) + Math.sqrt(state.gamma*s.pressure/s.density))
  }
  return best
}

/** CFL-limited step dt = cfl·dx / max(|u| + a), shortened to `remaining` seconds if that is smaller. */
export function cflTimeStep(state: ShockTubeState, cfl = .5, remaining = Infinity): CflStep {
  if (!(cfl > 0 && cfl <= 1)) throw new RangeError(`cfl must be in (0, 1], got ${cfl}`)
  const maxSpeed = maxSignalSpeed(state)
  if (!(maxSpeed > 0) || !Number.isFinite(maxSpeed)) throw new RangeError('state has no finite positive signal speed')
  const dt = cfl*state.dx/maxSpeed
  return dt <= remaining ? {dt, maxSpeed, limit: 'cfl'} : {dt: remaining, maxSpeed, limit: 'remaining'}
}

export interface ShockTubeSchemeOptions {
  scheme?: NumericalFluxScheme
  /** 1: piecewise constant, forward Euler. 2: limited MUSCL, SSP-RK2. Default 2. */
  order?: 1 | 2
  limiter?: SlopeLimiter
  leftBoundary?: BoundaryKind
  rightBoundary?: BoundaryKind
}

function limitedSlope(a: number, b: number, limiter: SlopeLimiter): number {
  if (a*b <= 0) return 0
  return limiter === 'vanleer' ? 2*a*b/(a + b) : Math.abs(a) < Math.abs(b) ? a : b
}

function interfaceFluxes(state: ShockTubeState, scheme: NumericalFluxScheme, order: 1 | 2, limiter: SlopeLimiter,
  left: BoundaryKind, right: BoundaryKind): Flux[] {
  const n = state.density.length, g = state.gamma, ng = GHOST_CELLS
  const pad = fillGhostCells(state, left, right, ng)
  const m = n + 2*ng
  const rho = new Float64Array(m), u = new Float64Array(m), p = new Float64Array(m)
  for (let j = 0; j < m; j++) {
    const s = toPrimitive({density: pad.density[j], momentum: pad.momentum[j], energy: pad.energy[j]}, g)
    rho[j] = s.density
    u[j] = s.velocity
    p[j] = s.pressure
  }
  const slope = (w: Float64Array, j: number) => order === 2 ? limitedSlope(w[j] - w[j - 1], w[j + 1] - w[j], limiter) : 0
  const flux: Flux[] = new Array(n + 1)
  for (let i = 0; i <= n; i++) {
    const jl = i + ng - 1, jr = i + ng
    let a: GasState = {density: rho[jl], velocity: u[jl], pressure: p[jl]}
    let b: GasState = {density: rho[jr], velocity: u[jr], pressure: p[jr]}
    if (order === 2) {
      const a2: GasState = {
        density: rho[jl] + .5*slope(rho, jl), velocity: u[jl] + .5*slope(u, jl), pressure: p[jl] + .5*slope(p, jl)
      }
      const b2: GasState = {
        density: rho[jr] - .5*slope(rho, jr), velocity: u[jr] - .5*slope(u, jr), pressure: p[jr] - .5*slope(p, jr)
      }
      if (a2.density > 0 && a2.pressure > 0) a = a2
      if (b2.density > 0 && b2.pressure > 0) b = b2
    }
    flux[i] = numericalFlux(scheme, a, b, g)
  }
  return flux
}

function advance(state: ShockTubeState, flux: Flux[], dt: number): ShockTubeState {
  const n = state.density.length
  const out: ShockTubeState = {...state, density: new Float64Array(n), momentum: new Float64Array(n), energy: new Float64Array(n)}
  const k = dt/state.dx
  for (let i = 0; i < n; i++) {
    out.density[i] = state.density[i] - k*(flux[i + 1].mass - flux[i].mass)
    out.momentum[i] = state.momentum[i] - k*(flux[i + 1].momentum - flux[i].momentum)
    out.energy[i] = state.energy[i] - k*(flux[i + 1].energy - flux[i].energy)
  }
  return out
}

export interface BoundaryFlux {
  /** Time-integrated flux through the left end in +x over the step, per unit area. */
  left: Flux
  /** Same through the right end. Net inflow is `left − right`. */
  right: Flux
}

/** One conservative step of size `dt`. Returns a new state, the input is untouched, together with the time-integrated
 * boundary fluxes that exactly account for the change of the domain integrals. Throws a RangeError if the input or the
 * result is non-physical. */
export function stepShockTube(state: ShockTubeState, dt: number, options: ShockTubeSchemeOptions = {}):
  {state: ShockTubeState; boundaryFlux: BoundaryFlux} {
  if (!Number.isFinite(dt) || dt <= 0) throw new RangeError(`dt must be finite and > 0, got ${dt}`)
  checkGamma(state.gamma)
  if (!isPhysical(state)) throw new RangeError('input state is non-physical')
  const {scheme = 'hllc', order = 2, limiter = 'minmod', leftBoundary = 'transmissive', rightBoundary = 'transmissive'} = options
  const n = state.density.length
  const f0 = interfaceFluxes(state, scheme, order, limiter, leftBoundary, rightBoundary)
  let next = advance(state, f0, dt)
  let w = 1
  let f1: Flux[] | null = null
  if (!isPhysical(next)) throw new RangeError('non-physical state after step')
  if (order === 2) {
    f1 = interfaceFluxes(next, scheme, order, limiter, leftBoundary, rightBoundary)
    const stage = advance(next, f1, dt)
    for (let i = 0; i < n; i++) {
      stage.density[i] = .5*(state.density[i] + stage.density[i])
      stage.momentum[i] = .5*(state.momentum[i] + stage.momentum[i])
      stage.energy[i] = .5*(state.energy[i] + stage.energy[i])
    }
    next = stage
    w = .5
    if (!isPhysical(next)) throw new RangeError('non-physical state after step')
  }
  const through = (index: number): Flux => {
    const a = f0[index], b = f1 ? f1[index] : a
    return {
      mass: dt*(w*a.mass + (f1 ? w*b.mass : 0)), momentum: dt*(w*a.momentum + (f1 ? w*b.momentum : 0)),
      energy: dt*(w*a.energy + (f1 ? w*b.energy : 0))
    }
  }
  next.time = state.time + dt
  return {state: next, boundaryFlux: {left: through(0), right: through(n)}}
}

export interface ShockTubeRunOptions extends ShockTubeSchemeOptions {
  /** Absolute end time, s. */
  endTime: number
  cfl?: number
  /** Step budget. Default 200000. */
  maxSteps?: number
}

export interface ShockTubeRun {
  state: ShockTubeState
  steps: number
  ok: boolean
  /** Why the run stopped early. */
  reason?: string
  initialTotals: Flux
  finalTotals: Flux
  /** Time-integrated net boundary inflow. */
  netInflow: Flux
  /** (final − initial) − net inflow. Zero up to rounding for a conservative scheme. */
  conservationError: Flux
}

/** Advance a tube to `endTime` with CFL-limited steps. The initial state is not modified. A non-physical state or an
 * exhausted step budget stops the run with `ok: false` and the last valid state. */
export function runShockTube(initial: ShockTubeState, options: ShockTubeRunOptions): ShockTubeRun {
  const {endTime, cfl = .5, maxSteps = 200000} = options
  if (!Number.isFinite(endTime) || endTime < initial.time) throw new RangeError(`endTime must be ≥ the start time, got ${endTime}`)
  if (!(cfl > 0 && cfl <= 1)) throw new RangeError(`cfl must be in (0, 1], got ${cfl}`)
  let state: ShockTubeState = {
    ...initial, density: Float64Array.from(initial.density), momentum: Float64Array.from(initial.momentum),
    energy: Float64Array.from(initial.energy)
  }
  const initialTotals = conservedTotals(state)
  const inflow: Flux = {mass: 0, momentum: 0, energy: 0}
  let steps = 0, reason: string | undefined
  while (state.time < endTime) {
    if (steps >= maxSteps) { reason = 'step budget exhausted'; break }
    try {
      const remaining = endTime - state.time
      const {dt, limit} = cflTimeStep(state, cfl, remaining)
      const r = stepShockTube(state, dt, options)
      inflow.mass += r.boundaryFlux.left.mass - r.boundaryFlux.right.mass
      inflow.momentum += r.boundaryFlux.left.momentum - r.boundaryFlux.right.momentum
      inflow.energy += r.boundaryFlux.left.energy - r.boundaryFlux.right.energy
      state = r.state
      if (limit === 'remaining') state.time = endTime
      steps++
    } catch (error) {
      reason = error instanceof Error ? error.message : String(error)
      break
    }
  }
  const finalTotals = conservedTotals(state)
  return {
    state, steps, ok: reason === undefined, reason, initialTotals, finalTotals, netInflow: inflow,
    conservationError: {
      mass: finalTotals.mass - initialTotals.mass - inflow.mass,
      momentum: finalTotals.momentum - initialTotals.momentum - inflow.momentum,
      energy: finalTotals.energy - initialTotals.energy - inflow.energy
    }
  }
}

/** Position of the steepest interface jump of `field` between `from` and `to` (m), as the interface coordinate. */
export function locateSteepestGradient(state: ShockTubeState, field: ShockTubeField, from: number, to: number): number {
  const f = stateFields(state)[field]
  let best = -1, at = NaN
  for (let i = 1; i < f.length; i++) {
    const x = state.xMin + i*state.dx
    if (x < from || x > to) continue
    const jump = Math.abs(f[i] - f[i - 1])
    if (jump > best) { best = jump; at = x }
  }
  return at
}

// ---------------------------------------------------------------------------------------------------------------
// Benchmarks

/** Scale of a dimensionless problem: density kg/m³, pressure Pa, length m. Velocity scale is √(pressure/density) and
 * time scale length/velocity. */
export interface ShockTubeScale { density: number; pressure: number; length: number }

/** Reference scale: sea-level air density 1.2 kg/m³, 101325 Pa, a 1 m tube. */
export const SI_REFERENCE_SCALE: Readonly<ShockTubeScale> = Object.freeze({density: 1.2, pressure: 101325, length: 1})

export type ShockTubeBenchmarkId = 'sod' | 'lax' | 'two-rarefaction' | 'blast-left' | 'blast-right' | 'shock-collision'
  | 'stationary-contact' | 'vacuum-generation' | 'stationary-shock' | 'wall-reflection'

export interface ShockTubeBenchmark {
  id: ShockTubeBenchmarkId
  title: string
  gamma: number
  left: GasState
  right: GasState
  /** Tube length, m, starting at x = 0. */
  length: number
  /** Initial discontinuity position, m. */
  discontinuity: number
  /** End time, s. */
  endTime: number
  leftBoundary: BoundaryKind
  rightBoundary: BoundaryKind
  /** Expected wave pattern, from left to right. */
  pattern: string
}

/** Rankine–Hugoniot state behind a shock of lab-frame speed `speed` (m/s) running into `pre`. The shock must be
 * supersonic relative to the gas ahead of it. */
export function shockJump(pre: GasState, speed: number, gamma: number): GasState {
  assertGasState(pre, gamma)
  const relative = pre.velocity - speed
  const mach = Math.abs(relative)/soundSpeed(pre, gamma)
  if (!(mach > 1)) throw new RangeError(`shock must be supersonic relative to the gas ahead, got Mach ${mach}`)
  const density = pre.density*(gamma + 1)*mach*mach/((gamma - 1)*mach*mach + 2)
  return {
    density, velocity: speed + relative*pre.density/density,
    pressure: pre.pressure*(1 + 2*gamma/(gamma + 1)*(mach*mach - 1))
  }
}

/** Rescale a benchmark by an exact Euler similarity transform. */
export function scaleBenchmark(benchmark: ShockTubeBenchmark, scale: ShockTubeScale): ShockTubeBenchmark {
  if (!(scale.density > 0 && scale.pressure > 0 && scale.length > 0)) throw new RangeError('scale entries must be > 0')
  const v = Math.sqrt(scale.pressure/scale.density), t = scale.length/v
  const state = (s: GasState): GasState => ({density: s.density*scale.density, velocity: s.velocity*v, pressure: s.pressure*scale.pressure})
  return {
    ...benchmark, left: state(benchmark.left), right: state(benchmark.right), length: benchmark.length*scale.length,
    discontinuity: benchmark.discontinuity*scale.length, endTime: benchmark.endTime*t
  }
}

type Normalised = Omit<ShockTubeBenchmark, 'leftBoundary' | 'rightBoundary'> & {
  leftBoundary?: BoundaryKind; rightBoundary?: BoundaryKind
}

const mach2Pre: GasState = {density: 1, velocity: 2*Math.sqrt(1.4), pressure: 1}

const normalised: Normalised[] = [
  {
    id: 'sod', title: 'Sod shock tube', gamma: 1.4, left: {density: 1, velocity: 0, pressure: 1},
    right: {density: .125, velocity: 0, pressure: .1}, length: 1, discontinuity: .5, endTime: .2,
    pattern: 'rarefaction, contact, shock'
  },
  {
    id: 'lax', title: 'Lax problem', gamma: 1.4, left: {density: .445, velocity: .698, pressure: 3.528},
    right: {density: .5, velocity: 0, pressure: .571}, length: 1, discontinuity: .5, endTime: .13,
    pattern: 'rarefaction, contact, shock, gas already moving at the start'
  },
  {
    id: 'two-rarefaction', title: 'Toro 123 problem, two receding rarefactions', gamma: 1.4,
    left: {density: 1, velocity: -2, pressure: .4}, right: {density: 1, velocity: 2, pressure: .4}, length: 1,
    discontinuity: .5, endTime: .15, pattern: 'rarefaction, contact, rarefaction, near vacuum'
  },
  {
    id: 'blast-left', title: 'Woodward–Colella left blast', gamma: 1.4, left: {density: 1, velocity: 0, pressure: 1000},
    right: {density: 1, velocity: 0, pressure: .01}, length: 1, discontinuity: .5, endTime: .012,
    pattern: 'rarefaction, contact, strong shock, pressure ratio 1e5'
  },
  {
    id: 'blast-right', title: 'Woodward–Colella right blast', gamma: 1.4, left: {density: 1, velocity: 0, pressure: .01},
    right: {density: 1, velocity: 0, pressure: 100}, length: 1, discontinuity: .5, endTime: .035,
    pattern: 'shock, contact, rarefaction, pressure ratio 1e4'
  },
  {
    id: 'shock-collision', title: 'Collision of two strong shocks', gamma: 1.4,
    left: {density: 5.99924, velocity: 19.5975, pressure: 460.894}, right: {density: 5.99242, velocity: -6.19633, pressure: 46.095},
    length: 1, discontinuity: .4, endTime: .035, pattern: 'shock, contact, shock, post-collision'
  },
  {
    id: 'stationary-contact', title: 'Stationary contact discontinuity', gamma: 1.4,
    left: {density: 1.4, velocity: 0, pressure: 1}, right: {density: 1, velocity: 0, pressure: 1}, length: 1,
    discontinuity: .5, endTime: .2, pattern: 'contact only, no pressure or velocity change'
  },
  {
    id: 'vacuum-generation', title: 'Vacuum generation by receding gas', gamma: 1.4,
    left: {density: 1, velocity: -4, pressure: .4}, right: {density: 1, velocity: 4, pressure: .4}, length: 1,
    discontinuity: .5, endTime: .08, pattern: 'rarefaction, vacuum, rarefaction'
  },
  {
    id: 'stationary-shock', title: 'Stationary Mach 2 shock', gamma: 1.4, left: mach2Pre,
    right: shockJump(mach2Pre, 0, 1.4), length: 1, discontinuity: .5, endTime: .15,
    pattern: 'one stationary shock, uniform flow on both sides'
  },
  {
    id: 'wall-reflection', title: 'Monatomic gas slug hitting a rigid wall', gamma: 5/3,
    left: {density: 1, velocity: 2, pressure: 1}, right: {density: 1, velocity: -2, pressure: 1}, length: 1,
    discontinuity: 0, endTime: .3, leftBoundary: 'reflective', pattern: 'reflected shock from a wall at x = 0'
  }
]

/** The ten benchmarks in SI units, scaled by `SI_REFERENCE_SCALE`. */
export const SHOCK_TUBE_BENCHMARKS: readonly ShockTubeBenchmark[] = Object.freeze(normalised.map(b => Object.freeze(scaleBenchmark(
  {...b, leftBoundary: b.leftBoundary ?? 'transmissive', rightBoundary: b.rightBoundary ?? 'transmissive'}, SI_REFERENCE_SCALE
))))

/** Look up a benchmark by id. Throws a RangeError for an unknown id. */
export function shockTubeBenchmark(id: ShockTubeBenchmarkId): ShockTubeBenchmark {
  const found = SHOCK_TUBE_BENCHMARKS.find(b => b.id === id)
  if (!found) throw new RangeError(`unknown shock-tube benchmark ${id}`)
  return found
}

/** Exact solution of a benchmark. */
export function benchmarkSolution(benchmark: ShockTubeBenchmark): RiemannSolution {
  return solveRiemann(benchmark.left, benchmark.right, benchmark.gamma)
}

/** Initial cell-averaged state of a benchmark. */
export function createBenchmarkTube(benchmark: ShockTubeBenchmark, cells: number): ShockTubeState {
  return createShockTube({
    gamma: benchmark.gamma, left: benchmark.left, right: benchmark.right, length: benchmark.length, cells,
    discontinuity: benchmark.discontinuity
  })
}

// ---------------------------------------------------------------------------------------------------------------
// Errors and convergence

export interface ExactCellGrid {
  cells: number
  length: number
  discontinuity: number
  time: number
  xMin?: number
  /** Midpoint samples per cell for the average. Default 32. */
  subsamples?: number
}

/** Exact solution averaged over every cell (conserved variables, then converted), the fair reference for a
 * finite-volume result. */
export function exactCellAverages(solution: RiemannSolution, grid: ExactCellGrid): ShockTubeFields {
  checkGrid(grid.cells, grid.length)
  const sub = grid.subsamples ?? 32
  if (!Number.isInteger(sub) || sub < 1) throw new RangeError(`subsamples must be an integer ≥ 1, got ${sub}`)
  const xMin = grid.xMin ?? 0, dx = grid.length/grid.cells, g = solution.gamma
  const out: ShockTubeFields = {
    density: new Float64Array(grid.cells), velocity: new Float64Array(grid.cells), pressure: new Float64Array(grid.cells),
    momentum: new Float64Array(grid.cells), energy: new Float64Array(grid.cells)
  }
  for (let i = 0; i < grid.cells; i++) {
    let rho = 0, mom = 0, ene = 0
    for (let k = 0; k < sub; k++) {
      const x = xMin + i*dx + (k + .5)*dx/sub
      const s = grid.time > 0 ? sampleRiemann(solution, (x - xMin - grid.discontinuity)/grid.time)
        : x - xMin < grid.discontinuity ? solution.left : solution.right
      const c = toConserved(s, g)
      rho += c.density
      mom += c.momentum
      ene += c.energy
    }
    out.density[i] = rho/sub
    out.momentum[i] = mom/sub
    out.energy[i] = ene/sub
    const p = toPrimitive({density: out.density[i], momentum: out.momentum[i], energy: out.energy[i]}, g)
    out.velocity[i] = p.velocity
    out.pressure[i] = p.pressure
  }
  return out
}

export interface ProfileError {
  /** Σ|e|·dx, in field units times metres. */
  l1: number
  l2: number
  linf: number
  /** L1 error over the L1 norm of the reference. */
  relativeL1: number
}

/** Error norms of a computed profile against a reference on the same uniform grid. */
export function profileErrors(computed: ArrayLike<number>, reference: ArrayLike<number>, dx: number): ProfileError {
  if (computed.length !== reference.length) throw new RangeError('profiles must have the same length')
  let l1 = 0, l2 = 0, linf = 0, norm = 0
  for (let i = 0; i < computed.length; i++) {
    const e = Math.abs(computed[i] - reference[i])
    l1 += e
    l2 += e*e
    linf = Math.max(linf, e)
    norm += Math.abs(reference[i])
  }
  return {l1: l1*dx, l2: Math.sqrt(l2*dx), linf, relativeL1: norm > 0 ? l1/norm : 0}
}

/** Least-squares slope of ln(error) against ln(dx): the observed order of accuracy. NaN if fewer than two positive pairs. */
export function fitOrder(dx: readonly number[], error: readonly number[]): number {
  const pts: [number, number][] = []
  for (let i = 0; i < dx.length; i++) if (dx[i] > 0 && error[i] > 0) pts.push([Math.log(dx[i]), Math.log(error[i])])
  if (pts.length < 2) return NaN
  const mx = pts.reduce((s, p) => s + p[0], 0)/pts.length, my = pts.reduce((s, p) => s + p[1], 0)/pts.length
  let num = 0, den = 0
  for (const [x, y] of pts) { num += (x - mx)*(y - my); den += (x - mx)*(x - mx) }
  return den > 0 ? num/den : NaN
}

export interface ConvergenceOptions extends ShockTubeSchemeOptions {
  benchmark: ShockTubeBenchmark
  cells: readonly number[]
  field?: ShockTubeField
  cfl?: number
  /** Step budget of each run, see `runShockTube`. */
  maxSteps?: number
  subsamples?: number
}

export interface ConvergenceRow {
  cells: number
  dx: number
  steps: number
  error: ProfileError
  /** Observed order against the previous (coarser) row, from the L1 error. Null for the first row. */
  order: number | null
}

export interface ConvergenceStudy {
  field: ShockTubeField
  rows: ConvergenceRow[]
  /** Least-squares order over all rows. */
  fittedOrder: number
  ok: boolean
  reason?: string
}

/** Run a benchmark on a sequence of resolutions and measure the error against the exact cell-averaged solution. The
 * boundaries of the benchmark are used unless overridden. Stops at the first run that fails. */
export function convergenceStudy(options: ConvergenceOptions): ConvergenceStudy {
  const {benchmark, cells, field = 'density', cfl, maxSteps, subsamples} = options
  const solution = benchmarkSolution(benchmark)
  const rows: ConvergenceRow[] = []
  let reason: string | undefined
  for (const n of cells) {
    const run = runShockTube(createBenchmarkTube(benchmark, n), {
      scheme: options.scheme, order: options.order, limiter: options.limiter, cfl, maxSteps, endTime: benchmark.endTime,
      leftBoundary: options.leftBoundary ?? benchmark.leftBoundary, rightBoundary: options.rightBoundary ?? benchmark.rightBoundary
    })
    if (!run.ok) { reason = `${n} cells: ${run.reason}`; break }
    const exact = exactCellAverages(solution, {
      cells: n, length: benchmark.length, discontinuity: benchmark.discontinuity, time: benchmark.endTime, subsamples
    })
    const error = profileErrors(stateFields(run.state)[field], exact[field], run.state.dx)
    const prev = rows[rows.length - 1]
    rows.push({
      cells: n, dx: run.state.dx, steps: run.steps, error,
      order: prev && prev.error.l1 > 0 && error.l1 > 0 ? Math.log(prev.error.l1/error.l1)/Math.log(prev.dx/run.state.dx) : null
    })
  }
  return {
    field, rows, fittedOrder: fitOrder(rows.map(r => r.dx), rows.map(r => r.error.l1)), ok: reason === undefined, reason
  }
}
