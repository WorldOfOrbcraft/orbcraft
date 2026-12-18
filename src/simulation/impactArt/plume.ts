// Volumetric ejecta plumes: each strong ejecta finger leaves a column of vapour, dust or plasma that billows out,
// bends as it travels and rolls over itself. A column is a chain of soft puffs that grow with distance and time;
// a dark, unlit pass (dust and rock vapour only) sits on the far side of each puff and a lit pass on the side facing
// the contact, so the column reads as a lit volume instead of a flat glow. Material sets the look: rock and lava
// throw brown-black smoke lit orange from below, metal grey smoke with blue-white light, ice and ocean white steam,
// gas banded body-coloured cloud, a star yellow plasma. Colours here are authored, not radiative transfer.
//
// Cost: a column builds at most three gradients at unit radius and reuses them for every puff through the transform,
// so a puff costs one fill. Puffs count against `Quality.puffsLeft`, their pixel area against the plume and dust areas.
import {attack, angleOf, pointAt, type Placement, type Quality} from './frame'
import {PLUME, type ImpactPlan} from './plan'
import {softSpot, drawSpot, type Spot} from './softSpot'
import {clamp, heatColor, mix, scale, type RGB} from './palette'
import type {MaterialStyle} from './material'
import {depthOf, seenAt} from './depth'

interface Look {
  /** Unlit smoke colour and weight; null for clean steam and plasma, which cast no dark body. */
  dark: RGB | null; darkA: number
  /** Cool vapour colour and weight. */
  vapor: RGB; vaporA: number
  /** Colour the hot base glows toward, mixed with incandescence. */
  hot: RGB
  /** Column width multiplier. */
  width: number
}

const looks = new WeakMap<MaterialStyle, Look>()

/** The authored plume look of one material, cached per style object. */
export function plumeLook(m: MaterialStyle): Look {
  let look = looks.get(m)
  if (look) return look
  const b = m.body
  switch (m.kind) {
    case 'ice': look = {dark: [74, 88, 104], darkA: .32, vapor: mix(m.vaporColor, [224, 238, 255], .45), vaporA: .46, hot: [206, 232, 255], width: 1.25}; break
    case 'ocean': look = {dark: [118, 128, 138], darkA: .28, vapor: [226, 234, 244], vaporA: .48, hot: [255, 238, 214], width: 1.3}; break
    case 'gas': look = {dark: scale(b, .42), darkA: .34, vapor: mix(b, [255, 240, 222], .3), vaporA: .5, hot: mix(b, [255, 222, 186], .5), width: 1.2}; break
    case 'star': look = {dark: null, darkA: 0, vapor: mix(m.vaporColor, [255, 214, 150], .4), vaporA: .5, hot: [255, 238, 190], width: 1.05}; break
    case 'lava': look = {dark: [44, 28, 24], darkA: .72, vapor: [214, 120, 66], vaporA: .34, hot: [255, 112, 40], width: 1}; break
    case 'metal': look = {dark: scale(mix(b, [64, 66, 74], .6), .8), darkA: .6, vapor: [182, 192, 214], vaporA: .3, hot: [232, 240, 255], width: .82}; break
    default: look = {dark: scale(mix(m.dustColor, [72, 60, 52], .4), .9), darkA: .78, vapor: mix(b, [204, 170, 136], .6), vaporA: .36, hot: [255, 150, 72], width: 1}
  }
  looks.set(m, look)
  return look
}

export function unitGradient(ctx: CanvasRenderingContext2D, Q: Quality, inner: RGB, outer: RGB, a0: number, a1: number) {
  Q.glowsLeft--; Q.drawn++
  return softSpot(ctx,[[0,inner,a0],[.42,mix(inner,outer,.5),a1],[.75,outer,a1*.3],[1,outer,0]])
}

export function puff(ctx: CanvasRenderingContext2D, Q: Quality, g: Spot, x: number, y: number, r: number, aspect: number,
  angle: number, alpha: number, dust: boolean, base?: DOMMatrix): boolean {
  if (alpha < .006 || r < .8 || Q.puffsLeft <= 0) return false
  const area = 4 * r * r * aspect
  if (dust ? Q.dustLeft < area : Q.plumeLeft < area) return false
  if (dust) Q.dustLeft -= area; else Q.plumeLeft -= area
  Q.puffsLeft--; Q.drawn++
  // With the caller's base matrix a puff resets the transform instead of a full save and restore.
  const opacity = ctx.globalAlpha
  if (base) ctx.setTransform(base); else ctx.save()
  ctx.translate(x, y); ctx.rotate(angle); ctx.scale(r, r * aspect)
  ctx.globalAlpha = clamp(alpha, 0, 1)
  drawSpot(ctx,g)
  // setTransform restores only the matrix. Leaking the last puff's
  // opacity into the hot contact face all but erased it in close views.
  if (base) {ctx.setTransform(base); ctx.globalAlpha = opacity} else ctx.restore()
  return true
}

