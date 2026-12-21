import {
  allocateSpacetimeFields, gridCoordX, gridCoordY, gridCoordZ, gridIndex, initMinkowski,
} from './spacetimeInitialData'
import {
  FIELD_AXX, FIELD_AXY, FIELD_AXZ, FIELD_AYY, FIELD_AYZ, FIELD_AZZ, FIELD_W, type SpacetimeGrid,
} from './spacetimeTypes'

export interface RadialMatterSource {
  /** Ehat = psi^8 E, where E is Eulerian energy density. */
  readonly energy: number
  /** Jhat = psi^10 J^r, where J^r is contravariant Eulerian momentum. */
  readonly momentum: number
}

export type RadialMatterProfile = (radius: number) => RadialMatterSource

export interface MatterConstraintOptions {
  readonly outerRadius: number
  readonly cells: number
  readonly profile: RadialMatterProfile
  readonly tolerance?: number
  readonly maxIterations?: number
}

export interface SampledMatterProfile {
  readonly outerRadius: number
  readonly spacing: number
  readonly energy: Float64Array
  readonly momentum: Float64Array
}

export interface RadialMatterCurvature {
  /** Radial eigenvalue of the flat conformal CTT curvature. */
  readonly radial: Float64Array
  /** r^3 times the radial eigenvalue at each face, including the origin. */
  readonly flux: Float64Array
}

export interface MatterConstraintSolution extends SampledMatterProfile {
  readonly curvature: RadialMatterCurvature
  readonly psi: Float64Array
  readonly iterations: number
}

/** Sample freely specified conformal matter on a cell-centered radial grid. */
export function sampleRadialMatterProfile(options: MatterConstraintOptions): SampledMatterProfile {
  const {outerRadius, cells, profile} = options
  if (!Number.isInteger(cells) || cells < 4 || !(outerRadius > 0) || !Number.isFinite(outerRadius ** 4)) {
    throw new RangeError('Matter constraint grid requires at least four cells and a finite positive outer radius')
  }
  const spacing = outerRadius / cells
  if (!(spacing ** 4 > 0)) throw new RangeError('Matter constraint grid spacing is too small')
  const energy = new Float64Array(cells)
  const momentum = new Float64Array(cells)
  for (let i = 0; i < cells; i++) {
    const source = profile((i + 0.5) * spacing)
    if (!Number.isFinite(source.energy) || source.energy < 0 || !Number.isFinite(source.momentum)) {
      throw new RangeError(`Invalid conformal matter in cell ${i}`)
    }
    energy[i] = source.energy
    momentum[i] = source.momentum
  }
  return {outerRadius, spacing, energy, momentum}
}

/** Scale Eulerian energy and contravariant momentum into CTT source variables. */
export function weightRadialMatter(physical: RadialMatterSource, psi: number): RadialMatterSource {
  requirePositivePsi(psi)
  return {energy: physical.energy * psi ** 8, momentum: physical.momentum * psi ** 10}
}

export function reconstructRadialMatter(weighted: RadialMatterSource, psi: number): RadialMatterSource {
  requirePositivePsi(psi)
  return {energy: weighted.energy / psi ** 8, momentum: weighted.momentum / psi ** 10}
}

function requirePositivePsi(psi: number): void {
  if (!(psi > 0) || !Number.isFinite(psi)) throw new RangeError('Expected a finite positive conformal factor')
}

/** Integrate (r^3 a)' = 8 pi r^3 Jhat with regular central flux. */
export function solveRadialMatterMomentum(profile: SampledMatterProfile): RadialMatterCurvature {
  const {spacing: h, momentum} = profile
  const radial = new Float64Array(momentum.length)
  const flux = new Float64Array(momentum.length + 1)
  for (let i = 0; i < momentum.length; i++) {
    const left4 = (i * h) ** 4
    const center = (i + 0.5) * h
    const source = 2 * Math.PI * momentum[i]!
    radial[i] = (flux[i]! + source * (center ** 4 - left4)) / center ** 3
    flux[i + 1] = flux[i]! + source * (((i + 1) * h) ** 4 - left4)
    if (!Number.isFinite(radial[i]) || !Number.isFinite(flux[i + 1])) {
      throw new RangeError(`Momentum integration overflow in cell ${i}`)
    }
  }
  return {radial, flux}
}

interface MatterStencil {
  readonly left: Float64Array
  readonly right: Float64Array
  readonly diagonal: Float64Array
  readonly energy: Float64Array
  readonly curvature: Float64Array
}

function shellMeasure(i: number, h: number): number {
  return h ** 3 * (i * (i + 1) + 1 / 3)
}

