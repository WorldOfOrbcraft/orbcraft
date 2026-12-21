import {AdaptiveKerrRadiation3D, type AdaptiveRadiationOptions, type RadiationPoint} from './adaptiveRadiation'
import type {RadiationOctant} from './adaptiveRadiationFaces'
import {scaleRadiation} from './coupledSpacetimeRadiation'
import {createKerrFluidMetricSample, type KerrFluidMetricSample, type MetricFieldKey3D} from './kerrFluidMetric'
import {kerrRadiationConserved, kerrRadiationFrame} from './kerrRadiationFrame'
import {isRealizableRadiation} from './radM1Closure'
import type {RadM1Conserved, RadM1Moments} from './radM1Types'
import {gridCoordX, gridCoordY, gridCoordZ, gridIndex} from './spacetimeInitialData'
import type {SpacetimeGrid} from './spacetimeTypes'

/** A uniform snapshot in the same Cartesian chart as the stationary octree. */
export interface UniformRadiationGeometry {
  readonly grid: SpacetimeGrid
  metricAt(i: number, j: number, k: number): Readonly<KerrFluidMetricSample>
}

export interface UniformRadiationSource extends UniformRadiationGeometry {
  radiationAt(i: number, j: number, k: number): Readonly<RadM1Moments> | undefined
}

export interface UniformRadiationTransfer {
  /** Local Eulerian moments in x-fastest order. */
  readonly moments: readonly Readonly<RadM1Moments>[]
  /** Cell-centre lookup for CoupledSpacetimeRadiationOptions.initialize. */
  initialize(x: number, y: number, z: number): RadM1Moments
}

const axes = [0, 1, 2] as const
const metricKeys: readonly MetricFieldKey3D[] = ['alpha', 'beta1', 'beta2', 'beta3', 'g11', 'g12', 'g13', 'g22', 'g23', 'g33']
const fields = ['eK', 'fx', 'fy', 'fz'] as const
const zero = (): RadM1Conserved => ({eK: 0, fx: 0, fy: 0, fz: 0})
const pointKey = (point: RadiationPoint) => point.join(',')
const octantKey = (level: number, index: RadiationPoint) => `${level}/${pointKey(index)}`

function addWeighted(target: RadM1Conserved, source: Readonly<RadM1Conserved>, weight: number) {
  for (const key of fields) target[key] += source[key] * weight
}

function decode(q: RadM1Conserved, metric: Readonly<KerrFluidMetricSample>, location: string): RadM1Moments {
  const frame = kerrRadiationFrame(metric)
  const r = scaleRadiation(q, 1 / frame.sqrtGamma)
  const E = (r.eK + metric.beta1 * r.fx + metric.beta2 * r.fy + metric.beta3 * r.fz) / metric.alpha
  const [fx, fy, fz] = frame.toLocalCovector(r.fx, r.fy, r.fz)
  const moments = {E, fx, fy, fz}
  if (!isRealizableRadiation(moments)) throw new RangeError(`Radiation AMR transfer is non-realizable at ${location}`)
  return moments
}

function forUniformCells(grid: SpacetimeGrid, visit: (i: number, j: number, k: number, p: number) => void) {
  for (let k = 0; k < grid.nz; k++) for (let j = 0; j < grid.ny; j++) for (let i = 0; i < grid.nx; i++)
    visit(i, j, k, gridIndex(grid, i, j, k))
}

function axisOverlaps(index: number, parts: number, count: number) {
  if (!Number.isSafeInteger(parts * count)) throw new RangeError('Radiation AMR overlap exceeds exact lattice size')
  // Both grids' bounds are integers on a common normalized lattice.
  const lower = index * count, upper = (index + 1) * count
  const overlaps: {cell: number; span: number}[] = []
  for (let cell = Math.floor(lower / parts); cell < Math.ceil(upper / parts); cell++) {
    const span = Math.min(upper, (cell + 1) * parts) - Math.max(lower, cell * parts)
    overlaps.push({cell, span})
  }
  return overlaps
}

function forLeafOverlaps(leaf: RadiationOctant, grid: SpacetimeGrid,
  visit: (p: number, uniformWeight: number, adaptiveWeight: number) => void,
) {
  const parts = 2 ** leaf.level
  const x = axisOverlaps(leaf.index[0], parts, grid.nx)
  const y = axisOverlaps(leaf.index[1], parts, grid.ny)
  const z = axisOverlaps(leaf.index[2], parts, grid.nz)
  for (const k of z) for (const j of y) for (const i of x) {
    visit(gridIndex(grid, i.cell, j.cell, k.cell),
      (i.span / parts) * (j.span / parts) * (k.span / parts),
      (i.span / grid.nx) * (j.span / grid.ny) * (k.span / grid.nz))
  }
}

/** Conservative snapshot exchange on a common Cartesian chart. Owns the octree's metric and construction options. */
export class RadiationAmrBridge {
  readonly adaptive: AdaptiveKerrRadiation3D
  readonly #options: AdaptiveRadiationOptions

