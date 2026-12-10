import {geoPath, type GeoPermissibleObjects, type GeoProjection} from 'd3-geo'
import {timeSlicer, type SliceOptions} from '../data/slices'
import {projectionKey} from './regionDraw'

// Paths of arbitrary features (points, lines, polygons and their Multi types, features and collections of them) as
// Path2D objects, built by d3 writing into the Path2D as it would write into a canvas: the same moveTo, lineTo, arc
// and closePath calls, so filling or stroking the path draws the pixels of drawing through d3 into the context.

export interface FeaturePathOptions {
  /** The radius d3 draws a point with, in pixels of the projection's output. Default 4.5, as d3's. */
  pointRadius?: number
}
export interface WarmFeatureOptions extends FeaturePathOptions, SliceOptions {}

interface Kept {key: string; path: Path2D}
/** One path per object: that of the last projection it was drawn under. */
const kept = new WeakMap<object, Kept>()
/** Points spread over the globe (and over a plane frame near its origin) whose place tells one projection from another. */
const BOX = [-150, -60, 150, 60]

function keyOf(projection: GeoProjection, radius: number) {
  return projectionKey(projection, BOX) + '|r' + radius
}
function build(projection: GeoProjection, radius: number, object: GeoPermissibleObjects): Path2D {
  const path = new Path2D()
  geoPath(projection, path as unknown as CanvasRenderingContext2D).pointRadius(radius)(object)
  return path
}

/**
 * The paths of objects under a projection as it is now. The returned function gives the Path2D of a GeoJSON
 * geometry, feature or collection (the empty path for what the projection clips away), the same object each time
 * for the same input object while the projection draws the same. Filling or stroking it on a context with the
 * transform it is used under draws exactly the pixels of `geoPath(projection, ctx)(object)` followed by the same
 * fill or stroke, for d3 writes the same calls into it. Paths are kept per input object (by identity, weakly) and
 * hold for one projection at a time: a projection that was moved, turned, zoomed or clipped otherwise gets new
 * ones, and another projection object that draws the same finds them. Make the function again after the
 * projection changes; a function kept past a change gives the paths of the projection as it was when it was made.
 *
 * Do not change an object after its path is made: the path is found by the object, not by its coordinates.
 */
export function featurePaths(projection: GeoProjection, options: FeaturePathOptions = {}): (object: GeoPermissibleObjects) => Path2D {
  const radius = options.pointRadius ?? 4.5, key = keyOf(projection, radius)
  return object => {
    const found = kept.get(object)
    if (found && found.key === key) return found.path
    const path = build(projection, radius, object)
    kept.set(object, {key, path})
    return path
  }
}

/**
 * Builds the paths `featurePaths` gives for these objects in time slices, so that a later frame only fills and
 * strokes them. Resolves to true when every path is ready for the projection as it is at the end, and to false when
 * the projection changed meanwhile (those paths are then of no use to it). Aborting `signal` rejects with its
 * reason.
 */
export async function warmFeaturePaths(projection: GeoProjection, objects: Iterable<GeoPermissibleObjects>, options: WarmFeatureOptions = {}): Promise<boolean> {
  const radius = options.pointRadius ?? 4.5, key = keyOf(projection, radius)
  const pause = timeSlicer(options)
  for (const object of objects) {
    const found = kept.get(object)
    if (!found || found.key !== key) kept.set(object, {key, path: build(projection, radius, object)})
    const turn = pause()
    if (turn) {
      await turn
      if (keyOf(projection, radius) !== key) return false
    }
  }
  return keyOf(projection, radius) === key
}
