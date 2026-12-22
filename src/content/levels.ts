import type {LineString, MultiLineString, MultiPolygon, Polygon, Position} from '../core/geojson'
import type {RegionLayer} from './types'
import {encodeRegionTopology, SHARED_REGION_ENCODING_FORMAT, type EncodingCheck} from './encode'
import {encodeRecords, RECORD_ENCODING_FORMAT, type GeometryRecord, type RecordGeometry} from './encodeRecords'
import {rankRegionTopology, topologyAtLevel} from './simplify'
import {buildRegionTopology} from './topology'
import {douglasPeucker, keepThirdCorner, keptPoints} from '../geometry/simplify'

/**
 * Coarse and full files of one map (#104, `/content/levels`): the same content encoded at several levels of detail,
 * each a file of its own, so a page loads a small coarse file first and the finer ones only when the view is zoomed
 * in far enough to show their detail. `encodeDetailSet` writes the files and a small manifest (`DetailSet`);
 * `chooseDetailLevel` picks a level for a pixel size and `createDetailLoader` loads levels as the view asks for them,
 * showing what is loaded meanwhile.
 *
 * What a level holds is the encoder's business (`DetailEncoder`): `regionDetailEncoder` thins region partitions once
 * for every level (`rankRegionTopology`, shared boundaries stay shared and every level is a valid partition) and
 * writes `orbcraft.regions` files; `recordDetailEncoder` thins each geometry of `orbcraft.records/v1` on its own. A
 * third party adds a format by writing a `DetailEncoder` (a `format` name and an `encode` that returns one file per
 * level); the manifest, the choice of level and the loader work for every encoder, and the loader decodes through the
 * caller's `load`, so it never imports a decoder. Tolerances and pixel sizes are frame units (degrees on a sphere
 * frame). Inputs are never modified.
 */

export const DETAIL_SET_FORMAT = 'orbcraft.detail-set/v1'
/** What a level asks of the encoder. */
export interface DetailLevelSpec {
  /** Largest distance (frame units) a boundary may move when thinned; 0 keeps every point (the full file). */
  tolerance: number
  /** Decimal places of the coordinates (the encoder's `digits`); default exact. */
  digits?: number
}
export interface DetailSetLevel extends DetailLevelSpec {
  /** Name of the level's file. */
  file: string
  /** Size of the file in bytes. */
  bytes: number
}
/** The manifest of a set of files: levels from the coarsest (largest tolerance) to the finest. */
export interface DetailSet {
  format: typeof DETAIL_SET_FORMAT
  /** The format of every file of the set (the encoder's `format`). */
  encoding: string
  levels: DetailSetLevel[]
}
/** Writes one input at several levels of detail. */
export interface DetailEncoder<T> {
  /** The format of the files it writes (`orbcraft.regions/v2`, `orbcraft.records/v1`, a third party's own). */
  format: string
  /** One file per level, in the order of `levels`. */
  encode(input: T, levels: readonly DetailLevelSpec[]): Uint8Array[]
}
export interface DetailSetOptions {
  /** File names are `${name}-${k}${extension}`, k from 0 (the coarsest). Defaults `detail` and `.bin`. */
  name?: string
  extension?: string
}

/** The files of `input` at each level and their manifest; levels are put in order from the coarsest. */
export function encodeDetailSet<T>(input: T, encoder: DetailEncoder<T>, levels: readonly DetailLevelSpec[], options: DetailSetOptions = {}): {set: DetailSet; files: Uint8Array[]} {
  if (!levels.length) throw new RangeError('encodeDetailSet: at least one level is needed')
  const seen = new Set<number>()
  for (const level of levels) {
    if (!(level.tolerance >= 0) || !Number.isFinite(level.tolerance)) throw new RangeError('encodeDetailSet: a tolerance must be 0 or a positive number')
    if (seen.has(level.tolerance)) throw new RangeError(`encodeDetailSet: two levels have tolerance ${level.tolerance}`)
    seen.add(level.tolerance)
  }
  const ordered = levels.slice().sort((a, b) => b.tolerance - a.tolerance)
  const files = encoder.encode(input, ordered)
  if (files.length !== ordered.length) throw new RangeError('encodeDetailSet: the encoder returned a different number of files')
  const name = options.name ?? 'detail', extension = options.extension ?? '.bin'
  return {
    set: {format: DETAIL_SET_FORMAT, encoding: encoder.format, levels: ordered.map((level, k) => ({...level, file: `${name}-${k}${extension}`, bytes: files[k].length}))},
    files,
  }
}

