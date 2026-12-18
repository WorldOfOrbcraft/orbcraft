// Painters of one fragment in its unit frame (the caller has translated to the centre and scaled so 1 = the
// collision radius in pixels). `paintBody` lays down everything that turns with the rock and does not depend on the
// light: interior rock, jagged strata, the parent's surface skin with its craters, mineral mottling, grain and chisel
// lines, an atmosphere limb along the skin. `paintHeat` lays down the emissive part in one colour: glowing fracture
// rims, the residual heat of cut faces and branching lava veins. Both are deterministic in the shape and the seed.
import {mulberry32} from '../../core/random'
import {css, mix, parseColor, scale, type RGB} from '../impactArt/palette'
import {materialKind, materialStyle, type MaterialKind} from '../impactArt/material'
import type {RockShape} from './shape'

export interface RockLook {
  readonly kind: MaterialKind
  /** Parent surface colours. */
  readonly surface: RGB
  readonly accent: RGB
  readonly shade: RGB
  /** Broken interior rock and its two strata tones. */
  readonly interior: RGB
  readonly strataLight: RGB
  readonly strataDark: RGB
  /** Atmosphere limb colour and strength (0 none). */
  readonly haze: RGB
  readonly atmosphere: number
  /** Specular weight of the facets (metal and ice glint). */
  readonly gloss: number
  /** Residual glow floor and heat multiplier. */
  readonly glowFloor: number
  readonly heatGain: number
  /** Soft gas or plasma body instead of a hard broken solid. */
  readonly soft: boolean
}

export interface RockColours {
  material?: string
  color: string
  accent?: string
  shadow?: string
  atmosphere?: number
}

/** Resolves the authored look of a fragment from its parent's colours and free-form material. */
export function rockLook(c: RockColours): RockLook {
  const kind = materialKind(c.material)
  const style = materialStyle(c.material, c.color)
  const surface = style.body
  const accent = parseColor(c.accent, mix(surface, [255, 255, 255], .3))
  const shade = parseColor(c.shadow, scale(surface, .45))
  let interior = mix(style.solid, [96, 88, 80], .35)
  let gloss = .1, glowFloor = 0, heatGain = 1
  if (kind === 'ice') { interior = mix(surface, [168, 202, 226], .55); gloss = .55; heatGain = .55 }
  else if (kind === 'metal') { interior = mix(style.solid, [86, 88, 96], .5); gloss = .7 }
  else if (kind === 'lava') { interior = [44, 30, 28]; glowFloor = .32; heatGain = 1.15 }
  else if (kind === 'ocean') interior = mix(style.solid, [74, 70, 68], .4)
  else if (kind === 'star') { interior = mix(surface, [255, 200, 120], .4); glowFloor = .8 }
  else if (kind === 'gas') interior = mix(surface, shade, .35)
  const gas = kind === 'gas' || kind === 'star'
  const atmosphere = Math.max(0, Math.min(1, c.atmosphere ?? (kind === 'ocean' ? .55 : kind === 'gas' ? .8 : kind === 'ice' ? .15 : 0)))
  return {kind, surface, accent, shade, interior, gloss, glowFloor, heatGain, soft: gas, atmosphere,
    strataLight: mix(scale(interior, 1.32), surface, .14), strataDark: scale(interior, .66),
    haze: kind === 'ocean' ? mix(accent, [150, 200, 255], .5) : mix(accent, surface, .4)}
}

export const trace = (ctx: CanvasRenderingContext2D, pts: ArrayLike<number>) => {
  ctx.beginPath()
  for (let i = 0; i < pts.length; i += 2) {
    if (i) ctx.lineTo(pts[i], pts[i + 1]); else ctx.moveTo(pts[i], pts[i + 1])
  }
  ctx.closePath()
}

/** Points of the skin arc as one open polyline, or null when the fragment keeps no surface. */
function skinArc(shape: RockShape): number[] | null {
  const n = shape.skin.length, s = shape.skin
  let from = -1
  for (let v = 0; v < n; v++) if (s[v] && !s[(v - 1 + n) % n]) { from = v; break }
  if (from < 0) return null
  const pts: number[] = []
  for (let k = 0, v = from; k < n && s[v]; k++, v = (v + 1) % n) pts.push(shape.outline[v * 2], shape.outline[v * 2 + 1])
  return pts.length >= 4 ? pts : null
}

function polyline(ctx: CanvasRenderingContext2D, pts: ArrayLike<number>, k = 1) {
  ctx.beginPath()
  for (let i = 0; i < pts.length; i += 2) {
    if (i) ctx.lineTo(pts[i] * k, pts[i + 1] * k); else ctx.moveTo(pts[i] * k, pts[i + 1] * k)
  }
}

