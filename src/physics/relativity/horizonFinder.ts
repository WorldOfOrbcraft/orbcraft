import {SYM3, symmetric3Invert} from './spacetimeBssn'
import {gridIndex} from './spacetimeInitialData'
import {FIELD_AXX, FIELD_GXX, FIELD_K, FIELD_W, type SpacetimeGrid} from './spacetimeTypes'

type Point = readonly [number, number, number]

export interface HorizonSlice {
  readonly grid: SpacetimeGrid
  snapshotFields(): readonly Float64Array[]
}

export interface SphericalHorizonOptions {
  readonly center?: Point
  /** Number of equal-area latitude bands, with twice as many azimuth samples per band. */
  readonly latitudeBands?: number
}

export interface SphericalHorizonDiagnostic {
  readonly center: Point
  readonly radius: number
  readonly area: number
  readonly irreducibleMass: number
  readonly meanExpansion: number
  readonly rmsExpansion: number
  readonly maxAbsExpansion: number
  readonly sampleCount: number
}

export interface SphericalHorizonSearchOptions extends SphericalHorizonOptions {
  readonly minRadius: number
  readonly maxRadius: number
  readonly radialIntervals?: number
  readonly radiusTolerance?: number
  /** Maximum permitted absolute expansion at any angular sample. */
  readonly expansionTolerance?: number
}

export type SphericalHorizonSearchResult =
  | {readonly status: 'found' | 'residual-too-large'; readonly surface: SphericalHorizonDiagnostic}
  | {readonly status: 'no-bracket'}

function cubicStencil(coordinate: number, first: number, spacing: number, count: number) {
  const index = (coordinate - first) / spacing
  const cell = Math.min(Math.floor(index), count - 3)
  if (index < 1 || index > count - 2) {
    throw new RangeError('Horizon samples must remain inside the complete cubic interpolation stencil')
  }
  const t = index - cell
  const t2 = t * t
  const t3 = t2 * t
  return {
    start: cell - 1,
    weights: [-t / 2 + t2 - t3 / 2, 1 - 2.5 * t2 + 1.5 * t3,
      t / 2 + 2 * t2 - 1.5 * t3, -t2 / 2 + t3 / 2],
    derivatives: [-0.5 + 2 * t - 1.5 * t2, -5 * t + 4.5 * t2,
      0.5 + 4 * t - 4.5 * t2, -t + 1.5 * t2].map(value => value / spacing),
  }
}

function createSphereSampler(slice: HorizonSlice, options: SphericalHorizonOptions) {
  const {grid} = slice
  const center = options.center ?? grid.center
  const bands = options.latitudeBands ?? 12
  if (!center.every(Number.isFinite) || !Number.isSafeInteger(bands) || bands < 2 || bands > 256) {
    throw new RangeError('Horizon center must be finite and latitudeBands must be an integer from 2 to 256')
  }
  const fields = slice.snapshotFields()
  if ([grid.nx, grid.ny, grid.nz].some(size => size < 4) || fields.length <= FIELD_AXX + 5 ||
    fields.slice(FIELD_W, FIELD_AXX + 6).some(field => field.length !== grid.totalPoints)) {
    throw new RangeError('Horizon diagnostics require BSSN fields on a grid with at least four cells per axis')
  }
  const directions: Point[] = []
  for (let band = 0; band < bands; band++) {
    const z = -1 + (2 * band + 1) / bands
    const xy = Math.sqrt(1 - z * z)
    for (let j = 0; j < 2 * bands; j++) {
      const azimuth = Math.PI * (j + 0.5) / bands
      directions.push([xy * Math.cos(azimuth), xy * Math.sin(azimuth), z])
    }
  }

  const values = new Float64Array(FIELD_AXX + 6)
  const gradient = [new Float64Array(FIELD_K), new Float64Array(FIELD_K), new Float64Array(FIELD_K)]
  const inverse = new Float64Array(6)
  const normal = new Float64Array(3)
  const axes = [0, 1, 2] as const

  return (radius: number): SphericalHorizonDiagnostic => {
    const room = Math.min(
      center[0] - grid.xMin - 1.5 * grid.dx, grid.xMax - center[0] - 1.5 * grid.dx,
      center[1] - grid.yMin - 1.5 * grid.dy, grid.yMax - center[1] - 1.5 * grid.dy,
      center[2] - grid.zMin - 1.5 * grid.dz, grid.zMax - center[2] - 1.5 * grid.dz,
    )
    if (!(radius > 0 && radius <= room)) {
      throw new RangeError('Horizon sphere must have positive radius and fit inside the interpolation domain')
    }
    let area = 0
    let meanExpansion = 0
    let sumSquared = 0
    let maxAbsExpansion = 0
    for (const n of directions) {
      const x = cubicStencil(center[0] + radius * n[0], grid.xMin + grid.dx / 2, grid.dx, grid.nx)
      const y = cubicStencil(center[1] + radius * n[1], grid.yMin + grid.dy / 2, grid.dy, grid.ny)
      const z = cubicStencil(center[2] + radius * n[2], grid.zMin + grid.dz / 2, grid.dz, grid.nz)
      values.fill(0)
      for (const component of gradient) component.fill(0)
      for (let k = 0; k < 4; k++) {
        for (let j = 0; j < 4; j++) {
          for (let i = 0; i < 4; i++) {
            const p = gridIndex(grid, x.start + i, y.start + j, z.start + k)
            const wx = x.weights[i]!, wy = y.weights[j]!, wz = z.weights[k]!
            for (let field = FIELD_W; field < values.length; field++) {
              const v = fields[field]![p]!
              values[field]! += wx * wy * wz * v
              if (field < FIELD_K) {
                gradient[0]![field]! += x.derivatives[i]! * wy * wz * v
                gradient[1]![field]! += wx * y.derivatives[j]! * wz * v
                gradient[2]![field]! += wx * wy * z.derivatives[k]! * v
              }
            }
          }
        }
      }
      const w = values[FIELD_W]!
      const det = symmetric3Invert(
        values[FIELD_GXX]!, values[FIELD_GXX + 1]!, values[FIELD_GXX + 2]!,
        values[FIELD_GXX + 3]!, values[FIELD_GXX + 4]!, values[FIELD_GXX + 5]!, inverse, 0,
      )
      if (!(w > 0) || !(det > 0)) throw new RangeError('Invalid BSSN geometry on the sampled horizon sphere')
      let normSquared = 0
      for (const i of axes) {
        normal[i] = axes.reduce<number>((sum, j) => sum + inverse[SYM3[i]![j]]! * n[j], 0)
        normSquared += n[i] * normal[i]!
      }
      const norm = Math.sqrt(normSquared)
      for (const i of axes) normal[i]! /= norm
      let meanCurvature = 0
      let expansion = -2 * values[FIELD_K]! / 3
      for (const i of axes) {
        expansion -= 2 * normal[i]! * gradient[i]![FIELD_W]!
        for (const j of axes) {
          const ij = SYM3[i]![j]
          let covariantHessian = ((i === j ? 1 : 0) - n[i] * n[j]) / radius
          for (const k of axes) {
            covariantHessian -= norm * normal[k]! / 2 * (
              gradient[i]![FIELD_GXX + SYM3[j]![k]]! +
              gradient[j]![FIELD_GXX + SYM3[i]![k]]! -
              gradient[k]![FIELD_GXX + ij]!
            )
          }
          const normalProduct = normal[i]! * normal[j]!
          meanCurvature += (inverse[ij]! - normalProduct) * covariantHessian / norm
          expansion += values[FIELD_AXX + ij]! * normalProduct
        }
      }
      expansion += w * meanCurvature
      const areaDensity = radius ** 2 * Math.sqrt(det) * norm / w ** 2
      if (!Number.isFinite(expansion) || !Number.isFinite(areaDensity)) {
        throw new RangeError('Non-finite apparent horizon diagnostic on the sampled sphere')
      }
      area += areaDensity
      meanExpansion += expansion
      sumSquared += expansion ** 2
      maxAbsExpansion = Math.max(maxAbsExpansion, Math.abs(expansion))
    }
    const sampleCount = directions.length
    area *= 4 * Math.PI / sampleCount
    return {
      center: [...center], radius, area, irreducibleMass: Math.sqrt(area / (16 * Math.PI)),
      meanExpansion: meanExpansion / sampleCount, rmsExpansion: Math.sqrt(sumSquared / sampleCount),
      maxAbsExpansion, sampleCount,
    }
  }
}

