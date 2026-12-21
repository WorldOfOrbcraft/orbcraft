// BSSN-W to physical 3+1 ADM metric conversion, spatial/temporal metric derivatives,
// coordinate/index mapping between SpacetimeGrid and KerrFluid3D grids, chart Jacobian pullback,
// and spatial + temporal BSSN slice interpolation.

import {isValidKerrFluidMetricSample, spatialDet, sqrtGamma3D} from './kerrFluidMetric'
import {SYM3, bssnD1Centered, symmetric3Invert} from './spacetimeBssn'
import {gridCoordX, gridCoordY, gridCoordZ} from './spacetimeInitialData'
import {
  FIELD_ALPHA,
  FIELD_AXX,
  FIELD_BETAX,
  FIELD_BX,
  FIELD_GXX,
  FIELD_K,
  FIELD_W,
  SPACETIME_NUM_FIELDS,
  type SpacetimeBoundaryKind,
  type SpacetimeGaugeOptions,
  type SpacetimeGrid,
  type SpacetimeMatterProjections,
  type SpacetimeOrder,
} from './spacetimeTypes'
import {
  DynamicMetricError,
  createBssnPhysicalPoint,
  createDynamicMetricSample,
  type BssnDerivativeOptions,
  type BssnPhysicalPoint,
  type BssnSliceInterpolatorOptions,
  type BssnSliceSnapshot,
  type DynamicGridMapping,
  type DynamicMetricProvider,
  type DynamicMetricSample,
} from './dynamicMetricTypes'

const DEFAULT_CONFORMAL_FLOOR = 1e-12
const tmpInv3 = new Float64Array(6)

function resolveGauge(gauge?: SpacetimeGaugeOptions): Required<SpacetimeGaugeOptions> {
  return {
    slicing: gauge?.slicing ?? '1+log',
    shift: gauge?.shift ?? 'gamma-driver',
    eta: gauge?.eta ?? 1.0,
    advectGauge: gauge?.advectGauge ?? true,
  }
}

function wrapIndex(i: number, n: number): number {
  const m = i % n
  return m < 0 ? m + n : m
}

/**
 * First derivative along one grid axis, reusing `bssnD1Centered` on periodic grids
 * and interior points, and falling back to safe 2nd-order one-sided/centered stencils
 * near non-periodic outer boundaries.
 */
function d1Safe(
  f: Float64Array,
  idx: number,
  n: number,
  stride: number,
  invDx: number,
  order: SpacetimeOrder,
  periodic: boolean,
  p: number,
): number {
  if (periodic) return bssnD1Centered(f, idx, n, stride, invDx, order, true, p)
  const margin = order === 4 ? 2 : 1
  if (idx >= margin && idx < n - margin) {
    return bssnD1Centered(f, idx, n, stride, invDx, order, false, p)
  }
  if (n < 2) return 0
  if (n === 2) {
    return idx === 0 ? (f[p + stride]! - f[p]!) * invDx : (f[p]! - f[p - stride]!) * invDx
  }
  if (idx === 0) return 0.5 * invDx * (-3 * f[p]! + 4 * f[p + stride]! - f[p + 2 * stride]!)
  if (idx === n - 1) return 0.5 * invDx * (f[p - 2 * stride]! - 4 * f[p - stride]! + 3 * f[p]!)
  return 0.5 * invDx * (f[p + stride]! - f[p - stride]!)
}

/**
 * Capability 1: Convert pointwise BSSN-W fields into physical 3+1 ADM quantities
 * (lapse, shift, physical spatial metric γ_ij = W^-2 γ̃_ij, inverse γ^ij = W^2 γ̃^ij,
 * proper volume √γ, and physical extrinsic curvature K_ij = W^-2 (Ã_ij + 1/3 γ̃_ij K)).
 * Leaves spatial and temporal metric derivatives zeroed.
 */
