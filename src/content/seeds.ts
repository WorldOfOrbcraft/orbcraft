import type {MultiPolygon, Polygon, Position} from '../core/geojson'
import type {Region, RegionLayer} from './types'
import {SegmentGrid} from './kernel'
import {pointInFlatRing} from '../geometry/planar'
import {nestRings} from '../geometry/nestRings'

/**
 * Region partitions grown from seed points inside masks (land, water, a continent): every seed
 * owns the part of its mask that is nearer to it than to any other seed of that mask (its Voronoi
 * cell, cut by the mask), and seeds that name the same `region` merge their cells. The result is
 * a `RegionLayer` whose neighbouring regions share their boundary vertex for vertex, with no gaps
 * inside a mask and no overlaps, ready for `checkRegionTopology`, `buildRegionTopology`,
 * `refineRegionLayer` and the encoders. Inputs are never modified.
 *
 * `plane`: positions are [x, y] in frame units and distance is Euclidean. `sphere`: positions are
 * [lon, lat] in degrees (east and north positive), distance is along great circles and borders
 * between cells are great-circle arcs, written as lon/lat polylines no longer than `maxSegment`
 * degrees, cut at the antimeridian as every partition of the library must be.
 */
export interface PartitionSeed {
  id: string
  point: Position
  /** Region the seed's cell belongs to. Default: the seed's id. */
  region?: string
  /** Mask the seed grows in (an id of `masks`). Needed when there is more than one mask. */
  mask?: string
  /** `kind` of its region (#142): a block's `kind` goes first, then the seeds' (`props.kind`, then this), then the mask's. */
  kind?: string
  /** Relative reach of the seed for `weightedDistance` of `/content/seed-distance`; unused without it. Default 1. */
  weight?: number
  /**
   * Fields its region takes (#142): name, ref, attributes, placement, claims… Seeds of one region are merged in seed
   * order, the first seed that gives a field winning (attributes key by key), then the region's blocks' `props`;
   * `SeedPartitionOptions.region` overrides them all.
   */
  props?: Partial<Omit<Region, 'id' | 'geometry'>>
}
/** One border of the cells of a mask's seeds: a path with the seed on each side (an index of `seeds`, or -1 for none). */
export interface PartitionCellPath {points: Position[]; left: number; right: number}
/** What a `PartitionCells` strategy is given for one mask. */
export interface PartitionCellsInput {
  surface: 'plane' | 'sphere'
  /** Every seed of the partition; `list` are the indices of this mask's. */
  seeds: readonly PartitionSeed[]
  list: readonly number[]
  /** The seeds as unit vectors on the sphere (by index of `seeds`); empty on the plane. */
  vectors: readonly (readonly number[])[]
  /** The box every border must stay in: the plane's extent with a margin, or [-180, -90, 180, 90]. */
  box: readonly [number, number, number, number]
  /** The box of the mask's ground (the whole `box` for a mask without geometry). */
  maskBox: readonly [number, number, number, number]
}
/**
 * How the cells of a mask's seeds are drawn (0.19.0, #150), when they are not exact Voronoi cells: a strategy that
 * returns their borders as paths with the seed on each side. The paths must be a clean subdivision (paths meet only
 * at their ends, the seeds on the two sides of a path agree with every neighbouring path) of a rectangle that holds the
 * mask's box, whose outline is among the paths with the seed inside on its left and -1 outside. `distanceCells` of
 * `/content/seed-distance` is one (any distance function, through a grid); a third party's own (an exact power
 * diagram, cells from a raster) needs nothing of the library but this shape. Everything after the cells (masks,
 * blocks, rings, holes) is the same for every strategy.
 */
export interface PartitionCells {
  borders(input: PartitionCellsInput): Iterable<PartitionCellPath>
}
/** One step of a composite shape: ground added to, or taken from, what the steps before it made. */
export type ShapeStep = {add: Polygon | MultiPolygon} | {subtract: Polygon | MultiPolygon}
/**
 * Ground in frame coordinates: polygons, or steps applied in order to nothing (#106, #112). Land with lakes and
 * islands in the lakes is `[{add: continents}, {add: islands}, {subtract: lakes}, {add: lakeIslands}]`, with no
 * polygon clipping beforehand. Rings may run either way (exteriors and holes are told apart by their place in the
 * polygon), and the polygons of one geometry or step may overlap one another: a point is in it when it lies in any
 * of them (outside their holes).
 */
export type PartitionShape = Polygon | MultiPolygon | readonly ShapeStep[]
export interface PartitionMask {
  id: string
  /**
   * The mask's ground (see `PartitionShape`). On the sphere it may be left out: the mask is the whole sphere, so
   * after other masks (which own what they overlap) it is what they leave, as the water round several mainlands.
   * On the plane give the domain (the frame's rectangle) for that.
   */
  geometry?: PartitionShape
  /** `kind` of the regions grown in this mask (`land`, `water`). */
  kind?: string
}
/**
 * A piece kept whole (#83): an island, a city state, a region drawn by hand. It owns all of its
 * geometry that lies in the ground its mask owns; no seed's cell cuts it, and the cells around it give way.
 */
