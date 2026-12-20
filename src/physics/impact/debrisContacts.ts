/**
 * Contacts between non-spherical voxel debris.
 *
 * A body with `aspect` (major/minor axis ratio, 1..2) is a prolate spheroid of the same volume as its `radius` sphere:
 * semi-axes a = r·k^(2/3) along `angle` (in the xy plane) and b = r·k^(-1/3) in the other two directions. Pieces
 * without a valid `aspect` are left untouched and never take part in a contact.
 *
 * One call resolves the contacts of one frame:
 * - Contact depth, normal and point come from the spheroid surfaces along the centre line, so a long axis pointing at a
 *   neighbour touches earlier than a short one and the surface normal is tilted away from the centre line. The lever
 *   arms are real, so an off-centre blow spins both pieces.
 * - Closing speed below the pair's mutual escape speed sqrt(2G(m1+m2)/d) is a bound approach: perfectly inelastic with
 *   sticky friction, so rubble gathers. Faster contacts rebound with restitution rising smoothly from 0 at that speed to
 *   E_MAX, with Coulomb friction whose coefficient follows the restitution from MU_BOUND down to MU_ROLL. Rebounds slower
 *   than the escape speed fall back and lose more energy each time. The lower speed bound is never below REST·d, so the
 *   curve stays continuous with or without gravity.
 * - Bound contacts also resist relative rolling: the relative spin of the pair is damped by an equal and opposite torque,
 *   capped by ROLL_RES·(normal impulse)·(minor semi-axis). The coefficient is a model choice, not a measured value.
 * - Impulses are equal and opposite at the contact point, so linear momentum and the angular momentum about the origin
 *   (orbital m·(x·vy − y·vx) plus spin I·ω, I = m(a²+b²)/5) are conserved exactly. The separation that removes residual
 *   overlap keeps the centre of mass; the orbital angular momentum it shifts is returned to the pair's spins.
 *   Torques about in-plane axes are not represented: spin is about the depth axis only.
 * - If the full solve would give a non-finite result or push a spin past OMEGA_MAX, the pair falls back to a central
 *   impulse along the centre line, which changes no spin and still conserves both momenta.
 *
 * Runtime is bounded: at most MAX_PIECES eligible pieces (lowest ids), MAX_SCAN broad-phase tests on a uniform grid,
 * MAX_PAIRS contact pairs (the deepest candidates when there are more) and PASSES sequential-impulse passes, alternating
 * between ascending and descending pair order. Pieces that share an id are ambiguous and are skipped. Order follows ids,
 * never array order, so results are deterministic.
 */
export interface DebrisBody {
  /** Integer identity. Order, tie-breaks and the coincident-centre direction all follow ids, never array order. */
  id: number
  x: number
  y: number
  /** Depth axis. Absent means 0; it is only written back when it exists or a contact changed it. */
  z?: number
  vx: number
  vy: number
  vz?: number
  mass: number
  /** Radius of the sphere with the same volume as the spheroid. */
  radius: number
  /** Long-axis direction in the xy plane, radians. */
  angle: number
  /** Spin about the depth axis, rad per time unit. */
  angularVelocity?: number
  /** Ambient spin used while `angularVelocity` is unset (a body-fixed frame's rotation). A contact that leaves the spin unchanged never writes it. */
  spin?: number
  /** Major/minor axis ratio, 1..2. Pieces without a valid aspect take no part in contacts. */
  aspect?: number
  pinned?: boolean
}

export const ASPECT_MIN = 1
export const ASPECT_MAX = 2
export const MAX_PIECES = 4096
export const MAX_PAIRS = 16384
export const MAX_SCAN = 262144
export const PASSES = 4
/** Largest restitution, reached at speeds far above the escape speed. */
export const E_MAX = 0.6
/** Coulomb friction of a rebounding contact, and of a bound (aggregating) contact. */
export const MU_ROLL = 0.45
export const MU_BOUND = 1
/** Rolling-resistance torque limit of a bound contact, as a fraction of normal impulse times the minor semi-axis. */
export const ROLL_RES = 0.1
const SLOP = 1e-3
const CORRECTION = 0.8
const REST = 1e-3
const OMEGA_MAX = 1e4
/** Grid cell index limit, so a stray huge coordinate cannot overflow the cell key. */
const CELL_LIMIT = 1<<24

