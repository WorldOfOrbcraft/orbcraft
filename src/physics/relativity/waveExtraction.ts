import {spinWeightedPolar} from './merger'
import {bssnD1Centered, computePhysicalRicciBssnAt, SpacetimeWork, SYM3, symmetric3Invert} from './spacetimeBssn'
import {
  FIELD_AXX, FIELD_GXX, FIELD_K, FIELD_W, SPACETIME_NUM_FIELDS,
  SpacetimeError, type SpacetimeGrid, type SpacetimeOrder,
} from './spacetimeTypes'

type Vector = readonly [number, number, number]

export interface Psi4ExtractionOptions {
  readonly radius: number
  readonly center?: Vector
  readonly order?: SpacetimeOrder
  readonly ellMax?: number
  readonly thetaCount?: number
  readonly phiCount?: number
}

export interface Psi4Mode {
  readonly ell: number
  readonly m: number
  readonly re: number
  readonly im: number
}

export interface Psi4Sphere {
  readonly radius: number
  readonly center: Vector
  readonly samples: readonly {
    readonly theta: number
    readonly phi: number
    readonly weight: number
    readonly re: number
    readonly im: number
  }[]
  readonly modes: readonly Psi4Mode[]
}

function contract(a: Vector, tensor: Float64Array, b: Vector) {
  let result = 0
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    result += a[i]! * tensor[SYM3[i]![j]!]! * b[j]!
  }
  return result
}

function normalize(v: Vector, g: Float64Array): Vector {
  const length = Math.sqrt(contract(v, g, v))
  return [v[0] / length, v[1] / length, v[2] / length]
}

function curvatureAt(
  grid: SpacetimeGrid, fields: readonly Float64Array[], cell: Vector,
  order: SpacetimeOrder, work: SpacetimeWork,
) {
  const {nx, ny, nz, dx, dy, dz} = grid
  const [i, j, k] = cell
  const p = (k * ny + j) * nx + i
  const counts = [nx, ny, nz], strides = [1, nx, nx * ny]
  const inverseSpacing = [1 / dx, 1 / dy, 1 / dz]
  const derivative = (field: number, axis: number) => bssnD1Centered(
    fields[field]!, cell[axis]!, counts[axis]!, strides[axis]!, inverseSpacing[axis]!, order, false, p,
  )
  const W = fields[FIELD_W]![p]!
  const K = fields[FIELD_K]![p]!
  const scale = 1 / (W * W)
  const metric = new Float64Array(6)
  const inverse = new Float64Array(6)
  const curvature = new Float64Array(6)
  for (let s = 0; s < 6; s++) {
    metric[s] = scale * fields[FIELD_GXX + s]![p]!
    curvature[s] = scale * fields[FIELD_AXX + s]![p]! + K * metric[s]! / 3
  }
  if (!(W > 0) || symmetric3Invert(metric[0]!, metric[1]!, metric[2]!, metric[3]!, metric[4]!, metric[5]!, inverse, 0) <= 0) {
    throw new SpacetimeError('metric-degenerate', 'Wave extraction encountered an invalid spatial metric', {cell: p})
  }
  const {ricciTensor: electric} = computePhysicalRicciBssnAt(grid, fields, i, j, k, order, 'sommerfeld', 0, work)
  const dMetric = Array.from({length: 3}, () => new Float64Array(6))
  const dCurvature = Array.from({length: 3}, () => new Float64Array(6))
  for (let a = 0; a < 3; a++) {
    const dLogScale = -2 * derivative(FIELD_W, a) / W
    const dK = derivative(FIELD_K, a)
    for (let s = 0; s < 6; s++) {
      const dg = scale * derivative(FIELD_GXX + s, a)
      dMetric[a]![s] = dg + dLogScale * metric[s]!
      dCurvature[a]![s] = scale * derivative(FIELD_AXX + s, a) + dLogScale * curvature[s]!
        + (dK * metric[s]! + K * dg) / 3
    }
  }
  const connection = new Float64Array(27)
  for (let u = 0; u < 3; u++) for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) {
    let result = 0
    for (let l = 0; l < 3; l++) {
      result += inverse[SYM3[u]![l]!]! * (
        dMetric[a]![SYM3[l]![b]!]! + dMetric[b]![SYM3[l]![a]!]! - dMetric[l]![SYM3[a]![b]!]!
      ) / 2
    }
    connection[(u * 3 + a) * 3 + b] = result
  }
  for (let a = 0; a < 3; a++) for (let b = a; b < 3; b++) {
    const s = SYM3[a]![b]!
    electric[s] = electric[s]! + K * curvature[s]!
    for (let u = 0; u < 3; u++) {
      for (let v = 0; v < 3; v++) {
        dCurvature[u]![s] = dCurvature[u]![s]!
          - connection[(v * 3 + u) * 3 + a]! * curvature[SYM3[v]![b]!]!
          - connection[(v * 3 + u) * 3 + b]! * curvature[SYM3[a]![v]!]!
        electric[s] = electric[s]! - curvature[SYM3[a]![u]!]! * inverse[SYM3[u]![v]!]! * curvature[SYM3[v]![b]!]!
      }
    }
  }
  return [metric, electric, ...dCurvature]
}

