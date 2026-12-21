import {
  FIELD_ALPHA, FIELD_AXX, FIELD_GXX, FIELD_GYY, FIELD_GZZ, FIELD_W,
  SpacetimeError, type SpacetimeGrid, type SpacetimePuncture, type SpacetimePunctureSummary,
} from './spacetimeTypes'

type Vector = readonly [number, number, number]
export interface BowenYorkPuncture extends SpacetimePuncture {
  readonly momentum?: Vector
  readonly spin?: Vector
}

export interface BowenYorkInitialDataSpec {
  readonly kind: 'bowen-york'
  readonly punctures: readonly BowenYorkPuncture[]
  readonly lapse?: 'pre-collapsed' | 'unit'
  /** Absolute infinity norm of the regular Hamiltonian equation. Default 1e-9. */
  readonly tolerance?: number
  /** Maximum relaxation sweeps. Default 5000. */
  readonly maxIterations?: number
}

export interface BowenYorkDiagnostic {
  readonly iterations: number
  readonly residualL2: number
  readonly residualLinf: number
  readonly tolerance: number
  readonly admMassMethod: 'finite-domain-source-integral'
}

const zero: Vector = [0, 0, 0]
const tensorIndices = [[0, 0], [0, 1], [0, 2], [1, 1], [1, 2], [2, 2]] as const

/** Returns 1/psi_BL and writes the flat conformal momentum tensor in symmetric field order. */
function samplePunctures(punctures: readonly BowenYorkPuncture[], x: number, y: number, z: number, tensor: Float64Array): number {
  tensor.fill(0)
  let psi = 1
  for (const {mass, position, momentum = zero, spin = zero} of punctures) {
    const dx = x - position[0], dy = y - position[1], dz = z - position[2]
    const r = Math.hypot(dx, dy, dz)
    if (r === 0) {
      tensor.fill(0)
      return 0
    }
    psi += 0.5 * mass / r
    const nx = dx / r, ny = dy / r, nz = dz / r
    const n = [nx, ny, nz]
    const radialMomentum = momentum[0] * nx + momentum[1] * ny + momentum[2] * nz
    const cross = [spin[1] * nz - spin[2] * ny, spin[2] * nx - spin[0] * nz, spin[0] * ny - spin[1] * nx]
    const boost = 1.5 / r ** 2
    const rotation = 3 / r ** 3
    for (const [f, [i, j]] of tensorIndices.entries()) {
      const ni = n[i]!, nj = n[j]!
      tensor[f] = tensor[f]! + boost * (momentum[i]! * nj + momentum[j]! * ni - (Number(i === j) - ni * nj) * radialMomentum)
        + rotation * (cross[i]! * nj + cross[j]! * ni)
    }
  }
  return 1 / psi
}