interface Shape {
  p: DebrisBody
  id: number
  m: number
  a: number
  b: number
  ex: number
  ey: number
  inertia: number
  x: number; y: number; z: number
  vx: number; vy: number; vz: number
  w: number
  orig: [number, number, number, number, number, number, number]
}

const finite = (v: number | undefined): v is number => typeof v === 'number' && Number.isFinite(v)

export const validAspect = (v: unknown): v is number => finite(v as number) && (v as number) >= ASPECT_MIN-1e-9

function shapeOf(p: DebrisBody): Shape | null {
  const k = p.aspect
  if (!validAspect(k) || p.pinned) return null
  const r = p.radius, m = p.mass
  if (!(finite(r) && r > 0 && finite(m) && m > 0)) return null
  const x = p.x, y = p.y, z = p.z ?? 0, vx = p.vx, vy = p.vy, vz = p.vz ?? 0, w = p.angularVelocity ?? p.spin ?? 0
  if (![x, y, z, vx, vy, vz, w, p.angle].every(finite) || !Number.isInteger(p.id)) return null
  const q = Math.min(Math.max(k, ASPECT_MIN), ASPECT_MAX)
  const a = r*Math.cbrt(q*q), b = r/Math.cbrt(q)
  return {p, id: p.id, m, a, b, ex: Math.cos(p.angle), ey: Math.sin(p.angle), inertia: m*(a*a+b*b)/5,
    x, y, z, vx, vy, vz, w, orig: [x, y, z, vx, vy, vz, w]}
}

/** Distance from the centre to the surface along the unit vector `u`. */
function support(s: Shape, ux: number, uy: number): number {
  const ua = Math.min(1, Math.abs(ux*s.ex+uy*s.ey))
  return 1/Math.sqrt(ua*ua/(s.a*s.a)+(1-ua*ua)/(s.b*s.b))
}

/** Outward unit normal at the surface point `rho·u`. */
function surfaceNormal(s: Shape, ux: number, uy: number, uz: number, rho: number): [number, number, number] {
  const pa = rho*(ux*s.ex+uy*s.ey)
  const px = rho*ux-pa*s.ex, py = rho*uy-pa*s.ey, pz = rho*uz
  const nx = pa*s.ex/(s.a*s.a)+px/(s.b*s.b), ny = pa*s.ey/(s.a*s.a)+py/(s.b*s.b), nz = pz/(s.b*s.b)
  const l = Math.hypot(nx, ny, nz)
  return l > 0 && Number.isFinite(l) ? [nx/l, ny/l, nz/l] : [ux, uy, uz]
}

/**
 * Direction used to separate two coincident centres: a fixed angle in the xy plane derived from the id pair, so a
 * freshly spawned pile fans out instead of all being pushed along +x, and the result never depends on array order.
 */
export function coincidentAngle(a: number, b: number): number {
  let h = Math.imul(a|0, 0x9e3779b1) ^ Math.imul(b|0, 0x85ebca6b)
  h = Math.imul(h ^ (h>>>15), 0x2c1b3c6d)
  h = Math.imul(h ^ (h>>>12), 0x297a2d39)
  return ((h ^ (h>>>15))>>>0)/4294967296*2*Math.PI
}

interface Contact {
  /** unit centre line from i to j */
  dx: number; dy: number; dz: number
  nx: number; ny: number; nz: number
  overlap: number
  rho: number
  /** lever arms (x, y) from each centre to the contact point */
  rix: number; riy: number; rjx: number; rjy: number
}