/** Light-independent body of the fragment; `px` is one device pixel in unit-frame length. */
export function paintBody(ctx: CanvasRenderingContext2D, shape: RockShape, look: RockLook, seed: number, px: number) {
  const rng = mulberry32(seed ^ 0x3c6ef372)
  const L = shape.level
  ctx.save()
  if (look.soft) { paintSoft(ctx, shape, look, rng, px); ctx.restore(); return }
  trace(ctx, shape.outline)
  ctx.fillStyle = css(look.interior, 1); ctx.fill()
  ctx.save(); ctx.clip()
  // Mineral tone of each facet.
  for (const f of shape.facets) {
    trace(ctx, f.points)
    ctx.fillStyle = f.tone > 0 ? css(look.strataLight, .16 * f.tone) : css(look.strataDark, -.22 * f.tone); ctx.fill()
  }
  if (L >= 1) {
    // Jagged strata: bedding planes across the fragment at one tilt, alternating light and dark.
    const tilt = rng() * Math.PI, cx = Math.cos(tilt), sy = Math.sin(tilt)
    const strataAlpha = look.kind === 'ice' ? .3 : look.kind === 'lava' ? .34 : look.kind === 'metal' ? .2 : .62
    const steps = 6 + 3 * L
    for (let t = -1.15, band = 0; t < 1.15; band++) {
      const w = .045 + rng() * (look.kind === 'lava' ? .2 : .13)
      ctx.beginPath()
      for (let s = 0; s <= steps; s++) {
        const u = -1.2 + 2.4 * s / steps, z = (rng() - .5) * .035 * (s % 2 ? 1 : -.6)
        ctx.lineTo(cx * u - sy * (t + z), sy * u + cx * (t + z))
      }
      for (let s = steps; s >= 0; s--) {
        const u = -1.2 + 2.4 * s / steps, z = w + (rng() - .5) * .03
        ctx.lineTo(cx * u - sy * (t + z), sy * u + cx * (t + z))
      }
      ctx.closePath()
      ctx.fillStyle = band % 2 ? css(look.strataDark, strataAlpha * (.6 + .4 * rng())) : css(look.strataLight, strataAlpha * (.4 + .4 * rng()))
      ctx.fill()
      t += w + rng() * .07
    }
  }
  if (L >= 1) {
    // Mottling of minerals and staining.
    const blobs = 6 + 8 * L
    for (let i = 0; i < blobs; i++) {
      const a = rng() * 2 * Math.PI, d = Math.sqrt(rng()) * .95, s = .04 + rng() * .16
      ctx.beginPath(); ctx.ellipse(Math.cos(a) * d, Math.sin(a) * d, s, s * (.4 + .5 * rng()), rng() * Math.PI, 0, 2 * Math.PI)
      ctx.fillStyle = rng() < .5 ? css(look.strataDark, .22) : css(mix(look.strataLight, look.shade, .3), .16); ctx.fill()
    }
  }
  if (look.kind === 'ice') {
    // Subsurface scatter: a cold inner glow and frost.
    const g = ctx.createRadialGradient(.1, .05, .05, 0, 0, .95)
    g.addColorStop(0, css(mix(look.accent, [220, 245, 255], .6), .5)); g.addColorStop(1, css(look.interior, 0))
    ctx.fillStyle = g; ctx.fillRect(-1, -1, 2, 2)
  }
  if (look.kind === 'metal' && L >= 2) {
    // Widmanstätten lamellae: two crossing families of thin lines.
    ctx.lineWidth = Math.max(px, .008)
    for (let fam = 0; fam < 2; fam++) {
      const a = rng() * Math.PI, c = Math.cos(a), s = Math.sin(a)
      ctx.strokeStyle = css(fam ? [210, 212, 220] : [30, 30, 36], .22)
      ctx.beginPath()
      for (let t = -1; t < 1; t += .05 + rng() * .06) { ctx.moveTo(c * -1.2 - s * t, s * -1.2 + c * t); ctx.lineTo(c * 1.2 - s * t, s * 1.2 + c * t) }
      ctx.stroke()
    }
  }
  const skin = skinArc(shape)
  if (skin) paintSkin(ctx, skin, look, rng, L, px)
  if (L >= 2) paintCraters(ctx, look, rng, skin, L, px)
  if (L >= 2) {
    // Grain: a few hundred one-pixel flecks, light and dark.
    const n = Math.min(520, Math.round(1 / (px * px) * .12))
    for (let i = 0; i < n; i++) {
      const x = rng() * 2 - 1, y = rng() * 2 - 1, s = px * (1 + rng() * 1.4)
      ctx.fillStyle = rng() < .55 ? 'rgba(0,0,0,.28)' : look.kind === 'metal' ? 'rgba(255,250,235,.5)' : 'rgba(255,248,232,.2)'
      ctx.fillRect(x, y, s, s)
    }
  }
  // Chisel lines where facets meet: a dark crease with a faint lit lip.
  ctx.lineJoin = 'round'
  for (const f of shape.facets) {
    trace(ctx, f.points)
    ctx.lineWidth = Math.max(px * .8, .01); ctx.strokeStyle = 'rgba(6,6,10,.2)'; ctx.stroke()
  }
  if (L >= 1) {
    // Hairline fractures wandering in from the rim.
    const n = 2 + L
    ctx.lineWidth = Math.max(px * .8, .01); ctx.strokeStyle = 'rgba(8,6,6,.42)'
    for (let i = 0; i < n; i++) {
      const v = Math.floor(rng() * (shape.outline.length / 2))
      let x = shape.outline[v * 2], y = shape.outline[v * 2 + 1]
      ctx.beginPath(); ctx.moveTo(x, y)
      for (let s = 0; s < 4 + L; s++) {
        const a = Math.atan2(-y, -x) + (rng() - .5) * 1.6, step = .07 + rng() * .1
        x += Math.cos(a) * step; y += Math.sin(a) * step; ctx.lineTo(x, y)
      }
      ctx.stroke()
    }
  }
  ctx.restore()
  // Silhouette: a thin dark edge so the fragment reads against bright ejecta.
  trace(ctx, shape.outline)
  ctx.lineWidth = Math.max(px * 1.1, .018); ctx.strokeStyle = 'rgba(4,5,9,.55)'; ctx.stroke()
  if (skin && look.atmosphere > 0 && L >= 1) {
    // Atmosphere limb hugging the surface arc, layered outwards.
    ctx.lineCap = 'round'; ctx.lineJoin = 'round'
    for (let i = 0; i < 3; i++) {
      polyline(ctx, skin, 1 + .012 * i)
      ctx.lineWidth = Math.max(px, .025 + .035 * i); ctx.strokeStyle = css(look.haze, look.atmosphere * (.3 - .085 * i)); ctx.stroke()
    }
  }
  ctx.restore()
}