function makeStencil(profile: SampledMatterProfile, curvature: RadialMatterCurvature): MatterStencil {
  const {spacing: h, energy} = profile
  const left = new Float64Array(energy.length)
  const right = new Float64Array(energy.length)
  const diagonal = new Float64Array(energy.length)
  for (let i = 0; i < energy.length; i++) {
    const measure = shellMeasure(i, h)
    left[i] = (i * h) ** 2 / (h * measure)
    right[i] = i + 1 < energy.length ? ((i + 1) * h) ** 2 / (h * measure) : 0
    const boundary = i + 1 === energy.length ? (i + 0.5) * h / measure : 0
    diagonal[i] = left[i]! + right[i]! + boundary
  }
  return {
    left, right, diagonal,
    energy: energy.map(value => 2 * Math.PI * value),
    curvature: curvature.radial.map(value => 3 / 16 * value ** 2),
  }
}

function hamiltonian(stencil: MatterStencil, u: Float64Array, i: number): number {
  const psi = 1 + u[i]!
  return stencil.left[i]! * (u[i - 1] ?? 0) + stencil.right[i]! * (u[i + 1] ?? 0)
    - stencil.diagonal[i]! * u[i]! + stencil.energy[i]! / psi ** 3 + stencil.curvature[i]! / psi ** 7
}

/** Solve the spherical maximal-slicing Lichnerowicz equation by damped Newton iteration. */
export function solveRadialMatterConstraints(options: MatterConstraintOptions): MatterConstraintSolution {
  const {tolerance = 1e-10, maxIterations = 40} = options
  if (!(tolerance > 0) || !Number.isFinite(tolerance) || !Number.isSafeInteger(maxIterations) || maxIterations < 1) {
    throw new RangeError('Invalid matter constraint iteration limits')
  }
  const profile = sampleRadialMatterProfile(options)
  const curvature = solveRadialMatterMomentum(profile)
  const stencil = makeStencil(profile, curvature)
  const {cells} = options
  let u: Float64Array = new Float64Array(cells)
  const residual = new Float64Array(cells)
  const upper = new Float64Array(cells)
  const correction = new Float64Array(cells)
  const norm = (candidate: Float64Array): number => {
    let max = 0
    for (let i = 0; i < cells; i++) {
      residual[i] = hamiltonian(stencil, candidate, i)
      max = Math.max(max, Math.abs(residual[i]!))
    }
    return max
  }
  let error = norm(u)
  for (let iterations = 0; iterations <= maxIterations; iterations++) {
    if (error <= tolerance) return {...profile, curvature, psi: u.map(value => 1 + value), iterations}
    if (!Number.isFinite(error) || iterations === maxIterations) break
    for (let i = 0; i < cells; i++) {
      const psi = 1 + u[i]!
      const pivot = stencil.diagonal[i]! + 3 * stencil.energy[i]! / psi ** 4
        + 7 * stencil.curvature[i]! / psi ** 8 + stencil.left[i]! * (upper[i - 1] ?? 0)
      upper[i] = -stencil.right[i]! / pivot
      correction[i] = (residual[i]! + stencil.left[i]! * (correction[i - 1] ?? 0)) / pivot
    }
    for (let i = cells - 2; i >= 0; i--) correction[i] = correction[i]! - upper[i]! * correction[i + 1]!

    let accepted = false
    for (let step = 1; step >= 2 ** -20; step /= 2) {
      const candidate = u.map((value, i) => value + step * correction[i]!)
      if (!candidate.every(value => value > -1)) continue
      const nextError = norm(candidate)
      if (nextError < error) {
        u = candidate
        error = nextError
        accepted = true
        break
      }
    }
    if (!accepted) break
  }
  throw new Error(`Radial matter Hamiltonian solve did not converge (maximum residual ${error})`)
}

/** Return cellwise conformal residuals of the finite-volume constraint equations. */
export function radialMatterConstraintResiduals(solution: MatterConstraintSolution) {
  const stencil = makeStencil(solution, solution.curvature)
  const u = solution.psi.map(value => value - 1)
  const {spacing: h, momentum, curvature} = solution
  return {
    hamiltonian: u.map((_, i) => hamiltonian(stencil, u, i)),
    momentum: momentum.map((value, i) => {
      const measure = (((i + 1) * h) ** 4 - (i * h) ** 4) / 4
      return (curvature.flux[i + 1]! - curvature.flux[i]!) / measure - 8 * Math.PI * value
    }),
  }
}

/** Recover the outer-face psi and outward derivative from monopole matching. */
export function radialMatterOuterBoundary(solution: MatterConstraintSolution) {
  const {psi, outerRadius, spacing} = solution
  const monopole = (outerRadius - spacing / 2) * (psi[psi.length - 1]! - 1)
  return {psi: 1 + monopole / outerRadius, derivative: -monopole / outerRadius ** 2, monopole}
}

