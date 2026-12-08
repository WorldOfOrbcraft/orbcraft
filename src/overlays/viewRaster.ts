import type {GeoProjection} from 'd3-geo'

type Painter = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D
type Matrix = [number, number, number, number, number, number]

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
export interface ViewRaster {
  /**
   * Shows what `paint` draws for a projection. `paint` receives a context prepared like `ctx`
   * (same transform, a larger canvas) and draws as it would on `ctx`. The bitmap is shown again
   * without painting when the projection and the key are those of the last paint, and moved
   * and scaled while `moving` as long as it covers the canvas.
   */
  draw(ctx: Painter, projection: GeoProjection, paint: (target: Painter) => void, state?: ViewRasterState): 'painted' | 'reused'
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
}

/**
 * Keeps a finished map drawing as a bitmap, with a margin around the canvas. Drawing the same
 * view again (a hover, another overlay on top) copies the bitmap; while the view moves, the
 * bitmap is moved and scaled with it and painted afresh only when it no longer covers the
 * canvas or is stretched too far. This holds for every d3 projection whose rotation and
 * clipping stay the same: panning and zooming such a map moves and scales its picture.
 *
 * Draw what follows the pointer (hover and selection outlines, markers) after `draw`, outside
 * `paint`, and put everything else that `paint` depends on into `key`.
 */
export function createViewRaster(options: ViewRasterOptions = {}): ViewRaster {
  const margin = Math.max(0, options.margin ?? 0.25), maxStretch = Math.max(1, options.maxStretch ?? 2)
  let kept: Kept | null = null
  return {
    draw(ctx, projection, paint, state = {}) {
      const {width, height} = ctx.canvas
      const m = ctx.getTransform(), base: Matrix = [m.a, m.b, m.c, m.d, m.e, m.f]
      const fixed = fixedKey(projection), samples = samplesOf(projection)
      if (kept && kept.samples && samples && Object.is(kept.key, state.key) && kept.fixed === fixed && kept.width === width && kept.height === height && kept.base.every((v, k) => v === base[k])) {
        const move = mapBetween(kept.samples, samples)
        if (move) {
          const still = Math.abs(move[0] - 1) <= 1e-9 && Math.abs(move[3] - 1) <= 1e-9 && Math.abs(move[1]) <= 1e-9 && Math.abs(move[2]) <= 1e-9 && Math.abs(move[4]) <= 1e-6 && Math.abs(move[5]) <= 1e-6
          if (still) {
            ctx.save(); ctx.resetTransform(); ctx.drawImage(kept.canvas, -kept.mx, -kept.my); ctx.restore()
            return 'reused'
          }
          const stretch = Math.sqrt(Math.abs(move[0] * move[3] - move[1] * move[2]))
          if (state.moving && stretch <= maxStretch && stretch >= 1 / maxStretch) {
            // Bitmap pixels to canvas pixels: back to the output of the earlier view, on to that of this one.
            const placed = new DOMMatrix(base).multiply(new DOMMatrix(move)).multiply(new DOMMatrix(base).inverse()).translate(-kept.mx, -kept.my)
            const back = placed.inverse()
            let covered = Number.isFinite(back.a)
            for (const [x, y] of [[0, 0], [width, 0], [0, height], [width, height]]) {
              const u = back.a * x + back.c * y + back.e, v = back.b * x + back.d * y + back.f
              if (!(u >= -0.5 && v >= -0.5 && u <= kept.canvas.width + 0.5 && v <= kept.canvas.height + 0.5)) covered = false
            }
            if (covered) {
              ctx.save(); ctx.setTransform(placed); ctx.drawImage(kept.canvas, 0, 0); ctx.restore()
              return 'reused'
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
      try {paint(target)} finally {target.restore()}
      kept = {canvas, key: state.key, fixed, samples, width, height, base, mx, my}
      ctx.save(); ctx.resetTransform(); ctx.drawImage(canvas, -mx, -my); ctx.restore()
      return 'painted'
    },
    clear() {kept = null},
  }
}