export function bssnPointToPhysicalMetric(
  fields: readonly ArrayLike<number>[],
  index: number,
  out: BssnPhysicalPoint = createBssnPhysicalPoint(),
  conformalFloor = DEFAULT_CONFORMAL_FLOOR,
): BssnPhysicalPoint {
  if (fields.length < SPACETIME_NUM_FIELDS) {
    throw new DynamicMetricError('invalid-input', `Expected ${SPACETIME_NUM_FIELDS} BSSN fields (got ${fields.length})`)
  }
  const N = fields[FIELD_W]!.length
  if (!Number.isInteger(index) || index < 0 || index >= N) {
    throw new DynamicMetricError('invalid-input', `BSSN grid index ${index} out of [0, ${N - 1}]`, {index})
  }
  const Wraw = fields[FIELD_W]![index]!
  const alpha = fields[FIELD_ALPHA]![index]!
  const K = fields[FIELD_K]![index]!
  const b1 = fields[FIELD_BETAX]![index]!
  const b2 = fields[FIELD_BETAX + 1]![index]!
  const b3 = fields[FIELD_BETAX + 2]![index]!
  const gt0 = fields[FIELD_GXX]![index]!
  const gt1 = fields[FIELD_GXX + 1]![index]!
  const gt2 = fields[FIELD_GXX + 2]![index]!
  const gt3 = fields[FIELD_GXX + 3]![index]!
  const gt4 = fields[FIELD_GXX + 4]![index]!
  const gt5 = fields[FIELD_GXX + 5]![index]!

  if (
    !(Wraw > 0 && Number.isFinite(Wraw)) ||
    !(alpha > 0 && Number.isFinite(alpha)) ||
    !Number.isFinite(K + b1 + b2 + b3 + gt0 + gt1 + gt2 + gt3 + gt4 + gt5)
  ) {
    throw new DynamicMetricError('invalid-metric', `Non-positive or non-finite BSSN metric at index ${index}`, {
      index,
      W: Wraw,
      alpha,
    })
  }
  const W = Math.max(Wraw, conformalFloor)
  const detTilde = symmetric3Invert(gt0, gt1, gt2, gt3, gt4, gt5, tmpInv3, 1e-30)
  if (!(detTilde > 0)) {
    throw new DynamicMetricError('invalid-metric', `Conformal metric not positive definite at index ${index}`, {index})
  }

  const W2 = W * W
  const invW2 = 1 / W2
  const m = out.metric
  m.alpha = alpha
  m.beta1 = b1
  m.beta2 = b2
  m.beta3 = b3
  m.g11 = invW2 * gt0
  m.g12 = invW2 * gt1
  m.g13 = invW2 * gt2
  m.g22 = invW2 * gt3
  m.g23 = invW2 * gt4
  m.g33 = invW2 * gt5
  m.dAlpha.fill(0)
  m.dBeta.fill(0)
  m.dGamma.fill(0)
  m.dtAlpha = 0
  m.dtBeta1 = 0
  m.dtBeta2 = 0
  m.dtBeta3 = 0
  m.dtG11 = 0
  m.dtG12 = 0
  m.dtG13 = 0
  m.dtG22 = 0
  m.dtG23 = 0
  m.dtG33 = 0

  for (let s = 0; s < 6; s++) {
    out.invGamma[s] = W2 * tmpInv3[s]!
  }
  const gt = [gt0, gt1, gt2, gt3, gt4, gt5]
  for (let s = 0; s < 6; s++) {
    const At = fields[FIELD_AXX + s]![index]!
    if (!Number.isFinite(At)) {
      throw new DynamicMetricError('invalid-metric', `Non-finite Atilde component ${s} at index ${index}`, {index})
    }
    out.extrinsicCurvature[s] = invW2 * (At + (K / 3) * gt[s]!)
  }

  out.sqrtGamma = Math.sqrt(detTilde) / (W2 * W)
  out.traceK = K
  out.conformalW = W

  if (!isValidKerrFluidMetricSample(m)) {
    throw new DynamicMetricError('invalid-metric', `Physical 3+1 metric invalid at index ${index}`, {index})
  }
  return out
}

const ptScratch = createBssnPhysicalPoint()
const dWScratch = new Float64Array(3)
const dGtScratch = [new Float64Array(6), new Float64Array(6), new Float64Array(6)]

/**
 * Capability 2: Compute physical 3+1 metric, finite-difference spatial derivatives
 * (∂_k α, ∂_k β^i, ∂_k γ_ij = W^-2 ∂_k γ̃_ij - 2 W^-3 (∂_k W) γ̃_ij), and
 * ADM/BSSN kinematic+gauge time derivatives (∂_t α, ∂_t β^i, ∂_t γ_ij) at BSSN grid index (i, j, k).
 */
