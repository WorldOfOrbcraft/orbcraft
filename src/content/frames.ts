import type {LonLat} from '../core/types'
import type {FrameLink, WorldFrame} from './types'
import {DEG, RAD, wrapLongitude} from '../core/angles'
import {centralAngle, destinationByAngle, initialBearing} from '../core/sphereMath'

/**
 * Nested frames (0.16.0): positions of a child frame in its parent and back, by the `link` of the
 * child's `parent` (`FrameLink`), and through any chain of frames: Faerûn's regional plane is an
 * azimuthal equidistant plane on Toril, Toril a body in Realmspace. Sphere positions are [lon,
 * lat] degrees (east and north positive), plane positions [x, y] in the frame's units. Every
 * function returns a new pair and leaves its input alone; null means the position has no
 * counterpart (the far side of an orthographic plane, anywhere on a body seen from its system).
 */
export type {FrameLink}

const wrap = (lon: number) => wrapLongitude(lon, 'east')

function radiusOf(parent: WorldFrame, child: WorldFrame): number {
  const r = parent.shape === 'sphere' && parent.radiusStatus !== 'unknown' && parent.metric !== false ? parent.radiusM : undefined
  if (!(r! > 0)) throw new RangeError(`Frame ${child.id}: a local plane needs a sphere parent with a known radiusM (${parent.id})`)
  return r!
}
function linkOf(child: WorldFrame, parent: WorldFrame): FrameLink {
  if (!child.parent || child.parent.frame !== parent.id) throw new RangeError(`Frame ${child.id} is not a child of ${parent.id}`)
  const link = child.parent.link ?? {kind: 'body'}
  if (link.kind === 'local-plane') {
    if (child.shape !== 'plane') throw new RangeError(`Frame ${child.id}: a local-plane link needs a plane frame`)
    if ((link.metresPerUnit === undefined) === (link.unitsPerDegree === undefined)) throw new RangeError(`Frame ${child.id}: a local-plane link takes metresPerUnit or unitsPerDegree, one of them`)
    if (!((link.metresPerUnit ?? link.unitsPerDegree)! > 0)) throw new RangeError(`Frame ${child.id}: ${link.metresPerUnit !== undefined ? 'metresPerUnit' : 'unitsPerDegree'} must be positive`)
  }
  if (link.kind === 'affine' && (child.shape !== 'plane' || parent.shape !== 'plane' || !(link.scale > 0))) throw new RangeError(`Frame ${child.id}: an affine link joins two planes with a positive scale`)
  if (link.kind === 'cylindrical') {
    if (child.shape !== 'plane' || parent.shape !== 'sphere') throw new RangeError(`Frame ${child.id}: a cylindrical link puts a plane on a sphere`)
    checkCylindrical(link, `Frame ${child.id}: `)
  }
  return link
}

type LocalPlane = Extract<FrameLink, {kind: 'local-plane'}>
/**
 * The sphere radius and the length of a plane unit, in one unit: metres with `metresPerUnit` (the parent's radius),
 * degrees of arc with `unitsPerDegree` (radius 180/π degrees; no radius is read).
 */
function planeScale(link: LocalPlane, parent: WorldFrame, child: WorldFrame): {R: number; perUnit: number} {
  return link.unitsPerDegree !== undefined ? {R: DEG, perUnit: 1 / link.unitsPerDegree} : {R: radiusOf(parent, child), perUnit: link.metresPerUnit!}
}
/** Angular distance (radians) from the centre for a plane radius ρ (metres), or NaN beyond the projection. */
function angleOf(projection: Extract<FrameLink, {kind: 'local-plane'}>['projection'], rho: number, R: number): number {
  switch (projection) {
    case 'azimuthal-equidistant': return rho / R
    case 'orthographic': return rho <= R ? Math.asin(rho / R) : NaN
    case 'azimuthal-equal-area': return rho <= 2 * R ? 2 * Math.asin(rho / (2 * R)) : NaN
    case 'stereographic': return 2 * Math.atan(rho / (2 * R))
    case 'gnomonic': return Math.atan(rho / R)
  }
}
/** Plane radius (metres) for an angular distance c (radians) from the centre, or NaN where the projection does not reach. */
function radiusAt(projection: Extract<FrameLink, {kind: 'local-plane'}>['projection'], c: number, R: number): number {
  switch (projection) {
    case 'azimuthal-equidistant': return R * c
    case 'orthographic': return c <= Math.PI / 2 ? R * Math.sin(c) : NaN
    case 'azimuthal-equal-area': return 2 * R * Math.sin(c / 2)
    case 'stereographic': return c < Math.PI ? 2 * R * Math.tan(c / 2) : NaN
    case 'gnomonic': return c < Math.PI / 2 ? R * Math.tan(c) : NaN
  }
}