function paintSkin(ctx: CanvasRenderingContext2D, skin: number[], look: RockLook, rng: () => number, L: number, px: number) {
  const depth = .17 + .12 * rng()
  ctx.lineCap = 'round'; ctx.lineJoin = 'round'
  // The surface band: the parent's colour following the arc, its crust thickness `depth`.
  polyline(ctx, skin); ctx.lineWidth = depth * 2; ctx.strokeStyle = css(look.surface, 1); ctx.stroke()
  polyline(ctx, skin); ctx.lineWidth = depth * .7; ctx.strokeStyle = css(mix(look.surface, look.accent, .45), .55); ctx.stroke()
  if (L >= 1) {
    // Surface pattern: patches of accent and shadow along the arc (seas, ice, dunes, cloud).
    const n = 4 + 4 * L
    for (let i = 0; i < n; i++) {
      const k = Math.floor(rng() * (skin.length / 2)) * 2, x = skin[k] * (1 - rng() * depth * .9), y = skin[k + 1] * (1 - rng() * depth * .9)
      const s = depth * (.3 + .7 * rng())
      ctx.beginPath(); ctx.ellipse(x, y, s, s * .5, Math.atan2(y, x) + Math.PI / 2, 0, 2 * Math.PI)
      ctx.fillStyle = rng() < .5 ? css(look.accent, .4) : css(look.shade, .45); ctx.fill()
    }
  }
  // Crust base: a jagged dark seam where the surface layer meets broken rock, and a thin regolith line below it.
  const k = 1 - depth
  ctx.beginPath()
  for (let i = 0; i < skin.length; i += 2) {
    const j = (rng() - .5) * .05, x = skin[i] * (k + j), y = skin[i + 1] * (k + j)
    if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y)
  }
  ctx.lineWidth = Math.max(px * 1.2, .022); ctx.strokeStyle = css(scale(look.shade, .5), .75); ctx.stroke()
  polyline(ctx, skin, k - .035); ctx.lineWidth = Math.max(px, .012); ctx.strokeStyle = css(look.strataLight, .35); ctx.stroke()
}