export interface PartitionBlock {
  id: string
  /** Its ground, as a mask's (`PartitionShape`): a lake with an island in it is `[{add: lake}, {subtract: island}]`. */
  geometry: PartitionShape
  /** `kind` of its region (a lake kept whole in the land mask is `water`). Default: the mask's. */
  kind?: string
  /** Region the block belongs to (it may also have seeds, in the same mask). Default: the block's id. */
  region?: string
  /**
   * Mask the block lies in (an id of `masks`). Needed when there is more than one mask. The block owns only ground that
   * its mask owns (0.20.0, #166): what lies outside the mask, or in an earlier mask where masks overlap, is left out,
   * so a block may be drawn larger than its ground (a sea block as the whole extent, with the land mask first).
   */
  mask?: string
  /** Fields its region takes, after its seeds' (see `PartitionSeed.props`). */
  props?: Partial<Omit<Region, 'id' | 'geometry'>>
}
export interface SeedPartitionOptions {
  surface: 'plane' | 'sphere'
  seeds: readonly PartitionSeed[]
  /** Where masks overlap, the first in this order owns the overlap. Rings must not cross themselves (see `PartitionShape`). */
  masks: readonly PartitionMask[]
  /**
   * Pieces kept whole (see `PartitionBlock`); where blocks overlap, the first owns the overlap. A mask needs seeds
   * or blocks: of a mask with blocks and no seeds, what the blocks leave is a gap.
   */
  fixed?: readonly PartitionBlock[]
  /** Fields of the layer besides its regions. */
  layer: Omit<RegionLayer, 'regions'>
  /** Fields of each region besides its id and geometry; `name` defaults to `{en: id}`, `kind` to the mask's. */
  region?: (id: string, seeds: readonly PartitionSeed[], mask: PartitionMask) => Partial<Omit<Region, 'id' | 'geometry'>>
  /**
   * Points closer than this are one vertex (frame units: plane units or degrees). Default: a
   * billionth of the plane's extent, or 1e-9 degrees on the sphere.
   */
  tolerance?: number
  /** Sphere only: longest step, in degrees of arc and of longitude, of a border between two cells. Default 1. */
  maxSegment?: number
  /**
   * How the cells are drawn (0.19.0, #150): `distanceCells(distance)` of `/content/seed-distance` for weighted cells,
   * warped borders, barriers or any distance function, or one's own `PartitionCells`. Default: exact Voronoi cells.
   */
  cells?: PartitionCells
  /**
   * Where each ring of a region starts (0.27.0). `'input'` (default): where the border walk meets the ring first, which
   * follows the order of the cells and so moves with the seeds and the masks' ring starts. `'lowest-left'`: at the
   * vertex with the smallest longitude (x), the smallest latitude (y) among those; the holes of a polygon follow in
   * the order of their starts. Directions are the same (exteriors counter-clockwise, holes clockwise) and so are the
   * vertices; `buildRegionTopology` ends arcs only at junctions (0.20.0), so what the start decides is where a
   * decoded ring begins and what a refinement that follows the ring's course (`refineRegionLayer`) draws.
   */
  ringStart?: 'input' | 'lowest-left'
  /** Order disconnected parts by their outer ring's westernmost, then southernmost vertex. Default preserves input walk order. */
  partOrder?: 'input' | 'west-to-east'
}
export interface SeedPartition {
  layer: RegionLayer
  /** Regions none of whose seeds' cells meet their mask, in seed order; they are not in the layer. */
  empty: string[]
}

const RAD = Math.PI / 180
/**
 * Gnomonic half-width of the square a sphere cell is first cut from: 89° from the seed. A cell that reaches it (its
 * seed's neighbours all lie to one side) is cut again on the sphere itself (`wideSphereCell`).
 */
const GNOMONIC_LIMIT = Math.tan(89 * RAD)

type Origin = {type: 0; step: number} | {type: 1; mask: number; left: number; right: number} | {type: 2}
/** One step of a shape: its rings (mask on the left of every edge) and whether its ground is added or taken away. */
interface Step {add: boolean; rings: Position[][]}

/** Vertices merged within a tolerance; a vertex joins the first one found within it. */
class Snapper {
  x: number[] = []
  y: number[] = []
  /** 1 for a vertex of the input or of a cell border, 0 for one made where two segments cross. */
  kept: number[] = []
  private cells = new Map<string, number[]>()
  constructor(private tolerance: number) {}
  add(px: number, py: number, kept: number): number {
    const size = this.tolerance * 4, cx = Math.floor(px / size), cy = Math.floor(py / size)
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const list = this.cells.get(`${cx + dx},${cy + dy}`)
      if (list) for (const id of list) if (Math.hypot(this.x[id] - px, this.y[id] - py) <= this.tolerance) {
        if (kept) this.kept[id] = 1
        return id
      }
    }
    const id = this.x.length
    this.x.push(px); this.y.push(py); this.kept.push(kept)
    const key = `${cx},${cy}`, list = this.cells.get(key)
    if (list) list.push(id); else this.cells.set(key, [id])
    return id
  }
}

/** Rings of a mask with exteriors counter-clockwise and holes clockwise, so the mask lies left of every edge. */
function maskRings(geometry: Polygon | MultiPolygon): Position[][] {
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates
  const out: Position[][] = []
  for (const polygon of polygons) polygon.forEach((ring, k) => {
    const open = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? ring.slice(0, -1) : ring.slice()
    if (open.length < 3) return
    let area = 0
    for (let i = 0; i < open.length; i++) {const a = open[i], b = open[(i + 1) % open.length]; area += a[0] * b[1] - b[0] * a[1]}
    if (k === 0 ? area < 0 : area > 0) open.reverse()
    out.push(open)
  })
  return out
}

/** The steps of a shape, or null for the whole domain. */
function stepsOf(shape: PartitionShape | undefined, name: string): Step[] | null {
  if (shape === undefined) return null
  if (!Array.isArray(shape)) return [{add: true, rings: maskRings(shape as Polygon | MultiPolygon)}]
  return (shape as readonly ShapeStep[]).map(step => {
    if (step && 'add' in step) return {add: true, rings: maskRings(step.add)}
    if (step && 'subtract' in step) return {add: false, rings: maskRings(step.subtract)}
    throw new RangeError(`seedPartition: ${name} has a step that neither adds nor subtracts`)
  })
}

/**
 * Seeds in a uniform grid of 2 or 3 dimensions, visited in growing rings around a seed while
 * `wanted` says a seed at that distance could still matter.
 */
function seedGrid(points: readonly number[][], dims: number) {
  const lo = Array<number>(dims).fill(Infinity), hi = Array<number>(dims).fill(-Infinity)
  for (const p of points) for (let d = 0; d < dims; d++) {lo[d] = Math.min(lo[d], p[d]); hi[d] = Math.max(hi[d], p[d])}
  let volume = 1, spanned = 0
  for (let d = 0; d < dims; d++) if (hi[d] > lo[d]) {volume *= hi[d] - lo[d]; spanned++}
  const size = spanned ? Math.max(Math.pow(volume / Math.max(1, points.length / 2), 1 / spanned), 1e-12) : 1
  const count = lo.map((l, d) => Math.max(1, Math.min(256, Math.floor((hi[d] - l) / size) + 1)))
  const cellOf = (p: readonly number[]) => p.map((v, d) => Math.min(count[d] - 1, Math.floor((v - lo[d]) / size)))
  const cells = new Map<number, number[]>()
  const keyOf = (c: readonly number[]) => c.reduce((k, v, d) => k * count[d] + v, 0)
  points.forEach((p, i) => {const k = keyOf(cellOf(p)); const list = cells.get(k); if (list) list.push(i); else cells.set(k, [i])})
  const most = Math.max(...count)
  /** Calls `visit` for the seeds of ring r = 0, 1, … until `wanted(r * size)` is false or the grid is done. */
  return (from: number, visit: (j: number) => void, wanted: (distance: number) => boolean) => {
    const c = cellOf(points[from])
    for (let r = 0; r <= most; r++) {
      if (r > 0 && !wanted((r - 1) * size)) return
      const offset = Array<number>(dims).fill(-r)
      for (;;) {
        if (offset.some(v => v === r || v === -r) || r === 0) {
          const at = c.map((v, d) => v + offset[d])
          if (at.every((v, d) => v >= 0 && v < count[d])) for (const j of cells.get(keyOf(at)) ?? []) visit(j)
        }
        let d = 0
        while (d < dims && offset[d] === r) offset[d++] = -r
        if (d === dims) break
        offset[d]++
      }
    }
  }
}

