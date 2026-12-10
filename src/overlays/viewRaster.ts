import type {GeoProjection} from 'd3-geo'
import {clipExtentOf} from './plane'

type Painter = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D
type Matrix = [number, number, number, number, number, number]
/** A rectangle: x0, y0, x1, y1. */
type Box = [number, number, number, number]

export interface ViewRasterOptions {
  /** Extra area kept around the canvas, as a fraction of its size on each side. Default 0.25. */
  margin?: number
  /** While the view moves, a bitmap is shown enlarged or reduced by at most this factor. Default 2. */
  maxStretch?: number
}
export interface ViewRasterState {
  /**
   * True while the view is changing (a drag, a pinch, an animation): an earlier bitmap may be
   * shown moved and scaled, which is softer than a fresh drawing. Draw once more with false
   * when the movement ends.
   */
  moving?: boolean
  /** Identifies what is painted apart from the view: data, styles, time. Another key paints again. */
  key?: unknown
}
/** The canvas a bitmap is prepared for: its size in pixels, its transform and the key of what is painted. */
export interface ViewRasterPrepare {
  width: number
  height: number
  /** The transform of the context `draw` will be given, as `ctx.getTransform()` returns it; default the identity. */
  transform?: {a: number; b: number; c: number; d: number; e: number; f: number}
  /** As `ViewRasterState.key`. */
  key?: unknown
}
export interface ViewRaster {
  /**
   * Shows what `paint` draws for a projection. `paint` receives a context prepared like `ctx`
   * (same transform, a larger canvas) and draws as it would on `ctx`, with this projection. The
   * bitmap is shown again without painting when the projection and the key are those of the last
   * paint, and moved and scaled while `moving` as long as what it holds covers the canvas.
   *
   * A projection with a clip rectangle draws nothing beyond it, so the bitmap holds a picture
   * within that rectangle only. Where the rectangle ends at the edge of the canvas (or beyond),
   * a moving view that follows the last one by a move in the plane is painted with the rectangle
   * moved out past the edge of the bitmap, for the views that follow: the projection's
   * `clipExtent` is set for the time `paint` runs and put back. A view at rest is always the
   * picture `paint` draws under the projection as it was given.
   *
   * The bitmap is put on `ctx` over what is there, as `drawImage` puts it: clear the canvas
   * first when the picture does not cover all of it. And `paint` draws on a larger canvas, with
   * the transform of `ctx` moved by the margin: it may add to that transform (`save`,
   * `translate`, `scale`, `restore`) but not replace it, for after `setTransform` or
   * `resetTransform` it would draw out of place.
   */
  draw(ctx: Painter, projection: GeoProjection, paint: (target: Painter) => void, state?: ViewRasterState): 'painted' | 'reused'
  /**
   * Paints the bitmap that `draw` would paint on a canvas of `width` × `height` pixels with the given transform
   * (default the identity), without a canvas and without putting it anywhere: a `draw` that follows with a context
   * of that size and transform, the same projection and the same key puts it on the canvas as it is ('reused').
   * Returns 'reused' when the bitmap kept is already that one. The view is taken to be at rest, as `draw` without
   * `moving`; `paint` is called as `draw` calls it.
   */
  prepare(projection: GeoProjection, paint: (target: Painter) => void, view: ViewRasterPrepare): 'painted' | 'reused'
  /** Drops the bitmap. */
  clear(): void
}

/** Settings a bitmap cannot follow: with another rotation or clipping the picture is a different one. */
const FIXED = ['rotate', 'center', 'angle', 'parallels', 'precision', 'clipAngle', 'clipExtent', 'reflectX', 'reflectY'] as const
/**
 * Points spread widely enough that two kinds of projection do not put all of them alike: the
 * first three give the move from an earlier view to this one, the others must follow it.
 */
const SAMPLES: [number, number][] = [[0, 0], [40, 0], [0, 30], [25, 45], [-50, 20], [60, -35], [-20, -50]]

