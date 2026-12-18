// Canvas 2D painters of one impact plan, one function per layer. The overlay calls each layer for every impact
// before the next layer, so dark dust sits under the light of every hit and fragments occlude glows.
// Positions use a screen basis per impact: U is the on-screen direction of the relative velocity (foreshortened
// by `fu`), T is perpendicular to it, `P` is CSS pixels per contact unit.
import {CHUNK, EMBER, PUFF, SPARK, type ImpactPlan} from './plan'
import {clamp, css, heatColor, mix, type RGB} from './palette'
import {TAU, angleOf, attack, hash, pointAt, type Placement, type Quality} from './frame'
import {softSpot,drawSpot} from './softSpot'
import {plumeLook, puff, unitGradient} from './plume'
import {clipStreak, depthOf, seenAt} from './depth'
import {traceVisibility} from '../impactVisibility'

export type {Placement, Quality} from './frame'
export {paintPlumes} from './plume'

const WHITE: RGB = [255, 250, 242]
const A: number[] = [0, 0], B: number[] = [0, 0]

/** An elliptical radial glow along `angle`; counts against the frame's gradient budget. */
function glow(ctx: CanvasRenderingContext2D, Q: Quality, x: number, y: number, rx: number, ry: number, angle: number,
  inner: RGB, outer: RGB, alpha: number, hard = .3, dust = false): void {
  if (!dust) alpha *= Q.exposure
  if (alpha < .004 || rx < .5 || Q.glowsLeft <= 0) return
  const area = 4 * rx * Math.max(ry, .02 * rx)
  if (dust ? Q.dustLeft < area : Q.areaLeft < area) return
  if (dust) Q.dustLeft -= area; else Q.areaLeft -= area
  Q.glowsLeft--; Q.drawn++
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(angle)
  ctx.scale(1, Math.max(.02, ry / rx))
  const g = softSpot(ctx,[[0,inner,1],[hard,mix(inner,outer,.6),.5],[.65,outer,.14],[1,outer,0]],rx,alpha)
  drawSpot(ctx,g,rx,alpha)
  ctx.restore()
}

/** Layer 1: slow dust (dark, source-over) and vapour (light, screen) that linger after the light is gone. */
export function paintDust(ctx: CanvasRenderingContext2D, p: ImpactPlan, L: Placement, Q: Quality, reduced: boolean) {
  const n = p.puffs.length / PUFF
  for (let i = 0; i < n; i++) {
    const o = i * PUFF
    if ((i + .5) / n > Q.glows) continue
    const t = p.age - p.puffs[o + 3], life = p.puffs[o + 4]
    if (t <= 0 || t >= life) continue
    const m = p.mats[p.puffs[o + 5] | 0]
    const d = p.puffs[o + 1] * (1 - Math.exp(-.9 * t)) / .9 + p.puffs[o + 1] * .08 * t
    pointAt(L, p.puffs[o] + m.curl * .25 * (1 - Math.exp(-.4 * t)), d, 0, A)
    const r = p.puffs[o + 2] * L.P * (.35 + 1.1 * (1 - Math.exp(-t / 1.4)))
    let env = attack(t / .6) * (1 - t / life) ** 1.5 * (reduced ? .8 : 1)
    // A soft volume: faded by the share of the puff a sphere in front covers, never cut.
    if (L.depth) env *= seenAt(L.depth, A[0], A[1], depthOf(L.depth, p.puffs[o], d, A[0], A[1]), r)
    if (env < .004) continue
    if (m.dust > 0) {
      const ang = angleOf(L, p.puffs[o])
      ctx.globalCompositeOperation = 'source-over'
      glow(ctx, Q, A[0], A[1], r, r * .72, ang, m.dustColor, m.dustColor, env * .3 * m.dust * (.6 + .4 * p.severity), .45, true)
      // The same dust lit by the hot contact while it glows, then by faint ambient light.
      const lit = Math.exp(-t / (.9 * p.faceHold + .3))
      ctx.globalCompositeOperation = 'screen'
      glow(ctx, Q, A[0], A[1], r * .9, r * .62, ang, mix(m.dustColor, heatColor(.55 + .3 * lit), .35 + .5 * lit), m.dustColor,
        env * m.dust * (.05 + .16 * lit), .35, true)
    }
    if (m.vapor > 0) {
      ctx.globalCompositeOperation = 'screen'
      glow(ctx, Q, A[0], A[1], r * 1.1, r * .8, angleOf(L, p.puffs[o]), m.vaporColor, m.vaporColor, env * .16 * m.vapor, .4, true)
    }
  }
}