/** A convex polygon with a tag on each edge (the edge from vertex k to k + 1), cut by f(p) = a·u + b·v - c <= 0. */
function clip(us: number[], vs: number[], tags: number[], a: number, b: number, c: number, tag: number): [number[], number[], number[]] {
  const n = us.length, ou: number[] = [], ov: number[] = [], ot: number[] = []
  for (let k = 0; k < n; k++) {
    const k1 = k + 1 === n ? 0 : k + 1
    const fp = a * us[k] + b * vs[k] - c, fq = a * us[k1] + b * vs[k1] - c
    const t = fp / (fp - fq)
    if (fp <= 0) {
      ou.push(us[k]); ov.push(vs[k]); ot.push(tags[k])
      if (fq > 0) {ou.push(us[k] + (us[k1] - us[k]) * t); ov.push(vs[k] + (vs[k1] - vs[k]) * t); ot.push(tag)}
    } else if (fq <= 0) {ou.push(us[k] + (us[k1] - us[k]) * t); ov.push(vs[k] + (vs[k1] - vs[k]) * t); ot.push(tags[k])}
  }
  return [ou, ov, ot]
}

const toVector = (lon: number, lat: number) => {
  const l = lon * RAD, p = lat * RAD, c = Math.cos(p)
  return [c * Math.cos(l), c * Math.sin(l), Math.sin(p)]
}
const normalize = (x: number[]) => {const n = Math.hypot(x[0], x[1], x[2]); return [x[0] / n, x[1] / n, x[2] / n]}
const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const lonOf = (x: readonly number[]) => Math.atan2(x[1], x[0]) / RAD
const latOf = (x: readonly number[]) => Math.asin(Math.max(-1, Math.min(1, x[2]))) / RAD