function fixedKey(projection: GeoProjection): string {
  let key = ''
  const settings = projection as unknown as Record<string, unknown>
  for (const name of FIXED) {
    const get = settings[name]
    if (typeof get === 'function') key += `|${JSON.stringify((get as () => unknown).call(projection))}`
  }
  return key
}
/** The clip rectangle of a projection in its output, or null when it has none. */
function clipOf(projection: GeoProjection): Box | null {
  const extent = clipExtentOf(projection)
  if (!extent) return null
  const box: Box = [extent[0][0], extent[0][1], extent[1][0], extent[1][1]]
  // A rectangle that says nothing clips nothing that can be reasoned about here.
  return box.some(Number.isNaN) ? null : box
}
/** The inverse of a plane map, or null when it has none. */
function inverseOf(m: Matrix): Matrix | null {
  const det = m[0] * m[3] - m[1] * m[2]
  if (!det || !Number.isFinite(det)) return null
  const a = m[3] / det, b = -m[1] / det, c = -m[2] / det, d = m[0] / det
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])]
}
/** The canvas of a context in the coordinates its transform draws in: the four corners, then their box. */
function canvasIn(inverse: Matrix, width: number, height: number): {corners: number[]; box: Box} {
  const corners: number[] = []
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const [px, py] of [[0, 0], [width, 0], [width, height], [0, height]]) {
    const x = inverse[0] * px + inverse[2] * py + inverse[4], y = inverse[1] * px + inverse[3] * py + inverse[5]
    corners.push(x, y)
    if (x < x0) x0 = x
    if (x > x1) x1 = x
    if (y < y0) y0 = y
    if (y > y1) y1 = y
  }
  return {corners, box: [x0, y0, x1, y1]}
}
/** Where the projection puts the sample points, or null when it cannot say. */
function samplesOf(projection: GeoProjection): number[] | null {
  if (typeof projection !== 'function') return null
  const out: number[] = []
  for (const point of SAMPLES) {
    const pixel = projection(point)
    if (!pixel || !Number.isFinite(pixel[0]) || !Number.isFinite(pixel[1])) return null
    out.push(pixel[0], pixel[1])
  }
  return out
}
/** The plane map that takes the first three points of `from` to those of `to`, when it takes the others along too. */
function mapBetween(from: readonly number[], to: readonly number[]): Matrix | null {
  const ux = from[2] - from[0], uy = from[3] - from[1], vx = from[4] - from[0], vy = from[5] - from[1]
  const det = ux * vy - uy * vx
  if (!det) return null
  const px = to[2] - to[0], py = to[3] - to[1], qx = to[4] - to[0], qy = to[5] - to[1]
  const a = (px * vy - qx * uy) / det, c = (qx * ux - px * vx) / det
  const b = (py * vy - qy * uy) / det, d = (qy * ux - py * vx) / det
  const e = to[0] - a * from[0] - c * from[1], f = to[1] - b * from[0] - d * from[1]
  if (![a, b, c, d, e, f].every(Number.isFinite)) return null
  for (let k = 6; k < from.length; k += 2) {
    const x = a * from[k] + c * from[k + 1] + e, y = b * from[k] + d * from[k + 1] + f
    if (Math.abs(x - to[k]) > 1e-6 * (1 + Math.abs(x)) || Math.abs(y - to[k + 1]) > 1e-6 * (1 + Math.abs(y))) return null
  }
  return [a, b, c, d, e, f]
}

interface Kept {
  canvas: OffscreenCanvas | HTMLCanvasElement
  key: unknown
  fixed: string
  samples: number[] | null
  width: number
  height: number
  base: Matrix
  mx: number
  my: number
  /** The rectangle of the projection's output outside which nothing was painted, or null when it was not clipped. */
  clip: Box | null
  /** Painted under a clip rectangle moved out past the canvas: not the picture of the projection as it was given. */
  widened: boolean
}

/** Pixels past the edge of the bitmap that a widened clip rectangle keeps clear, for the pen that closes what it cuts. */
const PEN_ROOM = 16

/**
 * The clip rectangle with the sides that lie on the edge of the canvas, or beyond it, moved out
 * past the edge of the bitmap; null when no side moves or the context is turned.
 */