type Cylindrical = Extract<FrameLink, {kind: 'cylindrical'}>
const CYLINDRICAL = new Set<Cylindrical['projection']>(['equirectangular', 'mercator', 'equal-area', 'miller'])
function checkCylindrical(link: Omit<Cylindrical, 'kind'>, at: string) {
  if (!((link.unitsPerDegree ?? 1) > 0) || !(Math.abs(link.standardParallel ?? 0) < 90)) throw new RangeError(`${at}a cylindrical link needs unitsPerDegree > 0 and a standard parallel within ±90°`)
  if (!CYLINDRICAL.has(link.projection)) throw new RangeError(`${at}unknown cylindrical projection ${link.projection}`)
}
/** Northing (in degrees of arc at the equator) of latitude f (radians), or NaN where the projection does not reach. */
function northing(projection: Cylindrical['projection'], f: number, k: number): number {
  switch (projection) {
    case 'equirectangular': return f / RAD
    case 'mercator': return Math.abs(f) < Math.PI / 2 ? k * Math.log(Math.tan(Math.PI / 4 + f / 2)) / RAD : NaN
    case 'equal-area': return Math.sin(f) / k / RAD
    case 'miller': return k * 1.25 * Math.log(Math.tan(Math.PI / 4 + 0.4 * f)) / RAD
  }
}
/** Latitude (radians) of a northing, or NaN beyond the projection. */
function latitudeAt(projection: Cylindrical['projection'], y: number, k: number): number {
  const v = y * RAD
  switch (projection) {
    case 'equirectangular': return Math.abs(v) <= Math.PI / 2 + 1e-12 ? Math.max(-Math.PI / 2, Math.min(Math.PI / 2, v)) : NaN
    case 'mercator': return 2 * Math.atan(Math.exp(v / k)) - Math.PI / 2
    case 'equal-area': {const s = v * k; return Math.abs(s) <= 1 + 1e-12 ? Math.asin(Math.max(-1, Math.min(1, s))) : NaN}
    case 'miller': {const f = 2.5 * Math.atan(Math.exp(v / k / 1.25)) - 0.625 * Math.PI; return Math.abs(f) <= Math.PI / 2 + 1e-12 ? f : NaN}
  }
}

/** A cylindrical chart's two directions (`cylindricalChart`). */
export interface CylindricalChart {
  /** The plane point of a sphere position, or null where the projection does not reach (Mercator at a pole). */
  toPlane(point: LonLat): LonLat | null
  /** The sphere position of a plane point, or null beyond the projection. */
  toSphere(point: LonLat): LonLat | null
}
/**
 * The conversion of a `cylindrical` frame link without frames (0.24.0, from westeros): a plate carrée drawn in degrees
 * of latitude with a standard parallel φ1 is `cylindricalChart({kind: 'cylindrical', projection: 'equirectangular',
 * standardParallel: φ1})`, x = Δλ·cos φ1, y = φ. `frameToParent` and `parentToFrame` use it for their cylindrical
 * links. Throws (as `frameToParent` does for such a link) on an unknown projection, a standard parallel outside (-90, 90)
 * or `unitsPerDegree` not above 0.
 */
export function cylindricalChart(link: Omit<Cylindrical, 'kind'> & {kind?: 'cylindrical'}): CylindricalChart {
  checkCylindrical(link, '')
  const projection = link.projection, k = Math.cos((link.standardParallel ?? 0) * RAD), u = link.unitsPerDegree ?? 1
  const [ox, oy] = link.origin ?? [0, 0], central = link.centralMeridian ?? 0
  return {
    toPlane(point) {
      const y = northing(projection, point[1] * RAD, k)
      if (!Number.isFinite(y)) return null
      return [ox + wrap(point[0] - central) * k * u, oy + y * u]
    },
    toSphere(point) {
      const dl = (point[0] - ox) / u / k, f = latitudeAt(projection, (point[1] - oy) / u, k)
      if (!Number.isFinite(f) || !Number.isFinite(dl)) return null
      return [wrap(central + dl), f / RAD]
    },
  }
}