function contact(i: Shape, j: Shape): Contact | null {
  let dx = j.x-i.x, dy = j.y-i.y, dz = j.z-i.z
  let dist = Math.hypot(dx, dy, dz)
  if (!Number.isFinite(dist)) return null
  if (dist < 1e-12*(i.a+j.a)) {
    const t = coincidentAngle(i.id, j.id)
    dx = Math.cos(t); dy = Math.sin(t); dz = 0; dist = 0
  } else { dx /= dist; dy /= dist; dz /= dist }
  const ri = support(i, dx, dy), rj = support(j, -dx, -dy)
  const overlap = ri+rj-dist
  if (!(overlap > 0)) return null
  const ni = surfaceNormal(i, dx, dy, dz, ri), nj = surfaceNormal(j, -dx, -dy, -dz, rj)
  let nx = ni[0]-nj[0], ny = ni[1]-nj[1], nz = ni[2]-nj[2]
  const l = Math.hypot(nx, ny, nz)
  if (l > 1e-9) { nx /= l; ny /= l; nz /= l }
  if (!(l > 1e-9) || nx*dx+ny*dy+nz*dz < .2) { nx = dx; ny = dy; nz = dz }
  const reach = ri-overlap/2
  const cx = i.x+dx*reach, cy = i.y+dy*reach
  return {dx, dy, dz, nx, ny, nz, overlap, rho: ri+rj, rix: cx-i.x, riy: cy-i.y, rjx: cx-j.x, rjy: cy-j.y}
}

const cross = (rx: number, ry: number, x: number, y: number) => rx*y-ry*x

/**
 * Restitution of a closing contact. Zero up to the lower speed bound (the escape speed, never below REST·rho), then
 * E_MAX·(1 − (bound/speed)²): continuous at the bound, with or without gravity.
 */
export function restitution(speed: number, escape: number, rho: number): number {
  const bound = Math.max(escape > 0 && Number.isFinite(escape) ? escape : 0, REST*rho)
  if (speed <= bound) return 0
  const x = bound/speed
  return E_MAX*(1-x*x)
}

/** A spin is acceptable if it stays within OMEGA_MAX, or at least does not grow beyond what the piece already had. */
const spinOk = (next: number, prev: number) => Number.isFinite(next) && (Math.abs(next) <= OMEGA_MAX || Math.abs(next) <= Math.abs(prev))

/** Velocities and position shifts of one contact: i.v(3) i.w j.v(3) j.w di(3) dj(3). Empty means nothing to apply. */
type Step = number[]

/**
 * Solve one contact. `central` replaces the contact normal by the centre line and the lever arms by zero, which applies
 * no torque and no friction. Returns null when the result is unusable (non-finite, or a spin beyond OMEGA_MAX).
 */
