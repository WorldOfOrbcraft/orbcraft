import {geoStream, type GeoProjection, type GeoStream} from 'd3-geo'
import type {Geometry} from '../core/geojson'
import type {Pixel} from '../core/types'
import type {PickHit, Picker} from './pick'
import {pointInFlatRings} from '../geometry/planar'

// Picking without a canvas (0.19.0, #126): the shapes of geometries on screen as d3 draws them (clipped, cut and
// resampled by the projection's stream, as `featurePaths`, `drawRegions` and an SVG `d` from `geoPath` are), and a
// planar even-odd test of a pixel against them. The answer is the canvas's `isPointInPath(path, x, y, 'evenodd')` of
// the same path, with no context: it serves maps drawn as SVG or DOM, a Worker, a server and tests in Bun.
//
// Pixels are the CSS pixels of the projection's output, as everywhere in `./overlays/pick`.

/** An area on screen: closed rings of x, y pairs (CSS pixels). The rings of one area fill by the even-odd rule. */
export interface ScreenArea {rings: readonly ArrayLike<number>[]}

/** A geometry on screen as d3 draws it: closed rings of its polygons, open runs of its lines, and its points. */
export interface ScreenShape {
  /** Closed rings (the first point is not repeated) of the polygons, as clipped by the projection. */
  rings: Float64Array[]
  /** Runs of the lines. */
  lines: Float64Array[]
  /** x, y pairs of the points that are shown. */
  points: Float64Array
}

/**
 * Whether x, y lies inside the rings by the even-odd rule (a ring is closed from its last point to its first). An alias
 * of `pointInFlatRings` of `/geometry/planar` (0.23.0), whose ring boxes `pickLine` shares.
 */
export const insideRings: (rings: readonly ArrayLike<number>[], x: number, y: number) => boolean = pointInFlatRings

/**
 * The topmost (last) area whose rings hold the pixel by the even-odd rule, with distance 0; null when none does. The
 * boxes of the rings are kept after the first pick, so a hover over thousands of areas tests only those under it. The
 * tolerance does not apply (an area is found inside it), as with `pathPicker`.
 */
export function pickArea<T extends ScreenArea>(areas: readonly T[], [x, y]: Pixel): PickHit<T> | null {
  for (let i = areas.length - 1; i >= 0; i--) if (insideRings(areas[i].rings, x, y)) return {item: areas[i], kind: 'area', distance: 0}
  return null
}
/** Picker of screen areas (`pickArea`): no canvas. */
export function areaPicker<T extends ScreenArea>(areas: readonly T[]): Picker<T> {
  return pixel => pickArea(areas, pixel)
}

/**
 * A geometry on screen under a projection: what d3 draws of it, clipped and cut where the projection cuts (the
 * antimeridian, the far side of a globe, the clip extent) and resampled as d3 resamples. The rings are those d3
 * closes with `closePath`, so `insideRings` of them answers as the canvas fills the path. `{type: 'Sphere'}` gives
 * the outline of the projection's world.
 */
export function screenShape(projection: GeoProjection, geometry: Geometry | {type: 'Sphere'}): ScreenShape {
  const rings: Float64Array[] = [], lines: Float64Array[] = [], points: number[] = []
  let run: number[] = [], polygon = false, line = false
  const sink: GeoStream = {
    point(x, y) {if (line) run.push(x, y); else points.push(x, y)},
    lineStart() {line = true; run = []},
    lineEnd() {
      line = false
      if (polygon) {if (run.length >= 6) rings.push(Float64Array.from(run))} else if (run.length >= 4) lines.push(Float64Array.from(run))
      run = []
    },
    polygonStart() {polygon = true},
    polygonEnd() {polygon = false},
    sphere() {},
  }
  geoStream(geometry as Parameters<typeof geoStream>[0], projection.stream(sink))
  return {rings, lines, points: Float64Array.from(points)}
}