/** A position of `child` in `parent` (the frame its `parent.frame` names). */
export function frameToParent(child: WorldFrame, parent: WorldFrame, point: LonLat): LonLat | null {
  const link = linkOf(child, parent)
  if (link.kind === 'body') return [child.parent!.position[0], child.parent!.position[1]]
  if (link.kind === 'cylindrical') return cylindricalChart(link).toSphere(point)
  if (link.kind === 'affine') {
    const a = (link.rotation ?? 0) * RAD, x = point[0] * link.scale, y = point[1] * link.scale
    return [link.origin[0] + x * Math.cos(a) - y * Math.sin(a), link.origin[1] + x * Math.sin(a) + y * Math.cos(a)]
  }
  const {R, perUnit} = planeScale(link, parent, child), [ox, oy] = link.origin ?? [0, 0]
  const dx = (point[0] - ox) * perUnit, dy = (point[1] - oy) * perUnit
  const rho = Math.hypot(dx, dy), c = angleOf(link.projection, rho, R)
  if (!Number.isFinite(c)) return null
  if (rho === 0) return [link.center[0], link.center[1]]
  const bearing = Math.atan2(dx, dy) * DEG + (link.rotation ?? 0)
  return destinationByAngle(link.center, bearing, c, 'east')
}

/** A position of `parent` in `child`, or null where the child has none for it. */
export function parentToFrame(child: WorldFrame, parent: WorldFrame, point: LonLat): LonLat | null {
  const link = linkOf(child, parent)
  if (link.kind === 'body') return null
  if (link.kind === 'cylindrical') return cylindricalChart(link).toPlane(point)
  if (link.kind === 'affine') {
    const a = (link.rotation ?? 0) * RAD, x = (point[0] - link.origin[0]) / link.scale, y = (point[1] - link.origin[1]) / link.scale
    return [x * Math.cos(a) + y * Math.sin(a), -x * Math.sin(a) + y * Math.cos(a)]
  }
  const {R, perUnit} = planeScale(link, parent, child), [ox, oy] = link.origin ?? [0, 0]
  // Central angle and initial bearing from the centre (core/sphereMath: accurate near 0 and π).
  const c = centralAngle(link.center, point)
  const rho = radiusAt(link.projection, c, R)
  if (!Number.isFinite(rho)) return null
  const bearing = (initialBearing(link.center, point) - (link.rotation ?? 0)) * RAD
  return [ox + rho * Math.sin(bearing) / perUnit, oy + rho * Math.cos(bearing) / perUnit]
}

/**
 * What positions of a frame can be measured by (0.20.0): `distances` (sphere with a known radius,
 * metric plane, inertial frame), `directions` (a frame that keeps relative directions, order and
 * adjacency only: `metric: false`, or a sphere whose radius is unknown, where angles still hold)
 * or `arrangement` (a `schematic` diagram: only the arrangement means something). Scale bars,
 * distance readouts and distance-based placing ask this before measuring.
 */
export type FrameMetric = 'distances' | 'directions' | 'arrangement'
export function frameMetric(frame: Pick<WorldFrame, 'shape' | 'metric' | 'radiusM' | 'radiusStatus'>): FrameMetric {
  if (frame.shape === 'schematic') return 'arrangement'
  if (frame.metric === false) return 'directions'
  if (frame.shape === 'sphere' && (frame.radiusStatus === 'unknown' || !(frame.radiusM! > 0))) return 'directions'
  return 'distances'
}

/** Ids from a frame up to its root (the frame first). Throws on an unknown frame or a cycle. */
export function frameAncestry(frames: readonly WorldFrame[], id: string): string[] {
  const byId = new Map(frames.map(f => [f.id, f]))
  const out: string[] = []
  for (let at = byId.get(id); ; at = byId.get(at.parent!.frame)) {
    if (!at) throw new RangeError(`Unknown frame ${out.length ? `${byId.get(out[out.length - 1])!.parent!.frame} (parent of ${out[out.length - 1]})` : id}`)
    if (out.includes(at.id)) throw new RangeError(`Frames ${out.join(' → ')} → ${at.id} form a cycle`)
    out.push(at.id)
    if (!at.parent) return out
  }
}