function solve(i: Shape, j: Shape, c: Contact, gravity: number, central: boolean): Step | null {
  const nx = central ? c.dx : c.nx, ny = central ? c.dy : c.ny, nz = central ? c.dz : c.nz
  const rix = central ? 0 : c.rix, riy = central ? 0 : c.riy, rjx = central ? 0 : c.rjx, rjy = central ? 0 : c.rjy
  const minv = 1/i.m+1/j.m
  const vix = i.vx-i.w*riy, viy = i.vy+i.w*rix, vjx = j.vx-j.w*rjy, vjy = j.vy+j.w*rjx
  const rx = vjx-vix, ry = vjy-viy, rz = j.vz-i.vz
  const vn = rx*nx+ry*ny+rz*nz
  let ivx = i.vx, ivy = i.vy, ivz = i.vz, iw = i.w, jvx = j.vx, jvy = j.vy, jvz = j.vz, jw = j.w
  let jn = 0
  if (vn < 0) {
    const speed = -vn
    const escape = gravity > 0 && Number.isFinite(gravity) ? Math.sqrt(2*gravity*(i.m+j.m)/c.rho) : 0
    const e = restitution(speed, escape, c.rho)
    const ki = cross(rix, riy, nx, ny), kj = cross(rjx, rjy, nx, ny)
    const k = minv+ki*ki/i.inertia+kj*kj/j.inertia
    jn = (1+e)*speed/k
    ivx -= jn*nx/i.m; ivy -= jn*ny/i.m; ivz -= jn*nz/i.m; iw -= jn*ki/i.inertia
    jvx += jn*nx/j.m; jvy += jn*ny/j.m; jvz += jn*nz/j.m; jw += jn*kj/j.inertia
    if (!central) {
      const bound = 1-Math.min(e/E_MAX, 1)
      // Coulomb friction against the tangential slip that remains at the contact point; the coefficient follows e.
      const sx = (jvx-jw*rjy)-(ivx-iw*riy), sy = (jvy+jw*rjx)-(ivy+iw*rix), sz = jvz-ivz
      const sn = sx*nx+sy*ny+sz*nz
      const tx = sx-sn*nx, ty = sy-sn*ny, tz = sz-sn*nz
      const slip = Math.hypot(tx, ty, tz)
      if (slip > 1e-12) {
        const ux = tx/slip, uy = ty/slip, uz = tz/slip
        const ti = cross(rix, riy, ux, uy), tj = cross(rjx, rjy, ux, uy)
        const kt = minv+ti*ti/i.inertia+tj*tj/j.inertia
        const jt = Math.min(slip/kt, (MU_ROLL+(MU_BOUND-MU_ROLL)*bound)*jn)
        ivx += jt*ux/i.m; ivy += jt*uy/i.m; ivz += jt*uz/i.m; iw += jt*ti/i.inertia
        jvx -= jt*ux/j.m; jvy -= jt*uy/j.m; jvz -= jt*uz/j.m; jw -= jt*tj/j.inertia
      }
      // Rolling resistance of a bound contact: damp the relative spin with an equal and opposite torque. It never
      // overshoots zero relative spin, and the pair's total spin angular momentum is unchanged.
      const rel = jw-iw
      if (bound > 0 && rel !== 0) {
        const cap = ROLL_RES*bound*jn*Math.min(i.b, j.b)*(1-nz*nz)
        const t = Math.min(Math.abs(rel)/(1/i.inertia+1/j.inertia), cap)*Math.sign(rel)
        iw += t/i.inertia; jw -= t/j.inertia
      }
    }
  }
  // Separate the residual overlap about the pair's centre of mass, then return the shifted orbital angular momentum to the spins.
  const push = Math.max(c.overlap-SLOP*c.rho, 0)*CORRECTION
  let dix = 0, diy = 0, diz = 0, djx = 0, djy = 0, djz = 0
  if (push > 0) {
    const si = j.m/(i.m+j.m), sj = i.m/(i.m+j.m)
    dix = -push*si*nx; diy = -push*si*ny; diz = -push*si*nz
    djx = push*sj*nx; djy = push*sj*ny; djz = push*sj*nz
    const dl = i.m*(dix*ivy-diy*ivx)+j.m*(djx*jvy-djy*jvx)
    const dw = -dl/(i.inertia+j.inertia)
    iw += dw; jw += dw
  }
  const out = [ivx, ivy, ivz, iw, jvx, jvy, jvz, jw, dix, diy, diz, djx, djy, djz]
  if (!out.every(Number.isFinite) || !spinOk(iw, i.w) || !spinOk(jw, j.w)) return null
  return jn || push ? out : []
}

/** Apply one contact's impulses. Returns true if the pair's state changed. All-or-nothing: an unusable result is dropped. */
function resolvePair(i: Shape, j: Shape, gravity: number): boolean {
  const c = contact(i, j)
  if (!c) return false
  const out = solve(i, j, c, gravity, false) ?? solve(i, j, c, gravity, true)
  if (!out || !out.length) return false
  i.vx = out[0]; i.vy = out[1]; i.vz = out[2]; i.w = out[3]; j.vx = out[4]; j.vy = out[5]; j.vz = out[6]; j.w = out[7]
  i.x += out[8]; i.y += out[9]; i.z += out[10]; j.x += out[11]; j.y += out[12]; j.z += out[13]
  return true
}

interface Candidate { i: Shape; j: Shape; depth: number }

const cellKey = (cx: number, cy: number) => (cx+CELL_LIMIT)*(2*CELL_LIMIT+1)+(cy+CELL_LIMIT)
const cellOf = (v: number, size: number) => Math.max(-CELL_LIMIT, Math.min(CELL_LIMIT, Math.floor(v/size)))

/**
 * Candidate pairs from a uniform grid over the xy plane, cell size = the largest possible contact reach, so every pair
 * lies in neighbouring cells. `shapes` must be sorted by id: pairs are found from the lower id, in id order, so the scan
 * budget and the result never depend on array order. When more than MAX_PAIRS pairs qualify, the deepest are kept.
 */
