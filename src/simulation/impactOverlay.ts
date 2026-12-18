// A Canvas 2D foreground overlay for body-on-body impacts: the incandescent contact face and a brief capped flash,
// billowing columns of vapour, smoke or plasma that bend and roll as they leave along the ejecta fingers, short
// droplets of molten spray that cool into dark grains, a broken curtain of dust lumps in the contact plane, tumbling
// solid fragments that occlude the light behind them, then slow dust and burning debris. It aims at a photographed
// event: no drawn rings, outlines, discharge filaments or lens glints. Kind (bounce, merge, shatter), incidence, mass
// ratio, screen scale and the two materials change the response. Every shape is illustrative: no physics is computed
// and nothing outside the contact region is touched (no camera, no full-screen flash, no sound). Importing this module
// touches no DOM; only `draw` needs a 2D context.
//
// Time is analytic in each impact's age, so the same age always gives the same picture; randomness comes from the
// event seed through core/random. Costs are hard-capped per frame (see LIMITS): beyond the budgets every impact
// draws a stable, rank-ordered subset of its particles, so stacked hits thin out instead of slowing the frame.
// Brightness is governed: flashes ramp in over a few frames, are capped in radius, and the total flashed screen
// area per frame and over the last half second is bounded, so rapid hits do not strobe; overlapping fresh hits share
// one exposure. `reduced` drops the flash and star loops, softens the contact face, stills the plumes' roll and thins
// the particles.
import {clamp} from './impactArt/palette'
import {paintBodies, paintChunks, paintDust, paintEmbers, paintFilaments, paintFlash, paintPlumes, paintSparks, flashLoad, type Placement, type Quality} from './impactArt/paint'
import {createImpactTimeline, type ImpactTiming} from './impactArt/timeline'
import {placeDepth} from './impactArt/depth'
export type {ImpactDepth} from './impactArt/depth'
export type {ImpactTiming} from './impactArt/timeline'
import {CHUNK, EMBER, PLUME, SPARK, type ImpactPlan, type ImpactVisual} from './impactArt/plan'

export type {ImpactVisual} from './impactArt/plan'
export {materialKind, type MaterialKind} from './impactArt/material'

/** World-to-screen mapping in CSS pixels: `screen` when given (3D aware), else x·k + x0, y·k + y0. */
export interface ImpactView {
  x: number
  y: number
  k: number
  /** Pinhole differential at the contact, used at close range where a finite offset can cross the eye plane. */
  perspective?: Pick<import('./impactCamera').OrbitalCamera,'project'|'vector'>
  magnification?:number
  screen?: (q: {x: number, y: number, z?: number}) => {x: number, y: number}
  /** Optional depth against the host's foreground spheres (the occlusion scene it already built for its fragments).
   * Solid grains, spray, fragments and embers are cut where a sphere is in front of them; plumes and dust fade by the
   * covered share of each puff; the flash, the contact face and gas ribbons are never depth tested. Without it the
   * overlay paints over everything as before. */
  depth?: import('./impactArt/depth').ImpactDepth
}

export interface ImpactOverlay {
  /** Schedule a contact (defaults to now). Submit in contact order. Invalid events are ignored. */
  add(event: ImpactVisual, timing?: ImpactTiming): void
  /** Advances every impact by `dt` animation seconds and draws over the current canvas content (DPR transform set). */
  draw(ctx: CanvasRenderingContext2D, dt: number, view: ImpactView, reduced: boolean): void
  /** Draw at the absolute simulation time. A hold, recapture or camera-only redraw leaves the material frozen. */
  drawAt(ctx: CanvasRenderingContext2D, time: number, view: ImpactView, reduced: boolean): void
  clear(): void
  readonly active: boolean
  /** Last frame's work: primitives drawn, the lowest particle quality level (1 = full) and gradient fills. */
  readonly stats: ImpactOverlayStats
}

export interface ImpactOverlayStats {drawn: number; quality: number; glows: number; live: number}

export interface ImpactOverlayOptions {
  /** Most impacts alive at once, 1..32 (default 12); a new one beyond it replaces the oldest. */
  capacity?: number
  /** Borrow the host's material and lighting cache for resolved chips.
   * The host owns its frame budget and lifetime. Without it use vector chips. */
  fragmentPainter?: () => Quality['chips']
}

