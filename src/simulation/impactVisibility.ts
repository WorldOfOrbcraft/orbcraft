// Screen-space visibility of impact fragments behind spheres and breaking shells (docs/impact-visibility.md).
//
// A host that composites Canvas 2D fragments over a separately rendered sphere layer (GPU discs, a lens, a software
// disc) has no shared depth buffer. This module answers, per fragment and per frame, which part of the fragment's
// screen footprint is in front of every sphere, using the same camera rays the sphere renderer uses:
//
//   - each pixel ray is cast against each sphere; the sphere occludes where the ray hits it before it reaches the
//     fragment, itself treated as a sphere of its collision radius (so a fragment embedded in a surface is cut along
//     the real intersection curve, and the sprite's padding uses the ray's closest approach to the fragment centre);
//   - a breaking shell occludes only where its fracture front has not yet opened it. The opening uses the shader's own
//     front (`FRACTURE_FRONT` chord radii per unit progress, measured from the contact normal), so a hole cut by the
//     front shows what lies behind it and the intact remainder still hides it. Individual cracks are not resolved:
//     the shell counts as intact until the front is `open` chord radii past a point, and fragments seen through the
//     band from `open` to `clear` fade in with the shell's dust veil;
//   - the visible region is traced on a small adaptive grid over the fragment's footprint and returned as polygons in
//     screen pixels for one `ctx.clip()`. Grid vertices that agree everywhere short-circuit to fully visible or hidden.
//
// Cost per frame: one bounding-box and depth test per fragment and sphere; a grid of at most `maxCells`² cells only
// for fragments that straddle a limb or a hole edge. Nothing reads pixels back or allocates canvases. Pure: no DOM.
import {smoothstep} from './planetForces/grid'
import {FRACTURE_FRONT} from './impactMotion'

/** Screen mapping of view-space points. View space: x right, y down (screen), depth increasing away from the viewer.
 * Perspective: the eye is the origin and screen = (x + focal·X/D, y + focal·Y/D) for depth D > 0.
 * Orthographic: rays are parallel to +depth and screen = (x + scale·X, y + scale·Y). */
export type OcclusionProjection =
  | {kind: 'perspective', x: number, y: number, focal: number}
  | {kind: 'orthographic', x: number, y: number, scale: number}

/** An opaque sphere in view space, optionally breaking. */
export interface OccludingSphere {
  x: number
  y: number
  depth: number
  radius: number
  /** As drawn by the fracture shader: direction to the contact in the disc's view frame (x right, y up, z toward the
   * viewer) and normalised progress 0..1 of the front. */
  fracture?: {direction: readonly [number, number, number], progress: number}
}
/** A fragment in view space with its collision radius in view units. */
export interface OccludedFragment {
  x: number
  y: number
  depth: number
  radius: number
  /** Treat the fragment as a particle drawn at its centre depth that cannot be inside a sphere (see `point`): rays
   * compare the plane at its depth, and a centre inside a sphere counts as in front of it until the chord midpoint. */
  embedded?: boolean
}
export interface ScreenRect {left: number, top: number, right: number, bottom: number}

export interface OcclusionOptions {
  /** Front lead, in chord radii, at which a breaking shell stops hiding what is behind it (default .55, where the
   * shader's opaque joint fill starts to clear). */
  open?: number
  /** Front lead at which nothing of the shell is left in front of a fragment (default 1.35, plates and veil gone). */
  clear?: number
  /** Target grid cell in screen pixels (default 6). Interpolated edges keep a limb of screen radius R within about
   * cell²/(8R) pixels. */
  cell?: number
  /** Most grid cells along one axis (default 24). */
  maxCells?: number
  /** Footprint of a fragment in multiples of its projected radius when no rectangle is given (default 1.3, covering
   * the rock sprite's padding). */
  pad?: number
}