export function sampleBssnMetricDerivativesAt(
  grid: SpacetimeGrid,
  fields: readonly Float64Array[],
  i: number,
  j: number,
  k: number,
  options: BssnDerivativeOptions = {},
  out: DynamicMetricSample = createDynamicMetricSample(),
): DynamicMetricSample {
  const {nx, ny, nz, dx, dy, dz} = grid
  if (
    !Number.isInteger(i) || !Number.isInteger(j) || !Number.isInteger(k) ||
    i < 0 || i >= nx || j < 0 || j >= ny || k < 0 || k >= nz
  ) {
    throw new DynamicMetricError('invalid-input', `BSSN grid indices (${i}, ${j}, ${k}) out of bounds`)
  }
  const order: SpacetimeOrder = options.order ?? 4
  const boundary: SpacetimeBoundaryKind = options.boundary ?? 'sommerfeld'
  const periodic = boundary === 'periodic'
  const gauge = resolveGauge(options.gauge)
  const conformalFloor = options.conformalFloor ?? DEFAULT_CONFORMAL_FLOOR

  const sx = 1, sy = nx, sz = nx * ny
  const invDx = 1 / dx, invDy = 1 / dy, invDz = 1 / dz
  const p = (k * ny + j) * nx + i

  bssnPointToPhysicalMetric(fields, p, ptScratch, conformalFloor)
  const m = ptScratch.metric
  out.alpha = m.alpha
  out.beta1 = m.beta1; out.beta2 = m.beta2; out.beta3 = m.beta3
  out.g11 = m.g11; out.g12 = m.g12; out.g13 = m.g13
  out.g22 = m.g22; out.g23 = m.g23; out.g33 = m.g33

  const W = ptScratch.conformalW
  const invW2 = 1 / (W * W)
  const twoInvW3 = 2 / (W * W * W)

  const Wf = fields[FIELD_W]!
  const af = fields[FIELD_ALPHA]!
  dWScratch[0] = d1Safe(Wf, i, nx, sx, invDx, order, periodic, p)
  dWScratch[1] = d1Safe(Wf, j, ny, sy, invDy, order, periodic, p)
  dWScratch[2] = d1Safe(Wf, k, nz, sz, invDz, order, periodic, p)

  out.dAlpha[0] = d1Safe(af, i, nx, sx, invDx, order, periodic, p)
  out.dAlpha[1] = d1Safe(af, j, ny, sy, invDy, order, periodic, p)
  out.dAlpha[2] = d1Safe(af, k, nz, sz, invDz, order, periodic, p)

  for (let c = 0; c < 3; c++) {
    const barr = fields[FIELD_BETAX + c]!
    out.dBeta[0 * 3 + c] = d1Safe(barr, i, nx, sx, invDx, order, periodic, p)
    out.dBeta[1 * 3 + c] = d1Safe(barr, j, ny, sy, invDy, order, periodic, p)
    out.dBeta[2 * 3 + c] = d1Safe(barr, k, nz, sz, invDz, order, periodic, p)
  }

  for (let s = 0; s < 6; s++) {
    const garr = fields[FIELD_GXX + s]!
    const gtVal = garr[p]!
    const d0 = d1Safe(garr, i, nx, sx, invDx, order, periodic, p)
    const d1 = d1Safe(garr, j, ny, sy, invDy, order, periodic, p)
    const d2 = d1Safe(garr, k, nz, sz, invDz, order, periodic, p)
    dGtScratch[0]![s] = d0
    dGtScratch[1]![s] = d1
    dGtScratch[2]![s] = d2
    out.dGamma[0 * 6 + s] = invW2 * d0 - twoInvW3 * dWScratch[0]! * gtVal
    out.dGamma[1 * 6 + s] = invW2 * d1 - twoInvW3 * dWScratch[1]! * gtVal
    out.dGamma[2 * 6 + s] = invW2 * d2 - twoInvW3 * dWScratch[2]! * gtVal
  }

  // ADM kinematic metric time derivative: ∂_t γ_ij = -2 α K_ij + β^d ∂_d γ_ij + γ_id ∂_j β^d + γ_jd ∂_i β^d
  const gam = [out.g11, out.g12, out.g13, out.g22, out.g23, out.g33]
  const beta = [out.beta1, out.beta2, out.beta3]
  const Kij = ptScratch.extrinsicCurvature
  const dtG = [0, 0, 0, 0, 0, 0]
  for (let a = 0; a < 3; a++) {
    for (let b = a; b < 3; b++) {
      const sab = SYM3[a]![b]!
      let val = -2 * out.alpha * Kij[sab]!
      for (let d = 0; d < 3; d++) {
        val += beta[d]! * out.dGamma[d * 6 + sab]!
        val += gam[SYM3[a]![d]!]! * out.dBeta[b * 3 + d]!
        val += gam[SYM3[b]![d]!]! * out.dBeta[a * 3 + d]!
      }
      dtG[sab] = val
    }
  }
  out.dtG11 = dtG[0]!
  out.dtG12 = dtG[1]!
  out.dtG13 = dtG[2]!
  out.dtG22 = dtG[3]!
  out.dtG23 = dtG[4]!
  out.dtG33 = dtG[5]!

  // Gauge time derivatives ∂_t α and ∂_t β^i
  const advAlpha = gauge.advectGauge
    ? beta[0]! * out.dAlpha[0]! + beta[1]! * out.dAlpha[1]! + beta[2]! * out.dAlpha[2]!
    : 0
  if (gauge.slicing === '1+log') {
    out.dtAlpha = -2 * out.alpha * ptScratch.traceK + advAlpha
  } else if (gauge.slicing === 'harmonic') {
    out.dtAlpha = -out.alpha * out.alpha * ptScratch.traceK + advAlpha
  } else {
    out.dtAlpha = 0
  }

  if (gauge.shift === 'gamma-driver') {
    const dtB = [0, 0, 0]
    for (let c = 0; c < 3; c++) {
      const Bc = fields[FIELD_BX + c]![p]!
      const advB = gauge.advectGauge
        ? beta[0]! * out.dBeta[0 * 3 + c]! + beta[1]! * out.dBeta[1 * 3 + c]! + beta[2]! * out.dBeta[2 * 3 + c]!
        : 0
      dtB[c] = 0.75 * Bc + advB
    }
    out.dtBeta1 = dtB[0]!
    out.dtBeta2 = dtB[1]!
    out.dtBeta3 = dtB[2]!
  } else {
    out.dtBeta1 = 0
    out.dtBeta2 = 0
    out.dtBeta3 = 0
  }

  return out
}

const ptA = createBssnPhysicalPoint()
const ptB = createBssnPhysicalPoint()