/** Hard per-frame budgets. */
export const IMPACT_LIMITS = {
  sparks: 1000, chunks: 120, embers: 600, glows: 56,
  /** Soft plume puffs per frame; each reuses its column's gradients, so they are counted apart from `glows`. */
  puffs: 160,
  /** Pixel area of soft fills per frame as multiples of the screen area: light, dust and smoke, lit plumes. */
  glowArea: .8, dustArea: .4, plumeArea: 1,
  /** Largest flash radius as a fraction of the shorter screen side, and of the flashed screen area per frame. */
  flashRadius: .14, flashArea: .05,
  /** Extent of a spectator impact. Pinhole shots can frame ejected material beyond the viewport. */
  extent: .5,
} as const

const finite = (...xs: number[]) => xs.every(Number.isFinite)

export function createImpactOverlay(options: ImpactOverlayOptions = {}): ImpactOverlay {
  const capacity = clamp(Math.floor(Number.isFinite(options.capacity) ? options.capacity! : 12), 1, 32)
  const clock = createImpactTimeline(capacity)
  const {live} = clock
  const placed: (Placement | null)[] = []
  const stats = {drawn: 0, quality: 1, glows: 0}

  function place(p: ImpactPlan, view: ImpactView, W: number, H: number): Placement | null {
    const r = p.radius
    let ox: number, oy: number, Ux: number, Uy: number, fu: number, scale: number
    if(view.perspective&&view.screen){
      const base=view.perspective.project(p)
      if(!base)return null
      const q=view.screen(p),v=view.perspective.vector({x:p.ux,y:p.uy,z:p.uz})
      ox=q.x;oy=q.y;scale=base.k*r*(view.magnification??1)
      const du=Math.hypot(v.x,v.y)
      fu=clamp(du,0,1)
      Ux=du>1e-6?v.x/du:1;Uy=du>1e-6?v.y/du:0
    } else if (view.screen) {
      const q0 = view.screen({x: p.x, y: p.y, z: p.z})
      const q1 = view.screen({x: p.x + p.ux * r, y: p.y + p.uy * r, z: (p.z ?? 0) + p.uz * r})
      // A direction perpendicular to u gives the local pixel scale without foreshortening.
      let nx = -p.uy, ny = p.ux, nz = 0
      if (Math.hypot(nx, ny) < .1) { nx = 0; ny = -p.uz; nz = p.uy }
      const nl = Math.hypot(nx, ny, nz) || 1
      const q2 = view.screen({x: p.x + nx / nl * r, y: p.y + ny / nl * r, z: (p.z ?? 0) + nz / nl * r})
      if (!q0 || !q1 || !q2 || !finite(q0.x, q0.y, q1.x, q1.y, q2.x, q2.y)) return null
      ox = q0.x; oy = q0.y
      scale = Math.hypot(q2.x - q0.x, q2.y - q0.y)
      const du = Math.hypot(q1.x - q0.x, q1.y - q0.y)
      fu = scale > 1e-9 ? clamp(du / scale, 0, 1) : 1
      if (du > 1e-6) { Ux = (q1.x - q0.x) / du; Uy = (q1.y - q0.y) / du } else { Ux = 1; Uy = 0 }
    } else {
      ox = p.x * view.k + view.x; oy = p.y * view.k + view.y; scale = r * view.k
      const d = Math.hypot(p.ux, p.uy)
      fu = d
      if (d > 1e-6) { Ux = p.ux / d; Uy = p.uy / d } else { Ux = 1; Uy = 0 }
    }
    if (!finite(ox, oy, scale)) return null
    const short = Math.min(W, H)
    // Keep tiny contacts readable and huge ones inside the frame.
    let P = Math.max(scale, 3)
    P = Math.min(P, short * (view.perspective?1.36:IMPACT_LIMITS.extent) / Math.max(p.reach, 1))
    fu = Math.max(fu, .18)
    // The density of ejected material limits its projected range. Using
    // that limit for the contact itself made *bigger* impacts look smaller.
    const contact = view.perspective ? Math.max(P, Math.min(scale,short*.24)) : P
    return {ox, oy, contact, Ux, Uy, Tx: -Uy, Ty: Ux, fu, P, minor: clamp(Math.sqrt(Math.max(0, 1 - fu * fu)), .3, 1),
      flashCap: Math.max(6, short * IMPACT_LIMITS.flashRadius), short, depth: view.depth ? placeDepth(view.depth, p, P) : undefined}
  }

  function paint(ctx: CanvasRenderingContext2D, view: ImpactView, reduced: boolean) {
    stats.drawn = stats.glows = 0; stats.quality = 1
    if (!live.length || !view || !finite(view.x, view.y, view.k) || (!view.screen && view.k <= 0)) return
    const m = ctx.getTransform()
    const W = ctx.canvas.width / (Math.hypot(m.a, m.b) || 1), H = ctx.canvas.height / (Math.hypot(m.c, m.d) || 1)
    // Demand of the visible impacts, then one quality level per particle family for this frame.
    let sparks = 0, chunks = 0, embers = 0, glows = 0, flash = 0, fresh = 0
    placed.length = 0
    for (const p of live) {
      const L = p.age < 0 ? null : place(p, view, W, H)
      const bound = L ? p.reach * L.P * 1.4 + 40 : 0
      const seen = L && L.ox + bound > 0 && L.oy + bound > 0 && L.ox - bound < W && L.oy - bound < H ? L : null
      placed.push(seen)
      if (!seen) continue
      sparks += p.sparks.length / SPARK; chunks += p.chunks.length / CHUNK; embers += p.embers.length / EMBER
      glows += p.puffs.length / 6 * 3 + p.plumes.length / PLUME * 2 + 19
      flash += flashLoad(p, seen, W * H)
      fresh += clamp(1 - p.age / 1.5, 0, 1) * (.5 + .5 * p.severity)
    }
    if (!placed.some(Boolean)) return
    const Q: Quality = {
      chips: options.fragmentPainter?.(),
      sparks: Math.min(1, IMPACT_LIMITS.sparks / Math.max(sparks, 1)),
      chunks: Math.min(1, IMPACT_LIMITS.chunks / Math.max(chunks, 1)),
      embers: Math.min(1, IMPACT_LIMITS.embers / Math.max(embers, 1)),
      glows: Math.min(1, IMPACT_LIMITS.glows / Math.max(glows, 1)),
      glowsLeft: IMPACT_LIMITS.glows, puffsLeft: IMPACT_LIMITS.puffs,
      areaLeft: IMPACT_LIMITS.glowArea * W * H, dustLeft: IMPACT_LIMITS.dustArea * W * H, plumeLeft: IMPACT_LIMITS.plumeArea * W * H,
      flash: flash > IMPACT_LIMITS.flashArea ? IMPACT_LIMITS.flashArea / flash : 1,
      // Overlapping fresh hits share one exposure instead of adding up to white.
      exposure: 1 / Math.sqrt(Math.max(1, fresh)),
      drawn: 0,
    }
    ctx.save()
    try {
      // Bottom to top across all impacts: dust, plumes, light bodies, spray, star loops, fragments, embers, flash.
      for (const layer of [paintDust, paintPlumes, paintBodies, paintSparks, paintFilaments, paintChunks, paintEmbers, paintFlash])
        for (let i = 0; i < live.length; i++) { const L = placed[i]; if (L) layer(ctx, live[i], L, Q, reduced) }
    } finally {
      ctx.restore()
    }
    stats.drawn = Q.drawn; stats.quality = Math.min(Q.sparks, Q.chunks, Q.embers, Q.glows); stats.glows = IMPACT_LIMITS.glows - Q.glowsLeft
  }
  return {
    add: clock.add,
    draw(ctx, dt, view, reduced) { clock.advance(dt); paint(ctx, view, reduced) },
    drawAt(ctx, time, view, reduced) { clock.sync(time); paint(ctx, view, reduced) },
    clear() { clock.clear(); placed.length = 0; stats.drawn = stats.glows = 0; stats.quality = 1 },
    get active() { return live.length > 0 },
    get stats() { return {...stats, live: live.length} },
  }
}