/** Layer 2: the volume of the jets, the contact-plane sheet and the hot contact face (screen blending). */
export function paintBodies(ctx: CanvasRenderingContext2D, p: ImpactPlan, L: Placement, Q: Quality, reduced: boolean) {
  const t = p.age, s = p.severity
  const tintA = p.mats[0].tint, tintB = p.mats[1].tint
  const heatBias = (p.mats[0].heat + p.mats[1].heat) / 2
  ctx.globalCompositeOperation = 'screen'
  // The hot core of the jets: a compact glow on each lobe close to the contact.
  const lobes = p.kind === 'bounce' ? [p.hand * p.lobe] : [p.lobe, -p.lobe]
  for (let j = 0; j < lobes.length; j++) {
    const weight = p.kind === 'bounce' ? 1 : (j === 0) === (p.hand > 0) ? .55 + .45 * p.oblique : .55 - .3 * p.oblique
    const grow = 1 - Math.exp(-t * 4)
    pointAt(L, lobes[j], p.reach * .1 * grow, 0, A)
    const h = clamp(1.05 * Math.exp(-t / (.25 + .2 * s)) + heatBias, 0, 1.2)
    const env = attack(t / .05) * Math.exp(-t / (.45 + .6 * s)) * weight * (.4 + .45 * s) * (reduced ? .55 : 1)
    const r = L.P * (.55 + p.reach * .16 * grow)
    const col = mix(heatColor(h), j === 0 ? tintA : tintB, .35)
    glow(ctx, Q, A[0], A[1], r, r * .55, angleOf(L, lobes[j]), col, mix(col, tintB, .6), env, .22)
  }
  // Volume along the strongest ejecta fingers: elongated glows that travel with the spray and cool.
  const nStreams = p.streams.length / 2
  for (let i = 0; i < Math.min(nStreams, 6); i++) {
    if ((i + .5) / 6 > Q.glows) continue
    const a = p.streams[i * 2], w = p.streams[i * 2 + 1] / 1.3
    for (let k = 0; k < 2; k++) {
      const grow = 1 - Math.exp(-t * (2.6 - k))
      const d = p.reach * (.22 + .3 * k) * grow
      pointAt(L, a, d, 0, A)
      const h = clamp((.95 - .2 * k) * Math.exp(-t / (.3 + .25 * s)) + heatBias, 0, 1.2)
      const env = attack(t / .06) * Math.exp(-t / (.55 + .8 * s)) * w * (.1 + .18 * s) * (reduced ? .5 : 1)
      const r = L.P * (.3 + p.reach * .2 * grow)
      const side = Math.cos(a) > 0 ? 0 : 1
      const col = mix(heatColor(h), p.mats[side].tint, .4 + .2 * k)
      glow(ctx, Q, A[0], A[1], r, r * (.36 + .12 * k), angleOf(L, a), col, p.mats[side].tint, env, .2)
    }
  }
  paintSheet(ctx, p, L, Q, reduced)
  for (let side = 0; side < 2; side++) if (p.mats[side].kind === 'gas') paintRibbons(ctx, p, L, Q, side, reduced)
  // The contact face: a lens of incandescent material along the seam, cooling through orange to dull red.
  const faceHeat = clamp((1.1 + heatBias) * Math.exp(-t / p.faceHold), 0, 1.2)
  const faceEnv = attack(t / (reduced ? .25 : .045)) * Math.min(1, faceHeat * 1.4) * (reduced ? .45 : .9)
  if (faceEnv > .004) {
    // An illuminated curtain expands along the impact plane and cools
    // in place. Preserve the reduced-motion envelope and the flash cap.
    const bed = reduced ? L.P : L.contact
    const rx = Math.min(L.short*.29, bed*p.seam*(1.15+.5*s)*(1+.25*(1-Math.exp(-t*2))))
    const ry = rx * (p.kind === 'merge' ? .46 : .30 + .18*L.minor)
    const along = Math.atan2(L.Ty, L.Tx)
    const hot = heatColor(faceHeat), warm = mix(heatColor(faceHeat * .7), tintA, .25)
    const reflected = mix(warm, heatColor(.62*faceHeat), .66)
    glow(ctx, Q, L.ox, L.oy, rx * 1.6, ry * 1.8, along, reflected, mix(reflected, tintB, .4), faceEnv * .62, .3)
    ctx.globalCompositeOperation = 'lighter'
    // A rounded core: a thin bright lens along the seam reads as a needle once the face has cooled.
    const core = Math.min(rx*.57,L.flashCap)
    glow(ctx, Q, L.ox, L.oy, core, Math.min(core,Math.max(ry*.8,rx*.32)), along, mix(hot, WHITE, faceHeat > .9 ? .2 : 0), reflected, faceEnv * faceHeat * .49, .35)
    if (p.kind === 'bounce') {
      // A grazing contact gouges a glowing scrape downrange.
      pointAt(L, 0, p.reach * .22 * (1 - Math.exp(-t * 6)), 0, A)
      ctx.globalCompositeOperation = 'screen'
      glow(ctx, Q, (A[0] + L.ox) / 2, (A[1] + L.oy) / 2, Math.hypot(A[0] - L.ox, A[1] - L.oy) * .6 + rx * .5, ry * .5,
        Math.atan2(L.Uy, L.Ux), warm, tintB, faceEnv * .45, .35)
    }
  }
  ctx.globalCompositeOperation = 'source-over'
}

/** The contact-plane ejecta sheet seen at a slant. A stroked band reads as a drawn ring, so the front is carried only
 * by the shock dust: lumps of ejected material, dark on the far side and lit from the contact. */