/**
 * Reconstruct physical 3+1 metric, spatial derivatives (from `fieldsA`), and two-slice
 * finite-difference time derivatives (g_B - g_A) / dt at BSSN grid point (i, j, k).
 */
export function sampleBssnDynamicMetricAtIndex(
  grid: SpacetimeGrid,
  fieldsA: readonly Float64Array[],
  fieldsB: readonly Float64Array[],
  dt: number,
  i: number,
  j: number,
  k: number,
  options: BssnDerivativeOptions = {},
  out: DynamicMetricSample = createDynamicMetricSample(),
): DynamicMetricSample {
  if (!(Number.isFinite(dt) && dt !== 0)) {
    throw new DynamicMetricError('invalid-input', `Two-slice dt must be finite and nonzero (got ${dt})`)
  }
  sampleBssnMetricDerivativesAt(grid, fieldsA, i, j, k, options, out)
  const p = (k * grid.ny + j) * grid.nx + i
  const conformalFloor = options.conformalFloor ?? DEFAULT_CONFORMAL_FLOOR
  bssnPointToPhysicalMetric(fieldsA, p, ptA, conformalFloor)
  bssnPointToPhysicalMetric(fieldsB, p, ptB, conformalFloor)
  const invDt = 1 / dt
  const ma = ptA.metric, mb = ptB.metric
  out.dtAlpha = (mb.alpha - ma.alpha) * invDt
  out.dtBeta1 = (mb.beta1 - ma.beta1) * invDt
  out.dtBeta2 = (mb.beta2 - ma.beta2) * invDt
  out.dtBeta3 = (mb.beta3 - ma.beta3) * invDt
  out.dtG11 = (mb.g11 - ma.g11) * invDt
  out.dtG12 = (mb.g12 - ma.g12) * invDt
  out.dtG13 = (mb.g13 - ma.g13) * invDt
  out.dtG22 = (mb.g22 - ma.g22) * invDt
  out.dtG23 = (mb.g23 - ma.g23) * invDt
  out.dtG33 = (mb.g33 - ma.g33) * invDt
  return out
}

// ---------------------------------------------------------------------------
// Capability 3: Coordinates, indexing and chart Jacobian mapping
// ---------------------------------------------------------------------------

/** Convert a z-major `SpacetimeGrid` index `p = (k * ny + j) * nx + i` to x-major fluid grid index. */
export function spacetimeIndexToFluidIndex(
  stGrid: SpacetimeGrid,
  stIndex: number,
  fluidCells: readonly [number, number, number],
  ghostLayers = 0,
): number {
  const [n1, n2, n3] = fluidCells
  if (stGrid.nx !== n1 || stGrid.ny !== n2 || stGrid.nz !== n3) {
    throw new DynamicMetricError('grid-mismatch', 'SpacetimeGrid dimensions do not match fluid cell dimensions', {
      nx: stGrid.nx, ny: stGrid.ny, nz: stGrid.nz, n1, n2, n3,
    })
  }
  if (!Number.isInteger(stIndex) || stIndex < 0 || stIndex >= stGrid.totalPoints) {
    throw new DynamicMetricError('invalid-input', `Spacetime index ${stIndex} out of bounds`)
  }
  const i = stIndex % stGrid.nx
  const jk = Math.floor(stIndex / stGrid.nx)
  const j = jk % stGrid.ny
  const k = Math.floor(jk / stGrid.ny)
  const nx2 = n2 + 2 * ghostLayers
  const nx3 = n3 + 2 * ghostLayers
  return ((i + ghostLayers) * nx2 + (j + ghostLayers)) * nx3 + (k + ghostLayers)
}

/** Convert an interior x-major fluid cell `(i, j, k)` to a z-major `SpacetimeGrid` flat index. */
export function fluidIndexToSpacetimeIndex(
  fluidCells: readonly [number, number, number],
  i: number,
  j: number,
  k: number,
  stGrid: SpacetimeGrid,
): number {
  const [n1, n2, n3] = fluidCells
  if (stGrid.nx !== n1 || stGrid.ny !== n2 || stGrid.nz !== n3) {
    throw new DynamicMetricError('grid-mismatch', 'Fluid cell dimensions do not match SpacetimeGrid dimensions')
  }
  if (
    !Number.isInteger(i) || !Number.isInteger(j) || !Number.isInteger(k) ||
    i < 0 || i >= n1 || j < 0 || j >= n2 || k < 0 || k >= n3
  ) {
    throw new DynamicMetricError('invalid-input', `Fluid cell (${i}, ${j}, ${k}) out of interior bounds`)
  }
  return (k * stGrid.ny + j) * stGrid.nx + i
}