export function seedPartition(options: SeedPartitionOptions): SeedPartition {
  const {seeds, masks, surface} = options
  const sphere = surface === 'sphere'
  if (surface !== 'plane' && !sphere) throw new RangeError(`seedPartition: surface must be 'plane' or 'sphere'`)
  if (!masks.length) throw new RangeError('seedPartition: at least one mask is needed')
  if (options.ringStart !== undefined && options.ringStart !== 'input' && options.ringStart !== 'lowest-left') throw new RangeError(`seedPartition: ringStart must be 'input' or 'lowest-left'`)
  const maskIndex = new Map(masks.map((m, i) => [m.id, i]))
  if (maskIndex.size !== masks.length) throw new RangeError('seedPartition: duplicate mask id')

  // Seeds, their masks and their regions.
  const seedMask = new Int32Array(seeds.length), seedRegion = new Int32Array(seeds.length)
  const regionIds: string[] = [], regionMask: number[] = [], regionKind: (string | undefined)[] = [], regionOf = new Map<string, number>(), seedIds = new Set<string>()
  const perMask: number[][] = masks.map(() => [])
  seeds.forEach((seed, i) => {
    if (seedIds.has(seed.id)) throw new RangeError(`seedPartition: duplicate seed id ${seed.id}`)
    seedIds.add(seed.id)
    const m = seed.mask === undefined ? (masks.length === 1 ? 0 : -1) : maskIndex.get(seed.mask) ?? -1
    if (m < 0) throw new RangeError(`seedPartition: seed ${seed.id} ${seed.mask === undefined ? 'names no mask' : `names unknown mask ${seed.mask}`}`)
    if (!Number.isFinite(seed.point[0]) || !Number.isFinite(seed.point[1])) throw new RangeError(`seedPartition: seed ${seed.id} has no finite position`)
    if (sphere && (Math.abs(seed.point[1]) > 90 || Math.abs(seed.point[0]) > 180)) throw new RangeError(`seedPartition: seed ${seed.id} is not a longitude and latitude`)
    const id = seed.region ?? seed.id
    let r = regionOf.get(id)
    if (r === undefined) {r = regionIds.length; regionOf.set(id, r); regionIds.push(id); regionMask.push(m); regionKind.push(undefined)}
    else if (regionMask[r] !== m) throw new RangeError(`seedPartition: region ${id} has seeds in two masks`)
    seedMask[i] = m; seedRegion[i] = r
    perMask[m].push(i)
  })
  // Fixed blocks, their masks and their regions.
  const blocks = options.fixed ?? [], blockMask = new Int32Array(blocks.length), blockRegion = new Int32Array(blocks.length), blockIds = new Set<string>()
  blocks.forEach((block, b) => {
    if (blockIds.has(block.id)) throw new RangeError(`seedPartition: duplicate block id ${block.id}`)
    blockIds.add(block.id)
    const m = block.mask === undefined ? (masks.length === 1 ? 0 : -1) : maskIndex.get(block.mask) ?? -1
    if (m < 0) throw new RangeError(`seedPartition: block ${block.id} ${block.mask === undefined ? 'names no mask' : `names unknown mask ${block.mask}`}`)
    const id = block.region ?? block.id
    let r = regionOf.get(id)
    if (r === undefined) {r = regionIds.length; regionOf.set(id, r); regionIds.push(id); regionMask.push(m); regionKind.push(undefined)}
    else if (regionMask[r] !== m) throw new RangeError(`seedPartition: region ${id} has seeds or blocks in two masks`)
    if (block.kind !== undefined) regionKind[r] ??= block.kind
    blockMask[b] = m; blockRegion[b] = r
  })
  masks.forEach((m, i) => {if (!perMask[i].length && !blockMask.includes(i)) throw new RangeError(`seedPartition: mask ${m.id} has no seeds`)})

  // The steps of every mask, then of every block, numbered in one row.
  const shapes = [...masks.map(m => {
    const steps = stepsOf(m.geometry, `mask ${m.id}`)
    if (!steps && !sphere) throw new RangeError(`seedPartition: mask ${m.id} has no geometry; on the plane give its domain`)
    return steps
  }), ...blocks.map(block => {
    const steps = stepsOf(block.geometry, `block ${block.id}`)
    if (!steps) throw new RangeError(`seedPartition: block ${block.id} has no geometry`)
    return steps
  })]
  const stepBase = new Int32Array(shapes.length + 1)
  shapes.forEach((steps, k) => {stepBase[k + 1] = stepBase[k] + (steps?.length ?? 0)})
  const S = stepBase[shapes.length], stepAdds = new Uint8Array(S)
  shapes.forEach((steps, k) => steps?.forEach((step, i) => {stepAdds[stepBase[k] + i] = step.add ? 1 : 0}))
  const allRings = shapes.flatMap(steps => steps?.flatMap(step => step.rings) ?? [])
  // The box every segment lies in: the plane's extent with a margin, or the whole sphere in lon/lat.
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  if (sphere) {x0 = -180; y0 = -90; x1 = 180; y1 = 90}
  else {
    const grow = (p: Position) => {x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1])}
    for (const ring of allRings) ring.forEach(grow)
    for (const seed of seeds) grow(seed.point)
    const margin = Math.max(x1 - x0, y1 - y0) / 8 || 1
    x0 -= margin; y0 -= margin; x1 += margin; y1 += margin
  }
  const tolerance = options.tolerance ?? (sphere ? 1e-9 : 1e-9 * Math.max(x1 - x0, y1 - y0))
  if (!(tolerance > 0)) throw new RangeError('seedPartition: tolerance must be positive')
  const maxSegment = options.maxSegment ?? 1
  if (sphere && !(maxSegment > 0)) throw new RangeError('seedPartition: maxSegment must be positive')
  if (sphere) for (const ring of allRings) for (const p of ring) {
    if (Math.abs(p[0]) > 180 || Math.abs(p[1]) > 90) throw new RangeError('seedPartition: a mask leaves the lon/lat rectangle; split it at the antimeridian')
  }

  const snap = new Snapper(tolerance)
  const segA: number[] = [], segB: number[] = [], segOrigin: number[] = []
  const origins: Origin[] = []
  const addPath = (points: readonly Position[], closed: boolean, origin: Origin) => {
    const o = origins.push(origin) - 1
    const ids = points.map(p => snap.add(p[0], p[1], 1))
    const n = closed ? ids.length : ids.length - 1
    for (let k = 0; k < n; k++) {
      const a = ids[k], b = ids[(k + 1) % ids.length]
      if (a !== b) {segA.push(a); segB.push(b); segOrigin.push(o)}
    }
  }
  shapes.forEach((steps, k) => steps?.forEach((step, i) => {for (const ring of step.rings) addPath(ring, true, {type: 0, step: stepBase[k] + i})}))
  addPath([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], true, {type: 2})
  const boxCorner = snap.add(x0, y0, 1)

  // Voronoi cells of each mask's seeds, as convex polygons with the neighbouring seed on each edge.
  const vectors = sphere ? seeds.map(s => toVector(s.point[0], s.point[1])) : []
  const metric = options.cells
  for (let m = 0; m < masks.length; m++) {
    const list = perMask[m]
    if (!list.length) continue
    if (metric) {
      // The box of the mask's ground (or the whole box).
      let gx0 = Infinity, gy0 = Infinity, gx1 = -Infinity, gy1 = -Infinity
      const steps = shapes[m]
      if (steps) for (const step of steps) if (step.add) for (const ring of step.rings) for (const p of ring) {
        if (p[0] < gx0) gx0 = p[0]; if (p[0] > gx1) gx1 = p[0]; if (p[1] < gy0) gy0 = p[1]; if (p[1] > gy1) gy1 = p[1]
      }
      if (!(gx1 > gx0 && gy1 > gy0)) {gx0 = x0; gy0 = y0; gx1 = x1; gy1 = y1}
      for (const path of metric.borders({surface, seeds, list, vectors, box: [x0, y0, x1, y1], maskBox: [gx0, gy0, gx1, gy1]})) {
        addPath(path.points, false, {type: 1, mask: m, left: path.left, right: path.right})
      }
      continue
    }
    const points = list.map(i => sphere ? vectors[i] : [seeds[i].point[0], seeds[i].point[1]])
    const around = seedGrid(points, sphere ? 3 : 2)
    const cells: {us: number[]; vs: number[]; tags: number[]; basis?: number[][]; corners?: number[][]}[] = []
    for (let k = 0; k < list.length; k++) {
      if (sphere && list.length === 1) {cells.push({us: [], vs: [], tags: []}); continue}
      const p = points[k]
      let us: number[], vs: number[], tags: number[], basis: number[][] | undefined
      if (sphere) {
        const l = seeds[list[k]].point[0] * RAD, f = seeds[list[k]].point[1] * RAD
        basis = [p, [-Math.sin(l), Math.cos(l), 0], [-Math.sin(f) * Math.cos(l), -Math.sin(f) * Math.sin(l), Math.cos(f)]]
        const L = GNOMONIC_LIMIT
        us = [-L, L, L, -L]; vs = [-L, -L, L, L]; tags = [-1, -1, -1, -1]
      } else {us = [x0, x1, x1, x0]; vs = [y0, y0, y1, y1]; tags = [-1, -1, -1, -1]}
      let reach = Infinity
      const measure = () => {
        reach = 0
        for (let q = 0; q < us.length; q++) {
          const r = sphere ? Math.atan(Math.hypot(us[q], vs[q])) : Math.hypot(us[q] - p[0], vs[q] - p[1])
          if (r > reach) reach = r
        }
      }
      measure()
      around(k, j => {
        if (j === k) return
        const s = points[j]
        if (sphere) {
          const [, e1, e2] = basis!, c = 1 - dot(p, s)
          if (!(c > 1e-24)) throw new RangeError(`seedPartition: seeds ${seeds[list[k]].id} and ${seeds[list[j]].id} are at one place`)
          if (Math.acos(Math.max(-1, Math.min(1, 1 - c))) >= 2 * reach) return
          ;[us, vs, tags] = clip(us, vs, tags, dot(e1, s), dot(e2, s), c, j)
        } else {
          const dx = s[0] - p[0], dy = s[1] - p[1]
          if (dx === 0 && dy === 0) throw new RangeError(`seedPartition: seeds ${seeds[list[k]].id} and ${seeds[list[j]].id} are at one place`)
          if (Math.hypot(dx, dy) >= 2 * reach) return
          ;[us, vs, tags] = clip(us, vs, tags, dx, dy, ((p[0] + s[0]) * dx + (p[1] + s[1]) * dy) / 2, j)
        }
        measure()
      }, distance => sphere ? distance < 2 * Math.sin(Math.min(reach, Math.PI / 2)) + 1e-12 : distance < 2 * reach)
      if (sphere && tags.includes(-1)) {
        const wide = wideSphereCell(points, k, j => `${seeds[list[k]].id} and ${seeds[list[j]].id}`)
        cells.push({us: [], vs: [], tags: wide.tags, corners: wide.corners})
        continue
      }
      cells.push({us, vs, tags, basis})
    }
    const neighbours = cells.map(c => new Set(c.tags))
    for (let k = 0; k < cells.length; k++) {
      const {us, vs, tags, basis, corners} = cells[k]
      for (let q = 0; q < tags.length; q++) {
        const j = tags[q]
        // Each border once: from the lower seed, or from the only side that has it.
        if (j < 0 || (j < k && neighbours[j].has(k))) continue
        const q1 = q + 1 === tags.length ? 0 : q + 1
        const origin: Origin = {type: 1, mask: m, left: list[k], right: list[j]}
        if (!sphere) {addPath([[us[q], vs[q]], [us[q1], vs[q1]]], false, origin); continue}
        if (corners) {for (const path of arcPaths(corners[q], corners[q1], maxSegment)) addPath(path, false, origin); continue}
        const [s, e1, e2] = basis!
        const at = (u: number, v: number) => normalize([s[0] + u * e1[0] + v * e2[0], s[1] + u * e1[1] + v * e2[1], s[2] + u * e1[2] + v * e2[2]])
        for (const path of arcPaths(at(us[q], vs[q]), at(us[q1], vs[q1]), maxSegment)) addPath(path, false, origin)
      }
    }
  }

  // Every crossing and every vertex on another segment splits the segments there.
  const count = segA.length
  const coords = new Float64Array(count * 4)
  for (let s = 0; s < count; s++) {
    coords[s * 4] = snap.x[segA[s]]; coords[s * 4 + 1] = snap.y[segA[s]]; coords[s * 4 + 2] = snap.x[segB[s]]; coords[s * 4 + 3] = snap.y[segB[s]]
  }
  const grid = new SegmentGrid(coords, count, tolerance * 2)
  const splits: number[][] = Array.from({length: count}, () => [])
  const seen = new Set<number>()
  for (let c = 0, cellsTotal = grid.nx * grid.ny; c < cellsTotal; c++) {
    for (let i = grid.start[c]; i < grid.start[c + 1]; i++) for (let k = i + 1; k < grid.start[c + 1]; k++) {
      let s = grid.items[i], t = grid.items[k]
      if (s > t) [s, t] = [t, s]
      const code = s * count + t
      if (seen.has(code)) continue
      seen.add(code)
      if (segA[s] === segA[t] || segA[s] === segB[t] || segB[s] === segA[t] || segB[s] === segB[t]) continue
      const ax = coords[s * 4], ay = coords[s * 4 + 1], bx = coords[s * 4 + 2], by = coords[s * 4 + 3]
      const cx = coords[t * 4], cy = coords[t * 4 + 1], dx = coords[t * 4 + 2], dy = coords[t * 4 + 3]
      const o1 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx), o2 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx)
      if (!((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0))) continue
      const o3 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax), o4 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax)
      if (!((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) continue
      const f = o1 / (o1 - o2), v = snap.add(ax + (bx - ax) * f, ay + (by - ay) * f, 0)
      splits[s].push(v); splits[t].push(v)
    }
  }
  for (let v = 0; v < snap.x.length; v++) {
    const px = snap.x[v], py = snap.y[v], c = grid.cellOf(px, py)
    for (let j = grid.start[c]; j < grid.start[c + 1]; j++) {
      const t = grid.items[j]
      if (segA[t] === v || segB[t] === v) continue
      const ax = coords[t * 4], ay = coords[t * 4 + 1], ex = coords[t * 4 + 2] - ax, ey = coords[t * 4 + 3] - ay
      const square = ex * ex + ey * ey, along = ((px - ax) * ex + (py - ay) * ey) / square
      if (!(along > 0 && along < 1)) continue
      if (Math.abs(ex * (py - ay) - ey * (px - ax)) <= tolerance * Math.sqrt(square)) splits[t].push(v)
    }
  }

  // Distinct edges between consecutive split points, each with the origins and segments it lies on.
  const edgeOf = new Map<number, number>()
  const lo: number[] = [], hi: number[] = [], edgeOrigins: number[][] = [], edgeSegments: number[][] = []
  const V = snap.x.length
  for (let s = 0; s < count; s++) {
    const a = segA[s], b = segB[s], ax = snap.x[a], ay = snap.y[a], ex = snap.x[b] - ax, ey = snap.y[b] - ay
    const points = [a, ...splits[s].map(v => v), b]
    const along = (v: number) => (snap.x[v] - ax) * ex + (snap.y[v] - ay) * ey
    const inner = points.slice(1, -1).sort((p, q) => along(p) - along(q))
    const chain = [a, ...inner, b]
    for (let k = 0; k + 1 < chain.length; k++) {
      const u = chain[k], w = chain[k + 1]
      if (u === w) continue
      const key = Math.min(u, w) * V + Math.max(u, w)
      let e = edgeOf.get(key)
      if (e === undefined) {e = lo.length; edgeOf.set(key, e); lo.push(Math.min(u, w)); hi.push(Math.max(u, w)); edgeOrigins.push([]); edgeSegments.push([])}
      // An origin is stored with its sign: + when it runs from lo to hi.
      edgeOrigins[e].push(u < w ? segOrigin[s] + 1 : -(segOrigin[s] + 1))
      edgeSegments[e].push(s)
    }
  }

  // Half-edges 2e (lo → hi) and 2e + 1, sorted counter-clockwise round their start.
  const E = lo.length, H = E * 2
  const from = (h: number) => (h & 1 ? hi : lo)[h >> 1], to = (h: number) => (h & 1 ? lo : hi)[h >> 1]
  const outgoing: number[][] = Array.from({length: V}, () => [])
  const angle = new Float64Array(H)
  for (let h = 0; h < H; h++) {
    const a = from(h), b = to(h)
    angle[h] = Math.atan2(snap.y[b] - snap.y[a], snap.x[b] - snap.x[a])
    outgoing[a].push(h)
  }
  const position = new Int32Array(H)
  for (const list of outgoing) {list.sort((p, q) => angle[p] - angle[q]); list.forEach((h, k) => {position[h] = k})}
  /** The outgoing half-edge next clockwise from an outgoing half-edge. */
  const clockwise = (h: number) => {const list = outgoing[from(h)]; return list[(position[h] - 1 + list.length) % list.length]}

  // Faces: cycles of half-edges with the face on their left.
  const faceOf = new Int32Array(H).fill(-1), faceArea: number[] = [], faceStart: number[] = []
  for (let h = 0; h < H; h++) {
    if (faceOf[h] >= 0) continue
    const f = faceArea.length
    let area = 0, g = h
    do {
      faceOf[g] = f
      const a = from(g), b = to(g)
      area += snap.x[a] * snap.y[b] - snap.x[b] * snap.y[a]
      g = clockwise(g ^ 1)
    } while (g !== h)
    faceArea.push(area / 2); faceStart.push(h)
  }
  const F = faceArea.length

  // Pieces of the graph that touch nothing else (an island ring inside a cell) lie in a face of another piece.
  const parent = Array.from({length: V}, (_, i) => i)
  const find = (i: number): number => {while (parent[i] !== i) {parent[i] = parent[parent[i]]; i = parent[i]} return i}
  for (let e = 0; e < E; e++) parent[find(lo[e])] = find(hi[e])
  const pieceOfFace = (f: number) => find(from(faceStart[f]))
  const rep = Array.from({length: F}, (_, i) => i)
  const boxPiece = find(boxCorner)
  const outerOfPiece = new Map<number, number>()
  for (let f = 0; f < F; f++) {
    const piece = pieceOfFace(f), known = outerOfPiece.get(piece)
    if (known === undefined || faceArea[f] < faceArea[known]) outerOfPiece.set(piece, f)
  }
  const ringOfFace = (f: number) => {
    const xy: number[] = []
    let g = faceStart[f]
    do {xy.push(snap.x[from(g)], snap.y[from(g)]); g = clockwise(g ^ 1)} while (g !== faceStart[f])
    return xy
  }
  const ringCache = new Map<number, number[]>()
  for (const [piece, outer] of outerOfPiece) {
    if (piece === boxPiece || !(faceArea[outer] < 0)) continue
    const v = from(faceStart[outer]), px = snap.x[v], py = snap.y[v]
    let best = -1
    for (let f = 0; f < F; f++) {
      if (!(faceArea[f] > 0) || pieceOfFace(f) === piece || (best >= 0 && faceArea[f] >= faceArea[best])) continue
      let ring = ringCache.get(f)
      if (!ring) ringCache.set(f, ring = ringOfFace(f))
      if (pointInFlatRing(ring, px, py)) best = f
    }
    if (best >= 0) rep[outer] = best
  }
  const root = (f: number): number => {while (rep[f] !== f) f = rep[f]; return f}
  const edgesOfFace: number[][] = Array.from({length: F}, () => [])
  for (let h = 0; h < H; h++) edgesOfFace[root(faceOf[h])].push(h)

  // Labels by walking from the outside in: each crossing of a mask ring or a cell border says what lies beyond it.
  // Per face: how many times the rings of each step wind round it (positive inside), and the seed owning it in each mask.
  const M = masks.length, B = blocks.length
  const winding = new Int32Array(F * S), cellOf = new Int32Array(F * M).fill(-1), labelled = new Uint8Array(F)
  const outside = root(outerOfPiece.get(boxPiece)!)
  labelled[outside] = 1
  const queue = [outside]
  const nearest = (m: number, px: number, py: number) => {
    let best = -1, score = -Infinity
    const target = sphere ? toVector(px, py) : null
    for (const i of perMask[m]) {
      const s = seeds[i].point
      const value = sphere ? dot(vectors[i], target!) : -((s[0] - px) ** 2 + (s[1] - py) ** 2)
      if (value > score) {score = value; best = i}
    }
    return best
  }
  // The way in: the longest piece of the box's left or right side (on the sphere the top and bottom sides are the poles).
  let entry = -1, entryLength = -1
  for (const h of edgesOfFace[outside]) {
    const a = from(h), b = to(h)
    if (snap.x[a] !== snap.x[b] || (snap.x[a] !== x0 && snap.x[a] !== x1)) continue
    const length = Math.abs(snap.y[b] - snap.y[a])
    if (length > entryLength) {entryLength = length; entry = h}
  }
  while (queue.length) {
    const f = queue.shift()!
    for (const h of f === outside ? [entry] : edgesOfFace[f]) {
      const g = root(faceOf[h ^ 1])
      if (labelled[g]) continue
      labelled[g] = 1
      winding.copyWithin(g * S, f * S, f * S + S)
      cellOf.copyWithin(g * M, f * M, f * M + M)
      const e = h >> 1, along = (h & 1) === 0
      for (const signed of edgeOrigins[e]) {
        const origin = origins[Math.abs(signed) - 1]
        // The origin's left side is beyond the edge when it runs against h (h has f on its left).
        const leftIsG = (signed > 0) !== along
        if (origin.type === 0) winding[g * S + origin.step] += leftIsG ? 1 : -1
        else if (origin.type === 1) cellOf[g * M + origin.mask] = leftIsG ? origin.left : origin.right
        else if (f === outside) {
          const a = from(h), b = to(h), mx = (snap.x[a] + snap.x[b]) / 2, my = (snap.y[a] + snap.y[b]) / 2
          if (!metric) for (let m = 0; m < M; m++) cellOf[g * M + m] = nearest(m, mx, my)
        }
      }
      queue.push(g)
    }
  }
  /** Whether face r lies in shape k: its steps in order, from nothing (a shape without steps is everything). */
  const within = (r: number, k: number) => {
    if (!shapes[k]) return true
    let inside = false
    for (let t = stepBase[k]; t < stepBase[k + 1]; t++) if (winding[r * S + t] > 0) inside = stepAdds[t] === 1
    return inside
  }
  const owner = new Int32Array(F).fill(-1)
  for (let f = 0; f < F; f++) {
    const r = root(f)
    if (r === outside) continue
    if (!labelled[r] && faceArea[f] > 0) throw new Error('seedPartition: internal error: a face was not reached')
    // The mask that owns the face (the first that holds it), then a block of that mask before any cell (#166: a block
    // takes only ground its mask owns, so a sea block drawn as the whole extent leaves the land, which an earlier mask
    // owns, to the land's seeds).
    let m = 0
    while (m < M && !within(r, m)) m++
    if (m === M) continue
    let b = 0
    while (b < B && !(blockMask[b] === m && within(r, M + b))) b++
    if (b < B) {owner[f] = blockRegion[b]; continue}
    const seed = cellOf[r * M + m]
    owner[f] = seed >= 0 ? seedRegion[seed] : -1
  }
  const left = (h: number) => owner[faceOf[h]]
  const border = (h: number) => left(h) >= 0 && left(h) !== left(h ^ 1)

  // A vertex made at a crossing goes when it is left in the middle of one straight border.
  const degree = new Int32Array(V), firstBorder = new Int32Array(V).fill(-1), dropped = new Uint8Array(V)
  for (let e = 0; e < E; e++) if (border(2 * e) || border(2 * e + 1)) for (const v of [lo[e], hi[e]]) {
    if (degree[v]++ === 0) firstBorder[v] = e
    else if (degree[v] === 2) dropped[v] = !snap.kept[v] && edgeSegments[firstBorder[v]].some(s => edgeSegments[e].includes(s)) ? 1 : 0
  }
  for (let v = 0; v < V; v++) if (degree[v] !== 2) dropped[v] = 0

  // Boundary rings of each region: from a border half-edge, turn clockwise to the next one with the region on its left.
  const used = new Uint8Array(H)
  const ringsOf: {ring: Position[]; area: number}[][] = regionIds.map(() => [])
  for (let h = 0; h < H; h++) {
    if (used[h] || !border(h)) continue
    const R = left(h), ring: Position[] = []
    let g = h, area = 0, guard = 0
    do {
      used[g] = 1
      const a = from(g), b = to(g)
      area += snap.x[a] * snap.y[b] - snap.x[b] * snap.y[a]
      if (!dropped[a]) ring.push([snap.x[a], snap.y[a]])
      let next = clockwise(g ^ 1)
      for (let turn = 0; !(left(next) === R && left(next ^ 1) !== R); turn++) {
        if (turn > outgoing[b].length) throw new Error('seedPartition: internal error tracing a border')
        next = clockwise(next)
      }
      g = next
      if (++guard > H) throw new Error('seedPartition: internal error tracing a border')
    } while (g !== h)
    if (ring.length < 3) continue
    ring.push([ring[0][0], ring[0][1]])
    ringsOf[R].push({ring, area: area / 2})
  }

  const regions: Region[] = [], empty: string[] = []
  regionIds.forEach((id, r) => {
    if (!ringsOf[r].some(x => x.area > 0)) {empty.push(id); return}
    // Each hole goes to the smallest exterior round it (an island of the region inside the hole is smaller, #130).
    const geometry = nestRings(ringsOf[r].filter(x => x.area !== 0).map(x => x.ring), {trust: 'orientation', order: 'input',
      onOrphan: () => {throw new Error(`seedPartition: internal error: a hole of ${id} lies in none of its rings`)}})
    if (!geometry) {empty.push(id); return}
    if (options.ringStart === 'lowest-left') startAtLowestLeft(geometry)
    if (options.partOrder === 'west-to-east' && geometry.type === 'MultiPolygon') {
      const corner = (ring: Position[]) => ring.reduce((best, p) => p[0] < best[0] || (p[0] === best[0] && p[1] < best[1]) ? p : best)
      const keys = geometry.coordinates.map(polygon => corner(polygon[0]))
      geometry.coordinates = geometry.coordinates.map((polygon, i) => ({polygon, key: keys[i], i}))
        .sort((a, b) => a.key[0] - b.key[0] || a.key[1] - b.key[1] || a.i - b.i).map(item => item.polygon)
    }
    const own = seeds.filter((_, i) => seedRegion[i] === r), mask = masks[regionMask[r]]
    const props = mergeProps([...own.map(s => s.kind === undefined ? s.props : {kind: s.kind, ...s.props}), ...blocks.filter((_, b) => blockRegion[b] === r).map(b => b.props)])
    const extra = options.region?.(id, own, mask) ?? {}
    const kind = regionKind[r] ?? props.kind ?? mask.kind
    regions.push({
      name: {en: id}, ...props, ...(kind !== undefined ? {kind} : {}), ...extra, id,
      geometry,
    })
  })
  return {layer: {...options.layer, regions}, empty}
}