const A: number[] = [0, 0]

/** Layer 1b: billowing, bending columns of ejected vapour and dust along the strongest fingers. */
export function paintPlumes(ctx: CanvasRenderingContext2D, p: ImpactPlan, L: Placement, Q: Quality, reduced: boolean) {
  const F = p.plumes, n = F.length / PLUME
  if (!n) return
  const steps = reduced ? 4 : 7
  const base = ctx.getTransform()
  const maxR = L.short * .24
  for (let i = 0; i < n; i++) {
    const o = i * PLUME
    if ((i + .5) / n > Q.glows || Q.glowsLeft < 3 || Q.puffsLeft <= 0) continue
    const t = p.age - F[o + 4], life = F[o + 5]
    if (t <= 0 || t >= life) continue
    const m = p.mats[F[o + 6] | 0], look = plumeLook(m)
    const u = t / life
    const env = attack(t / .1) * (1 - u) ** 1.35 * (reduced ? .6 : 1)
    if (env < .01) continue
    // Fast at first, then a slow drift: most of the column is out within a second.
    const grow = 1 - Math.exp(-t * 2.4)
    const len = F[o + 1] * (.16 + .84 * grow + .05 * t)
    const bend = F[o + 3] * (1 - Math.exp(-t / .8))
    const width = F[o + 2] * look.width
    // Incandescence of the base: white-hot at first, cooling within a few tenths of a second (longer for lava).
    const heat = clamp(1.05 * Math.exp(-t / (.22 + .18 * m.hold)) + m.heat, 0, 1.2)
    const hotCol = mix(heatColor(heat), look.hot, .35 + .3 * (1 - heat / 1.2))
    const lit = Q.exposure * env
    const gDark = look.dark ? unitGradient(ctx, Q, look.dark, scale(look.dark, .8), .95, .6) : null
    const gVapor = unitGradient(ctx, Q, mix(look.vapor, [255, 255, 255], .12), look.vapor, .75, .42)
    const gHot = heat > .2 ? unitGradient(ctx, Q, mix(hotCol, [255, 250, 240], heat > .9 ? .15 : 0), hotCol, .9, .45) : null
    for (let j = 0; j < steps; j++) {
      const f = (j + .75) / steps
      const a = F[o] + bend * f * f
      pointAt(L, a, len * f, 0, A)
      const dir = angleOf(L, a)
      // Rolling: puffs sway across the column and turn over, more at the head than at the base.
      const roll = F[o + 7] + j * 2.1 + (reduced ? 0 : t * F[o + 8])
      // Lumps of uneven size along the column, fixed per seed so they do not flicker.
      const lump = .72 + .56 * (.5 + .5 * Math.sin(F[o + 7] * 3 + j * 1.7))
      const r = clamp(width * (.3 + .95 * f) * (.4 + .8 * grow + .12 * t) * lump * L.P, 1, maxR)
      const sway = Math.sin(roll) * .32 * r
      const nx = -Math.sin(dir), ny = Math.cos(dir), cx = A[0] + nx * sway, cy = A[1] + ny * sway
      // Light comes from the contact: the far side of each puff is in shadow, the near side lit.
      const toX = L.ox - cx, toY = L.oy - cy, dl = Math.hypot(toX, toY) || 1
      const lx = toX / dl, ly = toY / dl
      const aspect = .72 + .16 * Math.cos(roll)
      const spin = dir + .35 * Math.sin(roll * .7)
      // A soft volume: a sphere in front fades a puff by the share of it that it covers, so a column rising past a limb
      // thins out there instead of being cut, and the column's other puffs are untouched.
      const seen = L.depth ? seenAt(L.depth, cx, cy, depthOf(L.depth, a, len * f, cx, cy), r) : 1
      if (seen < .004) continue
      const thinning = (1 - .45 * f * f) * seen
      if (gDark) {
        ctx.globalCompositeOperation = 'source-over'
        puff(ctx, Q, gDark, cx - lx * r * .16, cy - ly * r * .16, r, aspect, spin, env * look.darkA * thinning * (.5 + .5 * grow), true, base)
      }
      ctx.globalCompositeOperation = 'screen'
      puff(ctx, Q, gVapor, cx + lx * r * .1, cy + ly * r * .1, r * .9, aspect, spin, lit * look.vaporA * thinning, false, base)
      if (gHot && f < .6) {
        // The hot base glows from inside the column and fades toward the head as the vapour expands and cools.
        const w = clamp(heat * (1.1 - f) - .1, 0, 1)
        puff(ctx, Q, gHot, cx + lx * r * .2, cy + ly * r * .2, r * (.5 + .2 * f), aspect, spin, lit * w * .45 * seen, false, base)
      }
    }
  }
  ctx.globalCompositeOperation = 'source-over'
}