/** Build coordinate and index compatibility metadata between a `SpacetimeGrid` and a fluid grid. */
export function createDynamicGridMapping(
  stGrid: SpacetimeGrid,
  domain: {readonly x1: readonly [number, number]; readonly x2: readonly [number, number]; readonly x3: readonly [number, number]},
  cells: readonly [number, number, number],
  ghostLayers = 2,
): DynamicGridMapping {
  const [n1, n2, n3] = cells
  if (!(Number.isInteger(n1) && Number.isInteger(n2) && Number.isInteger(n3) && n1 > 0 && n2 > 0 && n3 > 0)) {
    throw new DynamicMetricError('invalid-input', 'Fluid cell counts must be positive integers')
  }
  const tol = 1e-12
  const exactMatch =
    stGrid.nx === n1 &&
    stGrid.ny === n2 &&
    stGrid.nz === n3 &&
    Math.abs(stGrid.xMin - domain.x1[0]) <= tol &&
    Math.abs(stGrid.xMax - domain.x1[1]) <= tol &&
    Math.abs(stGrid.yMin - domain.x2[0]) <= tol &&
    Math.abs(stGrid.yMax - domain.x2[1]) <= tol &&
    Math.abs(stGrid.zMin - domain.x3[0]) <= tol &&
    Math.abs(stGrid.zMax - domain.x3[1]) <= tol

  const map = new Int32Array(n1 * n2 * n3)
  if (exactMatch) {
    for (let i = 0; i < n1; i++) {
      for (let j = 0; j < n2; j++) {
        for (let k = 0; k < n3; k++) {
          map[(i * n2 + j) * n3 + k] = (k * stGrid.ny + j) * stGrid.nx + i
        }
      }
    }
  } else {
    map.fill(-1)
  }

  return {
    spacetimeGrid: stGrid,
    fluidCells: [n1, n2, n3],
    domain: {
      x1: [domain.x1[0], domain.x1[1]],
      x2: [domain.x2[0], domain.x2[1]],
      x3: [domain.x3[0], domain.x3[1]],
    },
    exactMatch,
    ghostLayers,
    fluidToSpacetimeIndex: map,
  }
}

/**
 * Resample physical 3+1 metrics and derivatives from a `SpacetimeGrid` onto
 * all interior cell centers of a fluid grid `(domain, cells)` in x-major order `(i * n2 + j) * n3 + k`.
 */
export function resampleBssnFieldsToFluidGrid(
  stGrid: SpacetimeGrid,
  fields: readonly Float64Array[],
  domain: {readonly x1: readonly [number, number]; readonly x2: readonly [number, number]; readonly x3: readonly [number, number]},
  cells: readonly [number, number, number],
  options: BssnDerivativeOptions = {},
): {
  readonly mapping: DynamicGridMapping
  readonly metrics: DynamicMetricSample[]
} {
  const mapping = createDynamicGridMapping(stGrid, domain, cells)
  const [n1, n2, n3] = cells
  const dx1 = (domain.x1[1] - domain.x1[0]) / n1
  const dx2 = (domain.x2[1] - domain.x2[0]) / n2
  const dx3 = (domain.x3[1] - domain.x3[0]) / n3
  const metrics: DynamicMetricSample[] = new Array(n1 * n2 * n3)
  for (let i = 0; i < n1; i++) {
    const x1 = domain.x1[0] + (i + 0.5) * dx1
    for (let j = 0; j < n2; j++) {
      const x2 = domain.x2[0] + (j + 0.5) * dx2
      for (let k = 0; k < n3; k++) {
        const x3 = domain.x3[0] + (k + 0.5) * dx3
        const idx = (i * n2 + j) * n3 + k
        const sample = createDynamicMetricSample()
        if (mapping.exactMatch) {
          sampleBssnMetricDerivativesAt(stGrid, fields, i, j, k, options, sample)
        } else {
          interpolateBssnMetricAt(stGrid, fields, x1, x2, x3, options, sample)
        }
        metrics[idx] = sample
      }
    }
  }
  return {mapping, metrics}
}

/**
 * Transform Eulerian stress-energy projections (E, S_a, S_ab) from a fluid spatial chart y^a
 * to the BSSN Cartesian spatial chart x^i on the same time slice using the pullback Jacobian
 * J[a * 3 + i] = ∂y^a / ∂x^i:
 *   E' = E,   S'_i = J^a_i S_a,   S'_ij = J^a_i J^b_j S_ab.
 */
export function transformStressEnergyChart(
  matter: Readonly<SpacetimeMatterProjections>,
  pullbackJacobian: ArrayLike<number>,
): SpacetimeMatterProjections {
  if (pullbackJacobian.length < 9) {
    throw new DynamicMetricError('invalid-input', 'Expected 3x3 Jacobian matrix (9 elements) ∂y^a / ∂x^i')
  }
  const J = pullbackJacobian
  const {energy, momentum: S, stress: Smat} = matter
  const fullS = [
    [Smat[0]!, Smat[1]!, Smat[2]!],
    [Smat[1]!, Smat[3]!, Smat[4]!],
    [Smat[2]!, Smat[4]!, Smat[5]!],
  ]
  const outMom: [number, number, number] = [0, 0, 0]
  for (let i = 0; i < 3; i++) {
    outMom[i] = J[0 * 3 + i]! * S[0]! + J[1 * 3 + i]! * S[1]! + J[2 * 3 + i]! * S[2]!
  }
  const outStress: [number, number, number, number, number, number] = [0, 0, 0, 0, 0, 0]
  let m = 0
  for (let i = 0; i < 3; i++) {
    for (let j = i; j < 3; j++) {
      let sum = 0
      for (let a = 0; a < 3; a++) {
        const jai = J[a * 3 + i]!
        for (let b = 0; b < 3; b++) {
          sum += jai * J[b * 3 + j]! * fullS[a]![b]!
        }
      }
      outStress[m++] = sum
    }
  }
  return {energy, momentum: outMom, stress: outStress}
}