function roomFor(clip: Box, base: Matrix, width: number, height: number, mx: number, my: number): Box | null {
  const [a, b, c, d, e, f] = base
  if (b || c || !a || !d) return null
  const out = clip.slice() as Box
  let moved = false
  // Along x, then along y: the canvas and the bitmap in the projection's output, and a device pixel.
  for (const [k, scale, shift, size, margin] of [[0, a, e, width, mx], [1, d, f, height, my]] as const) {
    const pixel = 1 / Math.abs(scale), edge0 = Math.min(-shift / scale, (size - shift) / scale), edge1 = Math.max(-shift / scale, (size - shift) / scale)
    const far0 = edge0 - (margin + PEN_ROOM) * pixel, far1 = edge1 + (margin + PEN_ROOM) * pixel
    if (clip[k] <= edge0 + pixel && clip[k] > far0) {out[k] = far0; moved = true}
    if (clip[k + 2] >= edge1 - pixel && clip[k + 2] < far1) {out[k + 2] = far1; moved = true}
  }
  return moved && out.every(Number.isFinite) ? out : null
}

/**
 * Keeps a finished map drawing as a bitmap, with a margin around the canvas. Drawing the same
 * view again (a hover, another overlay on top) copies the bitmap; while the view moves, the
 * bitmap is moved and scaled with it and painted afresh only when what it holds no longer covers
 * the canvas or is stretched too far. This holds for every d3 projection whose rotation and
 * clipping stay the same: panning and zooming such a map moves and scales its picture.
 *
 * Draw what follows the pointer (hover and selection outlines, markers) after `draw`, outside
 * `paint`, and put everything else that `paint` depends on into `key`.
 */