/** Solve the regular puncture Hamiltonian equation before writing the BSSN-W fields. */
export function initBowenYork(grid: SpacetimeGrid, fields: Float64Array[], spec: BowenYorkInitialDataSpec): {
  summary: {
    kind: 'bowen-york'
    admMass: number
    punctures: readonly SpacetimePunctureSummary[]
    separation?: number
  }
  diagnostic: BowenYorkDiagnostic
} {
  const {nx, ny, nz, dx, dy, dz, totalPoints, center, xMin, yMin, zMin} = grid
  const {punctures, tolerance = 1e-9, maxIterations = 5000, lapse = 'pre-collapsed'} = spec
  if (!punctures.length || !Number.isFinite(tolerance) || tolerance <= 0 || !Number.isSafeInteger(maxIterations) || maxIterations < 1) {
    throw new SpacetimeError('invalid-input', 'Bowen-York requires punctures, a positive finite tolerance, and a positive iteration budget')
  }
  for (const [index, {mass, position, momentum = zero, spin = zero}] of punctures.entries()) {
    if (!(mass > 0) || !Number.isFinite(mass) || ![position, momentum, spin].every(v => v.length === 3 && v.every(Number.isFinite))
      || position[0] <= xMin || position[0] >= grid.xMax || position[1] <= yMin || position[1] >= grid.yMax || position[2] <= zMin || position[2] >= grid.zMax
      || punctures.slice(0, index).some(other => other.position.every((v, axis) => v === position[axis]))) {
      throw new SpacetimeError('invalid-input', 'Bowen-York requires finite vectors, positive masses, and distinct interior punctures', {index})
    }
  }

  const correction = new Float64Array(totalPoints)
  const inverseBase = new Float64Array(totalPoints)
  const source = new Float64Array(totalPoints)
  const diagonal = new Float64Array(totalPoints)
  const tensor = new Float64Array(6)
  const plane = nx * ny
  const wx = 1 / dx ** 2, wy = 1 / dy ** 2, wz = 1 / dz ** 2
  function visit(action: (p: number, i: number, j: number, k: number) => void): void {
    let p = 0
    for (let k = 0; k < nz; k++) {
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++, p++) action(p, i, j, k)
      }
    }
  }
  visit((p, i, j, k) => {
    const x = xMin + (i + 0.5) * dx, y = yMin + (j + 0.5) * dy, z = zMin + (k + 0.5) * dz
    const inv = samplePunctures(punctures, x, y, z, tensor)
    inverseBase[p] = inv
    const scale = inv ** 3.5
    const [xx, xy, xz, yy, yz, zz] = tensor
    source[p] = ((xx! * scale) ** 2 + (yy! * scale) ** 2 + (zz! * scale) ** 2
      + 2 * ((xy! * scale) ** 2 + (xz! * scale) ** 2 + (yz! * scale) ** 2)) / 8
    if (!Number.isFinite(source[p])) throw new SpacetimeError('non-finite', 'Non-finite Bowen-York source', {point: p})
    // Ghost values extrapolate the leading asymptotic u = C/r from the grid centre.
    const rx = x - center[0], ry = y - center[1], rz = z - center[2]
    const r = Math.hypot(rx, ry, rz)
    let d = 2 * (wx + wy + wz)
    if (i === 0 || i === nx - 1) d -= wx * r / Math.hypot(rx + Math.sign(rx) * dx, ry, rz)
    if (j === 0 || j === ny - 1) d -= wy * r / Math.hypot(rx, ry + Math.sign(ry) * dy, rz)
    if (k === 0 || k === nz - 1) d -= wz * r / Math.hypot(rx, ry, rz + Math.sign(rz) * dz)
    diagonal[p] = d
  })

  function nonlinearSource(p: number): number {
    return source[p]! / (1 + correction[p]! * inverseBase[p]!) ** 7
  }
  function residual(p: number, i: number, j: number, k: number, rhs: number): number {
    return wx * ((i > 0 ? correction[p - 1]! : 0) + (i + 1 < nx ? correction[p + 1]! : 0))
      + wy * ((j > 0 ? correction[p - nx]! : 0) + (j + 1 < ny ? correction[p + nx]! : 0))
      + wz * ((k > 0 ? correction[p - plane]! : 0) + (k + 1 < nz ? correction[p + plane]! : 0))
      - diagonal[p]! * correction[p]! + rhs
  }
  let iterations = 0, residualL2 = 0, residualLinf = 0, sourceIntegral = 0
  function measure(): void {
    residualL2 = 0
    residualLinf = 0
    sourceIntegral = 0
    visit((p, i, j, k) => {
      const rhs = nonlinearSource(p)
      const error = residual(p, i, j, k, rhs)
      residualL2 += error ** 2
      residualLinf = Math.max(residualLinf, Math.abs(error))
      sourceIntegral += rhs
    })
    residualL2 = Math.sqrt(residualL2 / totalPoints)
    sourceIntegral *= dx * dy * dz
    if (!Number.isFinite(residualLinf) || !Number.isFinite(sourceIntegral)) {
      throw new SpacetimeError('non-finite', 'Non-finite Bowen-York solve')
    }
  }
  measure()
  const omega = 2 / (1 + Math.PI / Math.max(nx, ny, nz))
  while (residualLinf > tolerance && iterations < maxIterations) {
    visit((p, i, j, k) => {
      const rhs = nonlinearSource(p)
      const derivative = diagonal[p]! + 7 * rhs * inverseBase[p]! / (1 + correction[p]! * inverseBase[p]!)
      correction[p] = Math.max(0, correction[p]! + omega * residual(p, i, j, k, rhs) / derivative)
    })
    iterations++
    if (iterations % 8 === 0 || iterations === maxIterations) measure()
  }
  if (residualLinf > tolerance) {
    throw new SpacetimeError('constraint-blowup', 'Bowen-York Hamiltonian solve exceeded its iteration budget', {iterations, residualLinf, tolerance})
  }

  for (const field of fields) field.fill(0)
  fields[FIELD_GXX]!.fill(1)
  fields[FIELD_GYY]!.fill(1)
  fields[FIELD_GZZ]!.fill(1)
  visit((p, i, j, k) => {
    const inv = samplePunctures(punctures, xMin + (i + 0.5) * dx, yMin + (j + 0.5) * dy, zMin + (k + 0.5) * dz, tensor)
    const inversePsi = inv / (1 + correction[p]! * inv)
    const W = inversePsi ** 2
    fields[FIELD_W]![p] = W
    fields[FIELD_ALPHA]![p] = lapse === 'unit' ? 1 : W
    for (let f = 0; f < tensor.length; f++) fields[FIELD_AXX + f]![p] = tensor[f]! * inversePsi ** 6
  })

  function interpolateCorrection(position: Vector): number {
    const coordinates = position.map((v, axis) => {
      const min = [xMin, yMin, zMin][axis]!, step = [dx, dy, dz][axis]!, size = [nx, ny, nz][axis]!
      return Math.max(0, Math.min(size - 1, (v - min) / step - 0.5))
    })
    const lower = coordinates.map(Math.floor)
    const upper = coordinates.map(Math.ceil)
    const fraction = coordinates.map((v, axis) => v - lower[axis]!)
    let value = 0
    for (let corner = 0; corner < 8; corner++) {
      const [i, j, k] = lower.map((v, axis) => corner & (1 << axis) ? upper[axis]! : v)
      const weight = fraction.reduce((w, v, axis) => w * (corner & (1 << axis) ? v : 1 - v), 1)
      value += weight * correction[(k! * ny + j!) * nx + i!]!
    }
    return value
  }
  function distance(a: Vector, b: Vector): number {
    return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
  }
  const summaries = punctures.map(({mass, position}, index) => {
    let factor = 1 + interpolateCorrection(position)
    for (const [other, puncture] of punctures.entries()) {
      if (index !== other) factor += puncture.mass / (2 * distance(position, puncture.position))
    }
    return {mass, interactionMass: mass * factor, initialPosition: [...position] as Vector}
  })
  return {
    summary: {
      kind: 'bowen-york',
      admMass: punctures.reduce((sum, p) => sum + p.mass, 0) + sourceIntegral / (2 * Math.PI),
      punctures: summaries,
      separation: punctures.length === 2 ? distance(punctures[0]!.position, punctures[1]!.position) : undefined,
    },
    diagnostic: {iterations, residualL2, residualLinf, tolerance, admMassMethod: 'finite-domain-source-integral'},
  }
}
