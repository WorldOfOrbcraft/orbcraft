import type {LonLat} from '../core/types'
import type {FrameLink, WorldFrame} from './types'

/**
 * Nested frames (0.16.0): positions of a child frame in its parent and back, by the `link` of the
 * child's `parent` (`FrameLink`), and through any chain of frames: Faerûn's regional plane is an
 * azimuthal equidistant plane on Toril, Toril a body in Realmspace. Sphere positions are [lon,
 * lat] degrees (east and north positive), plane positions [x, y] in the frame's units. Every
 * function returns a new pair and leaves its input alone; null means the position has no
 * counterpart (the far side of an orthographic plane, anywhere on a body seen from its system).
 */
export type {FrameLink}

const RAD = Math.PI / 180
const wrap = (lon: number) => {const out = ((lon + 180) % 360 + 360) % 360 - 180; return out === -180 && lon > 0 ? 180 : out}

function radiusOf(parent: WorldFrame, child: WorldFrame): number {
  const r = parent.shape === 'sphere' && parent.radiusStatus !== 'unknown' ? parent.radiusM : undefined
  if (!(r! > 0)) throw new RangeError(`Frame ${child.id}: a local plane needs a sphere parent with a known radiusM (${parent.id})`)
  return r!
}
function linkOf(child: WorldFrame, parent: WorldFrame): FrameLink {
  if (!child.parent || child.parent.frame !== parent.id) throw new RangeError(`Frame ${child.id} is not a child of ${parent.id}`)
  const link = child.parent.link ?? {kind: 'body'}
  if (link.kind === 'local-plane') {
    if (child.shape !== 'plane') throw new RangeError(`Frame ${child.id}: a local-plane link needs a plane frame`)
    if (!(link.metresPerUnit > 0)) throw new RangeError(`Frame ${child.id}: metresPerUnit must be positive`)
  }
  if (link.kind === 'affine' && (child.shape !== 'plane' || parent.shape !== 'plane' || !(link.scale > 0))) throw new RangeError(`Frame ${child.id}: an affine link joins two planes with a positive scale`)
  if (link.kind === 'cylindrical') {
    if (child.shape !== 'plane' || parent.shape !== 'sphere') throw new RangeError(`Frame ${child.id}: a cylindrical link puts a plane on a sphere`)
    if (!((link.unitsPerDegree ?? 1) > 0) || !(Math.abs(link.standardParallel ?? 0) < 90)) throw new RangeError(`Frame ${child.id}: a cylindrical link needs unitsPerDegree > 0 and a standard parallel within ±90°`)
    if (!CYLINDRICAL.has(link.projection)) throw new RangeError(`Frame ${child.id}: unknown cylindrical projection ${link.projection}`)
  }
  return link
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

/** A position of `child` in `parent` (the frame its `parent.frame` names). */
export function frameToParent(child: WorldFrame, parent: WorldFrame, point: LonLat): LonLat | null {
  const link = linkOf(child, parent)
  if (link.kind === 'body') return [child.parent!.position[0], child.parent!.position[1]]
  if (link.kind === 'cylindrical') {
    const k = Math.cos((link.standardParallel ?? 0) * RAD), u = link.unitsPerDegree ?? 1, [ox, oy] = link.origin ?? [0, 0]
    const dl = (point[0] - ox) / u / k, f = latitudeAt(link.projection, (point[1] - oy) / u, k)
    if (!Number.isFinite(f) || !Number.isFinite(dl)) return null
    return [wrap((link.centralMeridian ?? 0) + dl), f / RAD]
  }
  if (link.kind === 'affine') {
    const a = (link.rotation ?? 0) * RAD, x = point[0] * link.scale, y = point[1] * link.scale
    return [link.origin[0] + x * Math.cos(a) - y * Math.sin(a), link.origin[1] + x * Math.sin(a) + y * Math.cos(a)]
  }
  const R = radiusOf(parent, child), [ox, oy] = link.origin ?? [0, 0]
  const dx = (point[0] - ox) * link.metresPerUnit, dy = (point[1] - oy) * link.metresPerUnit
  const rho = Math.hypot(dx, dy), c = angleOf(link.projection, rho, R)
  if (!Number.isFinite(c)) return null
  if (rho === 0) return [link.center[0], link.center[1]]
  const bearing = Math.atan2(dx, dy) + (link.rotation ?? 0) * RAD
  const l0 = link.center[0] * RAD, f0 = link.center[1] * RAD
  const sinF = Math.sin(f0) * Math.cos(c) + Math.cos(f0) * Math.sin(c) * Math.cos(bearing)
  const f = Math.asin(Math.max(-1, Math.min(1, sinF)))
  const l = l0 + Math.atan2(Math.sin(bearing) * Math.sin(c) * Math.cos(f0), Math.cos(c) - Math.sin(f0) * sinF)
  return [wrap(l / RAD), f / RAD]
}

/** A position of `parent` in `child`, or null where the child has none for it. */
export function parentToFrame(child: WorldFrame, parent: WorldFrame, point: LonLat): LonLat | null {
  const link = linkOf(child, parent)
  if (link.kind === 'body') return null
  if (link.kind === 'cylindrical') {
    const k = Math.cos((link.standardParallel ?? 0) * RAD), u = link.unitsPerDegree ?? 1, [ox, oy] = link.origin ?? [0, 0]
    const y = northing(link.projection, point[1] * RAD, k)
    if (!Number.isFinite(y)) return null
    return [ox + wrap(point[0] - (link.centralMeridian ?? 0)) * k * u, oy + y * u]
  }
  if (link.kind === 'affine') {
    const a = (link.rotation ?? 0) * RAD, x = (point[0] - link.origin[0]) / link.scale, y = (point[1] - link.origin[1]) / link.scale
    return [x * Math.cos(a) + y * Math.sin(a), -x * Math.sin(a) + y * Math.cos(a)]
  }
  const R = radiusOf(parent, child), [ox, oy] = link.origin ?? [0, 0]
  const l0 = link.center[0] * RAD, f0 = link.center[1] * RAD, l = point[0] * RAD, f = point[1] * RAD, dl = l - l0
  // Central angle and initial bearing from the centre, in forms that stay accurate near 0 and π.
  const y = Math.hypot(Math.cos(f) * Math.sin(dl), Math.cos(f0) * Math.sin(f) - Math.sin(f0) * Math.cos(f) * Math.cos(dl))
  const c = Math.atan2(y, Math.sin(f0) * Math.sin(f) + Math.cos(f0) * Math.cos(f) * Math.cos(dl))
  const rho = radiusAt(link.projection, c, R)
  if (!Number.isFinite(rho)) return null
  const bearing = Math.atan2(Math.sin(dl) * Math.cos(f), Math.cos(f0) * Math.sin(f) - Math.sin(f0) * Math.cos(f) * Math.cos(dl)) - (link.rotation ?? 0) * RAD
  return [ox + rho * Math.sin(bearing) / link.metresPerUnit, oy + rho * Math.cos(bearing) / link.metresPerUnit]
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

/** A laid-out node: `rings` gives an annulus sector, `boxes` a rectangle. Units are those of `size`. */
export interface NestCell<T> {
  node: NestNode<T>
  /** rings: radii from the centre and angles in radians, clockwise from the top. */
  r0?: number
  r1?: number
  a0?: number
  a1?: number
  /** boxes: top-left corner, width and height (y down). */
  x?: number
  y?: number
  width?: number
  height?: number
}
export interface NestLayoutOptions<T> {
  /** `rings`: a sunburst, each depth one ring, the roots innermost; `boxes`: nested rectangles. Default `boxes`. */
  layout?: 'rings' | 'boxes'
  /** rings: outer radius; boxes: [width, height]. Default 1 and [1, 1]. */
  size?: number | readonly [number, number]
  /** boxes: inset of children in a box, and height kept for the box's own label at its top. Default 0.02 and 0.06 of the box's smaller side. */
  padding?: number
  header?: number
  /** Share of space of a node among its siblings; default the number of leaves under it. */
  weight?: (node: NestNode<T>) => number
}
/**
 * Layout data for a nesting diagram (0.17.0): the realms of a cosmology as rings or nested boxes,
 * nested frames as boxes. Cells come in pre-order (a parent before its children); drawing them in
 * that order paints children over their parents. Boxes split a parent's inner box among its
 * children along its longer side. No rendering: draw the cells with any canvas or SVG code.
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
        const side = Math.min(cw, ch), pad = side * (options.padding ?? 0.02), head = side * (options.header ?? 0.06)
        place(node.children, cx + pad, cy + pad + head, Math.max(0, cw - 2 * pad), Math.max(0, ch - 2 * pad - head))
      }
      at += across ? cw : ch
    }
  }
  place(roots, 0, 0, W, H)
  return out
}