function paintCraters(ctx: CanvasRenderingContext2D, look: RockLook, rng: () => number, skin: number[] | null, L: number, px: number) {
  const n = L + 1 + Math.floor(rng() * 3)
  for (let i = 0; i < n; i++) {
    let x: number, y: number
    if (skin && i < n - 1) {
      const k = Math.floor(rng() * (skin.length / 2)) * 2, d = 1 - (.05 + rng() * .12)
      x = skin[k] * d; y = skin[k + 1] * d
    } else {
      const a = rng() * 2 * Math.PI, d = rng() * .6
      x = Math.cos(a) * d; y = Math.sin(a) * d
    }
    const s = Math.max(px * 2.5, .03 + rng() * .08), squash = .55 + .4 * rng(), tilt = Math.atan2(y, x)
    const floor = ctx.createRadialGradient(x - s * .25, y - s * .25, 0, x, y, s)
    floor.addColorStop(0, css(scale(look.shade, .45), .5)); floor.addColorStop(.75, css(scale(look.shade, .6), .38)); floor.addColorStop(1, css(look.shade, 0))
    ctx.beginPath(); ctx.ellipse(x, y, s, s * squash, tilt, 0, 2 * Math.PI)
    ctx.fillStyle = floor; ctx.fill()
    ctx.beginPath(); ctx.ellipse(x, y, s * 1.08, s * squash * 1.08, tilt, Math.PI * .1, Math.PI * 1.1)
    ctx.lineWidth = Math.max(px, s * .14); ctx.strokeStyle = css(mix(look.accent, [255, 250, 240], .3), .16); ctx.stroke()
    // Ray streaks around young pits.
    if (L >= 3 && rng() < .5) {
      ctx.lineWidth = Math.max(px * .7, .006); ctx.strokeStyle = css(look.accent, .2); ctx.beginPath()
      for (let r = 0; r < 5; r++) {
        const a = rng() * 2 * Math.PI
        ctx.moveTo(x + Math.cos(a) * s * 1.2, y + Math.sin(a) * s * 1.2); ctx.lineTo(x + Math.cos(a) * s * 2.6, y + Math.sin(a) * s * 2.6)
      }
      ctx.stroke()
    }
  }
}

function paintSoft(ctx: CanvasRenderingContext2D, shape: RockShape, look: RockLook, rng: () => number, px: number) {
  // A torn clump of atmosphere: overlapping banded puffs within the collision disc, a denser core.
  const star = look.kind === 'star'
  const puffs = 5 + 3 * shape.level
  const out = shape.outline
  for (let i = 0; i < puffs; i++) {
    const v = Math.floor(rng() * (out.length / 2)), t = .2 + .45 * rng()
    const x = out[v * 2] * t, y = out[v * 2 + 1] * t, s = .32 + .3 * rng()
    const g = ctx.createRadialGradient(x, y, 0, x, y, s)
    const c = i % 3 === 0 ? look.accent : i % 3 === 1 ? look.surface : look.shade
    g.addColorStop(0, css(c, star ? .9 : .75)); g.addColorStop(.6, css(c, star ? .45 : .4)); g.addColorStop(1, css(c, 0))
    ctx.fillStyle = g; ctx.fillRect(x - s, y - s, s * 2, s * 2)
  }
  if (shape.level >= 1) {
    // Zonal bands torn into the clump.
    ctx.save(); trace(ctx, out); ctx.clip()
    const tilt = rng() * .6 - .3
    ctx.rotate(tilt)
    for (let y = -.9; y < .9; y += .09 + rng() * .12) {
      ctx.beginPath()
      for (let x = -1; x <= 1; x += .1) ctx.lineTo(x, y + Math.sin(x * 5 + y * 9) * .03)
      ctx.lineWidth = .025 + rng() * .05; ctx.strokeStyle = css(rng() < .5 ? look.shade : look.accent, .25); ctx.stroke()
    }
    ctx.restore()
  }
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, .55)
  g.addColorStop(0, css(star ? [255, 244, 214] : look.interior, star ? .95 : .7)); g.addColorStop(1, css(look.interior, 0))
  ctx.fillStyle = g; ctx.fillRect(-.6, -.6, 1.2, 1.2)
  if (star && shape.level >= 2) {
    // Granulation cells.
    const n = Math.min(160, Math.round(.05 / (px * px)))
    for (let i = 0; i < n; i++) {
      const a = rng() * 2 * Math.PI, d = Math.sqrt(rng()) * .75
      ctx.beginPath(); ctx.arc(Math.cos(a) * d, Math.sin(a) * d, .03 + rng() * .04, 0, 2 * Math.PI)
      ctx.fillStyle = css([255, 236, 190], .25); ctx.fill()
    }
  }
}

