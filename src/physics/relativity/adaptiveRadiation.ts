import type {RadM1Closure, RadM1Conserved, RadM1Moments} from './radM1Types'
import {copyKerrFluidMetricSample, createKerrFluidMetricSample, type KerrFluidMetric, type KerrFluidMetricSample} from './kerrFluidMetric'
import {kerrRadiationConserved, kerrRadiationFrame} from './kerrRadiationFrame'
import {evaluateKerrRadiation} from './kerrRadiationFlux'
import {radiationFaces, type RadiationFace, type RadiationOctant, type RadiationPoint} from './adaptiveRadiationFaces'

export type {RadiationPoint} from './adaptiveRadiationFaces'

const fields = ['eK', 'fx', 'fy', 'fz'] as const
const zero = (): RadM1Conserved => ({eK: 0, fx: 0, fy: 0, fz: 0})
type Direction = readonly [boolean, boolean, boolean]

export interface AdaptiveRadiationOptions {
  lower: RadiationPoint
  upper: RadiationPoint
  metric: KerrFluidMetric
  initial: (x: number, y: number, z: number) => RadM1Moments
  minLevel?: number
  maxLevel?: number
  /** Maximum leaf count, including temporary refinement before coarsening. */
  maxCells?: number
  periodic?: Direction
  cfl?: number
  closure?: RadM1Closure
  /** Split initial octants before sampling their cell centers. */
  refineInitial?: (center: RadiationPoint, level: number) => boolean
}

export interface AdaptiveRadiationCell extends RadiationOctant {
  center: RadiationPoint
  coordinateVolume: number
  radiation: Readonly<RadM1Conserved>
}

export type RadiationAdaptDecision = 'refine' | 'coarsen' | 'keep'

interface Leaf extends RadiationOctant {
  center: RadiationPoint
  volume: number
  metric: KerrFluidMetricSample
  frame: ReturnType<typeof kerrRadiationFrame>
  density: RadM1Conserved
  speeds: RadiationPoint
}

function octantChildren({level, index: [x, y, z]}: RadiationOctant): RadiationOctant[] {
  const children: RadiationOctant[] = []
  for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) for (let k = 0; k < 2; k++) {
    children.push({level: level + 1, index: [2 * x + i, 2 * y + j, 2 * z + k]})
  }
  return children
}

function scale(r: RadM1Conserved, factor: number): RadM1Conserved {
  return {eK: r.eK * factor, fx: r.fx * factor, fy: r.fy * factor, fz: r.fz * factor}
}

function realizable(density: RadM1Conserved, leaf: Leaf): boolean {
  const r = scale(density, 1 / leaf.frame.sqrtGamma)
  const g = leaf.metric
  const E = (r.eK + g.beta1 * r.fx + g.beta2 * r.fy + g.beta3 * r.fz) / g.alpha
  return Number.isFinite(E) && E > 0 && Math.hypot(...leaf.frame.toLocalCovector(r.fx, r.fy, r.fz)) <= E
}

/** Transparent grey M1 on a stationary metric and a Cartesian octree. */
export class AdaptiveKerrRadiation3D {
  private readonly extent: RadiationPoint
  private readonly lower: RadiationPoint
  private readonly minLevel: number
  private readonly maxLevel: number
  private readonly cfl: number
  private readonly maxCells: number
  private readonly periodic: Direction
  private readonly metric: KerrFluidMetric
  private readonly closure: RadM1Closure | undefined
  private leaves: Leaf[] = []
  private faces: RadiationFace[] = []
  private maxDt = 0
  private elapsed = 0
  private netOutward = 0
  private readonly initialEnergy: number

