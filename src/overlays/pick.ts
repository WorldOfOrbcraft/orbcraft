import {geoStream, type GeoProjection, type GeoStream} from 'd3-geo'
import type {Geometry} from 'geojson'
import type {Pixel} from '../core/types'
import {hitPath, type PathHit} from './pickPath'
import type {Region} from '../content/types'
import {pickArea, screenShape, type ScreenArea} from './pickShape'

// `./overlays/pick` (0.17.0, #108, #112): one hit test for points, lines and areas. Every picker takes a pixel and a
// tolerance and answers with what it found and how far it is; `pickFirst` asks pickers in order of priority (places
// before roads before regions, as maps do), `pickNearest` takes the closest of all. A picker is a function, so a page
// adds kinds of its own (a heat map's cells, a GPU layer's ids, a Worker's answer) without a change here.
//
// Pixels and tolerances are CSS pixels of the projection's output, measured from the top left of the canvas: the
// coordinates in which `drawRegions`, `featurePaths` and region painters build paths and in which `projection(point)`
// answers. The context's transform (device pixel ratio, a pan drawn by transform) is not applied to them.
//
// 0.19.0: pickers of different items mix (`PickedItem`, #114) and map (`mapPicker`); `pickAll` lists every answer;
// pickers that need no canvas (`shapePicker`, `areaPicker` of `./pickShape`) and one that asks the browser
// (`domPicker` of `./pickDom`) serve maps drawn as SVG or DOM (#126).

export type PickKind = 'point' | 'line' | 'area'
export interface PickHit<T> {
  item: T
  kind: PickKind
  /** CSS pixels from the pixel to the thing: 0 inside an area, to the edge of a point's disc or a line's stroke. */
  distance: number
}
/** Finds what lies under a pixel, within a tolerance in CSS pixels. */
export type Picker<T> = (pixel: Pixel, tolerance: number) => PickHit<T> | null

/** A point on screen: its pixel and the radius it is drawn with (default 0). */
export interface ScreenPoint {x: number; y: number; radius?: number}
/** A line on screen: runs of x, y pairs (CSS pixels), and the width it is drawn with (default 0). */
export interface ScreenLine {lines: readonly ArrayLike<number>[]; width?: number}

/**
 * The point nearest the pixel whose drawn disc comes within `tolerance` of it (the later of two as near: drawn on
 * top). Default tolerance 8, so small dots can be tapped with a finger.
 */
export function pickPoint<T extends ScreenPoint>(points: readonly T[], [x, y]: Pixel, tolerance = 8): PickHit<T> | null {
  let best = -1, distance = Infinity
  for (let i = 0; i < points.length; i++) {
    const p = points[i], d = Math.max(0, Math.hypot(p.x - x, p.y - y) - (p.radius ?? 0))
    if (d <= tolerance && d <= distance) {best = i; distance = d}
  }
  return best < 0 ? null : {item: points[best], kind: 'point', distance}
}

const boxes = new WeakMap<ArrayLike<number>, Float64Array>()
function boxOf(run: ArrayLike<number>): Float64Array {
  let box = boxes.get(run)
  if (!box) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (let k = 0; k + 1 < run.length; k += 2) {
      const px = run[k], py = run[k + 1]
      if (px < x0) x0 = px
      if (px > x1) x1 = px
      if (py < y0) y0 = py
      if (py > y1) y1 = py
    }
    boxes.set(run, box = Float64Array.of(x0, y0, x1, y1))
  }
  return box
}
/** The distance from x, y to a run of x, y pairs, or Infinity when it is farther than `within` by its box. */
function runDistance(run: ArrayLike<number>, x: number, y: number, within: number): number {
  const box = boxOf(run)
  if (x < box[0] - within || x > box[2] + within || y < box[1] - within || y > box[3] + within) return Infinity
  let best = Infinity
  if (run.length === 2) return Math.hypot(run[0] - x, run[1] - y)
  for (let k = 0; k + 3 < run.length; k += 2) {
    const ax = run[k], ay = run[k + 1], bx = run[k + 2], by = run[k + 3], dx = bx - ax, dy = by - ay
    const length = dx * dx + dy * dy
    const t = length > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length)) : 0
    const ex = ax + t * dx - x, ey = ay + t * dy - y, d = ex * ex + ey * ey
    if (d < best) best = d
  }
  return Math.sqrt(best)
}
/**
 * The line whose drawn stroke comes nearest the pixel, within `tolerance` CSS pixels (default 6): exact distances to
 * the segments, no canvas. The boxes of the runs are kept (per run array) after the first pick, so a hover over
 * thousands of lines tests only those near it. Make the runs with `screenLines` when the projection changes.
 */