/**
 * Rings of a geometry `nestRings` just made (new arrays) turned to start at their lowest-left vertex, the holes of each
 * polygon in the order of their starts. A vertex a ring passes twice (two outlines touching) starts the ring where the
 * vertex after it is the lower-left one.
 */
function startAtLowestLeft(geometry: Polygon | MultiPolygon): void {
  const before = (a: Position, b: Position) => a[0] - b[0] || a[1] - b[1]
  const turn = (ring: Position[]) => {
    const n = ring.length - 1
    let k = 0
    for (let i = 1; i < n; i++) {const c = before(ring[i], ring[k]) || before(ring[(i + 1) % n], ring[(k + 1) % n]); if (c < 0) k = i}
    if (!k) return
    const open = ring.slice(0, n)
    ring.splice(0, ring.length, ...open.slice(k), ...open.slice(0, k), open[k])
  }
  for (const polygon of geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates) {
    polygon.forEach(turn)
    polygon.splice(1, polygon.length - 1, ...polygon.slice(1).sort((a, b) => before(a[0], b[0])))
  }
}

const cross = (a: readonly number[], b: readonly number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
/**
 * The Voronoi cell of seed k among unit vectors `points`, cut on the sphere itself: for cells the gnomonic square of
 * their seed cannot hold (a seed whose neighbours all lie to one side has a cell reaching past 89°, up to the whole
 * sphere less a lune). The cell is the intersection of the hemispheres x·(p − s) ≥ 0 nearer p than each other seed s.
 * It starts as the hemisphere of the nearest seed, as six corners on its great circle, and each further seed cuts it
 * along its own: an edge's crossing is the point of its chord on the plane, put back on the sphere (edges stay below
 * half a turn, so the chord's point is the arc's). A new edge longer than a quarter turn gets corners at most a
 * quarter turn apart along its great circle, so that every edge stays well short of half a turn. Corners run
 * counter-clockwise seen from outside (the cell on their left), as the gnomonic cells' do, and each edge carries the
 * index of the seed across it. Seeds are taken nearest first and stop where none can reach the cell any more.
 */
function wideSphereCell(points: readonly number[][], k: number, pair: (j: number) => string): {corners: number[][]; tags: number[]} {
  const p = points[k], order: number[] = [], angle: number[] = []
  for (let j = 0; j < points.length; j++) {
    if (j === k) continue
    const c = 1 - dot(p, points[j])
    if (!(c > 1e-24)) throw new RangeError(`seedPartition: seeds ${pair(j)} are at one place`)
    order.push(j); angle[j] = Math.acos(Math.max(-1, Math.min(1, 1 - c)))
  }
  order.sort((a, b) => angle[a] - angle[b] || a - b)
  const plane = (j: number) => normalize([p[0] - points[j][0], p[1] - points[j][1], p[2] - points[j][2]])
  // Along the great circle of plane normal n from u, a turn of t radians in the cell's (counter-clockwise) sense.
  const turn = (n: number[], u: number[], t: number) => {
    const d = cross(n, u), c = Math.cos(t), s = Math.sin(t)
    return normalize([u[0] * c + d[0] * s, u[1] * c + d[1] * s, u[2] * c + d[2] * s])
  }
  const first = order[0], n0 = plane(first)
  const helper = Math.abs(n0[0]) < 0.6 ? [1, 0, 0] : Math.abs(n0[1]) < 0.6 ? [0, 1, 0] : [0, 0, 1]
  const e1 = normalize(cross(cross(n0, helper), n0))
  let corners: number[][] = [], tags: number[] = []
  for (let q = 0; q < 6; q++) {corners.push(turn(n0, e1, q * Math.PI / 3)); tags.push(first)}
  let reach = Math.PI
  for (let o = 1; o < order.length; o++) {
    const j = order[o]
    if (angle[j] >= 2 * reach) break
    const n = plane(j), g = corners.map(x => dot(x, n))
    if (g.every(v => v >= 0)) continue
    const nc: number[][] = [], nt: number[] = []
    for (let q = 0; q < corners.length; q++) {
      const q1 = q + 1 === corners.length ? 0 : q + 1, gp = g[q], gq = g[q1]
      const at = () => {
        const t = gp / (gp - gq), a = corners[q], b = corners[q1]
        return normalize([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t])
      }
      if (gp >= 0) {
        nc.push(corners[q]); nt.push(tags[q])
        if (gq < 0) {nc.push(at()); nt.push(j)}
      } else if (gq >= 0) {nc.push(at()); nt.push(tags[q])}
    }
    // The new edge (tag j, from its entry corner to its exit corner) gets corners a quarter turn apart at most.
    const e = nt.indexOf(j)
    if (e >= 0) {
      const u = nc[e], w = nc[e + 1 === nc.length ? 0 : e + 1]
      let span = Math.atan2(dot(cross(n, u), w), dot(u, w))
      if (span < 0) span += 2 * Math.PI
      const pieces = Math.ceil(span / (Math.PI / 2) - 1e-12)
      const extra: number[][] = []
      for (let i = 1; i < pieces; i++) extra.push(turn(n, u, span * i / pieces))
      nc.splice(e + 1, 0, ...extra); nt.splice(e + 1, 0, ...extra.map(() => j))
    }
    corners = nc; tags = nt
    reach = 0
    for (const x of corners) reach = Math.max(reach, Math.acos(Math.max(-1, Math.min(1, dot(p, x)))))
  }
  return {corners, tags}
}

/**
 * The great-circle arc from a to b (unit vectors less than half a turn apart) as lon/lat polylines,
 * no step longer than `maxSegment` degrees of arc or of longitude, cut where it crosses the antimeridian.
 */
function arcPaths(a: number[], b: number[], maxSegment: number): Position[][] {
  const points: number[][] = [a]
  // A pole has no longitude: an arc that ends there (where cells of seeds on one great circle meet) is a meridian,
  // limited by its arc alone, and the pole takes the longitude of its neighbour on the path.
  const atPole = (x: readonly number[]) => x[0] * x[0] + x[1] * x[1] < 1e-24
  const split = (p: number[], q: number[], depth: number) => {
    const arc = Math.acos(Math.max(-1, Math.min(1, dot(p, q)))) / RAD
    let dLon = atPole(p) || atPole(q) ? 0 : Math.abs(lonOf(q) - lonOf(p))
    if (dLon > 180) dLon = 360 - dLon
    if (depth < 24 && (arc > maxSegment || dLon > maxSegment)) {
      const m = normalize([p[0] + q[0], p[1] + q[1], p[2] + q[2]])
      split(p, m, depth + 1); split(m, q, depth + 1)
    } else points.push(q)
  }
  split(a, b, 0)
  const paths: Position[][] = []
  const lons = points.map(lonOf)
  for (let k = 0; k < points.length; k++) if (atPole(points[k])) lons[k] = k > 0 ? lons[k - 1] : points.length > 1 ? lonOf(points[1]) : 0
  let path: Position[] = [[lons[0], latOf(a)]]
  for (let k = 1; k < points.length; k++) {
    const p = points[k - 1], q = points[k]
    const lp = lons[k - 1], lq = lons[k]
    if (Math.abs(lq - lp) > 180) {
      // Where y = 0 with x < 0 between p and q: bisection along the chord, then onto the sphere.
      let s = 0, t = 1
      for (let i = 0; i < 60; i++) {
        const mid = (s + t) / 2, y = p[1] + (q[1] - p[1]) * mid
        if ((y > 0) === (p[1] > 0)) s = mid; else t = mid
      }
      const f = (s + t) / 2, x = normalize([p[0] + (q[0] - p[0]) * f, 0, p[2] + (q[2] - p[2]) * f]), lat = latOf(x)
      path.push([lp > 0 ? 180 : -180, lat])
      paths.push(path)
      path = [[lq > 0 ? 180 : -180, lat]]
    }
    path.push([lq, latOf(q)])
  }
  paths.push(path)
  return paths.filter(p => p.length > 1)
}

/** Fields of several sources, the first that gives a field winning; attributes are merged key by key the same way. */
function mergeProps(list: readonly (Partial<Omit<Region, 'id' | 'geometry'>> | undefined)[]): Partial<Omit<Region, 'id' | 'geometry'>> {
  const out: Record<string, unknown> = {}
  let attributes: Record<string, unknown> | undefined
  for (const props of list) if (props) for (const key in props) {
    const value = (props as Record<string, unknown>)[key]
    if (value === undefined || key === 'id' || key === 'geometry') continue
    if (key === 'attributes') {attributes ??= {}; for (const k in value as object) if (!(k in attributes)) attributes[k] = (value as Record<string, unknown>)[k]}
    else if (!(key in out)) out[key] = value
  }
  if (attributes) out.attributes = attributes
  return out as Partial<Omit<Region, 'id' | 'geometry'>>
}