/**
 * Frame units per pixel at the centre of a d3 projection of a sphere frame in degrees: `scale` is pixels per radian
 * there, as d3's projections define it.
 */
export function degreesPerPixel(scale: number): number {
  return 180 / (Math.PI * scale)
}

/**
 * The level to draw at a pixel size (frame units per pixel): the coarsest whose tolerance is at most `pixels`
 * pixels (default 1), so no thinning shows; the finest when none is that fine.
 */
export function chooseDetailLevel(set: Pick<DetailSet, 'levels'>, pixelSize: number, pixels = 1): number {
  const limit = pixelSize * pixels, levels = set.levels
  for (let k = 0; k < levels.length; k++) if (levels[k].tolerance <= limit) return k
  return levels.length - 1
}

export interface DetailLoader<D> {
  /**
   * What to draw at a pixel size now: the chosen level when it is loaded, else the loaded level nearest to it, or
   * null before any has loaded. Starts loading the chosen level (and the coarsest, when nothing is loaded yet).
   */
  at(pixelSize: number): {level: number; data: D} | null
  /** The data of a level, loading it once. */
  load(level: number): Promise<D>
  /** The level `at` would choose for a pixel size. */
  choose(pixelSize: number): number
}
export interface DetailLoaderOptions<D> {
  /** Passed to `chooseDetailLevel`. Default 1. */
  pixels?: number
  /** Called when a level has loaded (redraw then). */
  onLoad?(level: number, data: D): void
  /** Called when a load started by `at` fails; the level is tried again by the next `at` that wants it. */
  onError?(level: number, error: unknown): void
}
/**
 * Loads the levels of a set as the view asks for them. `load` fetches and decodes one level's file (for example
 * `fetch(base + level.file)` then `decodeRegionLayers`), so the loader works for every encoding.
 */
export function createDetailLoader<D>(set: Pick<DetailSet, 'levels'>, load: (level: DetailSetLevel, index: number) => Promise<D>, options: DetailLoaderOptions<D> = {}): DetailLoader<D> {
  const data: (D | undefined)[] = new Array(set.levels.length), done = new Uint8Array(set.levels.length)
  const pending = new Map<number, Promise<D>>()
  const loadLevel = (k: number): Promise<D> => {
    if (!(k >= 0 && k < set.levels.length) || !Number.isInteger(k)) return Promise.reject(new RangeError(`no detail level ${k}`))
    if (done[k]) return Promise.resolve(data[k] as D)
    let promise = pending.get(k)
    if (!promise) {
      promise = load(set.levels[k], k).then(value => {
        data[k] = value; done[k] = 1; pending.delete(k)
        options.onLoad?.(k, value)
        return value
      }, error => {pending.delete(k); throw error})
      pending.set(k, promise)
    }
    return promise
  }
  const start = (k: number) => {if (!done[k] && !pending.has(k)) loadLevel(k).catch(error => options.onError?.(k, error))}
  const choose = (pixelSize: number) => chooseDetailLevel(set, pixelSize, options.pixels)
  return {
    choose,
    load: loadLevel,
    at(pixelSize) {
      const wanted = choose(pixelSize)
      if (done[wanted]) return {level: wanted, data: data[wanted] as D}
      if (wanted > 0 && !done.includes(1)) start(0)
      start(wanted)
      for (let d = 1; d < set.levels.length; d++) {
        // The nearest loaded level, the finer one first at equal distance (it is loaded already and shows more).
        if (wanted + d < set.levels.length && done[wanted + d]) return {level: wanted + d, data: data[wanted + d] as D}
        if (wanted - d >= 0 && done[wanted - d]) return {level: wanted - d, data: data[wanted - d] as D}
      }
      return null
    },
  }
}

