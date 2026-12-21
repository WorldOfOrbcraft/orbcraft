import {DynamicMetricError, type DynamicMetricSample} from './dynamicMetricTypes'
import {cholesky3x3, isValidKerrFluidMetricSample} from './kerrFluidMetric'
import {kerrRadiationConserved, kerrRadiationFrame} from './kerrRadiationFrame'
import {isRealizableRadiation} from './radM1Closure'
import type {RadM1Closure, RadM1Conserved, RadM1ImplicitOptions, RadM1Moments, RadM1ThermalModel} from './radM1Types'
import type {SpacetimeGrid} from './spacetimeTypes'

export interface CoupledSpacetimeRadiationOptions {
  /** Positive Eulerian energy and local orthonormal flux at each cell centre. */
  readonly initialize: (x: number, y: number, z: number) => RadM1Moments
  readonly closure?: RadM1Closure
  /** Optional backward-Euler matter exchange at the final metric. */
  readonly exchange?: {
    readonly thermal: RadM1ThermalModel
    readonly implicit?: Omit<RadM1ImplicitOptions, 'closure'>
  }
}

const momentumKeys = ['fx', 'fy', 'fz'] as const
const keys = ['eK', ...momentumKeys] as const
const axes = [0, 1, 2] as const
// Each axis stores four densitized fluxes and the coordinate speed per cell.
const faceWidth = 5

function radiationPressure(m: RadM1Moments, magnitude: number, closure: RadM1Closure) {
  const {E, fx, fy, fz} = m
  // Match the streaming override in evaluateKerrRadiation, including operation order.
  if (closure !== 'eddington' && magnitude === E) {
    return {pxx: (fx / E) * fx, pxy: (fx / E) * fy, pxz: (fx / E) * fz,
      pyy: (fy / E) * fy, pyz: (fy / E) * fz, pzz: (fz / E) * fz}
  }
  // Same coefficients as m1PressureCoefficients with the already validated norm.
  let A: number, B: number
  if (closure === 'eddington') {
    A = 1 / 3
    B = 0
  } else if (closure === 'minerbo') {
    const f = Math.min(magnitude / E, 1), f2 = f * f
    B = 0.2 * (3 - f + 3 * f2)
    A = (1 - B * f2) / 3
  } else {
    const gap = Math.max(0, ((E - magnitude) / E) * (1 + magnitude / E))
    const s = Math.sqrt(1 + 3 * gap)
    A = gap / (1 + s)
    B = 3 / (2 + s)
  }
  const iso = A * E, k = B / E
  return {pxx: iso + k * fx * fx, pxy: k * fx * fy, pxz: k * fx * fz,
    pyy: iso + k * fy * fy, pyz: k * fy * fz, pzz: iso + k * fz * fz}
}

export function scaleRadiation(q: Readonly<RadM1Conserved>, scale: number): RadM1Conserved {
  return {eK: q.eK * scale, fx: q.fx * scale, fy: q.fy * scale, fz: q.fz * scale}
}

export function readRadiationCell(q: Readonly<RadM1Conserved>, metric: DynamicMetricSample) {
  const frame = kerrRadiationFrame(metric)
  const conserved = scaleRadiation(q, 1 / frame.sqrtGamma)
  const E = (conserved.eK + metric.beta1 * conserved.fx + metric.beta2 * conserved.fy + metric.beta3 * conserved.fz) / metric.alpha
  const [fx, fy, fz] = frame.toLocalCovector(conserved.fx, conserved.fy, conserved.fz)
  const moments = {E, fx, fy, fz}
  if (!isRealizableRadiation(moments)) {
    throw new DynamicMetricError('non-realizable', 'Coupled radiation requires finite E > 0 and |F| <= E', {E, fx, fy, fz})
  }
  return {conserved, moments, volume: frame.sqrtGamma}
}

export function initializeRadiationCell(moments: RadM1Moments, metric: DynamicMetricSample): RadM1Conserved {
  if (!isRealizableRadiation(moments)) {
    throw new DynamicMetricError('non-realizable', 'Coupled radiation initializer requires finite E > 0 and |F| <= E')
  }
  const q = scaleRadiation(kerrRadiationConserved(moments, metric), kerrRadiationFrame(metric).sqrtGamma)
  readRadiationCell(q, metric)
  return q
}

