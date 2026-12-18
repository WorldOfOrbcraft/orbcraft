// CPU side of planet disc strokes: uniform packing, equirectangular texel bounds and the baked-history cache policy.
// Nothing here touches WebGL, so the policy can be tested without a browser.
import {RAD, wrapAngle} from '../../core/angles'
import type {PlanetDiscStroke} from '../planetDiscs'

/** Strokes evaluated per pixel or per bake pass; the GLSL arrays use the same length. */
export const strokeBatch = 32
export const strokeModes: readonly PlanetDiscStroke['mode'][] = ['raise', 'lower', 'paint', 'ice', 'lava']

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

/** A six-digit `#rrggbb` colour as unit RGB, or the fallback 0xrrggbb for anything else. */
export function rgb(hex: string, fallback: number): [number, number, number] {
  const color = typeof hex === 'string' && /^#[\da-f]{6}$/i.test(hex) ? Number.parseInt(hex.slice(1), 16) : fallback
  return [((color >> 16) & 255) / 255, ((color >> 8) & 255) / 255, (color & 255) / 255]
}

function drawable(stroke: PlanetDiscStroke | undefined): stroke is PlanetDiscStroke {
  return !!stroke && [stroke.lon, stroke.lat, stroke.radius, stroke.strength].every(Number.isFinite)
    && stroke.strength > 0 && Math.abs(stroke.lat) <= 90 && strokeModes.includes(stroke.mode)
}

/** Spherical angular radius in radians: twice the supplied radius, which is relative to the body's diameter. */
export function strokeAngle(stroke: PlanetDiscStroke) {
  return 2 * clamp(stroke.radius, .02, .75)
}

/** Uniform arrays for one batch of at most `strokeBatch` strokes, reused between batches. */
export class StrokeUniforms {
  readonly shapes = new Float32Array(strokeBatch * 4)
  readonly colors = new Float32Array(strokeBatch * 4)
  readonly modes = new Int32Array(strokeBatch)
  count = 0

  /** Packs the drawable strokes of `strokes[from, to)`, at most `strokeBatch` of them. */
  fill(strokes: readonly PlanetDiscStroke[], from: number, to: number) {
    this.count = 0
    for (let i = from; i < to && this.count < strokeBatch; i++) {
      const stroke = strokes[i]
      if (!drawable(stroke)) continue
      const lon = (stroke.lon % 360) * RAD
      const lat = stroke.lat * RAD
      const cos = Math.cos(lat)
      const at = this.count * 4
      this.shapes.set([Math.sin(lon) * cos, Math.sin(lat), Math.cos(lon) * cos, Math.cos(strokeAngle(stroke))], at)
      this.colors.set([...rgb(stroke.color, 0xffffff), clamp(stroke.strength, 0, 1)], at)
      this.modes[this.count++] = strokeModes.indexOf(stroke.mode)
    }
    return this.count
  }
}

/** Half-open texel rectangle in an equirectangular texture whose column 0 starts at longitude -180. */
export interface TexelRect {x0: number; y0: number; x1: number; y1: number}

/**
 * Texels that a stroke can change, with one texel of margin. A cap that reaches a pole, or straddles the
 * antimeridian, takes whole rows so that rectangles never wrap.
 */
export function strokeRect(stroke: PlanetDiscStroke | undefined, width: number, height: number): TexelRect | undefined {
  if (!drawable(stroke)) return
  const reach = strokeAngle(stroke)
  const lat = stroke.lat * RAD
  const south = lat - reach
  const north = lat + reach
  const y0 = clamp(Math.floor((south / Math.PI + .5) * height) - 1, 0, height)
  const y1 = clamp(Math.ceil((north / Math.PI + .5) * height) + 1, 0, height)
  const full = {x0: 0, y0, x1: width, y1}
  if (north >= Math.PI / 2 || south <= -Math.PI / 2 || Math.sin(reach) >= Math.cos(lat)) return full
  const spread = Math.asin(Math.sin(reach) / Math.cos(lat))
  const lon = wrapAngle(stroke.lon, 360, -180) * RAD
  const x0 = Math.floor(((lon - spread) / (2 * Math.PI) + .5) * width) - 1
  const x1 = Math.ceil(((lon + spread) / (2 * Math.PI) + .5) * width) + 1
  return x0 < 0 || x1 > width ? full : {x0, y0, x1, y1}
}

function area(rect: TexelRect) {
  return Math.max(0, rect.x1 - rect.x0) * Math.max(0, rect.y1 - rect.y0)
}

/**
 * Splits `strokes[from, to)` into consecutive bake passes. A pass holds at most `strokeBatch` drawable strokes and
 * grows only while its bounding rectangle stays close to the strokes' own coverage, so scattered strokes do not
 * make every pass sweep the whole texture.
 */
export function strokePasses(strokes: readonly PlanetDiscStroke[], from: number, to: number, width: number, height: number) {
  const passes: {from: number; to: number; rect: TexelRect}[] = []
  let current: {from: number; to: number; rect: TexelRect; count: number; covered: number} | undefined
  for (let i = from; i < to; i++) {
    const rect = strokeRect(strokes[i], width, height)
    if (!rect) {
      if (current) current.to = i + 1
      continue
    }
    if (current && current.count < strokeBatch) {
      const union = {
        x0: Math.min(current.rect.x0, rect.x0), y0: Math.min(current.rect.y0, rect.y0),
        x1: Math.max(current.rect.x1, rect.x1), y1: Math.max(current.rect.y1, rect.y1),
      }
      const covered = current.covered + area(rect)
      if (area(union) <= 2 * covered + 16384) {
        Object.assign(current, {to: i + 1, rect: union, count: current.count + 1, covered})
        continue
      }
    }
    if (current) passes.push(current)
    current = {from: i, to: i + 1, rect, count: 1, covered: area(rect)}
  }
  if (current) passes.push(current)
  return passes.map(({from, to, rect}) => ({from, to, rect}))
}