function paintSheet(ctx: CanvasRenderingContext2D, p: ImpactPlan, L: Placement, Q: Quality, reduced: boolean) {
  if (p.age >= p.shellLife * 1.5) return
  paintShock(ctx, p, L, Q, reduced)
}

/** The shock front: the base of the ejecta curtain running out in the contact plane. It is a broken, lumpy band of
 * dust and rock vapour, thick where the ejecta fingers leave and missing elsewhere, with lumps lagging and leading so
 * it never reads as a ring. Each lump has an unlit body (source-over) and a lit side facing the contact. */
function paintShock(ctx: CanvasRenderingContext2D, p: ImpactPlan, L: Placement, Q: Quality, reduced: boolean) {
  const t = p.age, life = p.shellLife * 1.5
  if (t >= life || Q.glowsLeft <= 2 || Q.puffsLeft <= 0) return
  const s = p.severity
  const R = p.shellReach * 1.2 * (1 - Math.exp(-t / (life * .22))) * L.P
  if (R < 4) return
  const minor = Math.max(L.minor, p.shellTilt * (1 - L.fu) + .14)
  const fade = (1 - t / life) ** 1.4 * attack(t / .08) * (reduced ? .5 : 1)
  if (fade < .006) return
  const a = plumeLook(p.mats[0]), b = plumeLook(p.mats[1])
  const heat = clamp(.95 * Math.exp(-t / .16) + (p.mats[0].heat + p.mats[1].heat) / 2, 0, 1.2)
  const vapor = mix(a.vapor, b.vapor, .5)
  const lit = mix(vapor, mix(a.hot, b.hot, .5), clamp(heat - .25, 0, .6))
  const darkCol = a.dark && b.dark ? mix(a.dark, b.dark, .5) : a.dark ?? b.dark
  const gDark = darkCol ? unitGradient(ctx, Q, darkCol, darkCol, .9, .55) : null
  const gLit = unitGradient(ctx, Q, lit, vapor, .5, .42)
  const cx = L.ox + L.Ux * p.oblique * .3 * R * L.fu, cy = L.oy + L.Uy * p.oblique * .3 * R * L.fu
  const gaps = p.shellGaps, N = reduced ? 12 : 22, base = ctx.getTransform()
  // Sectors near an ejecta finger carry the most material; bounces throw to one side only.
  const sides = p.kind === 'bounce' ? [p.hand] : [1, -1]
  for (let j = 0; j < N; j++) {
    const g0 = gaps[j % gaps.length], g1 = gaps[(j * 7 + 3) % gaps.length], g2 = gaps[(j * 5 + 11) % gaps.length]
    const th = (j + .6 * g1) / N * TAU
    // th runs from T toward U, so this lump leaves at launch angle π/2 − th; the lobes leave at ±lobe.
    const launch = Math.PI / 2 - th
    let near = 0
    for (const side of sides) {
      const d = Math.abs(Math.atan2(Math.sin(launch - side * p.lobe), Math.cos(launch - side * p.lobe)))
      near = Math.max(near, Math.exp(-((d / (.6 + p.spread)) ** 2)))
    }
    const mass = near * (.55 + .45 * g0) - .22 * g2
    if (mass < .12) continue
    // Uneven front: lumps lag behind and lead by a quarter of the radius.
    const rr = R * (.62 + .5 * g1 + .05 * Math.sin(th * 3 + g0 * 5))
    const ct = Math.cos(th) * rr, st = Math.sin(th) * rr * minor
    const x = cx + L.Tx * ct + L.Ux * st, y = cy + L.Ty * ct + L.Uy * st
    const r = clamp(R * (.22 + .16 * g0) * (1 + .6 * t / life), 3, L.short * .14)
    const toX = L.ox - x, toY = L.oy - y, dl = Math.hypot(toX, toY) || 1
    // Lumps are drawn out along the front so neighbours merge into a ragged band rather than separate bubbles.
    const tx = -Math.sin(th) * L.Tx + Math.cos(th) * minor * L.Ux, ty = -Math.sin(th) * L.Ty + Math.cos(th) * minor * L.Uy
    const lx = toX / dl, ly = toY / dl, spin = Math.atan2(ty, tx) + (g2 - .5) * .7
    const aspect = .42 + .3 * g1
    // The sheet lies in the contact plane: its lumps take that plane's depth (the contact depth without parents).
    const seen = L.depth ? seenAt(L.depth, x, y, depthOf(L.depth, Math.PI / 2, 0, x, y), r) : 1
    if (seen < .004) continue
    if (gDark) {
      ctx.globalCompositeOperation = 'source-over'
      puff(ctx, Q, gDark, x - lx * r * .2, y - ly * r * .2, r, aspect, spin, seen * fade * mass * (.45 + .3 * s), true, base)
    }
    ctx.globalCompositeOperation = 'screen'
    puff(ctx, Q, gLit, x + lx * r * .25, y + ly * r * .25, r * .7, aspect, spin,
      seen * fade * mass * Q.exposure * (gDark ? .22 + .25 * s : .3 + .3 * s), false, base)
  }
  ctx.globalCompositeOperation = 'source-over'
}