export interface RegionDetailOptions {
  /** Vertices closer than this (frame units) are one vertex. Default 1e-9. */
  tolerance?: number
  /** Passed to `encodeRegionTopology`. */
  version?: 1 | 2
  /** Passed to `encodeRegionTopology` (`roundingGuard` from `/content/repair` mends what rounding breaks). */
  verify?: EncodingCheck
}
/**
 * Region layers (a partition, its hierarchy levels, its time slices) in `orbcraft.regions` files, read with
 * `decodeRegionLayers` or `decodeRegionTopology`. The topology is built and ranked once for all levels; every level
 * is a valid partition with the neighbours of the source, a boundary shared by regions or layers is thinned once,
 * and the full level (tolerance 0) is what `encodeRegionLayers` writes.
 */
export function regionDetailEncoder(options: RegionDetailOptions = {}): DetailEncoder<RegionLayer | readonly RegionLayer[]> {
  return {
    format: SHARED_REGION_ENCODING_FORMAT,
    encode(input, levels) {
      const topology = buildRegionTopology(input, {tolerance: options.tolerance})
      const positive = levels.map(level => level.tolerance).filter(t => t > 0).sort((a, b) => a - b)
      const detail = positive.length ? rankRegionTopology(topology, positive) : null
      return levels.map(level => encodeRegionTopology(level.tolerance > 0 ? topologyAtLevel(topology, detail!, positive.indexOf(level.tolerance) + 1) : topology,
        {digits: level.digits, version: options.version, verify: options.verify}))
    },
  }
}

/**
 * Records (features, regions that may overlap) in `orbcraft.records/v1` files, read with `decodeRecords`. Each line
 * and ring is thinned on its own by Douglas–Peucker (a ring keeps at least three corners; points are kept), so
 * neighbouring geometries may part by up to the tolerance: for partitions use `regionDetailEncoder`. A geometry
 * that several records hold stays one object in every level.
 */
export function recordDetailEncoder<R extends GeometryRecord>(): DetailEncoder<readonly R[]> {
  return {
    format: RECORD_ENCODING_FORMAT,
    encode(records, levels) {
      return levels.map(level => {
        if (!(level.tolerance > 0)) return encodeRecords(records, {digits: level.digits})
        const thinned = new Map<RecordGeometry, RecordGeometry>()
        const out = records.map(record => {
          const geometry = record.geometry
          if (!geometry) return record
          let g = thinned.get(geometry)
          if (!g) thinned.set(geometry, g = thinGeometry(geometry, level.tolerance))
          return g === geometry ? record : {...record, geometry: g}
        })
        return encodeRecords(out, {digits: level.digits})
      })
    },
  }
}

function thinLine(line: Position[], tolerance: number): Position[] {
  if (line.length < 3) return line
  return keptPoints(line, douglasPeucker(line, tolerance))
}
function thinRing(ring: Position[], tolerance: number): Position[] {
  const n = ring.length
  if (n < 5) return ring
  // The point farthest from the first splits the ring into two lines; each is thinned, and a ring keeps three corners.
  return keptPoints(ring, keepThirdCorner(ring, douglasPeucker(ring, tolerance, {ring: true, count: n - 1})))
}
function thinGeometry(geometry: RecordGeometry, tolerance: number): RecordGeometry {
  switch (geometry.type) {
    case 'LineString': {const c = thinLine(geometry.coordinates, tolerance); return c === geometry.coordinates ? geometry : {...geometry, coordinates: c} as LineString}
    case 'MultiLineString': return {...geometry, coordinates: geometry.coordinates.map(line => thinLine(line, tolerance))} as MultiLineString
    case 'Polygon': return {...geometry, coordinates: geometry.coordinates.map(ring => thinRing(ring, tolerance))} as Polygon
    case 'MultiPolygon': return {...geometry, coordinates: geometry.coordinates.map(polygon => polygon.map(ring => thinRing(ring, tolerance)))} as MultiPolygon
    default: return geometry
  }
}