function candidates(shapes: Shape[]): [Shape, Shape][] {
  const pad = 1.1
  let amax = 0
  for (const s of shapes) if (s.a > amax) amax = s.a
  const size = 2*amax*pad > 0 && Number.isFinite(2*amax*pad) ? 2*amax*pad : 1
  const grid = new Map<number, Shape[]>()
  const cx = new Int32Array(shapes.length), cy = new Int32Array(shapes.length)
  shapes.forEach((s, n) => {
    const gx = cellOf(s.x, size), gy = cellOf(s.y, size)
    cx[n] = gx; cy[n] = gy
    const key = cellKey(gx, gy), cell = grid.get(key)
    if (cell) cell.push(s); else grid.set(key, [s])
  })
  const found: Candidate[] = []
  let scans = 0
  const keys: number[] = []
  outer: for (let n = 0; n < shapes.length; n++) {
    const s = shapes[n]
    keys.length = 0
    const gx = cx[n], gy = cy[n]
    for (let ox = -1; ox <= 1; ox++) for (let oy = -1; oy <= 1; oy++) {
      const key = cellKey(Math.max(-CELL_LIMIT, Math.min(CELL_LIMIT, gx+ox)), Math.max(-CELL_LIMIT, Math.min(CELL_LIMIT, gy+oy)))
      if (keys.includes(key)) continue
      keys.push(key)
      const cell = grid.get(key)
      if (!cell) continue
      for (const t of cell) {
        if (t.id <= s.id) continue
        if (++scans > MAX_SCAN) break outer
        const reach = (s.a+t.a)*pad
        const dx = t.x-s.x, dy = t.y-s.y, dz = t.z-s.z
        if (Math.abs(dx) > reach || Math.abs(dy) > reach || Math.abs(dz) > reach) continue
        const d2 = dx*dx+dy*dy+dz*dz
        if (d2 > reach*reach) continue
        found.push({i: s, j: t, depth: 1-Math.sqrt(d2)/(s.a+t.a)})
      }
    }
  }
  const kept = found.length > MAX_PAIRS
    ? found.sort((p, q) => q.depth-p.depth || p.i.id-q.i.id || p.j.id-q.j.id).slice(0, MAX_PAIRS)
    : found
  return kept.map((c): [Shape, Shape] => [c.i, c.j]).sort((p, q) => p[0].id-q[0].id || p[1].id-q[1].id)
}

/** Eligible, uniquely identified shapes in id order, capped at MAX_PIECES (lowest ids). */
function liveShapes(pieces: readonly DebrisBody[]): Shape[] {
  const eligible: Shape[] = []
  const uses = new Map<number, number>()
  for (const p of pieces) {
    const s = shapeOf(p)
    if (s) { eligible.push(s); uses.set(s.id, (uses.get(s.id) ?? 0)+1) }
  }
  const shapes = eligible.filter(s => uses.get(s.id) === 1)
  shapes.sort((p, q) => p.id-q.id)
  return shapes.length > MAX_PIECES ? shapes.slice(0, MAX_PIECES) : shapes
}

/**
 * Resolve contacts between aspect-carrying pieces in place. `gravity` is the sandbox's G in caller units
 * (a = G·m·d/|d|³); 0 or non-finite turns aggregation off, leaving only friction and restitution. Returns true if any
 * piece changed. Bodies without a valid `aspect` are never read for contacts and never written, and a piece whose id is
 * shared with another eligible piece is skipped, since which of them an id means would depend on array order.
 */
export function resolveDebris(pieces: readonly DebrisBody[], gravity: number): boolean {
  const live = liveShapes(pieces)
  if (live.length < 2) return false
  const pairs = candidates(live)
  if (!pairs.length) return false
  const g = finite(gravity) && gravity > 0 ? gravity : 0
  let any = false
  for (let pass = 0; pass < PASSES; pass++) {
    let touched = false
    // Alternate the sweep direction so an impulse can travel along a chain of contacts in either id order.
    if (pass%2 === 0) { for (let n = 0; n < pairs.length; n++) if (resolvePair(pairs[n][0], pairs[n][1], g)) touched = true }
    else { for (let n = pairs.length-1; n >= 0; n--) if (resolvePair(pairs[n][0], pairs[n][1], g)) touched = true }
    if (!touched) break
    any = true
  }
  if (!any) return false
  let changed = false
  for (const s of live) {
    const [x, y, z, vx, vy, vz, w] = s.orig
    if (s.x === x && s.y === y && s.z === z && s.vx === vx && s.vy === vy && s.vz === vz && s.w === w) continue
    const p = s.p
    changed = true
    p.x = s.x; p.y = s.y; p.vx = s.vx; p.vy = s.vy
    // A spin that did not change stays unset, so a piece without its own spin keeps following the ambient `spin`.
    if (s.w !== w) p.angularVelocity = s.w
    if (p.z !== undefined || s.z !== z) p.z = s.z
    if (p.vz !== undefined || s.vz !== vz) p.vz = s.vz
  }
  return changed
}