/** Gas: banded ribbons of torn atmosphere pulled out along the jets and curled by the encounter. */
function paintRibbons(ctx: CanvasRenderingContext2D, p: ImpactPlan, L: Placement, Q: Quality, side: number, reduced: boolean) {
  const t = p.age, m = p.mats[side], s = p.severity
  const env = attack(t / .12) * Math.exp(-t / (.7 + 1 * s)) * (reduced ? .6 : 1)
  if (env < .01) return
  const n = 3 + Math.round(3 * s), toward = side === 0 ? -1 : 1
  ctx.lineCap = 'round'
  for (let i = 0; i < n; i++) {
    const r0 = hash(p.seed, 40 + i), r1 = hash(p.seed, 60 + i)
    const lobe = (i % 2 ? 1 : -1) * p.lobe * (.7 + .5 * r0)
    const len = p.reach * (.25 + .3 * r1) * (1 - Math.exp(-t * 1.6)) / 1.2
    const bend = (i % 2 ? 1 : -1) * m.curl * (.6 + .6 * r0) * (1 - Math.exp(-t))
    pointAt(L, lobe + toward * .25, len * .1, 0, A)
    const x0 = A[0], y0 = A[1]
    pointAt(L, lobe, len * .55, 0, A)
    const cx = A[0], cy = A[1]
    pointAt(L, lobe + bend, len, 0, B)
    const band = mix(m.body, m.tint, r1)
    // Nested strokes approximate a soft-edged band; the thin last one is the still-hot core of the ribbon.
    for (let pass = 0; pass < 4; pass++) {
      ctx.globalCompositeOperation = pass < 3 ? 'screen' : 'lighter'
      ctx.strokeStyle = css(pass < 3 ? mix(band, WHITE, pass * .08) : heatColor(.75 + .3 * Math.exp(-t * 2)),
        env * (pass < 3 ? .035 + .025 * pass : .16 * Math.exp(-t * 1.5)))
      ctx.lineWidth = L.P * (pass === 0 ? .5 : pass === 1 ? .32 : pass === 2 ? .16 : .035) * (.7 + .5 * r0) + .6
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.quadraticCurveTo(cx, cy, B[0], B[1]); ctx.stroke(); Q.drawn++
    }
  }
}

/** Star: plasma loops rising off the struck photosphere, both feet on the contact seam. */
function paintLoops(ctx: CanvasRenderingContext2D, p: ImpactPlan, L: Placement, Q: Quality, side: number) {
  const t = p.age, m = p.mats[side], s = p.severity
  const n = 2 + Math.round(3 * s)
  // Loops bulge away from the star: A sits uprange (-U), B downrange (+U).
  const away = side === 0 ? 1 : -1
  ctx.lineCap = 'round'
  for (let i = 0; i < n; i++) {
    const r0 = hash(p.seed, 80 + i), r1 = hash(p.seed, 100 + i), r2 = hash(p.seed, 120 + i)
    const start = r2 * .25, life = 1.4 + 1.6 * r1
    const tt = t - start
    if (tt <= 0 || tt >= life) continue
    const env = attack(tt / .2) * (1 - tt / life) ** 1.4
    const foot = (r0 * 2 - 1) * p.seam * 1.4, width = p.seam * (.45 + .6 * r1)
    const height = p.seam * (.3 + .8 * r2 * s) * (1 - Math.exp(-tt * 3))
    const f1x = L.ox + L.Tx * (foot - width) * L.P, f1y = L.oy + L.Ty * (foot - width) * L.P
    const f2x = L.ox + L.Tx * (foot + width) * L.P, f2y = L.oy + L.Ty * (foot + width) * L.P
    const lean = (r2 - .5) * width
    const cx = L.ox + (L.Tx * (foot + lean) + L.Ux * L.fu * away * height * 2) * L.P
    const cy = L.oy + (L.Ty * (foot + lean) + L.Uy * L.fu * away * height * 2) * L.P
    for (let pass = 0; pass < 2; pass++) {
      ctx.globalCompositeOperation = pass ? 'lighter' : 'screen'
      ctx.strokeStyle = css(pass ? mix(m.filament, m.tint, .4) : m.tint, env * Q.exposure * (pass ? .32 : .14))
      ctx.lineWidth = pass ? Math.max(.7, Math.min(L.P * .025, 3)) : Math.max(3, L.P * .28)
      ctx.beginPath(); ctx.moveTo(f1x, f1y); ctx.quadraticCurveTo(cx, cy, f2x, f2y); ctx.stroke(); Q.drawn++
    }
  }
}

// Spark buckets: heat level (7) x alpha level (4) x width level (4) x side (2), segments as x0 y0 x1 y1.
const HEAT_LEVELS = 7, ALPHA_LEVELS = 4, WIDTHS = [.75, 1.4, 2.5, 4.2] as const
const buckets: number[][] = Array.from({length: HEAT_LEVELS * ALPHA_LEVELS * WIDTHS.length * 2}, () => [])