  constructor(options: AdaptiveRadiationOptions) {
    this.lower = [...options.lower]
    const width = (d: 0 | 1 | 2) => options.upper[d] - options.lower[d]
    this.extent = [width(0), width(1), width(2)]
    this.minLevel = options.minLevel ?? 0
    this.maxCells = options.maxCells ?? 131072
    this.maxLevel = options.maxLevel ?? Math.max(this.minLevel, 4)
    this.cfl = options.cfl ?? 0.4
    this.periodic = options.periodic ? [...options.periodic] : [false, false, false]
    this.metric = options.metric
    this.closure = options.closure
    if (!this.extent.every(h => Number.isFinite(h) && h > 0) ||
        !Number.isInteger(this.minLevel) || !Number.isInteger(this.maxLevel) ||
        this.minLevel < 0 || this.minLevel > this.maxLevel || this.maxLevel > 20 ||
        !(this.cfl > 0 && this.cfl <= 1)) throw new RangeError('Invalid radiation octree bounds, levels, or CFL')

    if (!Number.isSafeInteger(this.maxCells) || this.maxCells < 8**this.minLevel)
      throw new RangeError('Radiation octree exceeds maxCells at initial level')
    let required = 1
    const visit = (octant: RadiationOctant) => {
      const center = this.center(octant)
      if (octant.level < this.minLevel ||
          (octant.level < this.maxLevel && options.refineInitial?.([...center], octant.level))) {
        required += 7
        if (required > this.maxCells) throw new RangeError('Initial refinement exceeds maxCells')
        for (const child of octantChildren(octant)) visit(child)
      } else {
        const leaf = this.makeLeaf(octant)
        leaf.density = scale(kerrRadiationConserved(options.initial(...center), leaf.metric), leaf.frame.sqrtGamma)
        if (!realizable(leaf.density, leaf)) throw new RangeError('Non-realizable initial radiation in coordinate frame')
        this.leaves.push(leaf)
      }
    }
    visit({level: 0, index: [0, 0, 0]})
    this.setLeaves(this.leaves)
    this.initialEnergy = this.integratedRadiation().eK
  }

  get time(): number { return this.elapsed }
  get cellCount(): number { return this.leaves.length }
  stableStep(): number { return this.maxDt }

  cells(): AdaptiveRadiationCell[] {
    return this.leaves.map(leaf => this.snapshot(leaf))
  }

  integratedRadiation(): RadM1Conserved {
    const integrated = zero()
    for (const leaf of this.leaves) {
      for (const field of fields) integrated[field] += leaf.volume * leaf.density[field]
    }
    return integrated
  }

  energyBudget() {
    const energy = this.integratedRadiation().eK
    return {energy, initial: this.initialEnergy, netOutward: this.netOutward,
      residual: energy - this.initialEnergy + this.netOutward}
  }

  /** Regrid by one level per call. Restriction requires eight marked siblings. */
  adapt(mark: (cell: AdaptiveRadiationCell) => RadiationAdaptDecision) {
    const next: Leaf[] = []
    const groups = new Map<string, {octant: RadiationOctant; children: Leaf[]}>()
    let refined = 0, coarsened = 0
    for (const leaf of this.leaves) {
      const decision = mark(this.snapshot(leaf))
      if (decision === 'refine' && leaf.level < this.maxLevel) {
        if (this.leaves.length+7*(refined+1)>this.maxCells)
          throw new RangeError('Radiation refinement exceeds maxCells')
        const children = octantChildren(leaf).map(octant => this.makeLeaf(octant, leaf.density))
        if (children.every(child => realizable(child.density, child))) {
          next.push(...children)
          refined++
          continue
        }
      }
      if (decision === 'coarsen' && leaf.level > this.minLevel) {
        const [x, y, z] = leaf.index
        const octant: RadiationOctant = {level: leaf.level - 1,
          index: [Math.floor(x / 2), Math.floor(y / 2), Math.floor(z / 2)]}
        const key = `${octant.level}/${octant.index.join('/')}`
        const group = groups.get(key) ?? {octant, children: []}
        group.children.push(leaf)
        groups.set(key, group)
      } else {
        next.push(leaf)
      }
    }
    for (const {octant, children} of groups.values()) {
      if (children.length === 8) {
        const density = zero()
        for (const child of children) for (const field of fields) density[field] += child.density[field] / 8
        const parent = this.makeLeaf(octant, density)
        if (realizable(parent.density, parent)) {
          next.push(parent)
          coarsened++
          continue
        }
      }
      next.push(...children)
    }
    if (refined || coarsened) this.setLeaves(next)
    return {refined, coarsened, cells: this.cellCount}
  }

  /** Regrid from current relative Eulerian energy jumps, with separate thresholds for hysteresis. */
  adaptEnergy(refineAbove: number, coarsenBelow: number) {
    if (!(coarsenBelow >= 0 && coarsenBelow < refineAbove && refineAbove <= 1))
      throw new RangeError('Require 0 <= coarsenBelow < refineAbove <= 1')
    const energy = this.leaves.map(({density: r, metric: g, frame}) =>
      (r.eK + g.beta1 * r.fx + g.beta2 * r.fy + g.beta3 * r.fz) / g.alpha / frame.sqrtGamma)
    const jumps = this.leaves.map(() => 0)
    for (const {left, right} of this.faces) {
      if (left === undefined || right === undefined) continue
      const a = energy[left]!, b = energy[right]!
      const jump = Math.abs(a - b) / Math.max(a, b)
      jumps[left] = Math.max(jumps[left]!, jump)
      jumps[right] = Math.max(jumps[right]!, jump)
    }
    let i = 0
    return this.adapt(() => {
      const jump = jumps[i++]!
      return jump > refineAbove ? 'refine' : jump < coarsenBelow ? 'coarsen' : 'keep'
    })
  }