/** Semi-axes (a along `angle`, b across) of the equal-volume prolate spheroid, or null when the body takes no part in contacts. */
export function debrisAxes(p: DebrisBody): {a: number; b: number} | null {
  const s = shapeOf(p)
  return s ? {a: s.a, b: s.b} : null
}

/** Moment of inertia about the depth axis, m(a²+b²)/5, or null for an ineligible body. */
export function debrisInertia(p: DebrisBody): number | null {
  return shapeOf(p)?.inertia ?? null
}

/** Mutual escape speed sqrt(2G(m1+m2)/d) used as the bound-approach threshold; 0 without usable gravity. */
export function escapeSpeed(gravity: number, m1: number, m2: number, distance: number): number {
  return gravity > 0 && Number.isFinite(gravity) && distance > 0 ? Math.sqrt(2*gravity*(m1+m2)/distance) : 0
}

export interface DebrisContactInfo {
  /** Penetration along the centre line, in the caller's length unit. */
  depth: number
  /** Unit contact normal from `a` towards `b`, tilted away from the centre line by the spheroid surfaces. */
  normal: [number, number, number]
  /** Contact point in the xy plane, midway through the overlap. */
  point: [number, number]
}

/** Geometric contact of two eligible bodies, or null when they are ineligible or apart. Reads only; nothing is written. */
export function debrisContact(a: DebrisBody, b: DebrisBody): DebrisContactInfo | null {
  const i = shapeOf(a), j = shapeOf(b)
  if (!i || !j) return null
  const c = contact(i, j)
  return c ? {depth: c.overlap, normal: [c.nx, c.ny, c.nz], point: [i.x+c.rix, i.y+c.riy]} : null
}

/** Candidate pairs `[idA, idB]` (idA < idB) the broad phase would hand to the solver, in solver order. Reads only. */
export function debrisPairs(pieces: readonly DebrisBody[]): [number, number][] {
  const live = liveShapes(pieces)
  return live.length < 2 ? [] : candidates(live).map(([i, j]) => [i.id, j.id])
}

/** Total linear momentum [px, py, pz] of the bodies that have finite mass and velocity. */
export function debrisMomentum(pieces: readonly DebrisBody[]): [number, number, number] {
  const sum: [number, number, number] = [0, 0, 0]
  for (const p of pieces) {
    if (!(finite(p.mass) && finite(p.vx) && finite(p.vy) && finite(p.vz ?? 0))) continue
    sum[0] += p.mass*p.vx; sum[1] += p.mass*p.vy; sum[2] += p.mass*(p.vz ?? 0)
  }
  return sum
}

/** Angular momentum about the origin about the depth axis: orbital m(x·vy − y·vx) plus spin I·ω, for eligible bodies. */
export function debrisAngularMomentum(pieces: readonly DebrisBody[]): number {
  let sum = 0
  for (const p of pieces) {
    const s = shapeOf(p)
    if (s) sum += s.m*(s.x*s.vy-s.y*s.vx)+s.inertia*s.w
  }
  return sum
}

/** Kinetic energy, translational plus spin, of eligible bodies. Contacts never raise it. */
export function debrisKineticEnergy(pieces: readonly DebrisBody[]): number {
  let sum = 0
  for (const p of pieces) {
    const s = shapeOf(p)
    if (s) sum += s.m*(s.vx*s.vx+s.vy*s.vy+s.vz*s.vz)/2+s.inertia*s.w*s.w/2
  }
  return sum
}

/**
 * Non-mutating variant: shallow-copies every body, resolves the copies and returns them in the input order together with
 * whether anything changed. The inputs are never written.
 */
export function resolveDebrisCopy<T extends DebrisBody>(pieces: readonly T[], gravity: number): {pieces: T[]; changed: boolean} {
  const copy = pieces.map(p => ({...p}))
  return {pieces: copy, changed: resolveDebris(copy, gravity)}
}