// ---------------------------------------------------------------------------
// Capability 4: Spatial & temporal BSSN slice interpolation
// ---------------------------------------------------------------------------

const SLICE_STRIDE = 50 // alpha(1) + beta(3) + g(6) + dAlpha(3) + dBeta(9) + dGamma(18) + dtAlpha(1) + dtBeta(3) + dtG(6)

function packSampleToBuffer(s: Readonly<DynamicMetricSample>, dst: Float64Array, base: number): void {
  dst[base] = s.alpha
  dst[base + 1] = s.beta1; dst[base + 2] = s.beta2; dst[base + 3] = s.beta3
  dst[base + 4] = s.g11; dst[base + 5] = s.g12; dst[base + 6] = s.g13
  dst[base + 7] = s.g22; dst[base + 8] = s.g23; dst[base + 9] = s.g33
  dst.set(s.dAlpha, base + 10)
  dst.set(s.dBeta, base + 13)
  dst.set(s.dGamma, base + 22)
  dst[base + 40] = s.dtAlpha
  dst[base + 41] = s.dtBeta1; dst[base + 42] = s.dtBeta2; dst[base + 43] = s.dtBeta3
  dst[base + 44] = s.dtG11; dst[base + 45] = s.dtG12; dst[base + 46] = s.dtG13
  dst[base + 47] = s.dtG22; dst[base + 48] = s.dtG23; dst[base + 49] = s.dtG33
}

function stencilCoords(
  grid: SpacetimeGrid,
  x: number,
  y: number,
  z: number,
  periodic: boolean,
): {
  i0: number; i1: number; tx: number
  j0: number; j1: number; ty: number
  k0: number; k1: number; tz: number
} {
  const {nx, ny, nz, dx, dy, dz, xMin, yMin, zMin} = grid
  const axis = (coord: number, min: number, d: number, n: number) => {
    if (periodic) {
      const len = n * d
      const rel = (((coord - min) % len) + len) % len
      const f = rel / d - 0.5
      const raw0 = Math.floor(f)
      const t = f - raw0
      return {c0: wrapIndex(raw0, n), c1: wrapIndex(raw0 + 1, n), t}
    }
    const f = Math.min(Math.max((coord - min) / d - 0.5, 0), n - 1.000000000001)
    const c0 = Math.floor(f)
    const c1 = Math.min(c0 + 1, n - 1)
    return {c0, c1, t: f - c0}
  }
  const ax = axis(x, xMin, dx, nx)
  const ay = axis(y, yMin, dy, ny)
  const az = axis(z, zMin, dz, nz)
  return {
    i0: ax.c0, i1: ax.c1, tx: ax.t,
    j0: ay.c0, j1: ay.c1, ty: ay.t,
    k0: az.c0, k1: az.c1, tz: az.t,
  }
}

function trilinearSliceInto(
  grid: SpacetimeGrid,
  buf: Float64Array,
  x: number,
  y: number,
  z: number,
  periodic: boolean,
  outVec: Float64Array,
): void {
  const {nx, ny} = grid
  const {i0, i1, tx, j0, j1, ty, k0, k1, tz} = stencilCoords(grid, x, y, z, periodic)
  const b000 = ((k0 * ny + j0) * nx + i0) * SLICE_STRIDE
  const b100 = ((k0 * ny + j0) * nx + i1) * SLICE_STRIDE
  const b010 = ((k0 * ny + j1) * nx + i0) * SLICE_STRIDE
  const b110 = ((k0 * ny + j1) * nx + i1) * SLICE_STRIDE
  const b001 = ((k1 * ny + j0) * nx + i0) * SLICE_STRIDE
  const b101 = ((k1 * ny + j0) * nx + i1) * SLICE_STRIDE
  const b011 = ((k1 * ny + j1) * nx + i0) * SLICE_STRIDE
  const b111 = ((k1 * ny + j1) * nx + i1) * SLICE_STRIDE

  const w000 = (1 - tx) * (1 - ty) * (1 - tz)
  const w100 = tx * (1 - ty) * (1 - tz)
  const w010 = (1 - tx) * ty * (1 - tz)
  const w110 = tx * ty * (1 - tz)
  const w001 = (1 - tx) * (1 - ty) * tz
  const w101 = tx * (1 - ty) * tz
  const w011 = (1 - tx) * ty * tz
  const w111 = tx * ty * tz

  for (let m = 0; m < SLICE_STRIDE; m++) {
    outVec[m] =
      w000 * buf[b000 + m]! +
      w100 * buf[b100 + m]! +
      w010 * buf[b010 + m]! +
      w110 * buf[b110 + m]! +
      w001 * buf[b001 + m]! +
      w101 * buf[b101 + m]! +
      w011 * buf[b011 + m]! +
      w111 * buf[b111 + m]!
  }
}