export function pickLine<T extends ScreenLine>(lines: readonly T[], [x, y]: Pixel, tolerance = 6): PickHit<T> | null {
  let best = -1, distance = Infinity
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i], half = (line.width ?? 0) / 2
    for (const run of line.lines) {
      const d = Math.max(0, runDistance(run, x, y, tolerance + half) - half)
      if (d <= tolerance && d <= distance) {best = i; distance = d}
    }
  }
  return best < 0 ? null : {item: lines[best], kind: 'line', distance}
}

/**
 * The lines of a geometry on screen under a projection, as runs of x, y pairs in CSS pixels: what d3 draws of it,
 * clipped and cut where the projection cuts (the antimeridian, the far side of a globe) and resampled as d3 resamples.
 * Polygons give their rings. Points give nothing.
 */
export function screenLines(projection: GeoProjection, geometry: Geometry | {type: 'Sphere'}): Float64Array[] {
  const out: Float64Array[] = []
  let run: number[] = []
  const sink: GeoStream = {
    point(x, y) {run.push(x, y)},
    lineStart() {run = []},
    lineEnd() {if (run.length >= 4) out.push(Float64Array.from(run)); run = []},
    polygonStart() {},
    polygonEnd() {},
    sphere() {},
  }
  geoStream(geometry as Parameters<typeof geoStream>[0], projection.stream(sink))
  return out
}

/** Picker of screen points (`pickPoint`). */
export function pointPicker<T extends ScreenPoint>(points: readonly T[]): Picker<T> {
  return (pixel, tolerance) => pickPoint(points, pixel, tolerance)
}
/** Picker of screen lines (`pickLine`). */
export function linePicker<T extends ScreenLine>(lines: readonly T[]): Picker<T> {
  return (pixel, tolerance) => pickLine(lines, pixel, tolerance)
}
/**
 * Picker of drawn paths: what `drawRegions` returns ({region, path}), `featurePaths`, or any {path, line?, width?}.
 * Needs a 2D context to test with (any canvas, even one not shown). Distances are 0: a path hit tests in or out.
 */
export function pathPicker<T extends PathHit>(ctx: Parameters<typeof hitPath>[0], paths: readonly T[]): Picker<T> {
  return ([x, y], tolerance) => {
    const i = hitPath(ctx, paths, x, y, tolerance)
    return i < 0 ? null : {item: paths[i], kind: paths[i].line ? 'line' : 'area', distance: 0}
  }
}
/**
 * Picker of a region painter (`createRegionPainter(...).pick`): the region under the pixel by the source geometry, so
 * without a canvas and the same however the painter drew. The tolerance does not apply (a region is found inside it).
 */
export function regionPicker(painter: {pick(projection: GeoProjection, pixel: [number, number], options?: {depth?: number}): Region | null}, projection: GeoProjection, options?: {depth?: number}): Picker<Region> {
  return pixel => {
    const region = painter.pick(projection, [pixel[0], pixel[1]], options)
    return region ? {item: region, kind: 'area', distance: 0} : null
  }
}

/**
 * The item type of a list of pickers (0.19.0, #114): `Picker<Place> | Picker<Region>` gives `Place | Region`, so
 * `pickFirst` and `pickNearest` of pickers of different kinds answer with the union, with no type argument and no
 * adaptor.
 */
export type PickedItem<P> = P extends Picker<infer T> ? T : never

/**
 * The answer of the first picker that finds something: put them in order of priority (points, lines, areas). Default
 * tolerance 6. 0.19.0: pickers of different items may be mixed; the item is their union (`PickedItem`). An explicit
 * item type (`pickFirst<Item>(...)`) is still taken, as before.
 */
export function pickFirst<P extends readonly Picker<unknown>[]>(pickers: P, pixel: Pixel, tolerance?: number): PickHit<PickedItem<P[number]>> | null
export function pickFirst<T>(pickers: readonly Picker<T>[], pixel: Pixel, tolerance?: number): PickHit<T> | null
export function pickFirst(pickers: readonly Picker<unknown>[], pixel: Pixel, tolerance = 6): PickHit<unknown> | null {
  for (const picker of pickers) {
    const hit = picker(pixel, tolerance)
    if (hit) return hit
  }
  return null
}
/** The nearest of the answers of all pickers; of equal distance, the earlier picker's. Default tolerance 6. 0.19.0: mixes pickers as `pickFirst`. */
export function pickNearest<P extends readonly Picker<unknown>[]>(pickers: P, pixel: Pixel, tolerance?: number): PickHit<PickedItem<P[number]>> | null
export function pickNearest<T>(pickers: readonly Picker<T>[], pixel: Pixel, tolerance?: number): PickHit<T> | null
export function pickNearest(pickers: readonly Picker<unknown>[], pixel: Pixel, tolerance = 6): PickHit<unknown> | null {
  let best: PickHit<unknown> | null = null
  for (const picker of pickers) {
    const hit = picker(pixel, tolerance)
    if (hit && (!best || hit.distance < best.distance)) best = hit
  }
  return best
}
/**
 * 0.19.0: the answers of all pickers, nearest first (of equal distance, the earlier picker's): for a menu of what lies
 * under a crowded tap. Default tolerance 6.
 */