export interface FrameConverter {
  /** Frames passed through, `from` first and `to` last. */
  readonly path: readonly string[]
  /** The position in `to`, or null where some step has none. */
  (point: LonLat): LonLat | null
}
/**
 * Converts positions between any two frames of a world that share a root: up from `from` to their
 * nearest common ancestor with `frameToParent`, then down to `to` with `parentToFrame`.
 */
export function frameConverter(frames: readonly WorldFrame[], from: string, to: string): FrameConverter {
  const byId = new Map(frames.map(f => [f.id, f]))
  const up = frameAncestry(frames, from), down = frameAncestry(frames, to)
  const common = up.find(id => down.includes(id))
  if (common === undefined) throw new RangeError(`Frames ${from} and ${to} share no ancestor`)
  const rise = up.slice(0, up.indexOf(common) + 1), fall = down.slice(0, down.indexOf(common)).reverse()
  const steps: ((p: LonLat) => LonLat | null)[] = []
  for (let k = 0; k + 1 < rise.length; k++) {
    const child = byId.get(rise[k])!, parent = byId.get(rise[k + 1])!
    linkOf(child, parent)
    steps.push(p => frameToParent(child, parent, p))
  }
  for (const id of fall) {
    const child = byId.get(id)!, parent = byId.get(child.parent!.frame)!
    linkOf(child, parent)
    steps.push(p => parentToFrame(child, parent, p))
  }
  const convert = ((point: LonLat) => {
    let p: LonLat | null = [point[0], point[1]]
    for (const step of steps) if (!(p = step(p))) return null
    return p
  }) as FrameConverter
  Object.defineProperty(convert, 'path', {value: [...rise, ...fall], enumerable: true})
  return convert
}

/** One node of a nesting tree (0.17.0): an item, its depth (roots 0) and its children in input order. */
export interface NestNode<T> {id: string; item: T; depth: number; children: NestNode<T>[]}
/**
 * Nesting of items by their parent ids (0.17.0): frames by `parent.frame`, realms by `within`,
 * anything with an id and a parent id. Roots and children keep input order. An item whose parent
 * is missing is a root; items caught in a cycle are cut at the first of them in input order,
 * which becomes a root. Duplicate ids after the first are left out. O(n); the input is not modified.
 */
export function nestingTree<T>(items: readonly T[], idOf: (item: T) => string, parentOf: (item: T) => string | undefined): NestNode<T>[] {
  const nodes = new Map<string, NestNode<T>>()
  const order: NestNode<T>[] = []
  for (const item of items) {
    const id = idOf(item)
    if (nodes.has(id)) continue
    const node: NestNode<T> = {id, item, depth: 0, children: []}
    nodes.set(id, node); order.push(node)
  }
  const parent = new Map<NestNode<T>, NestNode<T>>()
  for (const node of order) {
    const p = parentOf(node.item), up = p === undefined ? undefined : nodes.get(p)
    if (up && up !== node) parent.set(node, up)
  }
  // Cut cycles: walk up from each node; a node met twice on one walk loses its parent link.
  const state = new Map<NestNode<T>, 1 | 2>()
  for (const start of order) {
    const path: NestNode<T>[] = []
    let at: NestNode<T> | undefined = start
    while (at && !state.has(at)) {state.set(at, 1); path.push(at); at = parent.get(at)}
    if (at && state.get(at) === 1) {
      // `at` is on this walk: the cycle is path[path.indexOf(at)...]; cut the first in input order.
      const cycle = path.slice(path.indexOf(at))
      let first = cycle[0]
      for (const node of cycle) if (order.indexOf(node) < order.indexOf(first)) first = node
      parent.delete(first)
    }
    for (const node of path) state.set(node, 2)
  }
  const roots: NestNode<T>[] = []
  for (const node of order) {
    const up = parent.get(node)
    if (up) up.children.push(node); else roots.push(node)
  }
  const stack = roots.slice()
  while (stack.length) {const node = stack.pop()!; for (const child of node.children) {child.depth = node.depth + 1; stack.push(child)}}
  return roots
}
/** The frames of a world as a nesting tree by `parent.frame` (0.17.0). */
export function frameTree(frames: readonly WorldFrame[]): NestNode<WorldFrame>[] {
  return nestingTree(frames, f => f.id, f => f.parent?.frame)
}