function unpackVectorToSample(v: Float64Array, out: DynamicMetricSample): void {
  out.alpha = v[0]!
  out.beta1 = v[1]!; out.beta2 = v[2]!; out.beta3 = v[3]!
  out.g11 = v[4]!; out.g12 = v[5]!; out.g13 = v[6]!
  out.g22 = v[7]!; out.g23 = v[8]!; out.g33 = v[9]!
  for (let m = 0; m < 3; m++) out.dAlpha[m] = v[10 + m]!
  for (let m = 0; m < 9; m++) out.dBeta[m] = v[13 + m]!
  for (let m = 0; m < 18; m++) out.dGamma[m] = v[22 + m]!
  out.dtAlpha = v[40]!
  out.dtBeta1 = v[41]!; out.dtBeta2 = v[42]!; out.dtBeta3 = v[43]!
  out.dtG11 = v[44]!; out.dtG12 = v[45]!; out.dtG13 = v[46]!
  out.dtG22 = v[47]!; out.dtG23 = v[48]!; out.dtG33 = v[49]!
}

const cornerSamples = Array.from({length: 8}, () => createDynamicMetricSample())
const cornerVecs = Array.from({length: 8}, () => new Float64Array(SLICE_STRIDE))
const interpOutVec = new Float64Array(SLICE_STRIDE)

/**
 * Spatial trilinear (periodic-wrapping or clamped) interpolation of physical 3+1 metric,
 * spatial derivatives and kinematic/gauge time derivatives from one BSSN-W field snapshot.
 */
export function interpolateBssnMetricAt(
  grid: SpacetimeGrid,
  fields: readonly Float64Array[],
  x: number,
  y: number,
  z: number,
  options: BssnDerivativeOptions = {},
  out: DynamicMetricSample = createDynamicMetricSample(),
): DynamicMetricSample {
  if (!Number.isFinite(x + y + z)) {
    throw new DynamicMetricError('invalid-input', 'Interpolation coordinates must be finite')
  }
  const periodic = (options.boundary ?? 'sommerfeld') === 'periodic'
  const {i0, i1, tx, j0, j1, ty, k0, k1, tz} = stencilCoords(grid, x, y, z, periodic)
  const corners: readonly [number, number, number][] = [
    [i0, j0, k0], [i1, j0, k0], [i0, j1, k0], [i1, j1, k0],
    [i0, j0, k1], [i1, j0, k1], [i0, j1, k1], [i1, j1, k1],
  ]
  const weights = [
    (1 - tx) * (1 - ty) * (1 - tz),
    tx * (1 - ty) * (1 - tz),
    (1 - tx) * ty * (1 - tz),
    tx * ty * (1 - tz),
    (1 - tx) * (1 - ty) * tz,
    tx * (1 - ty) * tz,
    (1 - tx) * ty * tz,
    tx * ty * tz,
  ]
  interpOutVec.fill(0)
  for (let c = 0; c < 8; c++) {
    const [ci, cj, ck] = corners[c]!
    const cs = cornerSamples[c]!
    sampleBssnMetricDerivativesAt(grid, fields, ci, cj, ck, options, cs)
    packSampleToBuffer(cs, cornerVecs[c]!, 0)
    const w = weights[c]!
    const cv = cornerVecs[c]!
    for (let m = 0; m < SLICE_STRIDE; m++) interpOutVec[m]! += w * cv[m]!
  }
  unpackVectorToSample(interpOutVec, out)
  return out
}

/**
 * Create a spatial + temporal interpolator (`DynamicMetricProvider`) over a sequence of
 * prescribed BSSN-W snapshots. Precomputes physical 3+1 metrics, spatial derivatives,
 * and kinematic/gauge time derivatives on each slice for fast zero-allocation RK stage queries.
 */