  step(dt = this.stableStep()): number {
    if (!(dt > 0 && dt <= this.maxDt && Number.isFinite(dt))) throw new RangeError('Radiation octree CFL violation')
    const data = this.leaves.map(leaf => evaluateKerrRadiation(
      scale(leaf.density, 1 / leaf.frame.sqrtGamma), leaf.metric, this.closure))
    const rhs = this.leaves.map((leaf, i) => scale(data[i]!.source, leaf.volume * leaf.frame.sqrtGamma))
    let outwardRate = 0
    for (const {axis, left, right, area} of this.faces) {
      if (left === right) continue
      const l = left ?? right!, r = right ?? left!
      const a = Math.max(this.leaves[l]!.speeds[axis], this.leaves[r]!.speeds[axis])
      for (const field of fields) {
        const fL = this.leaves[l]!.frame.sqrtGamma * data[l]!.fluxes[axis][field]
        const fR = this.leaves[r]!.frame.sqrtGamma * data[r]!.fluxes[axis][field]
        const delta = this.leaves[r]!.density[field] - this.leaves[l]!.density[field]
        const rate = area * 0.5 * (fL + fR - a * delta)
        if (left !== undefined) rhs[left]![field] -= rate
        else if (field === 'eK') outwardRate -= rate
        if (right !== undefined) rhs[right]![field] += rate
        else if (field === 'eK') outwardRate += rate
      }
    }
    const next = this.leaves.map((leaf, i) => {
      const density = {...leaf.density}
      for (const field of fields) density[field] += dt / leaf.volume * rhs[i]![field]
      if (!realizable(density, leaf)) throw new RangeError('Radiation octree update is non-realizable')
      return {...leaf, density}
    })
    this.leaves = next
    this.elapsed += dt
    this.netOutward += dt * outwardRate
    return dt
  }

  private center({level, index}: RadiationOctant): RadiationPoint {
    const h = 2 ** -level
    const coordinate = (d: 0 | 1 | 2) => this.lower[d] + (index[d] + 0.5) * h * this.extent[d]
    return [coordinate(0), coordinate(1), coordinate(2)]
  }

  private makeLeaf(octant: RadiationOctant, density = zero()): Leaf {
    const center = this.center(octant)
    const metric = copyKerrFluidMetricSample(this.metric.sample(...center, createKerrFluidMetricSample()))
    const frame = kerrRadiationFrame(metric)
    const {speeds} = evaluateKerrRadiation({eK: metric.alpha, fx: 0, fy: 0, fz: 0}, metric, this.closure)
    const volume = this.extent.reduce((product, h) => product * h * 2 ** -octant.level, 1)
    if (!(volume > 0 && Number.isFinite(volume))) throw new RangeError('Invalid radiation cell volume')
    return {...octant, center, volume, metric, frame, density, speeds}
  }

  private snapshot(leaf: Leaf): AdaptiveRadiationCell {
    return {level: leaf.level, index: [...leaf.index], center: [...leaf.center],
      coordinateVolume: leaf.volume, radiation: scale(leaf.density, 1 / leaf.frame.sqrtGamma)}
  }

  private setLeaves(leaves: Leaf[]) {
    const faces = radiationFaces(leaves, this.extent, this.periodic)
    const rates = leaves.map(() => 0)
    for (const {axis, area, left, right} of faces) {
      const l = left ?? right!, r = right ?? left!
      const rate = 0.5 * area * Math.max(leaves[l]!.speeds[axis], leaves[r]!.speeds[axis])
      if (left !== undefined) rates[left] = rates[left]! + rate
      if (right !== undefined) rates[right] = rates[right]! + rate
    }
    let dt = Infinity
    for (const [i, leaf] of leaves.entries()) dt = Math.min(dt, this.cfl * leaf.volume / rates[i]!)
    if (!(Number.isFinite(dt) && dt > 0)) throw new RangeError('Invalid radiation octree timestep')
    this.leaves = leaves
    this.faces = faces
    this.maxDt = dt
  }
}