/** A laid-out node: `rings` gives an annulus sector, `boxes` and `stack` a rectangle. Units are those of `size`. */
export interface NestCell<T> {
  node: NestNode<T>
  /** rings: radii from the centre and angles in radians, clockwise from the top. */
  r0?: number
  r1?: number
  a0?: number
  a1?: number
  /** boxes and stack: top-left corner, width and height (y down). */
  x?: number
  y?: number
  width?: number
  height?: number
  /** stack (0.19.0): where the node lies against its parent, `above`, `below` or `inside` (all other relations). */
  side?: 'above' | 'below' | 'inside'
}
/**
 * A length of `nestedLayout` (0.19.0): a number is a share of a box's smaller side (0 ≤ share; padding below 0.5,
 * header below 1, and padding on both sides plus the header below 1, or children get no room); `{abs}` is in the
 * units of `size` (pixels when `size` is in pixels). A share outside those ranges throws instead of laying out
 * empty boxes.
 */
export type NestLength = number | {abs: number}
export interface NestLayoutOptions<T> {
  /**
   * `rings`: a sunburst, each depth one ring, the roots innermost; `boxes`: nested rectangles. Default `boxes`. The
   * order above and below a parent is `sectionLayout` (and `NestingDiagram`'s `layout: 'section'`).
   */
  layout?: 'rings' | 'boxes'
  /** rings: outer radius; boxes: [width, height]. Default 1 and [1, 1]. */
  size?: number | readonly [number, number]
  /**
   * boxes: inset of children in a box, and height kept for the box's own label at its top. Default 0.02 and 0.06 of
   * the box's smaller side; `{abs: 8}` for 8 units of `size` (see `NestLength`).
   */
  padding?: NestLength
  header?: NestLength
  /** Share of space of a node among its siblings; default the number of leaves under it. */
  weight?: (node: NestNode<T>) => number
}
/**
 * Which relations stack over and under a parent in a section (0.25.0). Default `{above: ['above'], below: ['below']}`;
 * a cosmology whose heavens lie `beyond` its sky passes `{above: ['above', 'beyond']}`. Any other relation is inside.
 */
export interface SectionSides {above?: readonly string[]; below?: readonly string[]}
export interface SectionLayoutOptions<T> {
  /** [width, height]. Default [1, 1]. */
  size?: readonly [number, number]
  /** Inset of the boxes inside a band and height kept for the band's label, as in `nestedLayout`. */
  padding?: NestLength
  header?: NestLength
  /** Width share of a node among the nodes side by side, and the height of its band in its column. Default 1 (bands: the tallest column inside it, at least 1). */
  weight?: (node: NestNode<T>) => number
  /**
   * The side of its parent a node lies on: `above`, `below`, anything else (or nothing) inside. Default the item's
   * `realm.relation` (`realmTree`), so a realm `above` its parent stacks over it. Among nodes on one side the first in
   * input order lies nearest the parent.
   */
  side?: (node: NestNode<T>) => string | undefined
  /** 0.25.0: the relations that stack above and below (see `SectionSides`). */
  sides?: SectionSides
}

/** Inset of a box: a share of its smaller side or an absolute length, checked once per layout. */
function nestLength(value: NestLength | undefined, fallback: number, name: string, maxShare: number): {abs?: number; share: number} {
  if (value === undefined) return {share: fallback}
  if (typeof value === 'number') {
    if (!(value >= 0 && value < maxShare)) throw new RangeError(`nesting layout: ${name} ${value} is a share of a box's smaller side (0 to below ${maxShare}); pass {abs: ${value}} for units of size`)
    return {share: value}
  }
  if (!(value && Number.isFinite(value.abs) && value.abs >= 0)) throw new RangeError(`nesting layout: ${name} {abs} must be a finite length of 0 or more`)
  return {abs: value.abs, share: 0}
}