  constructor(options: AdaptiveRadiationOptions) {
    if (/^(spherical-kerr-schild|boyer-lindquist)\(/.test(options.metric.name))
      throw new RangeError('Radiation AMR transfer requires a Cartesian metric')
    this.#options = {...options, lower: [...options.lower], upper: [...options.upper],
      periodic: options.periodic && [...options.periodic]}
    this.adaptive = new AdaptiveKerrRadiation3D(this.#options)
  }

  /** Project the current octree onto a uniform slice. */
  restrict(target: UniformRadiationGeometry): UniformRadiationTransfer {
    const grid = this.#checkedGrid(target)
    const density = Array.from({length: grid.totalPoints}, zero)
    const sample = createKerrFluidMetricSample()
    for (const leaf of this.adaptive.cells()) {
      const metric = this.#options.metric.sample(...leaf.center, sample)
      const q = scaleRadiation(leaf.radiation, kerrRadiationFrame(metric).sqrtGamma)
      forLeafOverlaps(leaf, grid, (p, weight) => addWeighted(density[p]!, q, weight))
    }
    const moments = new Array<Readonly<RadM1Moments>>(grid.totalPoints)
    forUniformCells(grid, (i, j, k, p) => {
      moments[p] = Object.freeze(decode(density[p]!, this.#uniformMetric(target, grid, i, j, k), `uniform cell ${i},${j},${k}`))
    })
    const lower = [grid.xMin, grid.yMin, grid.zMin]
    const widths = [grid.dx, grid.dy, grid.dz]
    const counts = [grid.nx, grid.ny, grid.nz]
    return {
      moments: Object.freeze(moments),
      initialize(x, y, z) {
        const coords = [x, y, z]
        const [i, j, k] = axes.map(d => {
          const position = (coords[d]! - lower[d]!) / widths[d]!
          const cell = Math.floor(position)
          if (!Number.isFinite(position) || cell < 0 || cell >= counts[d]! || Math.abs(position - cell - 0.5) > 1e-7)
            throw new RangeError('Radiation AMR initializer requires a uniform cell centre')
          return cell
        }) as [number, number, number]
        return {...moments[gridIndex(grid, i, j, k)]!}
      },
    }
  }

  /** Project onto the current octree topology and initialize a new adaptive solver and energy budget. */
  prolong(source: UniformRadiationSource): RadiationAmrBridge {
    const grid = this.#checkedGrid(source)
    const density = new Array<RadM1Conserved>(grid.totalPoints)
    forUniformCells(grid, (i, j, k, p) => {
      const metric = this.#uniformMetric(source, grid, i, j, k)
      const moments = source.radiationAt(i, j, k)
      if (!moments) throw new RangeError(`Missing uniform radiation at cell ${i},${j},${k}`)
      density[p] = scaleRadiation(kerrRadiationConserved(moments, metric), kerrRadiationFrame(metric).sqrtGamma)
    })
    const states = new Map<string, RadM1Moments>()
    const split = new Set<string>()
    const {lower, upper} = this.#options
    const extent = axes.map(d => upper[d] - lower[d])
    const sample = createKerrFluidMetricSample()
    for (const leaf of this.adaptive.cells()) {
      const q = zero()
      forLeafOverlaps(leaf, grid, (p, _uniformWeight, weight) => addWeighted(q, density[p]!, weight))
      const metric = this.#options.metric.sample(...leaf.center, sample)
      const centerKey = pointKey(leaf.center)
      if (states.has(centerKey)) throw new RangeError('Radiation AMR leaf centres are indistinguishable')
      states.set(centerKey, decode(q, metric, `octree leaf ${octantKey(leaf.level, leaf.index)}`))
      let index = leaf.index
      for (let level = leaf.level - 1; level >= 0; level--) {
        index = [Math.floor(index[0] / 2), Math.floor(index[1] / 2), Math.floor(index[2] / 2)]
        const center = axes.map(d => lower[d] + (index[d] + 0.5) * 2 ** -level * extent[d]!) as [number, number, number]
        const key = octantKey(level, center)
        if (split.has(key)) break
        split.add(key)
      }
    }
    return new RadiationAmrBridge({
      ...this.#options,
      initial: (...center) => {
        const moments = states.get(pointKey(center))
        if (!moments) throw new RangeError('Radiation AMR could not reconstruct the leaf topology')
        return moments
      },
      refineInitial: (center, level) => split.has(octantKey(level, center)),
    })
  }

  #checkedGrid({grid}: UniformRadiationGeometry): SpacetimeGrid {
    const lower = [grid.xMin, grid.yMin, grid.zMin]
    const upper = [grid.xMax, grid.yMax, grid.zMax]
    const counts = [grid.nx, grid.ny, grid.nz]
    const widths = [grid.dx, grid.dy, grid.dz]
    const volume = grid.dx * grid.dy * grid.dz
    if (!Number.isSafeInteger(grid.totalPoints) || grid.totalPoints > 0xffffffff ||
      grid.totalPoints !== grid.nx * grid.ny * grid.nz ||
      !(volume > 0 && Number.isFinite(volume)) ||
      axes.some(d => lower[d] !== this.#options.lower[d] || upper[d] !== this.#options.upper[d] ||
        !Number.isSafeInteger(counts[d]) || counts[d]! < 1 || !Number.isFinite(widths[d]) || widths[d]! <= 0 ||
        widths[d] !== (upper[d]! - lower[d]!) / counts[d]!))
      throw new RangeError('Radiation AMR transfer requires matching Cartesian grid bounds and valid uniform spacing')
    return {...grid}
  }

  #uniformMetric(view: UniformRadiationGeometry, grid: SpacetimeGrid, i: number, j: number, k: number) {
    const reference = this.#options.metric.sample(gridCoordX(grid, i), gridCoordY(grid, j), gridCoordZ(grid, k),
      createKerrFluidMetricSample())
    const metric = view.metricAt(i, j, k)
    if (metricKeys.some(key => !Number.isFinite(reference[key]) || !Number.isFinite(metric[key]) ||
      Math.abs(reference[key] - metric[key]) > 1e-10 * Math.max(1, Math.abs(reference[key]), Math.abs(metric[key]))))
      throw new RangeError(`Incompatible radiation AMR metric at uniform cell ${i},${j},${k}`)
    return metric
  }
}