/** Outgoing expansion and proper area of a coordinate sphere on one BSSN slice. */
export function diagnoseSphericalHorizon(
  slice: HorizonSlice, radius: number, options: SphericalHorizonOptions = {},
): SphericalHorizonDiagnostic {
  return createSphereSampler(slice, options)(radius)
}

/** Search inward for the outermost sampled sign change of the mean expansion. */
export function findSphericalHorizon(slice: HorizonSlice, options: SphericalHorizonSearchOptions): SphericalHorizonSearchResult {
  const {minRadius, maxRadius, radialIntervals = 24, expansionTolerance = 1e-3} = options
  const radiusTolerance = options.radiusTolerance ?? maxRadius * 1e-8
  if (!(minRadius > 0 && maxRadius > minRadius && Number.isFinite(maxRadius)) ||
    !Number.isSafeInteger(radialIntervals) || radialIntervals < 1 || radialIntervals > 4096 ||
    !(Number.isFinite(radiusTolerance) && radiusTolerance > 0) ||
    !(Number.isFinite(expansionTolerance) && expansionTolerance > 0)) {
    throw new RangeError('Invalid spherical horizon search bounds, intervals, or tolerances')
  }
  const sample = createSphereSampler(slice, options)
  const assess = (surface: SphericalHorizonDiagnostic): SphericalHorizonSearchResult => ({
    status: surface.maxAbsExpansion <= expansionTolerance ? 'found' : 'residual-too-large',
    surface,
  })
  let outer = sample(maxRadius)
  for (let step = 1; step <= radialIntervals; step++) {
    if (outer.meanExpansion === 0) return assess(outer)
    let inner = sample(step === radialIntervals ? minRadius : maxRadius - (maxRadius - minRadius) * step / radialIntervals)
    if (inner.meanExpansion === 0) return assess(inner)
    if (Math.sign(inner.meanExpansion) === Math.sign(outer.meanExpansion)) {
      outer = inner
      continue
    }
    while (outer.radius - inner.radius > radiusTolerance) {
      const radius = inner.radius + (outer.radius - inner.radius) / 2
      if (radius === inner.radius || radius === outer.radius) break
      const middle = sample(radius)
      if (middle.meanExpansion === 0) return assess(middle)
      if (Math.sign(middle.meanExpansion) === Math.sign(inner.meanExpansion)) inner = middle
      else outer = middle
    }
    return assess(Math.abs(inner.meanExpansion) < Math.abs(outer.meanExpansion) ? inner : outer)
  }
  return {status: 'no-bracket'}
}
