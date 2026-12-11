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

/** A position of `child` in `parent` (the frame its `parent.frame` names). */
export function frameToParent(child: WorldFrame, parent: WorldFrame, point: LonLat): LonLat | null {
  const link = linkOf(child, parent)
  if (link.kind === 'body') return [child.parent!.position[0], child.parent!.position[1]]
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