/** Layer 3: short, velocity-stretched droplets of molten spray and plasma, batched by colour and width. A streak is
 * capped in pixels, so a close camera sees thick glowing drops rather than needles crossing the frame. */
export function paintSparks(ctx: CanvasRenderingContext2D, p: ImpactPlan, L: Placement, Q: Quality, reduced: boolean) {
  const S = p.sparks, n = S.length / SPARK
  const wScale = clamp(Math.sqrt(L.P / 30), .45, 3.2)
  const fall = p.kind === 'merge' ? .55 : 0
  const capBase = .012 * L.short
  for (let i = 0; i < n; i++) {
    const o = i * SPARK
    if (S[o + 10] >= Q.sparks * (reduced ? .4 : 1)) continue
    const t = p.age - S[o + 5], life = S[o + 6]
    if (t <= 0 || t >= life) continue
    const k = S[o + 2], v = S[o + 1], m = p.mats[S[o + 9] | 0]
    const u = t / life
    const reachAt = (tt: number) => v * (1 - Math.exp(-k * tt)) / k * (1 - fall * (tt / life) ** 2)
    const tail = .02 + .03 * S[o + 7]
    const curl = (S[o + 3] + m.curl * Math.sign(S[o]) * .3) * (1 - Math.exp(-k * t))
    pointAt(L, S[o] + curl, reachAt(t) / 3, S[o + 4] * (1 - u * .5), A)
    pointAt(L, S[o] + curl * .9, reachAt(Math.max(0, t - tail)) / 3, S[o + 4] * (1 - u * .5), B)
    const width = S[o + 8] * wScale
    let wl = 0
    while (wl < WIDTHS.length - 1 && width > (WIDTHS[wl] + WIDTHS[wl + 1]) / 2) wl++
    // Cap the streak: a few widths plus a small share of the screen, so a fast drop reads as a drop with a tail.
    const dx = B[0] - A[0], dy = B[1] - A[1], len = Math.hypot(dx, dy), cap = WIDTHS[wl] * 3 + capBase
    if (len > cap) { B[0] = A[0] + dx * cap / len; B[1] = A[1] + dy * cap / len }
    let seen = 1
    if (L.depth) {
      // A drop is a solid point on its own ray: cut the streak at a limb, drop it behind a sphere.
      const dh = depthOf(L.depth, S[o] + curl, reachAt(t) / 3, A[0], A[1])
      const dt0 = depthOf(L.depth, S[o] + curl * .9, reachAt(Math.max(0, t - tail)) / 3, B[0], B[1])
      // The velocity placement knows the uncapped tail only; the contact plane reads the capped tail's own pixel.
      seen = clipStreak(L.depth, A, dh, B, len > cap && !L.depth.plane ? dh + (dt0 - dh) * cap / len : dt0)
      if (seen <= 0) continue
    }
    const h = clamp(S[o + 7] * Math.exp(-t / (.2 * m.hold)) + m.heat, 0, 1.2)
    const alpha = attack(t / .05) * (1 - u) ** 1.2 * (.4 + .5 * S[o + 7]) * seen
    const hl = clamp(Math.round(h * (HEAT_LEVELS - 1) / 1.2), 0, HEAT_LEVELS - 1)
    const al = clamp(Math.ceil(alpha * ALPHA_LEVELS) - 1, 0, ALPHA_LEVELS - 1)
    const key = ((hl * ALPHA_LEVELS + al) * WIDTHS.length + wl) * 2 + (S[o + 9] | 0)
    if (wl === 0) { buckets[key].push(B[0], B[1], A[0], A[1]); continue }
    // Taper: a thin tail over the whole streak and the full width only at the head, so a drop is not a pill.
    const hx = A[0] + (B[0] - A[0]) * .35, hy = A[1] + (B[1] - A[1]) * .35
    buckets[key].push(hx, hy, A[0], A[1])
    buckets[key - 2 * Math.min(wl, 2)].push(B[0], B[1], hx, hy)
  }
  ctx.lineCap = 'round'
  for (let key = 0; key < buckets.length; key++) {
    const seg = buckets[key]
    if (!seg.length) continue
    const side = key & 1, rest = key >> 1, wl = rest % WIDTHS.length, al = Math.floor(rest / WIDTHS.length) % ALPHA_LEVELS
    const hl = Math.floor(rest / WIDTHS.length / ALPHA_LEVELS)
    const h = hl / (HEAT_LEVELS - 1) * 1.2, a = (al + 1) / ALPHA_LEVELS * Q.exposure
    const m = p.mats[side]
    const col = mix(heatColor(h), m.tint, clamp(.55 - h * .45 + Math.max(0, -m.heat) * 2.2, 0, .9))
    const w = WIDTHS[wl]
    ctx.beginPath()
    for (let j = 0; j < seg.length; j += 4) { ctx.moveTo(seg[j], seg[j + 1]); ctx.lineTo(seg[j + 2], seg[j + 3]) }
    if (hl <= 1) {
      // Solidified droplets are dark grains seen against the light, not more light.
      ctx.globalCompositeOperation = 'source-over'
      ctx.strokeStyle = css(mix(m.dustColor, m.solid, .5), a * .55)
      ctx.lineWidth = w
      ctx.stroke(); Q.drawn += seg.length / 4
      seg.length = 0
      continue
    }
    if (hl >= 5 && wl >= 2 && !reduced) {
      // Only the hottest near drops get a faint halo of their own light.
      ctx.globalCompositeOperation = 'screen'
      ctx.strokeStyle = css(mix(col, m.tint, .4), a * .1)
      ctx.lineWidth = w * 2.4
      ctx.stroke(); Q.drawn++
    }
    ctx.globalCompositeOperation = 'lighter'
    ctx.strokeStyle = css(col, a * .4)
    ctx.lineWidth = w
    ctx.stroke(); Q.drawn += seg.length / 4
    seg.length = 0
  }
  ctx.globalCompositeOperation = 'source-over'
}