/** The inset of a box of a given size, from checked padding and header. */
function insets(paddingOption: NestLength | undefined, headerOption: NestLength | undefined) {
  const padding = nestLength(paddingOption, 0.02, 'padding', 0.5), header = nestLength(headerOption, 0.06, 'header', 1)
  if (padding.abs === undefined && header.abs === undefined && 2 * padding.share + header.share >= 1) {
    throw new RangeError(`nesting layout: padding ${padding.share} on both sides and header ${header.share} leave children no room`)
  }
  return (w: number, h: number) => {
    const side = Math.min(w, h)
    return {pad: padding.abs ?? side * padding.share, head: header.abs ?? side * header.share}
  }
}

/**
 * Layout data for a nesting diagram (0.17.0): the realms of a cosmology as rings or nested boxes,
 * nested frames as boxes (a cosmology in section: `sectionLayout`). Cells come in pre-order (a
 * parent before its children); drawing them in that order paints children over their parents. Boxes split a
 * parent's inner box among its children along its longer side. No rendering: draw the cells with
 * any canvas or SVG code. Throws a `RangeError` for a padding or header share that leaves children
 * no room (see `NestLength`).
 */
export function nestedLayout<T>(roots: readonly NestNode<T>[], options: NestLayoutOptions<T> = {}): NestCell<T>[] {
  const leaves = new Map<NestNode<T>, number>()
  const count = (node: NestNode<T>): number => {
    let n = 0
    for (const child of node.children) n += count(child)
    leaves.set(node, n || 1)
    return n || 1
  }
  for (const root of roots) count(root)
  const weight = (node: NestNode<T>) => Math.max(0, options.weight ? options.weight(node) : leaves.get(node)!)
  const share = (nodes: readonly NestNode<T>[]) => {let total = 0; for (const n of nodes) total += weight(n); return total}
  const out: NestCell<T>[] = []
  if (options.layout === 'rings') {
    const radius = typeof options.size === 'number' ? options.size : 1
    let depth = 0
    const deepest = (node: NestNode<T>, d: number) => {depth = Math.max(depth, d); for (const c of node.children) deepest(c, d + 1)}
    for (const root of roots) deepest(root, 0)
    const ring = radius / (depth + 1)
    const place = (nodes: readonly NestNode<T>[], a0: number, a1: number, d: number) => {
      const total = share(nodes)
      let at = a0
      for (const node of nodes) {
        const span = total > 0 ? (a1 - a0) * weight(node) / total : (a1 - a0) / nodes.length
        out.push({node, r0: d * ring, r1: (d + 1) * ring, a0: at, a1: at + span})
        place(node.children, at, at + span, d + 1)
        at += span
      }
    }
    place(roots, 0, 2 * Math.PI, 0)
    return out
  }
  const inset = insets(options.padding, options.header)
  const [W, H] = Array.isArray(options.size) ? options.size : [1, 1]
  const place = (nodes: readonly NestNode<T>[], x: number, y: number, w: number, h: number) => {
    const total = share(nodes)
    const across = w >= h
    let at = across ? x : y
    for (const node of nodes) {
      const f = total > 0 ? weight(node) / total : 1 / nodes.length
      const cw = across ? w * f : w, ch = across ? h : h * f
      const cx = across ? at : x, cy = across ? y : at
      out.push({node, x: cx, y: cy, width: cw, height: ch})
      if (node.children.length) {
        const {pad, head} = inset(cw, ch)
        place(node.children, cx + pad, cy + pad + head, Math.max(0, cw - 2 * pad), Math.max(0, ch - 2 * pad - head))
      }
      at += across ? cw : ch
    }
  }
  place(roots, 0, 0, W, H)
  return out
}

/**
 * A cosmology in section (0.19.0): children `above` or `below` their parent (`side`) are bands
 * over and under its band, the nearest first, and the others are boxes side by side inside it
 * (the sky over the world, the underworld beneath it, the cities in it). Cells are rectangles
 * with `side`, in column order: the bands of a column top to bottom, each followed by what lies
 * inside it. Padding and header are checked as in `nestedLayout` (`NestLength`). Draw the cells
 * with `NestingDiagram` (`cells`) or any canvas or SVG code.
 */
