// Hit testing of drawn paths (0.17.0, #108/#112), shared by `./overlays/pick` on the page and the Worker of
// `./raster`: no d3 here, so the Worker side does not grow by it.
//
// Pixels: the CSS pixels of the projection's output, which is where `drawRegions`, `featurePaths`, region painters and
// a Worker's `draw` build their paths, measured from the top left of the canvas. The test resets the context's
// transform first, so a canvas scaled for its device pixel ratio answers the same as one that is not: pass the CSS
// pixel (`event.offsetX`, or `clientX - rect.left`), never a device pixel.

/** A drawn path that a pick may find. `line` paths are found within `width / 2 + tolerance` of their stroke; others by their fill (even-odd). */
export interface PathHit {
  path: Path2D
  /** A line (stroked, not filled). Default false: an area. */
  line?: boolean
  /** The width the line is drawn with, in CSS pixels. Default 0. */
  width?: number
}
type HitContext = Pick<CanvasRenderingContext2D, 'save' | 'restore' | 'resetTransform' | 'isPointInPath' | 'isPointInStroke' | 'lineWidth' | 'lineCap' | 'lineJoin'>

/** The index of the topmost (last) path under the pixel, or -1. Lines are found within `tolerance` CSS pixels of their stroke. */
export function hitPath(ctx: HitContext, paths: readonly PathHit[], x: number, y: number, tolerance = 0): number {
  ctx.save()
  try {
    ctx.resetTransform()
    ctx.lineCap = 'round'; ctx.lineJoin = 'round'
    for (let i = paths.length - 1; i >= 0; i--) {
      const hit = paths[i]
      if (hit.line) {
        ctx.lineWidth = Math.max(1e-6, (hit.width ?? 0) + 2 * tolerance)
        if (ctx.isPointInStroke(hit.path, x, y)) return i
      } else if (ctx.isPointInPath(hit.path, x, y, 'evenodd')) return i
    }
    return -1
  } finally {ctx.restore()}
}