/** Layer 4: plasma loops off a struck star. Branching discharge filaments were dropped: an impact ionises vapour, but
 * drawn lightning reads as an illustration. The plan still carries the filament seeds so other layers keep their draws.
 * Nothing in reduced mode. */
export function paintFilaments(ctx: CanvasRenderingContext2D, p: ImpactPlan, L: Placement, Q: Quality, reduced: boolean) {
  if (reduced) return
  for (let side = 0; side < 2; side++) if (p.mats[side].kind === 'star') paintLoops(ctx, p, L, Q, side)
}

/** Layer 5: tumbling fragments as solid blocks with thickness. Each one has a shadowed body that occludes the light
 * behind it, a smaller top facet lit from the contact, and, while hot, a dull molten cut on that side. Ice is the same
 * solid block in blue-grey, never a translucent sheet with a white outline. */
export function paintChunks(ctx: CanvasRenderingContext2D, p: ImpactPlan, L: Placement, Q: Quality, reduced: boolean) {
  const C = p.chunks, n = C.length / CHUNK
  const fall = p.kind === 'merge' ? .6 : 0
  for (let i = 0; i < n; i++) {
    const o = i * CHUNK
    if (C[o + 10] >= Q.chunks) continue
    const t = p.age - C[o + 6], life = C[o + 7]
    if (t <= 0 || t >= life) continue
    const m = p.mats[C[o + 9] | 0], k = C[o + 2], v = C[o + 1]
    const at = (tt: number) => v * (1 - Math.exp(-k * tt)) / k * (1 - fall * (tt / life) ** 1.5)
    const a = C[o] + m.curl * .12 * Math.sign(C[o]) * (1 - Math.exp(-k * t))
    pointAt(L, a, at(t) / 3, 0, A)
    const size = clamp(C[o + 5] * L.P, .8, 26)
    const h = clamp(C[o + 8] * Math.exp(-t / (.8 * m.hold)) + m.heat, 0, 1.2)
    let env = attack(t / .06) * clamp((life - t) / .7, 0, 1)
    const hot = heatColor(h * .85)
    const D = L.depth, depth = D ? depthOf(D, a, at(t) / 3, A[0], A[1]) : 0
    if (size < 2.4) {
      if (D) env *= seenAt(D, A[0], A[1], depth)
      if (env < .004) continue
      // A grain: hot ones glow dully, cooled ones are dark specks.
      ctx.globalCompositeOperation = h > .35 ? 'lighter' : 'source-over'
      ctx.fillStyle = h > .35 ? css(mix(hot, m.tint, .3), env * (.25 + .45 * h) * Q.exposure) : css(mix([10, 9, 9], m.solid, .4 + .3 * hash(p.seed, 300 + i)), env * .8)
      ctx.fillRect(A[0] - size * .5, A[1] - size * .5, size, size); Q.drawn++
      continue
    }
    // Hot fragments trail a short, dull wake of their own glow.
    if (h > .35 && !m.shard) {
      const tail = at(Math.max(0, t - .1)) / 3
      pointAt(L, a, tail, 0, B)
      const dx = B[0] - A[0], dy = B[1] - A[1], len = Math.hypot(dx, dy), cap = size * 1.2 + .015 * L.short
      if (len > cap) { B[0] = A[0] + dx * cap / len; B[1] = A[1] + dy * cap / len }
      const X = A[0], Y = A[1]
      const dt0 = D ? depthOf(D, a, tail, B[0], B[1]) : 0
      const wake = D ? clipStreak(D, A, depth, B, D.plane ? dt0 : depth + (dt0 - depth) * Math.min(1, cap / Math.max(len, 1e-9))) : 1
      if (wake > 0) {
        ctx.globalCompositeOperation = 'screen'
        ctx.lineCap = 'round'
        ctx.strokeStyle = css(mix(hot, m.dustColor, .35), wake * env * (h - .3) * .45 * Q.exposure)
        ctx.lineWidth = size * .45
        ctx.beginPath(); ctx.moveTo(B[0], B[1]); ctx.lineTo(A[0], A[1]); ctx.stroke(); Q.drawn++
      }
      A[0] = X; A[1] = Y
    }
    const rot = C[o + 4] + C[o + 3] * t * (reduced ? .3 : 1)
    const toX = L.ox - A[0], toY = L.oy - A[1], dl = Math.hypot(toX, toY) || 1
    const cx = A[0], cy = A[1]
    const body = (alpha = 1) => { A[0] = cx; A[1] = cy; paintBlock(ctx, p, Q, C, o, i, m, size, rot, toX, toY, dl, h, hot, env * alpha) }
    if (!D) { body(); continue }
    // A solid block of a few pixels to a few tens: clip it to its part in front of the spheres, as the host clips its
    // own fragments. Only a block straddling a limb or an opening edge evaluates a grid.
    const px = D.scene.pixels(depth), q = D.scene.unproject(cx, cy, depth)
    if (!q || !(px > 0)) { body(); continue }
    const e = size * 1.15 + 1
    const seen = D.scene.visibility({...q, radius: size / px, embedded: true}, {left: cx - e, top: cy - e, right: cx + e, bottom: cy + e})
    for (const layer of seen.layers) {
      if (!(layer.alpha > 0)) continue
      if (!layer.polygons) { body(layer.alpha); continue }
      ctx.save()
      ctx.beginPath(); traceVisibility(ctx, layer as {polygons: number[][]}); ctx.clip()
      body(layer.alpha)
      ctx.restore()
    }
  }
  ctx.globalCompositeOperation = 'source-over'
}