/** Emissive layer in colour `c`: fracture rims, cut-face heat and lava veins. Draw with additive blending. */
export function paintHeat(ctx: CanvasRenderingContext2D, shape: RockShape, look: RockLook, seed: number, c: RGB, core: RGB, px: number) {
  const rng = mulberry32(seed ^ 0x1b873593)
  const out = shape.outline, n = out.length / 2
  ctx.save()
  ctx.lineCap = 'round'; ctx.lineJoin = 'round'
  if (look.soft) {
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1.15)
    g.addColorStop(0, css(core, .42)); g.addColorStop(.5, css(c, .2)); g.addColorStop(1, css(c, 0))
    ctx.fillStyle = g; ctx.fillRect(-1.2, -1.2, 2.4, 2.4)
    ctx.restore(); return
  }
  // Halo just outside the hot rims (light bleeding off the cut faces).
  ctx.beginPath()
  let open = false
  for (let v = 0; v <= n; v++) {
    const i = v % n, hot = !shape.skin[i] || !shape.skin[(i + 1) % n]
    if (hot) { if (open) ctx.lineTo(out[i * 2] * 1.02, out[i * 2 + 1] * 1.02); else ctx.moveTo(out[i * 2] * 1.02, out[i * 2 + 1] * 1.02); open = true }
    else open = false
  }
  ctx.lineWidth = .09; ctx.strokeStyle = css(c, .12); ctx.stroke()
  ctx.lineWidth = .04; ctx.strokeStyle = css(c, .22); ctx.stroke()
  trace(ctx, out); ctx.clip()
  // Residual heat of fresh fracture faces, strongest at their outer edge.
  for (const f of shape.facets) {
    if (!f.fracture) continue
    trace(ctx, f.points); ctx.fillStyle = css(c, .13 + .07 * f.tone); ctx.fill()
  }
  // Rim glow along every fracture segment, inside the silhouette.
  ctx.beginPath(); open = false
  for (let v = 0; v <= n; v++) {
    const i = v % n, hot = !shape.skin[i] || !shape.skin[(i + 1) % n]
    if (hot) { if (open) ctx.lineTo(out[i * 2], out[i * 2 + 1]); else ctx.moveTo(out[i * 2], out[i * 2 + 1]); open = true }
    else open = false
  }
  ctx.lineWidth = .14; ctx.strokeStyle = css(c, .28); ctx.stroke()
  ctx.lineWidth = Math.max(px * 1.4, .04); ctx.strokeStyle = css(c, .8); ctx.stroke()
  ctx.lineWidth = Math.max(px, .02); ctx.strokeStyle = css(core, .8); ctx.stroke()
  // Creases between facets carry the heat inwards.
  for (const f of shape.facets) {
    if (!f.fracture) continue
    trace(ctx, f.points); ctx.lineWidth = Math.max(px * .8, .01); ctx.strokeStyle = css(c, .16); ctx.stroke()
  }
  // Lava veins: branching walks from fracture vertices towards the interior, tapering.
  const veins = shape.level === 0 ? 1 : 1 + shape.level + (look.kind === 'lava' ? 2 : 0)
  // Each vein keeps a slowly drifting heading along the hot rim band and turns back before reaching the core.
  const walk = (x: number, y: number, heading: number, w: number, depth: number) => {
    const steps = 4 + Math.floor(rng() * (2 + shape.level))
    const line = [x, y]
    for (let s = 0; s < steps; s++) {
      if (Math.hypot(x, y) < .42) heading += (Math.atan2(y, x) - heading) * .5
      heading += (rng() - .5) * .7
      const len = .045 + rng() * .06
      x += Math.cos(heading) * len; y += Math.sin(heading) * len
      line.push(x, y)
      if (depth < 1 && rng() < .22) walk(x, y, heading + (rng() < .5 ? .9 : -.9), w * .6, depth + 1)
    }
    for (const [k, a, col] of [[2.6, .14, c], [1, .9, c], [.4, .85, core]] as const) {
      polyline(ctx, line); ctx.lineWidth = w * k; ctx.strokeStyle = css(col, a); ctx.stroke()
    }
  }
  for (let i = 0; i < veins; i++) {
    let v = Math.floor(rng() * n)
    for (let k = 0; k < n && shape.skin[v]; k++) v = (v + 1) % n
    const x = out[v * 2] * .96, y = out[v * 2 + 1] * .96
    walk(x, y, Math.atan2(-y, -x) + (rng() < .5 ? 1 : -1) * (.6 + rng() * .5), Math.max(px * 1.2, .02 + rng() * .018), 0)
  }
  ctx.restore()
}