export function sectionLayout<T>(roots: readonly NestNode<T>[], options: SectionLayoutOptions<T> = {}): NestCell<T>[] {
  const inset = insets(options.padding, options.header)
  const [W, H] = options.size ?? [1, 1]
  const out: NestCell<T>[] = []
  const weight = (node: NestNode<T>) => Math.max(0, options.weight ? options.weight(node) : 1)
  const share = (nodes: readonly NestNode<T>[]) => {let total = 0; for (const n of nodes) total += weight(n); return total}
  const sideOf = options.side ?? ((node: NestNode<T>) => (node.item as {realm?: {relation?: string}} | null | undefined)?.realm?.relation)
  const above = new Set(options.sides?.above ?? ['above']), below = new Set(options.sides?.below ?? ['below'])
  for (const relation of above) if (below.has(relation)) throw new RangeError(`section layout: relation ${relation} is both above and below`)
  const split = new Map<NestNode<T>, {above: NestNode<T>[]; inside: NestNode<T>[]; below: NestNode<T>[]}>()
  const none = {above: [], inside: [], below: []}
  const parts = (node: NestNode<T>) => {
    if (!node.children.length) return none
    let p = split.get(node)
    if (!p) {
      p = {above: [], inside: [], below: []}
      for (const child of node.children) {const s = sideOf(child) ?? ''; (above.has(s) ? p.above : below.has(s) ? p.below : p.inside).push(child)}
      split.set(node, p)
    }
    return p
  }
  // Height of a node's own band (default: the tallest column inside it, at least 1) and of its column (the bands
  // above it, its own, the bands below it), each computed once.
  const bands = new Map<NestNode<T>, number>(), columns = new Map<NestNode<T>, number>()
  const band = (node: NestNode<T>): number => {
    if (options.weight) return Math.max(0, options.weight(node))
    if (!node.children.length) return 1
    let h = bands.get(node)
    if (h === undefined) {
      h = 1
      for (const child of parts(node).inside) {const c = column(child); if (c > h) h = c}
      bands.set(node, h)
    }
    return h
  }
  const column = (node: NestNode<T>): number => {
    if (!node.children.length) return band(node)
    let h = columns.get(node)
    if (h === undefined) {
      const p = parts(node)
      h = band(node)
      for (const child of p.above) h += column(child)
      for (const child of p.below) h += column(child)
      columns.set(node, h)
    }
    return h
  }
  // Emits a column from `top` down, the nearest band above a node last, the nearest below first; returns its bottom.
  const emit = (node: NestNode<T>, side: NestCell<T>['side'], x: number, w: number, top: number, unit: number): number => {
    const p = parts(node)
    for (let i = p.above.length - 1; i >= 0; i--) top = emit(p.above[i], 'above', x, w, top, unit)
    const bh = band(node) * unit
    const cell: NestCell<T> = {node, x, y: top, width: w, height: bh}
    if (side) cell.side = side
    out.push(cell)
    if (p.inside.length) {
      const {pad, head} = inset(w, bh)
      place(p.inside, 'inside', x + pad, top + pad + head, Math.max(0, w - 2 * pad), Math.max(0, bh - 2 * pad - head))
    }
    top += bh
    for (const child of p.below) top = emit(child, 'below', x, w, top, unit)
    return top
  }
  const place = (nodes: readonly NestNode<T>[], side: NestCell<T>['side'], x: number, y: number, w: number, h: number) => {
    const total = share(nodes)
    let at = x
    for (const node of nodes) {
      const cw = total > 0 ? w * weight(node) / total : w / nodes.length
      const sum = column(node)
      emit(node, side, at, cw, y, sum > 0 ? h / sum : 0)
      at += cw
    }
  }
  place(roots, undefined, 0, 0, W, H)
  return out
}