export function createViewRaster(options: ViewRasterOptions = {}): ViewRaster {
  const margin = Math.max(0, options.margin ?? 0.25), maxStretch = Math.max(1, options.maxStretch ?? 2)
  let kept: Kept | null = null
  /** `draw` on `ctx`, or with no context `prepare` for a canvas of this size and transform. */
  const run = (ctx: Painter | null, width: number, height: number, base: Matrix, projection: GeoProjection, paint: (target: Painter) => void, state: ViewRasterState): 'painted' | 'reused' => {
    const fixed = fixedKey(projection), samples = samplesOf(projection), clip = clipOf(projection)
    // Whether this view is the kept one moved in the plane: then a bitmap can follow it, now or next time.
    let follows = false
    if (kept && kept.samples && samples && Object.is(kept.key, state.key) && kept.fixed === fixed && kept.width === width && kept.height === height && kept.base.every((v, k) => v === base[k])) {
      const move = mapBetween(kept.samples, samples)
      if (move) {
        follows = true
        const still = Math.abs(move[0] - 1) <= 1e-9 && Math.abs(move[3] - 1) <= 1e-9 && Math.abs(move[1]) <= 1e-9 && Math.abs(move[2]) <= 1e-9 && Math.abs(move[4]) <= 1e-6 && Math.abs(move[5]) <= 1e-6
        if (still) {
          // A view at rest is the picture of a fresh drawing: a bitmap painted with room around the canvas is not.
          if (state.moving || !kept.widened) {
            if (ctx) {ctx.save(); ctx.resetTransform(); ctx.drawImage(kept.canvas, -kept.mx, -kept.my); ctx.restore()}
            return 'reused'
          }
        } else {
          const stretch = Math.sqrt(Math.abs(move[0] * move[3] - move[1] * move[2]))
          const inverse = inverseOf(base), moveBack = inverseOf(move)
          if (ctx && state.moving && stretch <= maxStretch && stretch >= 1 / maxStretch && inverse && moveBack) {
            // What the canvas has to show, in this view's output: all of it, or what the clip rectangle leaves of it.
            const seen = canvasIn(inverse, width, height), straight = !base[1] && !base[2]
            let need = seen.corners, cut: Box | null = null
            if (clip) {
              const x0 = Math.max(clip[0], seen.box[0]), y0 = Math.max(clip[1], seen.box[1]), x1 = Math.min(clip[2], seen.box[2]), y1 = Math.min(clip[3], seen.box[3])
              if (!straight || x0 > seen.box[0] || y0 > seen.box[1] || x1 < seen.box[2] || y1 < seen.box[3]) cut = [x0, y0, x1, y1]
              if (straight) need = x0 < x1 && y0 < y1 ? [x0, y0, x1, y0, x1, y1, x0, y1] : []
            }
            // Each such point, in the output of the kept view: within what was painted there and within the bitmap.
            const slackX = 0.5 * (Math.abs(inverse[0]) + Math.abs(inverse[2])), slackY = 0.5 * (Math.abs(inverse[1]) + Math.abs(inverse[3]))
            let held = true
            for (let k = 0; k < need.length; k += 2) {
              const x = moveBack[0] * need[k] + moveBack[2] * need[k + 1] + moveBack[4], y = moveBack[1] * need[k] + moveBack[3] * need[k + 1] + moveBack[5]
              if (kept.clip && !(x >= kept.clip[0] - slackX && y >= kept.clip[1] - slackY && x <= kept.clip[2] + slackX && y <= kept.clip[3] + slackY)) held = false
              const u = base[0] * x + base[2] * y + base[4] + kept.mx, v = base[1] * x + base[3] * y + base[5] + kept.my
              if (!(u >= -0.5 && v >= -0.5 && u <= kept.canvas.width + 0.5 && v <= kept.canvas.height + 0.5)) held = false
            }
            if (held) {
              // Bitmap pixels to canvas pixels: back to the output of the earlier view, on to that of this one.
              const placed = new DOMMatrix(base).multiply(new DOMMatrix(move)).multiply(new DOMMatrix(base).inverse()).translate(-kept.mx, -kept.my)
              ctx.save()
              // The bitmap moved along must not show beyond this view's clip rectangle.
              if (cut) {ctx.beginPath(); ctx.rect(cut[0], cut[1], Math.max(0, cut[2] - cut[0]), Math.max(0, cut[3] - cut[1])); ctx.clip()}
              ctx.setTransform(placed); ctx.drawImage(kept.canvas, 0, 0); ctx.restore()
              return 'reused'
            }
          }
        }
      }
    }
    const mx = Math.round(width * margin), my = Math.round(height * margin), w = width + 2 * mx, h = height + 2 * my
    let canvas = kept?.canvas
    if (!canvas || canvas.width !== w || canvas.height !== h) {
      if (typeof OffscreenCanvas !== 'undefined') canvas = new OffscreenCanvas(w, h)
      else {canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h}
    }
    const target = canvas.getContext('2d') as Painter
    kept = null
    target.setTransform(1, 0, 0, 1, 0, 0)
    target.clearRect(0, 0, w, h)
    target.save()
    target.setTransform(base[0], base[1], base[2], base[3], base[4] + mx, base[5] + my)
    // Room around the canvas pays when the next view can use it: when this one follows the last by a move in the plane.
    const given = clip && state.moving && follows ? clipExtentOf(projection) : null
    const room = given && clip ? roomFor(clip, base, width, height, mx, my) : null
    let painted = clip, widened = false
    try {
      if (room) {
        const settings = projection as unknown as {clipExtent(extent: [[number, number], [number, number]]): unknown}
        settings.clipExtent([[room[0], room[1]], [room[2], room[3]]])
        const now = clipOf(projection)
        if (now && now.every((v, k) => v === room[k])) {painted = room; widened = true}
      }
      paint(target)
    } finally {
      target.restore()
      if (room && given) (projection as unknown as {clipExtent(extent: [[number, number], [number, number]]): unknown}).clipExtent(given)
    }
    kept = {canvas, key: state.key, fixed, samples, width, height, base, mx, my, clip: painted, widened}
    if (ctx) {ctx.save(); ctx.resetTransform(); ctx.drawImage(canvas, -mx, -my); ctx.restore()}
    return 'painted'
  }
  return {
    draw(ctx, projection, paint, state = {}) {
      const m = ctx.getTransform()
      return run(ctx, ctx.canvas.width, ctx.canvas.height, [m.a, m.b, m.c, m.d, m.e, m.f], projection, paint, state)
    },
    prepare(projection, paint, {width, height, transform: m, key}) {
      return run(null, width, height, m ? [m.a, m.b, m.c, m.d, m.e, m.f] : [1, 0, 0, 1, 0, 0], projection, paint, {key})
    },
    clear() {kept = null},
  }
}
