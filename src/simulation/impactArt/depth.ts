// Optional depth of the impact overlay's particles against the host's foreground spheres (docs/impact-visibility.md).
//
// The overlay paints its particles in a screen basis per impact. To test them against the spheres the host drew, each
// particle needs a view depth. It comes from physical coordinates, in this order:
//
//   1. Contact plane. When the host's scene holds the parents of the contact (spheres whose surface passes through the
//      contact point), the contact axis is the line through their centres (or one parent's surface normal). Ejecta is
//      squeezed out along the plane through the contact perpendicular to that axis, the plane that touches both bodies
//      and lies outside them. A particle painted at pixel (x, y) is put where that pixel's ray meets the plane, so it
//      can never sit inside its own parents: ejecta beside a contact facing the viewer stays in front, ejecta of a contact
//      on the far side of a body stays behind it. Where the plane is seen edge on its ray intersection is ill
//      conditioned, so the depth blends to the contact depth there, and the offset from the contact is capped at three
//      times the particle's lateral distance.
//   2. Relative velocity. Without parents in the scene the overlay's own layout is used: a particle at launch angle a and
//      distance d contact units is cos a · d contact units along u, so its depth is
//        contact depth + cos a · d · P / k · û_depth,
//      with P the drawn pixels per contact unit (after the overlay's range cap), k pixels per view unit at the contact.
//
// Either way the particle lies on its own pixel ray and is tested with the host's occlusion scene, so no per-particle
// scene, grid or pixel read-back is built. Without a depth view nothing here runs and every painter draws as before.
import type {OcclusionScene} from '../impactVisibility'
import type {ImpactPlan} from './plan'

/** A host's view-space mapping and the occlusion scene of the spheres it drew this frame. `local` must use the same
 * view space as the scene's spheres (x right, y down, depth away), and the scene's projection the same screen mapping
 * as the overlay's `ImpactView`. */
export interface ImpactDepth {
  scene: Pick<OcclusionScene, 'point' | 'segment' | 'unproject' | 'pixels' | 'visibility' | 'surfaces'>
  local(q: {x: number, y: number, z?: number}): {x: number, y: number, depth: number}
}

/** Depth placement of one impact this frame. */
export interface PlacedDepth {
  scene: ImpactDepth['scene']
  /** View depth of the contact. */
  base: number
  /** View depth gained per contact unit of distance at launch angle 0 (along +u), for the velocity placement. */
  along: number
  /** Contact point and unit contact axis in view space, when the parents are in the scene. */
  plane?: {x: number, y: number, depth: number, nx: number, ny: number, nz: number}
}

export function placeDepth(view: ImpactDepth, p: ImpactPlan, P: number): PlacedDepth | undefined {
  const z = p.z ?? 0, r = p.radius
  const c = view.local({x: p.x, y: p.y, z}), e = view.local({x: p.x + p.ux * r, y: p.y + p.uy * r, z: z + p.uz * r})
  const dx = e.x - c.x, dy = e.y - c.y, dz = e.depth - c.depth, n = Math.hypot(dx, dy, dz)
  const k = view.scene.pixels(c.depth)
  if (!(n > 0) || !(k > 0) || ![c.x, c.y, c.depth, n, k, P].every(Number.isFinite)) return
  const out: PlacedDepth = {scene: view.scene, base: c.depth, along: dz / n * P / k}
  const [a, b] = view.scene.surfaces(c)
  if (a) {
    // Through two parents' centres; with one, its outward normal at the contact.
    let ax = b ? a.x - b.x : c.x - a.x, ay = b ? a.y - b.y : c.y - a.y, az = b ? a.depth - b.depth : c.depth - a.depth
    const m = Math.hypot(ax, ay, az)
    if (m > 0 && Number.isFinite(m)) { ax /= m; ay /= m; az /= m; out.plane = {x: c.x, y: c.y, depth: c.depth, nx: ax, ny: ay, nz: az} }
  }
  return out
}

/** View depth of a particle painted at (x, y), at launch angle `a` and distance `d` contact units. */
export function depthOf(D: PlacedDepth, a: number, d: number, x: number, y: number) {
  const q = D.plane
  if (!q) return D.base + Math.cos(a) * d * D.along
  // The pixel's ray as view points at two depths; the unprojection is affine in depth for both projections.
  const p0 = D.scene.unproject(x, y, q.depth), p1 = D.scene.unproject(x, y, q.depth + 1)
  if (!p0 || !p1) return D.base
  const rx = p1.x - p0.x, ry = p1.y - p0.y, rn = Math.hypot(rx, ry, 1)
  const facing = (q.nx * rx + q.ny * ry + q.nz) / rn
  const lateral = Math.hypot(p0.x - q.x, p0.y - q.y)
  if (Math.abs(facing) < 1e-9) return q.depth
  // n·(p0 + s·r − c) = 0, s in units of depth.
  const s = -(q.nx * (p0.x - q.x) + q.ny * (p0.y - q.y)) / (q.nx * rx + q.ny * ry + q.nz)
  const cap = 3 * lateral
  const w = Math.min(1, Math.abs(facing) / .3)
  return q.depth + w * w * (3 - 2 * w) * Math.max(-cap, Math.min(cap, s))
}

/** Transmittance of a particle painted at (x, y); 1 without a depth view. `soft` is a soft volume's screen radius. */
export function seenAt(D: PlacedDepth | undefined, x: number, y: number, depth: number, soft = 0) {
  return D ? D.scene.point(x, y, depth, soft) : 1
}

const S: number[] = [0, 0, 0, 0]
/** Clip the streak from `head` (depth dh) to `tail` (depth dt) in place; returns its transmittance (0: skip it). */
export function clipStreak(D: PlacedDepth | undefined, head: number[], dh: number, tail: number[], dt: number) {
  if (!D) return 1
  const a = D.scene.segment(head[0], head[1], dh, tail[0], tail[1], dt, S)
  head[0] = S[0]; head[1] = S[1]; tail[0] = S[2]; tail[1] = S[3]
  return a
}
