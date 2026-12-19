// Free impact fragments drawn as tumbling broken rock in Canvas 2D. A seeded fracture silhouette lies inside the
// collision radius; part of the parent's surface (its colours and craters) caps broken interior rock.
//
// Hard materials (rock, ocean crust, lava, metal, ice) are baked per pixel by impactRock/pixels: a height field of
// fracture planes, roughness, bedding ledges, craters and cracks gives normals, cavity occlusion and soft self-shadow;
// albedo carries strata, mottling, grains and the weathered skin. Each size step bakes one light-independent field and
// then lit sprites for eight light bearings around the rock (at the light's elevation, in 15° steps); a frame blends
// the two bearings around the current one exactly, so light follows the tumble without re-baking. Heat is a
// temperature field (cracks, crust seam, concavities) baked into a cool and a hot emissive sprite and cross-faded; it
// stays inside the silhouette. Gas and plasma fragments, and painters without pixel access, use the vector painter
// in impactRock/bake.
//
// Cost: bakes run as incremental jobs under a per-frame work budget, so a large size step spreads over several frames
// while a nearby cached size stands in. The budget bounds reported units and measured time, and serves competing
// jobs in turn (impactRock/budget, docs/impact-budget.md). The sprite cache is an LRU bounded by entries and pixels;
// fields are kept in a second small LRU only while their sprites are being baked. Below ~2 px a fragment is a single
// fleck, below ~5 px a flat lit chip with no cache entry. Everything is deterministic in (seed, id). Importing this
// module touches no DOM.
import {spriteCanvas, type Surface} from './impactArt/spriteCanvas'
import {css, heatColor, mix, scale, type RGB} from './impactArt/palette'
import {paintBody, paintHeat, rockLook, trace, type RockColours, type RockLook} from './impactRock/bake'
import {litJob, litPixels, rockField, rockFieldJob, SPRITE_PAD, type RockField} from './impactRock/pixels'
import {rockLevel, rockShape, type RockShape} from './impactRock/shape'
import {createBakeBudget, heatJob} from './impactRock/budget'
import {createStillSpriteBudget} from './impactRock/still'

export {rockLevel, rockShape, RIM_MAX, RIM_MIN, type RockFacet, type RockShape} from './impactRock/shape'
export {rockLook, type RockColours, type RockLook} from './impactRock/bake'
export {rockField, litPixels, heatPixels, SPRITE_PAD, type RockField} from './impactRock/pixels'

/** One fragment's identity and authored colours. */
export interface ImpactRockBody extends RockColours {
  /** Fragment identity: different ids of one parent break differently. */
  id: number
  /** Parent seed. */
  seed: number
}

export interface ImpactRockPose {
  /** Rotation of the fragment in radians (screen, clockwise positive since y points down). */
  angle?: number
  /** Heat in 0..1: 0 cold, 1 freshly broken white-hot faces. */
  heat?: number
  /** Light direction toward the light in screen space (x right, y down, z toward the viewer); normalised here. */
  light?: {x: number, y: number, z: number}
}

export {impactRockKernelLoaded, impactRockKernelStats, loadImpactRockKernel, releaseImpactRockKernel} from './impactRock/kernel'

export interface ImpactRockOptions {
  /** Backend used by this painter's field bakes. Without WebAssembly it keeps the reference path. */
  backend?: import('../native/compute').KernelBackend
  /** Most baked sprites kept (default 2048; the pixel bound usually governs). */
  maxEntries?: number
  /** Most sprite pixels kept (default 6 Mpx, about 24 MB). */
  maxPixels?: number
  /** New field (or vector body) bakes started per frame window (default 3). Lit and heat sprites from a finished
   * field have their own allowance of 24. */
  bakesPerFrame?: number
  /** Bake work per frame window in pixel units (default 2e5, about 4 ms on a desktop core). A job that does not
   * finish continues in the next window while a nearby size stands in. */
  bakeBudget?: number
  /** Measured bake time per frame window in ms on the `now` clock (default bakeBudget / 5e4: 4 ms by default,
   * unbounded when bakeBudget is Infinity). Units underprice costly stretches; this bound keeps the frame near its
   * share. The first step of a window always runs, and refused jobs are served first next window
   * (docs/impact-budget.md). Pass Infinity to bound by units alone. */
  bakeTime?: number
  /** Device radius below which a fragment shows the nearest of the eight lit bearings instead of blending two
   * (default LIT_LIMIT). */
  litLimit?: number
  /** Largest sprite radius in device pixels; bigger fragments scale it up (default 220). */
  maxSpriteRadius?: number
  /** Most light-independent field pixels kept for pending lit bakes (default 1.6 Mpx, about 30 MB transient). */
  maxFieldPixels?: number
  /** Maximum first-frame relief previews (default 8). Set to 0 for a strict work-only budget. */
  previewLimit?: number
  /** Canvas factory for sprites; defaults to OffscreenCanvas, then document canvas. Return null to draw directly. */
  createCanvas?: (width: number, height: number) => HTMLCanvasElement | OffscreenCanvas | null
  /** Monotonic clock in ms for the bake budget window (default performance.now). */
  now?: () => number
}