export function createBssnSliceInterpolator(
  grid: SpacetimeGrid,
  slices: readonly BssnSliceSnapshot[],
  options: BssnSliceInterpolatorOptions = {},
): DynamicMetricProvider {
  if (slices.length === 0) {
    throw new DynamicMetricError('invalid-input', 'At least one BSSN slice snapshot is required')
  }
  const periodic = (options.boundary ?? 'sommerfeld') === 'periodic'
  const mode = options.temporalMode ?? (slices.length >= 2 ? 'hermite' : 'linear')
  const clampTime = options.clampTime ?? false

  const times: number[] = []
  const packedSlices: Float64Array[] = []
  const scratch = createDynamicMetricSample()

  for (let sIdx = 0; sIdx < slices.length; sIdx++) {
    const sl = slices[sIdx]!
    if (!Number.isFinite(sl.time)) {
      throw new DynamicMetricError('invalid-input', `Slice ${sIdx} time must be finite`)
    }
    if (sIdx > 0 && !(sl.time > times[sIdx - 1]!)) {
      throw new DynamicMetricError('invalid-input', 'BSSN slices must be ordered by strictly increasing time')
    }
    if (sl.fields.length < SPACETIME_NUM_FIELDS) {
      throw new DynamicMetricError('invalid-input', `Slice ${sIdx} has ${sl.fields.length} fields; expected ${SPACETIME_NUM_FIELDS}`)
    }
    for (let f = 0; f < SPACETIME_NUM_FIELDS; f++) {
      if (sl.fields[f]!.length !== grid.totalPoints) {
        throw new DynamicMetricError('grid-mismatch', `Slice ${sIdx} field ${f} length does not match grid.totalPoints`)
      }
    }

    const buf = new Float64Array(grid.totalPoints * SLICE_STRIDE)
    for (let k = 0; k < grid.nz; k++) {
      for (let j = 0; j < grid.ny; j++) {
        for (let i = 0; i < grid.nx; i++) {
          const p = (k * grid.ny + j) * grid.nx + i
          sampleBssnMetricDerivativesAt(grid, sl.fields, i, j, k, options, scratch)
          packSampleToBuffer(scratch, buf, p * SLICE_STRIDE)
        }
      }
    }
    times.push(sl.time)
    packedSlices.push(buf)
  }

  const v0 = new Float64Array(SLICE_STRIDE)
  const v1 = new Float64Array(SLICE_STRIDE)
  const vOut = new Float64Array(SLICE_STRIDE)

  return {
    name: options.name ?? `bssn-slices(${slices.length}, ${mode})`,
    sampleAt(t, x1, x2, x3, out) {
      if (!Number.isFinite(t + x1 + x2 + x3)) {
        throw new DynamicMetricError('invalid-input', 'Query (t, x1, x2, x3) must be finite')
      }
      if (slices.length === 1) {
        if (!clampTime && Math.abs(t - times[0]!) > 1e-12 * (1 + Math.abs(times[0]!))) {
          throw new DynamicMetricError('invalid-input', `Time ${t} outside single slice t=${times[0]!}`, {t})
        }
        trilinearSliceInto(grid, packedSlices[0]!, x1, x2, x3, periodic, vOut)
        unpackVectorToSample(vOut, out)
        return out
      }

      const tMin = times[0]!, tMax = times[times.length - 1]!
      const eps = 1e-12 * (1 + Math.abs(tMin) + Math.abs(tMax))
      let tEval = t
      if (tEval < tMin - eps || tEval > tMax + eps) {
        if (!clampTime) {
          throw new DynamicMetricError('invalid-input', `Time ${t} outside slice range [${tMin}, ${tMax}]`, {t, tMin, tMax})
        }
      }
      tEval = Math.min(Math.max(tEval, tMin), tMax)

      // Binary search for bracket [idx, idx + 1]
      let lo = 0, hi = times.length - 2
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1
        if (times[mid]! <= tEval) lo = mid
        else hi = mid - 1
      }
      const t0 = times[lo]!, t1 = times[lo + 1]!
      const dt = t1 - t0
      const u = (tEval - t0) / dt

      trilinearSliceInto(grid, packedSlices[lo]!, x1, x2, x3, periodic, v0)
      trilinearSliceInto(grid, packedSlices[lo + 1]!, x1, x2, x3, periodic, v1)

      if (mode === 'hermite') {
        const u2 = u * u, u3 = u2 * u
        const h00 = 2 * u3 - 3 * u2 + 1
        const h10 = u3 - 2 * u2 + u
        const h01 = -2 * u3 + 3 * u2
        const h11 = u3 - u2
        const invDt = 1 / dt
        const dh00 = (6 * u2 - 6 * u) * invDt
        const dh10 = 3 * u2 - 4 * u + 1
        const dh01 = (-6 * u2 + 6 * u) * invDt
        const dh11 = 3 * u2 - 2 * u

        // Metric components [0..9] interpolated via cubic Hermite with rates [40..49]
        for (let m = 0; m < 10; m++) {
          const y0 = v0[m]!, y1 = v1[m]!
          const dy0 = v0[40 + m]!, dy1 = v1[40 + m]!
          vOut[m] = h00 * y0 + h10 * dt * dy0 + h01 * y1 + h11 * dt * dy1
          vOut[40 + m] = dh00 * y0 + dh10 * dy0 + dh01 * y1 + dh11 * dy1
        }
        // Spatial derivatives [10..39] blended linearly
        for (let m = 10; m < 40; m++) {
          vOut[m] = (1 - u) * v0[m]! + u * v1[m]!
        }
        unpackVectorToSample(vOut, out)
        // Guard SPD positivity: if Hermite overshoot breaks SPD or alpha <= 0, fall back to convex linear blend
        if (out.alpha > 0 && spatialDet(out) > 0 && out.g11 > 0 && out.g11 * out.g22 - out.g12 * out.g12 > 0) {
          return out
        }
      }

      // Linear blend fallback / linear mode
      for (let m = 0; m < 40; m++) {
        vOut[m] = (1 - u) * v0[m]! + u * v1[m]!
      }
      const invDt = 1 / dt
      for (let m = 0; m < 10; m++) {
        vOut[40 + m] = (v1[m]! - v0[m]!) * invDt
      }
      unpackVectorToSample(vOut, out)
      return out
    },
  }
}

export {gridCoordX, gridCoordY, gridCoordZ, sqrtGamma3D}