/** One paint of a fragment: its opacity and the clip, or null for the whole footprint unclipped. */
export interface VisibilityLayer {
  alpha: number
  polygons: number[][] | null
}
export interface FragmentVisibility {
  state: 'visible' | 'hidden' | 'partial'
  /** Transmittance through the opening veil of breaking shells, averaged over the visible footprint (1 otherwise). */
  alpha: number
  /** Visible region in screen pixels as closed polygons [x0, y0, x1, y1, ...], all wound the same way. Empty unless
   * `state` is 'partial'. Together they tile the visible part of the footprint rectangle; outside the rectangle
   * nothing is drawn by a clip built from them. */
  polygons: number[][]
  /** What to paint: the part in the clear at full opacity, and the part seen through the opened face of a breaking
   * shell at that veil's mean transmittance. Empty when hidden; a single unclipped layer when nothing is in the way. */
  layers: VisibilityLayer[]
  /** Screen footprint that was tested. */
  rect: ScreenRect
}

export interface OcclusionStats {
  fragments: number
  /** Fragments that needed a grid. */
  partial: number
  hidden: number
  /** Ray-sphere evaluations in grids. */
  rays: number
  /** Point samples of particles (`point`, and `segment` ends and bisections). */
  points: number
}

interface Prepared {
  cx: number, cy: number, cz: number, r: number, r2: number
  /** Nearest distance along any ray at which the sphere can be hit. */
  near: number
  box: ScreenRect
  /** Contact normal in view space (x right, y down, z away) and front lead offset, or undefined for a whole sphere. */
  nx?: number, ny?: number, nz?: number, lead?: number
}

const INF = Infinity

/** Closest-approach and front-hit distances of a ray with unit direction u from origin o against a sphere. */
function cast(ox: number, oy: number, oz: number, ux: number, uy: number, uz: number, cx: number, cy: number, cz: number) {
  const wx = cx - ox, wy = cy - oy, wz = cz - oz
  const tc = wx * ux + wy * uy + wz * uz
  const d2 = Math.max(0, wx * wx + wy * wy + wz * wz - tc * tc)
  return {tc, d2}
}

/** Screen box of a sphere's silhouette, exact for both projections (tangent planes through the eye). */
function silhouetteBox(p: OcclusionProjection, cx: number, cy: number, cz: number, r: number): ScreenRect {
  if (p.kind === 'orthographic') {
    const sx = p.x + p.scale * cx, sy = p.y + p.scale * cy, sr = p.scale * r
    return {left: sx - sr, top: sy - sr, right: sx + sr, bottom: sy + sr}
  }
  const span = (c: number, centre: number): [number, number] => {
    const h = Math.hypot(c, cz)
    if (h <= r) return [-INF, INF]
    const a = Math.atan2(c, cz), b = Math.asin(r / h)
    const lo = a - b, hi = a + b
    return [lo <= -Math.PI / 2 ? -INF : centre + p.focal * Math.tan(lo), hi >= Math.PI / 2 ? INF : centre + p.focal * Math.tan(hi)]
  }
  const [left, right] = span(cx, p.x), [top, bottom] = span(cy, p.y)
  return {left, top, right, bottom}
}

/** Screen position of a view-space point; undefined behind a perspective eye. */
export function projectOcclusionPoint(p: OcclusionProjection, q: {x: number, y: number, depth: number}) {
  if (p.kind === 'orthographic') return {x: p.x + p.scale * q.x, y: p.y + p.scale * q.y}
  if (!(q.depth > 0)) return
  return {x: p.x + p.focal * q.x / q.depth, y: p.y + p.focal * q.y / q.depth}
}

/** Shell coverage factor used for fragments seen through an opening: 0 while the front lead is below `open`, 1 once it
 * passes `clear`. `lead` is FRACTURE_FRONT·progress minus the chord from the contact normal, in radii. */
export function shellTransmittance(lead: number, open = .55, clear = 1.35) {
  return smoothstep((lead - open) / Math.max(1e-6, clear - open))
}

/** Prepare the spheres of one frame. Spheres the eye is inside, or that lie wholly behind a perspective eye, never
 * occlude (a renderer cannot draw them either). */