export class CoupledRadiationStage {
  readonly rhs: RadM1Conserved[]
  readonly #faces: readonly [Float64Array, Float64Array, Float64Array]
  readonly #triad = new Float64Array(6)
  readonly #maxSpeed = [0, 0, 0]
  #work = 0

  constructor(readonly grid: SpacetimeGrid, readonly closure: RadM1Closure) {
    this.rhs = new Array(grid.totalPoints)
    const length = grid.totalPoints * faceWidth
    this.#faces = [new Float64Array(length), new Float64Array(length), new Float64Array(length)]
  }

  sample(index: number, q: Readonly<RadM1Conserved>, metric: DynamicMetricSample): RadM1Moments {
    const l = this.#triad
    if (!isValidKerrFluidMetricSample(metric) || !cholesky3x3(metric, l)) {
      throw new RangeError('Invalid stationary metric for radiation')
    }
    const {alpha, beta1, beta2, beta3, dAlpha, dBeta, dGamma,
      dtAlpha, dtBeta1, dtBeta2, dtBeta3, dtG11, dtG12, dtG13, dtG22, dtG23, dtG33} = metric
    const a = l[0]!, b = l[1]!, c = l[2]!, d = l[3]!, e = l[4]!, f = l[5]!
    const volume = a * c * f, inverseVolume = 1 / volume
    const F1 = q.fx * inverseVolume, F2 = q.fy * inverseVolume, F3 = q.fz * inverseVolume
    const E = (q.eK * inverseVolume + beta1 * F1 + beta2 * F2 + beta3 * F3) / alpha
    const fx = F1 / a, fy = (F2 - b * fx) / c, fz = (F3 - d * fx - e * fy) / f
    const magnitude = Math.hypot(fx, fy, fz)
    if (!(E > 0 && Number.isFinite(E + fx + fy + fz) && magnitude <= E)) {
      throw new DynamicMetricError('non-realizable', 'Coupled radiation requires finite E > 0 and |F| <= E', {E, fx, fy, fz})
    }
    if (!Number.isFinite(dtAlpha + dtBeta1 + dtBeta2 + dtBeta3 + dtG11 + dtG12 + dtG13 + dtG22 + dtG23 + dtG33)) {
      throw new DynamicMetricError('invalid-metric', 'Invalid DynamicMetricSample for radiation evaluation')
    }
    const moments = {E, fx, fy, fz}
    const {pxx, pxy, pxz, pyy, pyz, pzz} = radiationPressure(moments, magnitude, this.closure)
    const upperF3 = fz / f, upperF2 = (fy - e * upperF3) / c, upperF1 = (fx - b * upperF2 - d * upperF3) / a

    let p11 = 0, p12 = 0, p13 = 0, p22 = 0, p23 = 0, p33 = 0
    const offset = index * faceWidth
    for (let axis = 0; axis < 3; axis++) {
      // Transform the pressure's first index with L⁻¹. The face flux
      // lowers the second index with L, while the source raises it with L⁻ᵀ.
      const x = (axis === 0 ? 1 : 0) / a
      const y = ((axis === 1 ? 1 : 0) - b * x) / c
      const z = ((axis === 2 ? 1 : 0) - d * x - e * y) / f
      const px = x * pxx + y * pxy + z * pxz
      const py = x * pxy + y * pyy + z * pyz
      const pz = x * pxz + y * pyz + z * pzz
      const pUpperZ = pz / f
      if (axis === 0) {
        p12 = (py - e * pUpperZ) / c
        p11 = (px - b * p12 - d * pUpperZ) / a
        p13 = pUpperZ
      } else if (axis === 1) {
        p22 = (py - e * pUpperZ) / c
        p23 = pUpperZ
      } else {
        p33 = pUpperZ
      }

      const shift = axis === 0 ? beta1 : axis === 1 ? beta2 : beta3
      const upperF = axis === 0 ? upperF1 : axis === 1 ? upperF2 : upperF3
      const fluxX = alpha * (a * px) - shift * F1
      const fluxY = alpha * (b * px + c * py) - shift * F2
      const fluxZ = alpha * (d * px + e * py + f * pz) - shift * F3
      const fluxE = alpha * (alpha * upperF - shift * E) - beta1 * fluxX - beta2 * fluxY - beta3 * fluxZ
      const speed = Math.abs(shift) + alpha * Math.hypot(x, y, z)
      const face = this.#faces[axis]!
      face[offset] = volume * fluxE
      face[offset + 1] = volume * fluxX
      face[offset + 2] = volume * fluxY
      face[offset + 3] = volume * fluxZ
      face[offset + 4] = speed
      this.#maxSpeed[axis] = Math.max(this.#maxSpeed[axis]!, speed)
    }

    const timePressure = p11 * dtG11 + p22 * dtG22 + p33 * dtG33 + 2 * (p12 * dtG12 + p13 * dtG13 + p23 * dtG23)
    const energy = (E * dtAlpha - (F1 * dtBeta1 + F2 * dtBeta2 + F3 * dtBeta3) - 0.5 * alpha * timePressure) * volume
    const source = {eK: energy, fx: 0, fy: 0, fz: 0}
    for (let axis = 0; axis < 3; axis++) {
      const db = 3 * axis, dg = 6 * axis
      const spatialPressure = p11 * dGamma[dg]! + p22 * dGamma[dg + 3]! + p33 * dGamma[dg + 5]!
        + 2 * (p12 * dGamma[dg + 1]! + p13 * dGamma[dg + 2]! + p23 * dGamma[dg + 4]!)
      source[momentumKeys[axis]!] = (-E * dAlpha[axis]! + F1 * dBeta[db]! + F2 * dBeta[db + 1]!
        + F3 * dBeta[db + 2]! + 0.5 * alpha * spatialPressure) * volume
    }
    this.rhs[index] = source
    this.#work += energy
    return moments
  }