/** The solid body of one fragment at A: a host-resolved chip, or a shadowed block with a lit facet and a molten cut. */
function paintBlock(ctx: CanvasRenderingContext2D, p: ImpactPlan, Q: Quality, C: Float32Array, o: number, i: number,
  m: ImpactPlan['mats'][number], size: number, rot: number, toX: number, toY: number, dl: number, h: number, hot: RGB, env: number) {
  if (Q.chips) {
    // Reuse a small set per parent. Rotation, heat and incident light vary
    // continuously. Each chip and its shadow turn together as it tumbles.
    const slot = Math.floor(C[o+10]*12)
    const fire = clamp(h * Q.exposure,0,1)
    ctx.save()
    ctx.globalCompositeOperation = 'source-over'
    ctx.globalAlpha = env
    Q.chips.draw(ctx,{id:slot,seed:p.seed ^ 0x79ab431,material:m.kind,color:css(m.solid,1),accent:css(m.tint,1)},
      A[0], A[1], size, {angle:rot,heat:m.shard?0:fire*.74,light:{
        x:toX/dl*fire-.44*(1-fire),y:toY/dl*fire-.56*(1-fire),z:.37+.35*(1-fire)}})
    ctx.restore()
    Q.drawn++
    return
  }
  const outline = (scale: number, dx: number, dy: number) => {
    ctx.beginPath()
    for (let q = 0; q < 7; q++) {
      const th = rot + q / 7 * TAU, r = C[o + 11 + q] * size * scale
      const x = A[0] + dx + Math.cos(th) * r, y = A[1] + dy + Math.sin(th) * r * .8
      if (q) ctx.lineTo(x, y); else ctx.moveTo(x, y)
    }
    ctx.closePath()
  }
  // Light comes from the contact while it glows and from ambient starlight after; the far side stays in shadow.
  const lx = toX / dl * size * .22, ly = toY / dl * size * .22
  const shade = .4 + .35 * hash(p.seed, 300 + i)
  const body = mix([10, 9, 9], m.solid, shade)
  const top = mix(m.solid, m.shard ? [196, 214, 228] : m.tint, (m.shard ? .3 : .18) + .2 * hash(p.seed, 340 + i))
  ctx.globalCompositeOperation = 'source-over'
  outline(1, 0, 0)
  ctx.fillStyle = css(body, env * .96); ctx.fill(); Q.drawn++
  outline(.66, lx, ly)
  ctx.fillStyle = css(top, env * .9); ctx.fill(); Q.drawn++
  if (h > .3 && !m.shard) {
    // The molten cut on the lit side: a dull ember, not a bright sticker.
    ctx.globalCompositeOperation = 'lighter'
    outline(.36, lx * 1.5, ly * 1.5)
    ctx.fillStyle = css(hot, env * clamp((h - .3) * .9, 0, .7) * Q.exposure); ctx.fill(); Q.drawn++
  }
}

/** Layer 6: burning debris and plasma motes drifting out after the main event. Near the camera the hot ones grow into
 * small burning clumps with short fire trails; ice and ocean throw cold glints instead of embers. */