export function createOcclusionScene(projection: OcclusionProjection, spheres: readonly OccludingSphere[], options: OcclusionOptions = {}) {
  const open = options.open ?? .55, clear = Math.max(open + 1e-3, options.clear ?? 1.35)
  const cell = Math.max(1, options.cell ?? 6), maxCells = Math.max(1, Math.floor(options.maxCells ?? 24)), pad = options.pad ?? 1.3
  const ortho = projection.kind === 'orthographic'
  const scale = ortho ? projection.scale : projection.focal
  if (!(scale > 0) || !Number.isFinite(scale) || !Number.isFinite(projection.x) || !Number.isFinite(projection.y))
    throw new RangeError('Invalid occlusion projection')
  const prepared: Prepared[] = []
  for (const s of spheres) {
    const {x: cx, y: cy, depth: cz, radius: r} = s
    if (!(r > 0) || ![cx, cy, cz, r].every(Number.isFinite)) continue
    const distance = ortho ? cz : Math.hypot(cx, cy, cz)
    if (!ortho && (distance <= r || cz <= -r)) continue
    const item: Prepared = {cx, cy, cz, r, r2: r * r, near: distance - r, box: silhouetteBox(projection, cx, cy, cz, r)}
    const f = s.fracture
    if (f && Number.isFinite(f.progress) && f.progress > 0) {
      const [dx, dy, dz] = f.direction, n = Math.hypot(dx, dy, dz)
      if (n > 0 && Number.isFinite(n)) {
        // Shader frame (x right, y up, z toward the viewer) to view space (x right, y down, z away).
        item.nx = dx / n; item.ny = -dy / n; item.nz = -dz / n
        item.lead = FRACTURE_FRONT * Math.min(1, f.progress)
      }
    }
    prepared.push(item)
  }
  const stats: OcclusionStats = {fragments: 0, partial: 0, hidden: 0, rays: 0, points: 0}
  let ox = 0, oy = 0, oz = 0, ux = 0, uy = 0, uz = 1
  function ray(px: number, py: number) {
    if (ortho) {ox = (px - projection.x) / scale; oy = (py - projection.y) / scale; oz = 0; ux = 0; uy = 0; uz = 1; return}
    const x = (px - projection.x) / scale, y = (py - projection.y) / scale, n = Math.hypot(x, y, 1)
    ox = oy = oz = 0; ux = x / n; uy = y / n; uz = 1 / n
  }
  /** Distance along the current ray to the plane at view depth `depth` (where a particle drawn at this pixel sits). */
  const along = (depth: number) => ortho ? depth - oz : depth / uz
  // The shared ray sample. For one sphere and a target at distance `t` along the current ray it sets
  //   edge:  how far inside the occluding part of the silhouette the ray passes, in view units (positive inside; the
  //          opening of a breaking shell counts as outside), the screen-like boundary a clip or a soft edge follows;
  //   ahead: how far the target is behind the occluding surface along the ray (positive: hidden when edge > 0);
  //   shell: the veil transmittance behind an opened shell (1 elsewhere), and `cut`, how far inside the silhouette of
  //          a breaking shell the ray passes before its opening is taken into account.
  // `embedded` places a target found inside a sphere on the nearer of its two surfaces: in front of the sphere while
  // nearer than the chord midpoint, behind it beyond. Ejecta drawn at the contact (which lies on both surfaces) then
  // stays in front of its own parent where the contact faces the viewer, and behind it on the far side.
  let edge = 0, ahead = 0, shell = 1, cut = -INF
  function sample(s: Prepared, t: number, embedded: boolean) {
    const c = cast(ox, oy, oz, ux, uy, uz, s.cx, s.cy, s.cz)
    const sil = s.r - Math.sqrt(c.d2)
    shell = 1; cut = -INF
    // A miss, or a sphere behind a perspective eye: the distance outside the silhouette (at least a sliver).
    if (sil <= 0 || (!ortho && c.tc <= 0)) {
      edge = sil < 0 ? sil : -1e-9 * s.r; ahead = t - c.tc
      if (s.lead !== undefined) cut = edge
      return c.tc
    }
    const th = c.tc - Math.sqrt(Math.max(0, s.r2 - c.d2))
    edge = sil; ahead = t - (embedded && t > th ? c.tc : th)
    if (s.lead !== undefined) {
      // In front of the target within this shell's silhouette, before its opening is taken into account.
      cut = Math.min(sil, ahead)
      if (ahead > 0) {
        const hx = ox + ux * th - s.cx, hy = oy + uy * th - s.cy, hz = oz + uz * th - s.cz
        const lead = s.lead - Math.hypot(hx / s.r - s.nx!, hy / s.r - s.ny!, hz / s.r - s.nz!)
        edge = Math.min(edge, (open - lead) * s.r)
        // Behind the opened part of the shell: visible, through what is left of its veil.
        if (edge < 0) shell = shellTransmittance(lead, open, clear)
      }
    }
    return c.tc
  }
  // Outputs of `field` besides its value: transmittance at the last ray, and how far inside the silhouette of a breaking
  // shell in front of the fragment the ray passes (positive) whether or not that shell is still intact there.
  let veil = 1, cover = -INF
  /** Visibility margin of the fragment along the current ray: positive visible, negative hidden, in view units. */
  function field(f: OccludedFragment, list: readonly Prepared[]) {
    let tf: number
    if (f.embedded) tf = along(f.depth)
    else {
      const fr = cast(ox, oy, oz, ux, uy, uz, f.x, f.y, f.depth)
      const ff = f.radius * f.radius
      tf = fr.tc - (fr.d2 < ff ? Math.sqrt(ff - fr.d2) : 0)
    }
    let worst = -INF
    veil = 1; cover = -INF
    for (const s of list) {
      stats.rays++
      sample(s, tf, !!f.embedded)
      // A miss keeps its distance outside the silhouette; a hit is limited by the depth order.
      const margin = edge <= 0 ? edge : Math.min(edge, ahead)
      if (cut > cover) cover = cut
      if (margin < 0 && shell < 1) veil *= shell
      if (margin > worst) worst = margin
    }
    return -worst
  }
  /** Transmittance 0..1 of a small particle drawn at screen point (px, py) whose centre lies at view depth `depth`,
   * for paints without a clip. `soft` is the particle's screen radius in pixels: a soft volume centred on a limb is
   * half covered, a hard grain gets about a pixel of antialiasing. Embedded placement as in `sample`. */
  function point(px: number, py: number, depth: number, soft = 0) {
    if (!prepared.length || ![px, py, depth].every(Number.isFinite)) return 1
    stats.points++
    const w = Math.max(.75, soft)
    let alpha = 1, rayed = false, t = 0
    for (const s of prepared) {
      const b = s.box
      if (px + w < b.left || px - w > b.right || py + w < b.top || py - w > b.bottom) continue
      if (!rayed) {ray(px, py); t = along(depth); rayed = true}
      if (!ortho && !(t > 0)) return 1
      if (s.near >= t + (soft ? w * t / scale : 0)) continue
      const tc = sample(s, t, true)
      if (!(ahead > 0)) continue
      // Pixels per view unit at the sphere: the edge margin becomes a screen distance.
      const k = ortho ? scale : scale / Math.max(tc, 1e-9)
      const hidden = smoothstep(.5 + edge * k / (2 * w))
      alpha *= (1 - hidden) * shell
      if (alpha <= 0) return 0
    }
    return alpha
  }
  /** Clip a straight streak from (x0, y0) at depth d0 to (x1, y1) at depth d1 to its part in front of every sphere.
   * Returns the transmittance of the visible part (0 when none is visible) and writes the visible ends into `out` as
   * [x0, y0, x1, y1]. A streak crossing one limb is cut there to about 1/32 of its length. */
  function segment(x0: number, y0: number, d0: number, x1: number, y1: number, d1: number, out: number[]) {
    out[0] = x0; out[1] = y0; out[2] = x1; out[3] = y1
    if (!prepared.length) return 1
    const a = point(x0, y0, d0), b = point(x1, y1, d1)
    const va = a >= .5, vb = b >= .5
    if (va && vb) return Math.min(a, b) > .999 ? 1 : (a + b) / 2
    if (!va && !vb) return 0
    // One end hidden: bisect the crossing between the visible and the hidden end.
    let lo = va ? 0 : 1, hi = va ? 1 : 0
    for (let i = 0; i < 5; i++) {
      const m = (lo + hi) / 2
      if (point(x0 + (x1 - x0) * m, y0 + (y1 - y0) * m, d0 + (d1 - d0) * m) >= .5) lo = m; else hi = m
    }
    const m = (lo + hi) / 2, mx = x0 + (x1 - x0) * m, my = y0 + (y1 - y0) * m
    if (va) {out[2] = mx; out[3] = my} else {out[0] = mx; out[1] = my}
    return va ? a : b
  }
  /** View-space point drawn at screen (px, py) at view depth `depth` (undefined behind a perspective eye). */
  function unproject(px: number, py: number, depth: number) {
    if (!ortho && !(depth > 0)) return
    const k = ortho ? scale : scale / depth
    return {x: (px - projection.x) / k, y: (py - projection.y) / k, depth}
  }
  /** Screen pixels per view unit at view depth `depth` (0 behind a perspective eye). */
  const pixels = (depth: number) => ortho ? scale : depth > 0 ? scale / depth : 0
  /** Kept spheres whose surface passes within `slack` radii of a view-space point, nearest surface first: the parents
   * of a contact at that point. */
  function surfaces(q: {x: number, y: number, depth: number}, slack = .06) {
    const out: {x: number, y: number, depth: number, radius: number, gap: number}[] = []
    for (const s of prepared) {
      const gap = Math.abs(Math.hypot(q.x - s.cx, q.y - s.cy, q.depth - s.cz) - s.r) / s.r
      if (gap <= slack) out.push({x: s.cx, y: s.cy, depth: s.cz, radius: s.r, gap})
    }
    return out.sort((a, b) => a.gap - b.gap)
  }
  function footprint(f: OccludedFragment): ScreenRect | undefined {
    const c = projectOcclusionPoint(projection, f)
    if (!c) return
    const k = ortho ? scale : scale / f.depth, e = pad * f.radius * k + 1
    return {left: c.x - e, top: c.y - e, right: c.x + e, bottom: c.y + e}
  }
  /** Visible part of a fragment's footprint (or of `rect`, for a fragment that draws a trail beyond it). */
  function visibility(f: OccludedFragment, rect?: ScreenRect): FragmentVisibility {
    stats.fragments++
    const box = rect ?? footprint(f) ?? {left: 0, top: 0, right: 0, bottom: 0}
    const out: FragmentVisibility = {state: 'visible', alpha: 1, polygons: [], layers: [{alpha: 1, polygons: null}], rect: box}
    if (!(f.radius >= 0) || ![f.x, f.y, f.depth, f.radius].every(Number.isFinite)) return out
    const far = (ortho ? f.depth : Math.hypot(f.x, f.y, f.depth)) + f.radius
    const list = prepared.filter(s => s.near < far && s.box.left < box.right && s.box.right > box.left && s.box.top < box.bottom && s.box.bottom > box.top)
    if (!list.length) return out
    const width = box.right - box.left, height = box.bottom - box.top
    // Resolve the smallest candidate silhouette with a few cells so that a small sphere cannot slip between vertices.
    let step = cell
    for (const s of list) {
      const w = Math.min(s.box.right - s.box.left, s.box.bottom - s.box.top)
      if (Number.isFinite(w)) step = Math.min(step, Math.max(.5, w / 3))
    }
    const cols = Math.max(1, Math.min(maxCells, Math.ceil(width / step))), rows = Math.max(1, Math.min(maxCells, Math.ceil(height / step)))
    const sx = width / cols, sy = height / rows
    const n = (cols + 1) * (rows + 1)
    const values = new Float64Array(n), clearValues = new Float64Array(n), veiledValues = new Float64Array(n)
    let shown = 0, veiled = 0, veilSum = 0
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
      ray(box.left + i * sx, box.top + j * sy)
      const v = field(f, list), k = j * (cols + 1) + i
      values[k] = v; clearValues[k] = Math.min(v, -cover); veiledValues[k] = Math.min(v, cover)
      if (v >= 0) {shown++; veilSum += veil; if (cover >= 0) veiled++}
    }
    if (!shown) {stats.hidden++; out.state = 'hidden'; out.alpha = 0; out.layers = []; return out}
    out.alpha = veilSum / shown
    // Rays through an opened shell carry its veil; the rest of the visible footprint is in the clear.
    const veilAlpha = veiled ? (veilSum - (shown - veiled)) / veiled : 1
    const layer = (count: number, alpha: number, field: Float64Array): VisibilityLayer[] => {
      if (!count) return []
      if (count === n) return [{alpha, polygons: null}]
      const polygons: number[][] = []
      trace(field, cols, rows, box.left, box.top, sx, sy, polygons)
      return polygons.length ? [{alpha, polygons}] : []
    }
    out.layers = veiled ? [...layer(shown - veiled, 1, clearValues), ...layer(veiled, veilAlpha, veiledValues)] : [{alpha: 1, polygons: null}]
    if (shown === n) return out
    stats.partial++
    out.state = 'partial'
    trace(values, cols, rows, box.left, box.top, sx, sy, out.polygons)
    if (!veiled) out.layers = [{alpha: 1, polygons: out.polygons}]
    return out
  }
  return {
    visibility,
    point,
    segment,
    unproject,
    pixels,
    surfaces,
    /** View-space spheres kept for this frame. */
    get count() {return prepared.length},
    stats,
  }
}
export type OcclusionScene = ReturnType<typeof createOcclusionScene>