/** One point where a site's own conversion and a frame link disagree (`compareFrameConversion`). */
export interface FrameConversionDeviation {
  /** The input point, in the `from` frame. */
  point: LonLat
  /** What the site's conversion gives, and what the frame link gives, in the `to` frame. */
  legacy: LonLat
  link: LonLat
  /** Their distance, in the comparison's `unit`. */
  deviation: number
}
/** How far a site's conversion is from a frame link over a set of points (0.25.0). */
export interface FrameConversionComparison {
  /** Frames the link passes through, `from` first. */
  path: readonly string[]
  /** Points both gave a position for. */
  count: number
  /** Points only one side gave a position for: the site's conversion (`legacy`) or the link (`link`). */
  missing: {legacy: LonLat[]; link: LonLat[]}
  /**
   * Unit of the deviations: `m` on a sphere with a known radius (great-circle distance), `deg` (degrees of arc) on a
   * sphere whose radius is unknown, `units` (the `to` frame's units, straight-line distance) on a plane.
   */
  unit: 'm' | 'deg' | 'units'
  max: number
  median: number
  mean: number
  /** The largest deviation, when any point was compared. */
  worst?: FrameConversionDeviation
  /** With `tolerance`: every compared point beyond it, in input order. */
  exceeding: FrameConversionDeviation[]
}
export interface CompareFrameOptions {
  /** Points of the `from` frame; default a `samples` × `samples` grid over its `extent` (a plane) or the globe (a sphere, poles left out). */
  points?: readonly LonLat[]
  /** Grid size per side for the default points. Default 21. */
  samples?: number
  /** Deviations above this (in the comparison's unit) are listed in `exceeding`. Default 0: every non-zero one. */
  tolerance?: number
}

/**
 * Compares a site's own conversion with the frame link that would replace it (0.25.0, for dune, rune-world and
 * westeros moving onto `local-plane` and `cylindrical` links): every point goes through `legacy` and through
 * `frameConverter(frames, from, to)`, and the result gives the largest, median and mean distance between the two and
 * the points beyond `tolerance`. A migration is safe to make when `max` is within the rounding the site writes (six
 * decimals of a degree is about 0.11 m on Earth). Neither the frames nor the points are modified.
 *
 * ```ts
 * const report = compareFrameConversion(frames, 'arrakis-chart', 'arrakis', chartToArrakis, {tolerance: 1e-6})
 * if (report.exceeding.length) console.table(report.exceeding.slice(0, 10))
 * ```
 */
export function compareFrameConversion(frames: readonly WorldFrame[], from: string, to: string, legacy: (point: LonLat) => LonLat | null | undefined, options: CompareFrameOptions = {}): FrameConversionComparison {
  const convert = frameConverter(frames, from, to)
  const source = frames.find(f => f.id === from)!, target = frames.find(f => f.id === to)!
  const points = options.points ?? samplePoints(source, options.samples ?? 21)
  const radius = target.shape === 'sphere' && target.radiusStatus !== 'unknown' && target.radiusM! > 0 ? target.radiusM! : undefined
  const unit: FrameConversionComparison['unit'] = target.shape === 'sphere' ? radius ? 'm' : 'deg' : 'units'
  const distance = target.shape === 'sphere'
    ? (a: LonLat, b: LonLat) => centralAngle(a, b) * (radius ?? DEG)
    : (a: LonLat, b: LonLat) => Math.hypot(a[0] - b[0], a[1] - b[1])
  const tolerance = options.tolerance ?? 0
  const deviations: number[] = [], exceeding: FrameConversionDeviation[] = [], missing = {legacy: [] as LonLat[], link: [] as LonLat[]}
  let worst: FrameConversionDeviation | undefined, sum = 0
  for (const point of points) {
    const a = legacy([point[0], point[1]]), b = convert(point)
    if (!a || !b) {
      if (a) missing.link.push(point)
      else if (b) missing.legacy.push(point)
      continue
    }
    const deviation = distance(a, b)
    deviations.push(deviation)
    sum += deviation
    const found = {point, legacy: a, link: b, deviation}
    if (!worst || deviation > worst.deviation) worst = found
    if (deviation > tolerance) exceeding.push(found)
  }
  const sorted = deviations.slice().sort((x, y) => x - y), n = sorted.length
  return {
    path: convert.path, count: n, missing, unit,
    max: n ? sorted[n - 1] : 0, median: n ? (n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2) : 0, mean: n ? sum / n : 0,
    ...(worst ? {worst} : {}), exceeding,
  }
}
/** A samples × samples grid over a plane frame's extent, or over the globe for a sphere (latitudes inside ±89°). */
function samplePoints(frame: WorldFrame, samples: number): LonLat[] {
  const k = Math.max(2, Math.floor(samples))
  const [x0, y0, x1, y1] = frame.shape === 'sphere' || !frame.extent ? [-180, -89, 180, 89] : frame.extent
  const out: LonLat[] = []
  for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) out.push([x0 + (x1 - x0) * i / (k - 1), y0 + (y1 - y0) * j / (k - 1)])
  return out
}