/** Compare the outer-face ADM mass estimate with the integrated Hamiltonian source. */
export function radialMatterAdmDiagnostics(solution: MatterConstraintSolution) {
  const surfaceMass = 2 * radialMatterOuterBoundary(solution).monopole
  let volumeMass = 0
  for (let i = 0; i < solution.psi.length; i++) {
    const psi = solution.psi[i]!
    const source = 2 * Math.PI * solution.energy[i]! / psi ** 3
      + 3 / 16 * solution.curvature.radial[i]! ** 2 / psi ** 7
    volumeMass += 2 * shellMeasure(i, solution.spacing) * source
  }
  return {surfaceMass, volumeMass, massMismatch: surfaceMass - volumeMass, linearMomentum: [0, 0, 0] as const}
}

function interpolateRadial(values: Float64Array, cell: number, originValue?: number): number {
  if (cell < 0) {
    const radius = cell + 0.5
    if (originValue !== undefined) return originValue + (values[0]! - originValue) * (2 * radius) ** 2
    return values[0]! + (values[1]! - values[0]!) * (radius ** 2 - 0.25) / 2
  }
  const i = Math.min(Math.floor(cell), values.length - 2)
  return values[i]! + (values[i + 1]! - values[i]!) * (cell - i)
}

/** Map the solution to the existing cell-centered Cartesian BSSN-W field layout. */
export function mapRadialMatterToBssn(solution: MatterConstraintSolution, grid: SpacetimeGrid): Float64Array[] {
  const fields = allocateSpacetimeFields(grid.nx * grid.ny * grid.nz)
  initMinkowski(grid, fields)
  const boundary = radialMatterOuterBoundary(solution)
  const last = solution.psi.length - 1
  const lastRadius = solution.outerRadius - solution.spacing / 2
  const lastFlux = solution.curvature.radial[last]! * lastRadius ** 3
  const outerFlux = solution.curvature.flux[last + 1]!
  for (let k = 0; k < grid.nz; k++) {
    const z = gridCoordZ(grid, k)
    for (let j = 0; j < grid.ny; j++) {
      const y = gridCoordY(grid, j)
      for (let i = 0; i < grid.nx; i++) {
        const x = gridCoordX(grid, i)
        const r = Math.hypot(x, y, z)
        const index = gridIndex(grid, i, j, k)
        const cell = r / solution.spacing - 0.5
        const psi = r >= lastRadius ? 1 + boundary.monopole / r : interpolateRadial(solution.psi, cell)
        fields[FIELD_W]![index] = psi ** -2
        if (r === 0) continue
        const nx = x / r, ny = y / r, nz = z / r
        const a = r >= lastRadius
          ? (lastFlux + (outerFlux - lastFlux) * Math.min(1, 2 * (r - lastRadius) / solution.spacing)) / r ** 3
          : interpolateRadial(solution.curvature.radial, cell, 0)
        const scale = 1.5 * a * psi ** -6
        fields[FIELD_AXX]![index] = scale * (nx * nx - 1 / 3)
        fields[FIELD_AXY]![index] = scale * nx * ny
        fields[FIELD_AXZ]![index] = scale * nx * nz
        fields[FIELD_AYY]![index] = scale * (ny * ny - 1 / 3)
        fields[FIELD_AYZ]![index] = scale * ny * nz
        fields[FIELD_AZZ]![index] = scale * (nz * nz - 1 / 3)
      }
    }
  }
  return fields
}

/** Feed constraint data directly to createSpacetimeEvolution. The caller
 * supplies spatial stress and subsequent matter dynamics independently. */
export function radialMatterInitialData(solution:MatterConstraintSolution) {
  return {
    kind:'mapped' as const,
    admMass:radialMatterAdmDiagnostics(solution).surfaceMass,
    sample:(grid:SpacetimeGrid)=>mapRadialMatterToBssn(solution,grid),
  }
}

/** Measure self-convergence at common radii on three nested resolutions. */
export function studyRadialMatterConvergence(options: MatterConstraintOptions) {
  const coarse = solveRadialMatterConstraints(options)
  const medium = solveRadialMatterConstraints({...options, cells: 2 * options.cells})
  const fine = solveRadialMatterConstraints({...options, cells: 4 * options.cells})
  let coarseDifference = 0
  let fineDifference = 0
  for (let i = 0; i < coarse.psi.length; i++) {
    const mediumValue = quadraticMidpoint(medium.psi, 2 * i)
    const fineValue = quadraticMidpoint(fine.psi, 4 * i + 1)
    coarseDifference = Math.max(coarseDifference, Math.abs(coarse.psi[i]! - mediumValue))
    fineDifference = Math.max(fineDifference, Math.abs(mediumValue - fineValue))
  }
  const observedOrder = coarseDifference > 0 && fineDifference > 0
    ? Math.log2(coarseDifference / fineDifference) : undefined
  return {coarseDifference, fineDifference, observedOrder}
}

function quadraticMidpoint(values: Float64Array, left: number): number {
  if (left + 2 < values.length) return (3 * values[left]! + 6 * values[left + 1]! - values[left + 2]!) / 8
  return (-values[left - 1]! + 6 * values[left]! + 3 * values[left + 1]!) / 8
}