function gaussLegendre(count: number) {
  const nodes: {cosTheta: number; weight: number}[] = []
  for (let i = 0; i < count; i++) {
    let x = Math.cos(Math.PI * (i + 0.75) / (count + 0.5))
    for (let iteration = 0; iteration < 20; iteration++) {
      let p = 1, previous = 0
      for (let n = 1; n <= count; n++) {
        const next = ((2 * n - 1) * x * p - (n - 1) * previous) / n
        previous = p
        p = next
      }
      const derivative = count * (previous - x * p) / (1 - x * x)
      if (Math.abs(p / derivative) < 1e-15) {
        nodes.push({cosTheta: x, weight: 2 / ((1 - x * x) * derivative ** 2)})
        break
      }
      x -= p / derivative
    }
  }
  if (nodes.length !== count) throw new RangeError('Gauss–Legendre quadrature did not converge')
  return nodes
}

/** Extract finite-radius vacuum curvature and its spin -2 spherical harmonic coefficients. */
export function extractVacuumPsi4Sphere(
  grid: SpacetimeGrid, fields: readonly Float64Array[], options: Psi4ExtractionOptions,
): Psi4Sphere {
  const {radius, center = grid.center, order = 4, ellMax = 4} = options
  const {thetaCount = Math.max(12, ellMax + 1), phiCount = Math.max(24, 2 * ellMax + 1)} = options
  if (!(radius > 0 && Number.isFinite(radius) && center.every(Number.isFinite))
    || (order !== 2 && order !== 4)
    || !Number.isInteger(ellMax) || ellMax < 2 || ellMax > 20
    || !Number.isInteger(thetaCount) || thetaCount < ellMax + 1 || thetaCount > 256
    || !Number.isInteger(phiCount) || phiCount < 2 * ellMax + 1 || phiCount > 512
    || fields.length !== SPACETIME_NUM_FIELDS || fields.some(field => field.length !== grid.totalPoints)) {
    throw new SpacetimeError('invalid-input', 'Invalid wave extraction geometry, quadrature, or BSSN fields')
  }
  const first = [grid.xMin + grid.dx / 2, grid.yMin + grid.dy / 2, grid.zMin + grid.dz / 2]
  const spacing = [grid.dx, grid.dy, grid.dz]
  const counts = [grid.nx, grid.ny, grid.nz]
  const margin = order / 2
  for (let a = 0; a < 3; a++) {
    const lower = (center[a]! - radius - first[a]!) / spacing[a]!
    const upper = (center[a]! + radius - first[a]!) / spacing[a]!
    if (Math.floor(lower) < margin || Math.floor(upper) + 1 >= counts[a]! - margin) {
      throw new SpacetimeError('invalid-input', 'Wave extraction sphere exceeds the interior interpolation and stencil region')
    }
  }
  const work = new SpacetimeWork()
  const cache = new Map<number, Float64Array[]>()
  const samples: Psi4Sphere['samples'][number][] = []
  const modes: {ell: number; m: number; re: number; im: number}[] = []
  for (let ell = 2; ell <= ellMax; ell++) for (let m = -ell; m <= ell; m++) modes.push({ell, m, re: 0, im: 0})
  const dPhi = 2 * Math.PI / phiCount
  for (const {cosTheta, weight} of gaussLegendre(thetaCount)) {
    const theta = Math.acos(cosTheta)
    const sinTheta = Math.sin(theta)
    const harmonics = modes.map(({ell, m}) => spinWeightedPolar(-2, ell, m, theta))
    for (let azimuth = 0; azimuth < phiCount; azimuth++) {
      const phi = azimuth * dPhi
      const c = Math.cos(phi), s = Math.sin(phi)
      const direction: Vector = [sinTheta * c, sinTheta * s, cosTheta]
      const coordinate = direction.map((v, a) => (center[a]! + radius * v - first[a]!) / spacing[a]!)
      const base = coordinate.map(Math.floor)
      const fraction = coordinate.map((v, a) => v - base[a]!)
      const tensors = Array.from({length: 5}, () => new Float64Array(6))
      for (let z = 0; z < 2; z++) for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) {
        const cell: Vector = [base[0]! + x, base[1]! + y, base[2]! + z]
        const id = (cell[2] * grid.ny + cell[1]) * grid.nx + cell[0]
        let values = cache.get(id)
        if (!values) {
          values = curvatureAt(grid, fields, cell, order, work)
          cache.set(id, values)
        }
        const blend = (x ? fraction[0]! : 1 - fraction[0]!)
          * (y ? fraction[1]! : 1 - fraction[1]!) * (z ? fraction[2]! : 1 - fraction[2]!)
        for (let t = 0; t < 5; t++) for (let j = 0; j < 6; j++) {
          tensors[t]![j] = tensors[t]![j]! + blend * values[t]![j]!
        }
      }
      const [g, E, ...dK] = tensors
      const eTheta = normalize([cosTheta * c, cosTheta * s, -sinTheta], g!)
      const azimuthal: Vector = [-s, c, 0]
      const overlap = contract(eTheta, g!, azimuthal)
      const ePhi = normalize([
        azimuthal[0] - overlap * eTheta[0], azimuthal[1] - overlap * eTheta[1], -overlap * eTheta[2],
      ], g!)
      const radialTheta = contract(direction, g!, eTheta)
      const radialPhi = contract(direction, g!, ePhi)
      const radial = normalize([
        direction[0] - radialTheta * eTheta[0] - radialPhi * ePhi[0],
        direction[1] - radialTheta * eTheta[1] - radialPhi * ePhi[1],
        direction[2] - radialTheta * eTheta[2] - radialPhi * ePhi[2],
      ], g!)
      const weyl = (a: Vector, b: Vector) => {
        let value = contract(a, E!, b)
        for (let u = 0; u < 3; u++) {
          value += b[u]! * contract(radial, dK[u]!, a) - radial[u]! * contract(a, dK[u]!, b)
        }
        return value
      }
      const re = (weyl(ePhi, ePhi) - weyl(eTheta, eTheta)) / 2
      const im = (weyl(eTheta, ePhi) + weyl(ePhi, eTheta)) / 2
      if (!Number.isFinite(re) || !Number.isFinite(im)) {
        throw new SpacetimeError('non-finite', 'Non-finite curvature on extraction sphere', {theta, phi})
      }
      const solidAngle = weight * dPhi
      samples.push({theta, phi, weight: solidAngle, re, im})
      for (let index = 0; index < modes.length; index++) {
        const mode = modes[index]!
        const a = harmonics[index]! * solidAngle
        const phase = mode.m * phi
        mode.re += a * (re * Math.cos(phase) + im * Math.sin(phase))
        mode.im += a * (im * Math.cos(phase) - re * Math.sin(phase))
      }
    }
  }
  return {radius, center: [...center], samples, modes}
}