export function paintEmbers(ctx: CanvasRenderingContext2D, p: ImpactPlan, L: Placement, Q: Quality, reduced: boolean) {
  const E = p.embers, n = E.length / EMBER
  const wScale = clamp(Math.sqrt(L.P / 30), .5, 3)
  const trails = !reduced && wScale > 1.1
  const heads: number[] = []
  ctx.globalCompositeOperation = 'lighter'
  ctx.lineCap = 'round'
  for (let side = 0; side < 2; side++) {
    const m = p.mats[side], cold = m.heat < 0
    for (let pass = 0; pass < 3; pass++) {
      let any = false
      ctx.beginPath()
      for (let i = 0; i < n; i++) {
        const o = i * EMBER
        if ((E[o + 7] | 0) !== side || E[o + 6] >= Q.embers * (reduced ? .5 : 1)) continue
        const t = p.age - E[o + 2], life = E[o + 3]
        if (t <= 0 || t >= life) continue
        const u = t / life
        const twinkle = reduced ? 1 : .78 + .22 * Math.sin(E[o + 5] + t * (cold ? 5.1 : 2.3))
        let alpha = attack(t / .5) * (1 - u) ** 1.3 * twinkle
        // Debris of a merge winds into an arm around the new body; elsewhere it drifts out.
        const angle = (tt: number) => E[o] + (p.kind === 'merge' ? p.hand * .28 * tt : m.curl * .4 * Math.sign(E[o]) * tt / life)
        const dist = (tt: number) => E[o + 1] * (p.kind === 'merge' ? 1.6 + tt * .35 : 1.6 + tt * .9)
        const at = (tt: number) => pointAt(L, angle(tt), dist(tt), 0, A)
        at(t)
        // A burning clump is a solid point: hidden behind a sphere, cut by about a pixel at its limb.
        if (L.depth) alpha *= seenAt(L.depth, A[0], A[1], depthOf(L.depth, angle(t), dist(t), A[0], A[1]))
        if (alpha < .02 || clamp(Math.ceil(alpha * 3) - 1, 0, 2) !== pass) continue
        const r = E[o + 4] * wScale
        if (trails && pass === 2) {
          const x = A[0], y = A[1]
          at(Math.max(0, t - .22))
          ctx.moveTo(A[0], A[1]); ctx.lineTo(x, y)
          heads.push(x, y, r)
        } else ctx.rect(A[0] - r * .5, A[1] - r * .5, r, r)
        any = true; Q.drawn++
      }
      if (!any) continue
      const heat = .55 - .12 * (2 - pass) + m.heat
      const col = cold ? mix(m.dustColor, m.tint, .25 + .1 * pass) : mix(heatColor(heat), m.tint, .25)
      const a = (pass + 1) / 3 * (cold ? .32 : .7) * Q.exposure
      if (trails && pass === 2) {
        // A burning clump: a faint smoky fire trail, then a soft halo and a hot head.
        ctx.strokeStyle = css(mix(col, m.dustColor, cold ? 0 : .35), a * .28); ctx.lineWidth = .7 * wScale; ctx.stroke()
        ctx.beginPath()
        for (let j = 0; j < heads.length; j += 3) { ctx.moveTo(heads[j], heads[j + 1]); ctx.lineTo(heads[j] + .01, heads[j + 1]) }
        const r = heads.length ? heads[2] : 1
        ctx.strokeStyle = css(mix(col, m.tint, .3), a * .25); ctx.lineWidth = 3.2 * wScale; ctx.stroke()
        ctx.strokeStyle = css(mix(col, WHITE, cold ? 0 : .2), a); ctx.lineWidth = Math.max(1.2, r * .9); ctx.stroke()
        heads.length = 0
      } else {
        ctx.fillStyle = css(col, a)
        ctx.fill()
      }
    }
  }
  ctx.globalCompositeOperation = 'source-over'
}

/** Layer 7: the brief contact flash, sized to the contact and capped in area (never in reduced mode). No lens glint:
 * a line along the seam reads as a camera artefact, not as the event. */
export function paintFlash(ctx: CanvasRenderingContext2D, p: ImpactPlan, L: Placement, Q: Quality, reduced: boolean) {
  if (reduced) return
  const t = p.age, life = p.flashLife
  if (t > life * 5) return
  const m = (p.mats[0].flash + p.mats[1].flash) / 2
  const alpha = attack(t / .035) * Math.exp(-t / life) * p.glare * Q.flash * clamp(m, 0, 1.3) * (.55 + .45 * p.severity)
  if (alpha < .01) return
  const r = Math.min(L.P * (.8 + 1.4 * p.severity) * (1 + t * 3), L.flashCap)
  ctx.globalCompositeOperation = 'screen'
  const tint = mix(p.mats[0].tint, p.mats[1].tint, .5)
  glow(ctx, Q, L.ox, L.oy, r, r, 0, WHITE, tint, Math.min(.7, alpha), .12)
  ctx.globalCompositeOperation = 'source-over'
}

/** Area-weighted flash load of an impact this frame (screen fraction times alpha), for the overlay's governor. */
export function flashLoad(p: ImpactPlan, L: Placement, area: number): number {
  const t = p.age
  if (t > p.flashLife * 5) return 0
  const r = Math.min(L.P * (.8 + 1.4 * p.severity) * (1 + t * 3), L.flashCap)
  return attack(t / .035) * Math.exp(-t / p.flashLife) * p.glare * Math.PI * r * r * .35 / Math.max(area, 1)
}