/** Visible polygons of a sampled field (>= 0 visible), one per partly visible cell plus one rectangle per run of
 * fully visible cells in a row. Every polygon runs top-left, top-right, bottom-right, bottom-left. */
function trace(values: Float64Array, cols: number, rows: number, left: number, top: number, sx: number, sy: number, out: number[][]) {
  const at = (i: number, j: number) => values[j * (cols + 1) + i]
  for (let j = 0; j < rows; j++) {
    let run = -1
    const y0 = top + j * sy, y1 = y0 + sy
    const flush = (end: number) => {
      if (run < 0) return
      const x0 = left + run * sx, x1 = left + end * sx
      out.push([x0, y0, x1, y0, x1, y1, x0, y1]); run = -1
    }
    for (let i = 0; i < cols; i++) {
      const a = at(i, j), b = at(i + 1, j), c = at(i + 1, j + 1), d = at(i, j + 1)
      if (a >= 0 && b >= 0 && c >= 0 && d >= 0) {if (run < 0) run = i; continue}
      flush(i)
      if (a < 0 && b < 0 && c < 0 && d < 0) continue
      const x0 = left + i * sx, x1 = x0 + sx
      const corners: [number, number, number][] = [[x0, y0, a], [x1, y0, b], [x1, y1, c], [x0, y1, d]]
      const poly: number[] = []
      for (let k = 0; k < 4; k++) {
        const [px, py, pv] = corners[k], [qx, qy, qv] = corners[(k + 1) & 3]
        if (pv >= 0) poly.push(px, py)
        if ((pv >= 0) !== (qv >= 0)) {
          const t = pv / (pv - qv)
          poly.push(px + (qx - px) * t, py + (qy - py) * t)
        }
      }
      if (poly.length >= 6) out.push(poly)
    }
    flush(cols)
  }
}

/** Append the visible region to the context's current path (call `beginPath` first, then `clip`). */
export function traceVisibility(ctx: Pick<CanvasRenderingContext2D, 'moveTo' | 'lineTo' | 'closePath'>, v: Pick<FragmentVisibility, 'polygons'>) {
  for (const p of v.polygons) {
    ctx.moveTo(p[0], p[1])
    for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1])
    ctx.closePath()
  }
}