  get courantRate(): number {
    const {dx, dy, dz} = this.grid
    return this.#maxSpeed[0]! / dx + this.#maxSpeed[1]! / dy + this.#maxSpeed[2]! / dz
  }

  get metricWork(): number {
    return this.#work * this.grid.dx * this.grid.dy * this.grid.dz
  }

  addPeriodicFluxes(q: readonly RadM1Conserved[]): void {
    const {nx, ny, nz, dx, dy, dz} = this.grid
    const counts = [nx, ny, nz]
    const strides = [1, nx, nx * ny]
    const widths = [dx, dy, dz]
    for (const d of axes) {
      const stride = strides[d]!, count = counts[d]!, invDx = 1 / widths[d]!, face = this.#faces[d]
      const wrap = (count - 1) * stride, period = count * stride
      let wrapStart = wrap, wrapEnd = period
      for (let p = 0, left = 0; p < q.length; p++, left += faceWidth) {
        if (p === wrapEnd) {
          wrapStart += period
          wrapEnd += period
        }
        const neighbor = p >= wrapStart ? p - wrap : p + stride
        const right = neighbor * faceWidth
        const speed = Math.max(face[left + 4]!, face[right + 4]!)
        const qL = q[p]!, qR = q[neighbor]!
        const rhsL = this.rhs[p]!, rhsR = this.rhs[neighbor]!
        const energy = 0.5 * (face[left]! + face[right]! - speed * (qR.eK - qL.eK)) * invDx
        const momentumX = 0.5 * (face[left + 1]! + face[right + 1]! - speed * (qR.fx - qL.fx)) * invDx
        const momentumY = 0.5 * (face[left + 2]! + face[right + 2]! - speed * (qR.fy - qL.fy)) * invDx
        const momentumZ = 0.5 * (face[left + 3]! + face[right + 3]! - speed * (qR.fz - qL.fz)) * invDx
        rhsL.eK -= energy
        rhsR.eK += energy
        rhsL.fx -= momentumX
        rhsR.fx += momentumX
        rhsL.fy -= momentumY
        rhsR.fy += momentumY
        rhsL.fz -= momentumZ
        rhsR.fz += momentumZ
      }
    }
  }
}

export function combineRadiationStages(
  base: readonly RadM1Conserved[], stages: readonly CoupledRadiationStage[], weights: readonly number[], dt: number,
): RadM1Conserved[] {
  return base.map((q, p) => {
    const next = {...q}
    for (let s = 0; s < weights.length; s++) {
      const rhs = stages[s]!.rhs[p]!, scale = weights[s]! * dt
      for (const key of keys) next[key] += scale * rhs[key]
    }
    return next
  })
}
