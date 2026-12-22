import {geoPath, type GeoPermissibleObjects, type GeoProjection} from 'd3-geo'
import type {Polygon} from '../core/geojson'
import {timeSlicer, type SliceOptions} from '../data/slices'
import {isSpherical, projectionKey} from './regionDraw'
import {polarKey, woundForSphere, type PolarRings} from './regions'

// Paths of arbitrary features (points, lines, polygons and their Multi types, features and collections of them) as
// Path2D objects, built by d3 writing into the Path2D as it would write into a canvas: the same moveTo, lineTo, arc
// and closePath calls, so filling or stroking the path draws the pixels of drawing through d3 into the context.

export interface FeaturePathOptions {
  /** The radius d3 draws a point with, in pixels of the projection's output. Default 4.5, as d3's. */
  pointRadius?: number
  /**
   * Give d3 the polygons as their rings run. By default (since 0.16.0, #97), under a projection of a sphere, every
   * Polygon and MultiPolygon is drawn as the area inside its outline whichever way its rings run, as `drawRegions`
   * draws regions: a copy is wound for d3 (outlines clockwise, holes counter-clockwise) by the planar turn of each ring,
   * so that GeoJSON as RFC 7946 winds it (outlines counter-clockwise) and as `decodeRecords` returns it is not drawn as
   * the rest of the globe. Set this for a polygon that is meant to cover more than half the globe, wound for d3.
   */
  asWound?: boolean
  /**
   * How a ring that winds round a pole is read (0.18.0, `PolarRings`): default `nearer`, the cap round the nearer pole
   * or the band between two such rings; `d3` as d3 reads it; `north` or `south` the cap round that pole, or a function
   * that chooses per geometry (0.19.0, #125); false by its planar turn, as before 0.18.0.
   */
  polar?: PolarRings
}
export interface WarmFeatureOptions extends FeaturePathOptions, SliceOptions {}

interface Kept {key: string; path: Path2D}
/** One path per object: that of the last projection it was drawn under. */
const kept = new WeakMap<object, Kept>()
/** Points spread over the globe (and over a plane frame near its origin) whose place tells one projection from another. */
const BOX = [-150, -60, 150, 60]

function keyOf(projection: GeoProjection, radius: number, asWound: boolean | undefined, polar: PolarRings = 'nearer') {
  return projectionKey(projection, BOX) + '|r' + radius + (asWound ? '|w' : polarKey(polar))
}
type Any = {type?: string; geometry?: Any; features?: Any[]; geometries?: Any[]}
/** An object with its polygons wound for d3 on a sphere (`woundForSphere`); the object itself when nothing changes. */
function wound(object: Any, polar?: PolarRings): Any {
  if (!object || typeof object !== 'object') return object
  switch (object.type) {
    case 'Polygon': case 'MultiPolygon': return woundForSphere(object as Polygon, polar)
    case 'Feature': {
      const geometry = object.geometry && wound(object.geometry, polar)
      return geometry === object.geometry ? object : {...object, geometry}
    }
    case 'FeatureCollection': case 'GeometryCollection': {
      const key = object.type === 'FeatureCollection' ? 'features' : 'geometries', list = object[key] ?? []
      let changed = false
      const out = list.map(item => {const next = wound(item, polar); if (next !== item) changed = true; return next})
      return changed ? {...object, [key]: out} : object
    }
  }
  return object
}
function build(projection: GeoProjection, radius: number, asWound: boolean | undefined, object: GeoPermissibleObjects, polar?: PolarRings): Path2D {
  const path = new Path2D()
  geoPath(projection, path as unknown as CanvasRenderingContext2D).pointRadius(radius)(asWound || !isSpherical(projection) ? object : wound(object as Any, polar) as GeoPermissibleObjects)
  return path
}

/**
 * The paths of objects under a projection as it is now. The returned function gives the Path2D of a GeoJSON
 * geometry, feature or collection (the empty path for what the projection clips away), the same object each time
 * for the same input object while the projection draws the same. Filling or stroking it on a context with the
 * transform it is used under draws exactly the pixels of `geoPath(projection, ctx)(object)` followed by the same
 * fill or stroke, for d3 writes the same calls into it, but that under a projection of a sphere the polygons are
 * those inside their outlines whichever way their rings run (`asWound` leaves them to d3, as before 0.16.0). Paths are kept per input object (by identity, weakly) and
 * hold for one projection at a time: a projection that was moved, turned, zoomed or clipped otherwise gets new
 * ones, and another projection object that draws the same finds them. Make the function again after the
 * projection changes; a function kept past a change gives the paths of the projection as it was when it was made.
 *
 * Do not change an object after its path is made: the path is found by the object, not by its coordinates.
 */
export function featurePaths(projection: GeoProjection, options: FeaturePathOptions = {}): (object: GeoPermissibleObjects) => Path2D {
  const radius = options.pointRadius ?? 4.5, asWound = options.asWound, polar = options.polar, key = keyOf(projection, radius, asWound, polar)
  return object => {
    const found = kept.get(object)
    if (found && found.key === key) return found.path
    const path = build(projection, radius, asWound, object, polar)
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
  const radius = options.pointRadius ?? 4.5, asWound = options.asWound, polar = options.polar, key = keyOf(projection, radius, asWound, polar)
  const pause = timeSlicer(options)
  for (const object of objects) {
    const found = kept.get(object)
    if (!found || found.key !== key) kept.set(object, {key, path: build(projection, radius, asWound, object, polar)})
    const turn = pause()
    if (turn) {
      await turn
      if (keyOf(projection, radius, asWound, polar) !== key) return false
    }
  }
  return keyOf(projection, radius, asWound, polar) === key
}