export function pickAll<P extends readonly Picker<unknown>[]>(pickers: P, pixel: Pixel, tolerance?: number): PickHit<PickedItem<P[number]>>[]
export function pickAll<T>(pickers: readonly Picker<T>[], pixel: Pixel, tolerance?: number): PickHit<T>[]
export function pickAll(pickers: readonly Picker<unknown>[], pixel: Pixel, tolerance = 6): PickHit<unknown>[] {
  const hits: PickHit<unknown>[] = []
  for (const picker of pickers) {
    const hit = picker(pixel, tolerance)
    if (hit) hits.push(hit)
  }
  // Array.prototype.sort is stable: equal distances keep the order of the pickers.
  return hits.sort((a, b) => a.distance - b.distance)
}

/**
 * 0.19.0 (#114): a picker whose items are mapped, e.g. to one shape for every kind (`{id, kind}`), or to the record a
 * screen item was made from. `map` returning null or undefined turns the hit down (the picker then answers null, and
 * `pickFirst` asks the next one). Kind and distance are kept.
 */
export function mapPicker<T, U>(picker: Picker<T>, map: (item: T, hit: PickHit<T>) => U | null | undefined): Picker<U> {
  return (pixel, tolerance) => {
    const hit = picker(pixel, tolerance)
    if (!hit) return null
    const item = map(hit.item, hit)
    return item === null || item === undefined ? null : {item, kind: hit.kind, distance: hit.distance}
  }
}

export interface ShapePickerOptions<T> {
  /** The geometry an item is drawn from (degrees, as for `featurePaths`); null to leave the item out. */
  geometry(item: T): Geometry | null | undefined
  /** The radius points are drawn with, CSS pixels. Default 0. */
  radius?: number | ((item: T) => number)
  /** The width lines are drawn with, CSS pixels. Default 0. */
  width?: number | ((item: T) => number)
}
/**
 * 0.19.0 (#126): a picker of items drawn from geometries, with no canvas: the geometries are put on screen under the
 * projection once (`screenShape`, at the first pick) and then picked as a map picks: points (`pickPoint`), else lines
 * (`pickLine`), else the topmost area holding the pixel (`pickArea`, even-odd). Items later in the list are drawn on
 * top. Make a new picker when the projection changes; one picker answers many hovers.
 */
export function shapePicker<T>(items: readonly T[], projection: GeoProjection, options: ShapePickerOptions<T>): Picker<T> {
  let points: (ScreenPoint & {item: T})[] | null = null, lines: (ScreenLine & {item: T})[] = [], areas: (ScreenArea & {item: T})[] = []
  const value = (option: number | ((item: T) => number) | undefined, item: T) => typeof option === 'function' ? option(item) : option ?? 0
  function build() {
    points = []
    for (const item of items) {
      const geometry = options.geometry(item)
      if (!geometry) continue
      const shape = screenShape(projection, geometry)
      if (shape.points.length) {
        const radius = value(options.radius, item)
        for (let k = 0; k < shape.points.length; k += 2) points.push({x: shape.points[k], y: shape.points[k + 1], radius, item})
      }
      if (shape.lines.length) lines.push({lines: shape.lines, width: value(options.width, item), item})
      if (shape.rings.length) areas.push({rings: shape.rings, item})
    }
  }
  return (pixel, tolerance) => {
    if (!points) build()
    const hit = pickPoint(points!, pixel, tolerance) ?? pickLine(lines, pixel, tolerance) ?? pickArea(areas, pixel)
    return hit && {item: hit.item.item, kind: hit.kind, distance: hit.distance}
  }
}

export {insideRings, pickArea, areaPicker, screenShape, type ScreenArea, type ScreenShape} from './pickShape'
export {domPicker, type DomPickerOptions} from './pickDom'
export {hitPath, type PathHit}