export interface ImpactRockStats {
  entries: number
  pixels: number
  /** Sprites created (lit bearings, heat layers, vector bodies). */
  bakes: number
  /** Light-independent fields completed. */
  fields: number
  hits: number
  /** Draws served by another size step (or a neighbouring bearing) while a bake was pending. */
  standIns: number
  /** Small first-frame relief sprites, counted separately from the finished lighting layers. */
  previews: number
  /** Draws shown as a shaded flat chip because nothing baked could stand in yet. */
  deferred: number
  direct: number
  flecks: number
  chips: number
}

export interface ImpactRockPainter {
  /** Draws a fragment centred at (x, y) with collision radius `r` in the context's current units. */
  draw(ctx: CanvasRenderingContext2D, body: ImpactRockBody, x: number, y: number, r: number, pose?: ImpactRockPose): void
  readonly stats: Readonly<ImpactRockStats>
  /** Open a frame window. Pass true only for another pass over an unchanged view.
   * In that mode visible layers finish in draw order and share a size cap when
   * their combined footprint exceeds the cache. Stop when pending is false. */
  beginFrame(sameView?: boolean): void
  /** The last explicit frame had visible unfinished work. */
  readonly pending: boolean
  clear(): void
}

const DEFAULT_LIGHT = {x: -.48, y: -.62, z: .62}
const STEPS_PER_OCTAVE = 3
const SPRITE_MIN = 5.5
const LATER = Symbol('later')
/** Below this device radius a fragment shows the nearest lit bearing (one blit) instead of blending two. */
export const LIT_LIMIT = 14
/** Lit bearings per size step and elevation. */
export const BEARINGS = 8
const LIT_BAKES = 24
const ELEVATION_STEP = Math.PI / 12
const TAU = 2 * Math.PI

interface Sprite {surface: Surface, radius: number, pixels: number}
interface Rock {
  key: string
  look: RockLook
  seed: number
  shapes: (RockShape | undefined)[]
  paths: (Path2D[] | undefined)[]
  outlines: (Path2D | undefined)[]
  chip: RGB
  lastLit?: string
}

const deviceScale = (ctx: CanvasRenderingContext2D) => {
  const t = typeof ctx.getTransform === 'function' ? ctx.getTransform() : null
  return t ? Math.hypot(t.a, t.b) || 1 : 1
}

const bodySeed = (b: ImpactRockBody) => (Math.imul(b.seed >>> 0, 0x2545f491) ^ Math.imul(b.id >>> 0, 0x9e3779b1)) >>> 0

// Emission colours by temperature. Rock glows red to yellow-white; ice never incandesces, its heat is a pale melt sheen.
const coolGlow = (t: number) => heatColor(.13 + .28 * t)
const hotGlow = (t: number) => heatColor(.17 + .8 * t)
const coolMelt = (): RGB => [120, 170, 215]
const hotMelt = (): RGB => [205, 228, 250]