/**
 * Values of the strokes already baked, compared every frame so that in-place `push`, `splice`, element
 * replacement or field edits on a reused array are noticed without trusting object identity.
 */
export class StrokeLedger {
  count = 0
  private numbers = new Float64Array(0)
  private text: string[] = []

  matches(strokes: readonly PlanetDiscStroke[]) {
    if (this.count > strokes.length) return false
    for (let i = 0; i < this.count; i++) {
      const stroke = strokes[i]
      const at = i * 4
      if (!Object.is(this.numbers[at], stroke?.lon) || !Object.is(this.numbers[at + 1], stroke?.lat)
        || !Object.is(this.numbers[at + 2], stroke?.radius) || !Object.is(this.numbers[at + 3], stroke?.strength)
        || this.text[i * 2] !== stroke?.mode || this.text[i * 2 + 1] !== stroke?.color) return false
    }
    return true
  }

  /** Appends `strokes[this.count, to)`. */
  record(strokes: readonly PlanetDiscStroke[], to: number) {
    if (this.numbers.length < to * 4) {
      const grown = new Float64Array(Math.max(to, this.count * 2, 64) * 4)
      grown.set(this.numbers.subarray(0, this.count * 4))
      this.numbers = grown
    }
    for (let i = this.count; i < to; i++) {
      const stroke = strokes[i]
      this.numbers.set([stroke?.lon, stroke?.lat, stroke?.radius, stroke?.strength].map(v => typeof v === 'number' ? v : NaN), i * 4)
      this.text[i * 2] = stroke?.mode
      this.text[i * 2 + 1] = stroke?.color
    }
    this.count = to
  }

  reset() {
    this.count = 0
    this.text.length = 0
  }
}

export interface StrokeHistoryEntry<T> {
  source: readonly PlanetDiscStroke[]
  readonly ledger: StrokeLedger
  readonly handle: T
  used: number
}

export interface StrokeHistoryPlan<T> {
  /** Baked prefix to sample, if any. */
  entry?: StrokeHistoryEntry<T>
  /** Work to do before sampling: bake `strokes[from, to)` into the entry, clearing it first when `reset` is set. */
  bake?: {reset: boolean; from: number; to: number}
  /** First stroke evaluated per pixel. At most `strokeBatch` strokes follow it. */
  live: number
}

export interface StrokeHistoryOptions {
  /** Most strokes evaluated per pixel after the baked prefix. */
  live: number
  /** Strokes left live after a bake, so continuous drawing bakes in batches rather than every frame. */
  keep: number
  /** Renders an entry may go unused before its textures are released. */
  idle: number
}

/**
 * Decides which prefix of a stroke list lives in a baked texture. Entries are found by array identity, or for
 * a new array by an equal baked prefix, and are released after `idle` renders without use.
 */
export class StrokeHistory<T> {
  readonly entries: StrokeHistoryEntry<T>[] = []
  readonly options: StrokeHistoryOptions
  private frame = 0

  constructor(
    private readonly hooks: {create(): T | undefined; release(handle: T): void},
    options: Partial<StrokeHistoryOptions> = {},
  ) {
    this.options = {live: strokeBatch, keep: strokeBatch / 2, idle: 60, ...options}
  }

  begin() {
    this.frame++
  }

  /** Keeps a list's entry alive while its disc is culled, without baking. */
  touch(strokes: readonly PlanetDiscStroke[]) {
    const entry = this.entries.find(item => item.source === strokes)
    if (entry) entry.used = this.frame
  }

  plan(strokes: readonly PlanetDiscStroke[]): StrokeHistoryPlan<T> {
    const {live, keep} = this.options
    const length = strokes.length
    let entry = this.entries.find(item => item.source === strokes)
    let valid = !!entry && entry.ledger.matches(strokes)
    if (!entry) {
      entry = this.entries.find(item => item.used !== this.frame && item.ledger.count > 0 && item.ledger.matches(strokes))
      if (entry) {
        entry.source = strokes
        valid = true
      }
    }
    if (entry) entry.used = this.frame
    const baked = valid ? entry!.ledger.count : 0
    if (length - baked <= live) {
      if (entry && !valid) this.drop(entry)
      return valid ? {entry, live: baked} : {live: 0}
    }
    if (!entry) {
      const handle = this.hooks.create()
      // Without bake support keep the earlier behaviour: only the newest `live` strokes are drawn.
      if (handle === undefined) return {live: length - live}
      entry = {source: strokes, ledger: new StrokeLedger(), handle, used: this.frame}
      this.entries.push(entry)
    }
    if (!valid) entry.ledger.reset()
    return {entry, bake: {reset: !valid, from: baked, to: length - keep}, live: length - keep}
  }

  /** Forgets an entry, e.g. when its bake failed. */
  drop(entry: StrokeHistoryEntry<T>, release = true) {
    const index = this.entries.indexOf(entry)
    if (index < 0) return
    this.entries.splice(index, 1)
    if (release) this.hooks.release(entry.handle)
  }

  /** Releases entries unused for `idle` renders. */
  end() {
    for (const entry of [...this.entries]) {
      if (this.frame - entry.used > this.options.idle) this.drop(entry)
    }
  }

  /** Forgets every entry; pass false after a lost context, whose objects are already gone. */
  clear(release = true) {
    for (const entry of this.entries.splice(0)) if (release) this.hooks.release(entry.handle)
  }
}