export function createImpactRockPainter(options: ImpactRockOptions = {}): ImpactRockPainter {
  const maxEntries = options.maxEntries ?? 2048, maxPixels = options.maxPixels ?? 6e6
  const bakesPerFrame = options.bakesPerFrame ?? 3, bakeBudget = options.bakeBudget ?? 2e5
  const bakeTime = options.bakeTime ?? bakeBudget / 5e4
  const litLimit = options.litLimit ?? LIT_LIMIT, maxSprite = options.maxSpriteRadius ?? 220
  const maxFieldPixels = options.maxFieldPixels ?? 1.6e6
  const previewLimit = options.previewLimit ?? 8
  const make = options.createCanvas ?? spriteCanvas
  const now = options.now ?? (() => typeof performance !== 'undefined' ? performance.now() : Date.now())
  const sprites = new Map<string, Sprite>()
  const rocks = new Map<string, Rock>()
  const fields = new Map<string, RockField>()
  const jobs = new Map<string, Generator<number, unknown>>()
  let fieldPixels = 0
  const stats: ImpactRockStats = {entries: 0, pixels: 0, bakes: 0, fields: 0, previews: 0, hits: 0, standIns: 0, deferred: 0, direct: 0, flecks: 0, chips: 0}
  const hasPath = typeof Path2D === 'function'
  let windowStart = -Infinity, tokens = bakesPerFrame, litTokens = LIT_BAKES
  const budget = createBakeBudget(bakeBudget, bakeTime, now, id => jobs.has(id))
  // Pixel access of the sprite surfaces: probed on first use; without it hard rock falls back to the vector painter.
  let pixels: boolean | undefined

  const spriteRadius = (step: number) => Math.min(maxSprite, 2 ** (step / STEPS_PER_OCTAVE))
  const sizeStep = (radius: number) => Math.ceil(Math.log2(Math.min(radius, maxSprite)) * STEPS_PER_OCTAVE)
  const still = createStillSpriteBudget(maxEntries, maxPixels, sizeStep(SPRITE_MIN),
    step => Math.ceil(spriteRadius(step) * SPRITE_PAD * 2) ** 2)
  let manual = false, pending = false, refining = false, sizing = false, previews = previewLimit
  const replenish = () => {
    tokens = bakesPerFrame; litTokens = Math.max(bakesPerFrame, LIT_BAKES); budget.open(refining)
    previews = previewLimit; pending = false
  }
  const refresh = () => {
    if (manual) return
    const t = now()
    if (t - windowStart > 12) { windowStart = t; replenish() }
  }

  const rockOf = (b: ImpactRockBody): Rock => {
    const key = b.seed + ':' + b.id + ':' + (b.material ?? '') + ':' + b.color + ':' + (b.accent ?? '') + ':' + (b.shadow ?? '') + ':' + (b.atmosphere ?? '')
    let r = rocks.get(key)
    if (r) { rocks.delete(key); rocks.set(key, r); return r }
    const look = rockLook(b)
    const flat = look.soft ? mix(look.surface, look.accent, .3) : mix(look.interior, look.surface, .3)
    r = {key, look, seed: bodySeed(b), shapes: [], paths: [], outlines: [], chip: flat}
    rocks.set(key, r)
    if (rocks.size > 1024) rocks.delete(rocks.keys().next().value as string)
    return r
  }
  const shapeOf = (rock: Rock, b: ImpactRockBody, level: number) =>
    rock.shapes[level] ??= rockShape(b.seed, b.id, level, rock.look.soft)
  const outlineOf = (rock: Rock, shape: RockShape) => {
    if (!hasPath) return null
    let p = rock.outlines[shape.level]
    if (!p) {
      p = new Path2D(); const o = shape.outline
      for (let i = 0; i < o.length; i += 2) { if (i) p.lineTo(o[i], o[i + 1]); else p.moveTo(o[i], o[i + 1]) }
      p.closePath(); rock.outlines[shape.level] = p
    }
    return p
  }
  const facetsOf = (rock: Rock, shape: RockShape) => {
    if (!hasPath) return null
    let list = rock.paths[shape.level]
    if (!list) {
      list = shape.facets.map(f => {
        const p = new Path2D()
        for (let i = 0; i < f.points.length; i += 2) { if (i) p.lineTo(f.points[i], f.points[i + 1]); else p.moveTo(f.points[i], f.points[i + 1]) }
        p.closePath(); return p
      })
      rock.paths[shape.level] = list
    }
    return list
  }

  const evict = () => {
    while (sprites.size > maxEntries || (stats.pixels > maxPixels && sprites.size > 1)) {
      const k = sprites.keys().next().value as string
      stats.pixels -= sprites.get(k)!.pixels
      sprites.delete(k)
    }
    stats.entries = sprites.size
  }
  const store = (key: string, s: Sprite, preview = false) => {
    sprites.set(key, s); stats.pixels += s.pixels
    if (preview) stats.previews++; else stats.bakes++
    evict()
    return s
  }
  const touch = (id: string) => {
    const hit = sprites.get(id)
    if (hit) { sprites.delete(id); sprites.set(id, hit); stats.hits++ }
    return hit
  }
  // Vector bake (soft clumps and painters without pixel access).
  const bake = (key: string, radius: number, paint: (c: CanvasRenderingContext2D) => void): Sprite | null => {
    const side = Math.ceil(radius * SPRITE_PAD * 2)
    const surface = make(side, side)
    const c = surface?.getContext('2d') as CanvasRenderingContext2D | null | undefined
    if (!surface || !c) return null
    c.setTransform(side / (SPRITE_PAD * 2), 0, 0, side / (SPRITE_PAD * 2), side / 2, side / 2)
    paint(c)
    return store(key, {surface, radius, pixels: side * side})
  }
  const standIn = (key: string, step: number) => {
    for (let d = 1; d <= 4; d++) for (const s of [step + d, step - d]) {
      const near = sprites.get(key + '@' + s)
      if (near) { stats.standIns++; return near }
    }
    return null
  }
  const spriteFor = (key: string, step: number, paint: (c: CanvasRenderingContext2D, radius: number) => void): Sprite | null | typeof LATER => {
    const id = key + '@' + step
    if (sizing && !still.reserve(id, step)) return null
    const hit = touch(id)
    if (hit) return hit
    refresh()
    if (tokens <= 0) {
      if (bakesPerFrame > 0) pending = true
      const near = standIn(key, step)
      if (near) return near
      stats.deferred++
      return LATER
    }
    tokens--
    const radius = spriteRadius(step)
    return bake(id, radius, c => paint(c, radius))
  }

  // Sprite from RGBA pixels; false when the surface offers no pixel access.
  const fromPixels = (id: string, R: number, side: number, data: Uint8ClampedArray, preview = false): Sprite | null | false => {
    const surface = make(side, side)
    const c = surface?.getContext('2d') as CanvasRenderingContext2D | null | undefined
    if (!surface || !c) return null
    const img = typeof c.createImageData === 'function' ? c.createImageData(side, side) : undefined
    if (!img || !img.data || img.data.length !== data.length || typeof c.putImageData !== 'function') return false
    img.data.set(data)
    c.putImageData(img, 0, 0)
    return store(id, {surface, radius: R, pixels: side * side}, preview)
  }
  const probe = () => {
    if (pixels !== undefined) return pixels
    const s = make(1, 1), c = s?.getContext('2d') as CanvasRenderingContext2D | null | undefined
    const img = c && typeof c.createImageData === 'function' ? c.createImageData(1, 1) : undefined
    return pixels = !!(img && img.data && img.data.length === 4 && typeof c!.putImageData === 'function')
  }
  // Advances a job within the frame window's work and time budget, in turn with other waiting jobs; the result
  // when it finishes this window.
  const advance = <T>(id: string, start: (() => Generator<number, T>) | null): T | typeof LATER => {
    refresh()
    let job = jobs.get(id) as Generator<number, T> | undefined
    if (!job && !start) return LATER
    if (!budget.admit(id)) return LATER
    if (!job) {
      job = start!()
      jobs.set(id, job)
      if (jobs.size > 48) { const old = jobs.keys().next().value as string; if (old !== id) { jobs.delete(old); budget.done(old) } }
    }
    for (;;) {
      const r = budget.step(id, job)
      if (r.done) { jobs.delete(id); budget.done(id); return r.value }
      if (!budget.more(id)) return LATER
    }
  }
  const fieldOf = (rock: Rock, b: ImpactRockBody, step: number): RockField | typeof LATER => {
    const id = rock.key + '@' + step
    const hit = fields.get(id)
    if (hit) { fields.delete(id); fields.set(id, hit); return hit }
    refresh()
    const started = jobs.has(id)
    if (!started && tokens <= 0) return LATER
    const R = spriteRadius(step)
    const f = advance(id, () => { tokens--; return rockFieldJob(shapeOf(rock, b, rockLevel(R)), rock.look, rock.seed, R, options.backend) })
    if (f === LATER) return LATER
    fields.set(id, f); fieldPixels += f.side * f.side; stats.fields++
    while (fieldPixels > maxFieldPixels && fields.size > 1) {
      const k = fields.keys().next().value as string
      fieldPixels -= fields.get(k)!.side * fields.get(k)!.side; fields.delete(k)
    }
    return f
  }
  // A lit bearing (or heat layer) sprite of this size step, baking it from the field within budget.
  const pixelSprite = (rock: Rock, b: ImpactRockBody, key: string, step: number, job: (f: RockField) => Generator<number, Uint8ClampedArray>): Sprite | null => {
    const id = key + '@' + step
    if (sizing && !still.reserve(id, step)) return null
    const hit = touch(id)
    if (hit) return hit
    if (bakesPerFrame <= 0 || bakeBudget <= 0 || maxEntries < 1) return null
    refresh()
    if (litTokens > 0 || jobs.has(id)) {
      const f = fieldOf(rock, b, step)
      if (f !== LATER) {
        const started = jobs.has(id)
        const data = advance(id, () => { litTokens--; return job(f) })
        if (data !== LATER) {
          const t = now()
          const s = fromPixels(id, f.R, f.side, data)
          budget.charge(now() - t)
          if (s === false) { pixels = false; return null }
          return s
        }
        if (!started && !jobs.has(id)) { pending = true; return standIn(key, step) }
      }
    }
    pending = true
    return standIn(key, step)
  }

  // A cold close-up used to show a flat polygon for as long as the full field took to build.
  // Reuse the most recent lit sprite across large zooms and elevation bins. For a new piece
  // shade a tiny version of the very same surface. It participates in the normal LRU and
  // cannot keep a full field alive. The cap bounds the extra work during a burst.
  const preview = (rock: Rock, b: ImpactRockBody, rd: number, lx: number, ly: number, lz: number) => {
    const last = rock.lastLit && touch(rock.lastLit)
    if (last) { stats.standIns++; return last }
    const key = rock.key + ':preview'
    const hit = touch(key)
    if (hit) { stats.standIns++; return hit }
    if ((sizing && still.blocked) || previews <= 0 || rd < 12 || bakesPerFrame <= 0 || bakeBudget <= 0) return null
    previews--
    const R = Math.min(19, Math.ceil(rd), maxSprite)
    const field = rockField(shapeOf(rock, b, rockLevel(R)), rock.look, rock.seed, R, options.backend)
    return fromPixels(key, R, field.side, litPixels(field, lx, ly, lz), true)
  }

  const shade = (ctx: CanvasRenderingContext2D, rock: Rock, shape: RockShape, lx: number, ly: number, lz: number) => {
    const look = rock.look, paths = facetsOf(rock, shape), outline = outlineOf(rock, shape)
    // Per-facet Lambert with ambient; darker than mid adds shadow, brighter adds light; gloss adds a glint.
    const hx = lx, hy = ly, hz = lz + 1, hl = Math.hypot(hx, hy, hz)
    if (!look.soft) {
      for (let i = 0; i < shape.facets.length; i++) {
        const f = shape.facets[i], n = f.normal
        const d = n[0] * lx + n[1] * ly + n[2] * lz
        const v = .2 + .8 * Math.max(0, d)
        const spec = look.gloss * Math.max(0, (n[0] * hx + n[1] * hy + n[2] * hz) / hl) ** 24
        let fill = ''
        if (v < .68) fill = 'rgba(3,4,8,' + Math.min(.86, (.68 - v) * 1.6).toFixed(3) + ')'
        else if (v > .7 || spec > .02) fill = css([255, 244, 226], Math.min(.26, (v - .7) * .5 + spec * .6))
        if (!fill) continue
        ctx.fillStyle = fill
        if (paths) ctx.fill(paths[i]); else { trace(ctx, f.points); ctx.fill() }
      }
    }
    // Terminator: the side away from the light falls into deep shadow.
    const g = ctx.createLinearGradient(lx * .95, ly * .95, -lx, -ly)
    g.addColorStop(0, 'rgba(2,3,6,0)'); g.addColorStop(.45, 'rgba(2,3,6,' + (look.soft ? .15 : .14) + ')')
    g.addColorStop(1, 'rgba(2,3,6,' + (look.soft ? .62 : .78) + ')')
    ctx.fillStyle = g
    if (outline) ctx.fill(outline); else { trace(ctx, shape.outline); ctx.fill() }
  }

  const drawSprite = (ctx: CanvasRenderingContext2D, s: Sprite) =>
    ctx.drawImage(s.surface as CanvasImageSource, -SPRITE_PAD, -SPRITE_PAD, SPRITE_PAD * 2, SPRITE_PAD * 2)

  // Heat weights: the cool layer (seams only) carries the late glow, the hot layer the fresh incandescent faces.
  const heatWeights = (h: number): [number, number] =>
    [Math.min(1, h / .4) * (1 - .65 * Math.max(0, (h - .39) / .61)), .95 * Math.max(0, (h - .24) / .76) ** 1.15]

  const drawVectorHeat = (ctx: CanvasRenderingContext2D, rock: Rock, b: ImpactRockBody, level: number, h: number, sprite: (k: string, p: (c: CanvasRenderingContext2D, R: number) => void) => Sprite | null | typeof LATER) => {
    const [cool, hot] = heatWeights(h)
    const layers: [string, number, number, number][] = [['c', .42, .62, cool], ['h', .92, 1.15, hot]]
    ctx.globalCompositeOperation = 'lighter'
    const alpha = ctx.globalAlpha
    for (const [tag, base, core, a] of layers) {
      if (a <= .01) continue
      const ice = rock.look.kind === 'ice'
      const s = sprite(rock.key + tag, (c, R) => {
        const col = ice ? mix(heatColor(base), [170, 220, 255], .55) : heatColor(base)
        paintHeat(c, shapeOf(rock, b, Math.min(level, rockLevel(R))), rock.look, rock.seed, col, ice ? [230, 246, 255] : heatColor(core), 1 / R)
      })
      if (!s || s === LATER) continue
      ctx.globalAlpha = alpha * Math.min(1, a)
      drawSprite(ctx, s)
    }
    ctx.globalAlpha = alpha
  }

  // Per-pixel path for hard rock. Returns false when nothing baked can be shown yet.
  const drawPixels = (ctx: CanvasRenderingContext2D, rock: Rock, b: ImpactRockBody, step: number, rd: number, lx: number, ly: number, lz: number, heat: number) => {
    const elev = Math.round(Math.asin(Math.max(-1, Math.min(1, lz))) / ELEVATION_STEP)
    const el = elev * ELEVATION_STEP, ce = Math.cos(el), se = Math.sin(el)
    const az = Math.atan2(ly, lx), f = ((az / TAU * BEARINGS) % BEARINGS + BEARINGS) % BEARINGS
    const blend = rd >= litLimit
    let k1 = blend ? Math.floor(f) % BEARINGS : Math.round(f) % BEARINGS, w = blend ? f - Math.floor(f) : 0
    const lit = (q: number) => {
      const a = q / BEARINGS * TAU, ex = Math.cos(a) * ce, ey = Math.sin(a) * ce
      const key = rock.key + 'L' + q + 'e' + elev
      const sprite = pixelSprite(rock, b, key, step, F => litJob(F, ex, ey, se))
      if (sprite && sprites.has(key + '@' + step)) rock.lastLit = key + '@' + step
      return sprite
    }
    let s1 = lit(k1), s2 = w > .02 ? lit((k1 + 1) % BEARINGS) : null
    if (!s1 && s2) { s1 = s2; s2 = null; w = 0; k1 = (k1 + 1) % BEARINGS }
    else if (!s2) w = 0
    if (!s1) {
      // A neighbouring bearing stands in rather than a chip, so a new bearing never flashes the old look.
      for (const q of [k1 - 1, k1 + 2, k1 - 2, k1 + 3]) {
        const near = sprites.get(rock.key + 'L' + ((q + BEARINGS) % BEARINGS) + 'e' + elev + '@' + step)
        if (near) { s1 = near; stats.standIns++; break }
      }
    }
    if (!s1) {
      // Include the emissive layers in the fit before computing their fields.
      // Otherwise a crowded hot view bakes most rocks at sizes it cannot keep.
      if (sizing && heat > .02) {
        const [cool, hot] = heatWeights(heat)
        if (cool > .01) still.reserve(rock.key + 'c@' + step, step)
        if (hot > .01) still.reserve(rock.key + 'h@' + step, step)
      }
      const temporary = preview(rock, b, rd, lx, ly, lz)
      if (!temporary) return false
      drawSprite(ctx, temporary)
      return true
    }
    const alpha = ctx.globalAlpha
    if (s2 && w > .02 && w < .98 && alpha >= 1) {
      // Opaque: the second bearing over the first at its weight is exact inside the silhouette.
      drawSprite(ctx, s1)
      ctx.globalAlpha = w; drawSprite(ctx, s2); ctx.globalAlpha = alpha
    } else if (s2 && w > .02 && w < .98) {
      // Exact blend at any caller opacity: clear what the rock covers, then add both bearings.
      ctx.globalCompositeOperation = 'destination-out'; drawSprite(ctx, s1)
      ctx.globalCompositeOperation = 'lighter'
      ctx.globalAlpha = alpha * (1 - w); drawSprite(ctx, s1)
      ctx.globalAlpha = alpha * w; drawSprite(ctx, s2)
      ctx.globalAlpha = alpha
    } else drawSprite(ctx, s2 && w >= .98 ? s2 : s1)
    if (heat > .02) {
      const [cool, hot] = heatWeights(heat), ice = rock.look.kind === 'ice'
      ctx.globalCompositeOperation = 'lighter'
      for (const [tag, a] of [['c', cool], ['h', hot]] as const) {
        if (a <= .01) continue
        const s = pixelSprite(rock, b, rock.key + tag, step, F => tag === 'c'
          ? heatJob(F, ice ? coolMelt : coolGlow, .5, ice ? .3 : 1) : heatJob(F, ice ? hotMelt : hotGlow, .22, ice ? .4 : 1))
        if (!s) continue
        ctx.globalAlpha = alpha * Math.min(1, a)
        drawSprite(ctx, s)
      }
      ctx.globalAlpha = alpha
    }
    return true
  }

  const chipFill = (ctx: CanvasRenderingContext2D, rock: Rock, lx: number, ly: number, lz: number) => {
    // A tiny fragment: its lit and dark halves in one gradient fill.
    const lit = Math.max(0, lz * .55 + .45), base = rock.chip
    const g = ctx.createLinearGradient(lx * .8, ly * .8, -lx * .8, -ly * .8)
    g.addColorStop(0, css(scale(base, .5 + .9 * lit), 1)); g.addColorStop(1, css(scale(base, .18 + .2 * lit), 1))
    return g
  }

  const draw = (ctx: CanvasRenderingContext2D, b: ImpactRockBody, x: number, y: number, r: number, pose: ImpactRockPose = {}) => {
    if (!(r > 0) || !Number.isFinite(x) || !Number.isFinite(y)) return
    const rock = rockOf(b), look = rock.look
    const ds = deviceScale(ctx), rd = r * ds
    const heat = Math.max(look.glowFloor, Math.min(1.2, (pose.heat ?? 0) * look.heatGain))
    const angle = pose.angle ?? 0
    const L0 = pose.light ?? DEFAULT_LIGHT, ll = Math.hypot(L0.x, L0.y, L0.z) || 1
    const ice = look.kind === 'ice'
    if (rd < 2.2) {
      // A fleck: one filled square in the lit tone, heat added.
      const lit = scale(rock.chip, .45 + .7 * Math.max(0, L0.z / ll * .55 + .45))
      const c = heat > .25 && !ice ? mix(lit, heatColor(heat), Math.min(1, heat)) : lit
      ctx.fillStyle = css(c, 1); ctx.fillRect(x - r * .8, y - r * .8, r * 1.6, r * 1.6); stats.flecks++
      return
    }
    const ca = Math.cos(angle), sa = Math.sin(angle)
    // Light expressed in the fragment's frame (inverse rotation).
    const lx = (L0.x * ca + L0.y * sa) / ll, ly = (-L0.x * sa + L0.y * ca) / ll, lz = L0.z / ll
    ctx.save()
    ctx.translate(x, y); ctx.rotate(angle); ctx.scale(r, r)
    if (rd < SPRITE_MIN) {
      const shape = shapeOf(rock, b, 0), outline = outlineOf(rock, shape)
      ctx.fillStyle = chipFill(ctx, rock, lx, ly, lz)
      if (outline) ctx.fill(outline); else { trace(ctx, shape.outline); ctx.fill() }
      if (heat > .05 && !ice) {
        ctx.globalCompositeOperation = 'lighter'
        ctx.fillStyle = css(heatColor(heat * .85), Math.min(.75, heat * .9))
        if (outline) ctx.fill(outline); else { trace(ctx, shape.outline); ctx.fill() }
      }
      stats.chips++
      ctx.restore(); return
    }
    const step = sizing ? still.step(sizeStep(rd)) : sizeStep(rd)
    const level = rockLevel(spriteRadius(step))
    const shape = shapeOf(rock, b, level)
    const px = 1 / rd
    if (!look.soft && probe() && drawPixels(ctx, rock, b, step, rd, lx, ly, lz, heat)) { ctx.restore(); return }
    if (!look.soft && pixels) {
      // Pixel bakes pending and nothing to stand in: a lit coarse chip for a frame or two.
      const coarse = shapeOf(rock, b, Math.min(level, 2)), outline = outlineOf(rock, coarse)
      ctx.fillStyle = chipFill(ctx, rock, lx, ly, lz)
      if (outline) ctx.fill(outline); else { trace(ctx, coarse.outline); ctx.fill() }
      shade(ctx, rock, coarse, lx, ly, lz)
      if (heat > .05 && !ice) {
        ctx.globalCompositeOperation = 'lighter'; ctx.fillStyle = css(heatColor(heat * .8), Math.min(.6, heat * .7))
        if (outline) ctx.fill(outline); else { trace(ctx, coarse.outline); ctx.fill() }
      }
      stats.deferred++
      ctx.restore(); return
    }
    // Vector painter: soft clumps, and hard rock where sprites offer no pixel access.
    const sprite = (k: string, p: (c: CanvasRenderingContext2D, R: number) => void) => spriteFor(k, step, p)
    const baked = sprite(rock.key, (c, R) => paintBody(c, shapeOf(rock, b, rockLevel(R)), look, rock.seed, 1 / R))
    if (baked === LATER) {
      const coarse = shapeOf(rock, b, Math.min(level, 2)), outline = outlineOf(rock, coarse)
      ctx.fillStyle = css(rock.chip, 1)
      if (outline) ctx.fill(outline); else { trace(ctx, coarse.outline); ctx.fill() }
      shade(ctx, rock, coarse, lx, ly, lz)
      if (heat > .05) {
        ctx.globalCompositeOperation = 'lighter'; ctx.fillStyle = css(heatColor(heat * .8), Math.min(.6, heat * .7))
        if (outline) ctx.fill(outline); else { trace(ctx, coarse.outline); ctx.fill() }
      }
      ctx.restore(); return
    }
    if (baked) drawSprite(ctx, baked)
    else { paintBody(ctx, shape, look, rock.seed, px); stats.direct++ }
    shade(ctx, rock, shape, lx, ly, lz)
    if (heat > .02) {
      if (baked) drawVectorHeat(ctx, rock, b, level, heat, sprite)
      else {
        ctx.globalCompositeOperation = 'lighter'
        const a = ctx.globalAlpha; ctx.globalAlpha = a * Math.min(1, heat * 1.6)
        paintHeat(ctx, shape, look, rock.seed, heatColor(.3 + .55 * heat), heatColor(.6 + .5 * heat), px)
        ctx.globalAlpha = a
      }
    }
    ctx.restore()
  }

  return {
    draw,
    get stats() { return stats },
    beginFrame(sameView = false) {
      manual = true
      sizing = sameView || still.constrained
      if (refining || sizing) still.begin(sizing, !pending)
      refining = sameView
      replenish()
    },
    get pending() {
      if (!sizing) return pending
      return still.retry || pending || still.canGrow()
    },
    clear() { sprites.clear(); rocks.clear(); fields.clear(); jobs.clear(); budget.clear(); refining = sizing = false; still.begin(false); replenish(); fieldPixels = 0; stats.pixels = 0; stats.entries = 0 },
  }
}

// Occlusion of fragments drawn over a separately rendered sphere layer (docs/impact-visibility.md).
export {createOcclusionScene, projectOcclusionPoint, shellTransmittance, traceVisibility, type FragmentVisibility, type OccludedFragment,
  type OccludingSphere, type OcclusionOptions, type OcclusionProjection, type OcclusionScene, type OcclusionStats, type ScreenRect,
  type VisibilityLayer} from './impactVisibility'
