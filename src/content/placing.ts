import {polygonsOf} from './kernel'
import {regionLabelPoint} from './spatial'
import type {ContentRef, LocalizedText, Placement, PlacementBasis, PlaceRef, Region, RegionLayer} from './types'
import {RAD} from '../core/angles'
import {centralAngle, destinationByAngle, interpolateGreatCircle} from '../core/sphereMath'

/**
 * `/content/placing` (0.19.0): points of places from descriptions in words, as the editors of a
 * map-only atlas give them when the work has no coordinates to copy: "in northern Shurima, a
 * tenth of the way from its west end", "about 40 km north-east of Noxus", "between the two
 * fords", "the undercity below Piltover". Each point comes with its `Placement` (`inferred`
 * unless the description says otherwise) whose note is the description written out in English
 * and Chinese, so the reader can trace how the point was arrived at.
 *
 * Plane frames (`{shape: 'plane', unitM}`: plane units, metres per unit) and sphere frames
 * (`{shape: 'sphere', radiusM}`: east-positive longitude, north-positive latitude in degrees, an
 * explicit radius) are both supported. Distances are metres. Region tests are planar in the
 * frame's coordinates (on a sphere: in longitude and latitude, as regions are stored after
 * `splitAtAntimeridian`; rings around a pole are not supported). Since 0.20.0 a `relative` frame
 * (`{shape: 'relative', step}`, for a `WorldFrame` with `metric: false`) keeps directions and no
 * distances: places go `toward` a compass point of another by `step` units, and `beside` (which
 * needs metres) is refused.
 *
 * Extension point: `describers` add description kinds (`{kind: 'coast', ...}`) without changing
 * the library; a describer resolves a description to a point through the context (regions,
 * places already placed, the frame's own destination and distance) and writes it out.
 * Nothing here modifies its input.
 */

/** Eight and sixteen compass points; a number is a bearing in degrees clockwise from north. */
export type Compass = 'n' | 'nne' | 'ne' | 'ene' | 'e' | 'ese' | 'se' | 'sse' | 's' | 'ssw' | 'sw' | 'wsw' | 'w' | 'wnw' | 'nw' | 'nnw'
const COMPASS: readonly Compass[] = ['n', 'nne', 'ne', 'ene', 'e', 'ese', 'se', 'sse', 's', 'ssw', 'sw', 'wsw', 'w', 'wnw', 'nw', 'nnw']
const COMPASS_EN = ['north', 'north-north-east', 'north-east', 'east-north-east', 'east', 'east-south-east', 'south-east', 'south-south-east', 'south', 'south-south-west', 'south-west', 'west-south-west', 'west', 'west-north-west', 'north-west', 'north-north-west']
const COMPASS_ZH = ['北', '北偏东北', '东北', '东偏东北', '东', '东偏东南', '东南', '南偏东南', '南', '南偏西南', '西南', '西偏西南', '西', '西偏西北', '西北', '北偏西北']

/** The built-in descriptions. */
export type BuiltInPlaceDescription =
  /** The region's label point (its pole of inaccessibility). */
  | {kind: 'centre'}
  /** Tenths of the region's extent (bounding box): `across` from its west end, `up` from its south end, 0–10. */
  | {kind: 'tenths'; across: number; up: number}
  /** At a distance and bearing from a place already placed. */
  | {kind: 'beside'; of: string; bearing: Compass | number; distanceM: number}
  /** On the straight (plane) or great-circle (sphere) line between two places; `t` from `a` (default 0.5). */
  | {kind: 'between'; a: string; b: string; t?: number}
  /** At the point of another place, one level above (or `level` levels; negative: below). */
  | {kind: 'stacked'; on: string; level?: number}
  /** A position the work itself gives (basis `stated`). */
  | {kind: 'at'; position: readonly [number, number]}
  /**
   * 0.20.0: in a direction from a place, with no distance given ("north of Ulthar"): `steps`
   * (default 1) steps of the frame (`step` units of a relative frame, `stepM` metres otherwise).
   */
  | {kind: 'toward'; of: string; bearing: Compass | number; steps?: number}
/** A description: a built-in one or a kind a describer adds. */
export type PlaceDescription = BuiltInPlaceDescription | {kind: string; [field: string]: unknown}

/**
 * The editors' short forms of the built-in descriptions (0.24.0), as a data file writes them: `'centre'`,
 * `{across, up}` (tenths), `{beside, side, km}` or `{beside, side, m}`, `{between: [a, b], t?}`, `{stacked, level?}`,
 * `{at}` and `{toward, side, steps?}`. `placeDescribed` takes them wherever it takes a `PlaceDescription`;
 * `expandWhere` turns one into the description it stands for.
 */
export type PlaceShorthand =
  | 'centre'
  | {across: number; up: number}
  | {beside: string; side: Compass | number; km: number}
  | {beside: string; side: Compass | number; m: number}
  | {between: readonly [string, string]; t?: number}
  | {stacked: string; level?: number}
  | {at: readonly [number, number]}
  | {toward: string; side: Compass | number; steps?: number}

/**
 * The description a short form stands for (0.24.0, `PlaceShorthand`); a description with a `kind` is returned as it
 * is. A malformed short form throws a `RangeError`. The input is not changed.
 */
export function expandWhere(where: PlaceDescription | PlaceShorthand): PlaceDescription {
  if (where === 'centre') return {kind: 'centre'}
  if (typeof where !== 'object' || where === null) throw new RangeError(`expandWhere: unknown description ${String(where)}`)
  if ('kind' in where && typeof where.kind === 'string') return where as PlaceDescription
  const w = where as Record<string, unknown>
  if ('across' in w || 'up' in w) return {kind: 'tenths', across: w.across as number, up: w.up as number}
  if ('beside' in w) {
    const distanceM = 'km' in w ? (w.km as number) * 1000 : w.m as number
    return {kind: 'beside', of: w.beside as string, bearing: w.side as Compass | number, distanceM}
  }
  if ('between' in w) {
    const [a, b] = w.between as readonly [string, string]
    return w.t === undefined ? {kind: 'between', a, b} : {kind: 'between', a, b, t: w.t as number}
  }
  if ('stacked' in w) return w.level === undefined ? {kind: 'stacked', on: w.stacked as string} : {kind: 'stacked', on: w.stacked as string, level: w.level as number}
  if ('at' in w) return {kind: 'at', position: w.at as readonly [number, number]}
  if ('toward' in w) return w.steps === undefined ? {kind: 'toward', of: w.toward as string, bearing: w.side as Compass | number}
    : {kind: 'toward', of: w.toward as string, bearing: w.side as Compass | number, steps: w.steps as number}
  throw new RangeError(`expandWhere: unknown short form with ${Object.keys(w).join(', ') || 'no fields'}`)
}

export interface DescribedPlace {
  id: string
  /** The region the place lies in: needed by `centre` and `tenths`; with it, any point is pulled inside. */
  region?: string
  /** A description, or (0.24.0) its short form (`PlaceShorthand`); `PlacedPoint.where` is the description. */
  where: PlaceDescription | PlaceShorthand
  /** Basis of the placement; default `stated` for `at`, else `inferred`. */
  basis?: PlacementBasis
  /** Claims behind the placement (e.g. the page the description comes from). */
  claims?: string[]
}

export type PlacingFrame = {shape: 'plane'; unitM: number} | {shape: 'sphere'; radiusM: number} | {shape: 'relative'; step?: number}

/** What a describer sees. */
export interface DescribeContext {
  frame: PlacingFrame
  /** The place being placed. */
  item: DescribedPlace
  /** Its region, if it names one. */
  region?: Region
  /** The label point of a region (default: the place's own). */
  centre(region?: Region): [number, number]
  /** [west, south, east, north] of a region (default: the place's own). */
  extent(region?: Region): [number, number, number, number]
  /** A place already placed (placing it first if needed); throws on an unknown place or a cycle. */
  placed(id: string): PlacedPoint
  /** The point at a distance (metres) and bearing (degrees clockwise from north) from another. */
  destination(from: readonly [number, number], bearing: number, distanceM: number): [number, number]
  /** Distance in metres between two points of the frame (in frame units in a relative frame). */
  distance(a: readonly [number, number], b: readonly [number, number]): number
  /** 0.20.0: the point `steps` steps from another in a bearing (degrees clockwise from north), for directions without distances. */
  step(from: readonly [number, number], bearing: number, steps: number): [number, number]
}
/** One description kind (0.19.0 extension point). */
export interface PlaceDescriber {
  /** Point (and level) of a description; throw an `Error` for a description that cannot be placed. */
  resolve(where: PlaceDescription, context: DescribeContext): {position: [number, number]; level?: number; basis?: PlacementBasis}
  /** The description in words, for the placement's note. `name` gives the name of a place or region id. */
  describe(where: PlaceDescription, language: 'en' | 'zh', name: (id: string) => string, region?: string): string
}

export interface PlacedPoint {
  id: string
  position: [number, number]
  /** Level of a stacked place (0 the ground). */
  level?: number
  /** The described point fell outside its region and was moved towards the region's centre. */
  pulledIn: boolean
  /** Basis, the description written out (`note`) and the item's claims. */
  placement: Placement
  where: PlaceDescription
}

export interface PlacingOptions {
  /** The regions places lie in: a list or a layer. */
  regions: readonly Region[] | RegionLayer
  frame: PlacingFrame
  /** Description kinds beside the built-in ones; one of the same kind replaces the built-in. */
  describers?: Readonly<Record<string, PlaceDescriber>>
  /** Names of places and regions in the notes; default a region's `name`, else the id. */
  nameOf?: (id: string, language: 'en' | 'zh') => string | undefined
  /** Moving a point that falls outside its region towards its centre: share of the way per step and steps. Default 0.15 and 40; false reports it instead. */
  pullIn?: {step?: number; maxSteps?: number} | false
  /** Two places closer than this (metres) that are not stacked are reported. Default 0 (never). Not in a relative frame. */
  minSeparationM?: number
  /** 0.20.0: the same in frame units, for a relative frame. */
  minSeparation?: number
  /** 0.20.0: metres of one step of `toward` in a plane or sphere frame (a relative frame has its own `step`). */
  stepM?: number
  /** Decimals of the positions (plane units or degrees), rounded as `toFixed` does; default none (unrounded). */
  round?: number
  /**
   * 0.24.0: with `round`, whether a place described from another starts at the other's rounded point (true, the
   * default and the behaviour of 0.19–0.23) or at its exact point, every position being rounded once all are placed
   * and checked (false): the same points as rounding the result afterwards.
   */
  roundAnchors?: boolean
}

export interface PlacingResult {
  /** Placed points by id, in input order (with places placed earlier as anchors first). */
  places: Map<string, PlacedPoint>
  /** Places that could not be placed (unknown region or place, a cycle, a malformed description, outside its region) and places too close together. */
  problems: {id: string; message: string}[]
}

const DIAG = Math.SQRT1_2
/** Unit vectors (east, north) of the eight main points, exact on the diagonals. */
const MAIN: Partial<Record<Compass, [number, number]>> = {n: [0, 1], ne: [DIAG, DIAG], e: [1, 0], se: [DIAG, -DIAG], s: [0, -1], sw: [-DIAG, -DIAG], w: [-1, 0], nw: [-DIAG, DIAG]}
/** A compass point or a number as degrees clockwise from north; NaN when it is neither. */
export function bearingOf(bearing: Compass | number): number {
  if (typeof bearing === 'number') return Number.isFinite(bearing) ? bearing : NaN
  const i = COMPASS.indexOf(bearing)
  return i < 0 ? NaN : i * 22.5
}

function inside(region: Region, x: number, y: number) {
  let count = 0
  for (const polygon of polygonsOf(region)) for (const ring of polygon) for (let i = 0, n = ring.length, j = n - 1; i < n; j = i++) {
    const ax = ring[j][0], ay = ring[j][1], bx = ring[i][0], by = ring[i][1]
    if ((ay > y) !== (by > y) && x < ax + (y - ay) * (bx - ax) / (by - ay)) count++
  }
  return count % 2 === 1
}
function extentOf(region: Region): [number, number, number, number] {
  const e: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const polygon of polygonsOf(region)) for (const p of polygon[0] ?? []) {
    if (p[0] < e[0]) e[0] = p[0]
    if (p[1] < e[1]) e[1] = p[1]
    if (p[0] > e[2]) e[2] = p[0]
    if (p[1] > e[3]) e[3] = p[1]
  }
  return e
}

const km = (m: number, language: 'en' | 'zh') => {
  const v = m >= 1000 ? `${+(m / 1000).toFixed(m >= 10000 ? 0 : 1)}` : `${Math.round(m)}`
  return language === 'zh' ? `${v}${m >= 1000 ? '公里' : '米'}` : `${v} ${m >= 1000 ? 'km' : 'm'}`
}
const direction = (bearing: Compass | number, language: 'en' | 'zh') => {
  const i = typeof bearing === 'string' ? COMPASS.indexOf(bearing) : -1
  if (i >= 0) return language === 'zh' ? COMPASS_ZH[i] : COMPASS_EN[i]
  return language === 'zh' ? `方位${bearing}°` : `bearing ${bearing}°`
}

/** The built-in describers; `placeDescribed` uses them unless `describers` replaces one. */
export const PLACE_DESCRIBERS: Readonly<Record<BuiltInPlaceDescription['kind'], PlaceDescriber>> = {
  centre: {
    resolve: (_, c) => {if (!c.region) throw Error('centre needs a region'); return {position: c.centre()}},
    describe: (_, language, name, region) => language === 'zh' ? `${name(region ?? '?')}中部（区域标注点）` : `in the middle of ${name(region ?? '?')} (its label point)`,
  },
  tenths: {
    resolve: (where, c) => {
      const {across, up} = where as {across: number; up: number}
      if (!c.region) throw Error('tenths need a region')
      for (const k of [across, up]) if (!(typeof k === 'number' && k >= 0 && k <= 10)) throw Error('tenths are numbers from 0 to 10')
      const [x0, y0, x1, y1] = c.extent()
      return {position: [x0 + (x1 - x0) * across / 10, y0 + (y1 - y0) * up / 10]}
    },
    describe: (where, language, name, region) => {
      const {across, up} = where as {across: number; up: number}
      return language === 'zh' ? `${name(region ?? '?')}范围内，自西端起${across}/10、自南端起${up}/10处` : `in ${name(region ?? '?')}, ${across}/10 of its extent from the west end and ${up}/10 from the south end`
    },
  },
  beside: {
    resolve: (where, c) => {
      const {of, bearing, distanceM} = where as {of: string; bearing: Compass | number; distanceM: number}
      const b = bearingOf(bearing)
      if (Number.isNaN(b)) throw Error(`unknown bearing ${bearing}`)
      if (!(distanceM >= 0 && Number.isFinite(distanceM))) throw Error('distanceM must be a finite distance in metres')
      if (c.frame.shape === 'relative') throw Error('a relative frame has no distances: describe the place with toward')
      const from = c.placed(of).position
      const main = typeof bearing === 'string' ? MAIN[bearing] : undefined
      if (main && c.frame.shape === 'plane') {const r = distanceM / c.frame.unitM; return {position: [from[0] + main[0] * r, from[1] + main[1] * r]}}
      return {position: c.destination(from, b, distanceM)}
    },
    describe: (where, language, name) => {
      const {of, bearing, distanceM} = where as {of: string; bearing: Compass | number; distanceM: number}
      return language === 'zh' ? `${name(of)}${direction(bearing, 'zh')}约${km(distanceM, 'zh')}` : `about ${km(distanceM, 'en')} ${direction(bearing, 'en')} of ${name(of)}`
    },
  },
  between: {
    resolve: (where, c) => {
      const {a, b, t = 0.5} = where as {a: string; b: string; t?: number}
      if (!(t >= 0 && t <= 1)) throw Error('t is a share from 0 to 1')
      const p = c.placed(a).position, q = c.placed(b).position
      if (c.frame.shape !== 'sphere') return {position: [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]}
      return {position: interpolate(p, q, t)}
    },
    describe: (where, language, name) => {
      const {a, b, t = 0.5} = where as {a: string; b: string; t?: number}
      if (t === 0.5) return language === 'zh' ? `${name(a)}与${name(b)}之间` : `halfway between ${name(a)} and ${name(b)}`
      const pc = Math.round(t * 100)
      return language === 'zh' ? `自${name(a)}往${name(b)}的${pc}%处` : `${pc}% of the way from ${name(a)} to ${name(b)}`
    },
  },
  stacked: {
    resolve: (where, c) => {
      const {on, level = 1} = where as {on: string; level?: number}
      if (!Number.isInteger(level) || level === 0) throw Error('level is a whole number other than 0')
      const base = c.placed(on)
      return {position: [base.position[0], base.position[1]], level: (base.level ?? 0) + level}
    },
    describe: (where, language, name) => {
      const {on, level = 1} = where as {on: string; level?: number}
      if (language === 'zh') return `与${name(on)}同一位置，${level > 0 ? '在其上' : '在其下'}${Math.abs(level) > 1 ? `第${Math.abs(level)}层` : ''}`
      return `at the same point as ${name(on)}, ${Math.abs(level) > 1 ? `${Math.abs(level)} levels ` : ''}${level > 0 ? 'above' : 'below'} it`
    },
  },
  at: {
    resolve: where => {
      const p = (where as {position: readonly [number, number]}).position
      if (!(Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))) throw Error('at needs a finite position')
      return {position: [p[0], p[1]], basis: 'stated'}
    },
    describe: (_, language) => language === 'zh' ? '原作给出的位置' : 'at the position the work gives',
  },
  toward: {
    resolve: (where, c) => {
      const {of, bearing, steps = 1} = where as {of: string; bearing: Compass | number; steps?: number}
      const b = bearingOf(bearing)
      if (Number.isNaN(b)) throw Error(`unknown bearing ${bearing}`)
      if (!(steps > 0 && Number.isFinite(steps))) throw Error('steps must be a positive number')
      return {position: c.step(c.placed(of).position, b, steps)}
    },
    describe: (where, language, name) => {
      const {of, bearing} = where as {of: string; bearing: Compass | number}
      return language === 'zh' ? `${name(of)}${direction(bearing, 'zh')}方` : `${direction(bearing, 'en')} of ${name(of)}`
    },
  },
}

// Great-circle arithmetic is core/sphereMath's since 0.23.0 (the acos interpolation here returned an end for arcs
// under ~6 cm and the haversine lost ~1 mm near antipodes).
function interpolate(a: readonly [number, number], b: readonly [number, number], t: number): [number, number] {
  const at = interpolateGreatCircle(a, b, t)
  if (Number.isNaN(at[0])) throw Error('the two places are antipodal: no single great circle runs between them')
  return at
}
const destination = (start: readonly [number, number], bearing: number, distance: number, radius: number): [number, number] =>
  destinationByAngle(start, bearing, distance / radius, 'west')
const sphereMetres = (a: readonly [number, number], b: readonly [number, number], radius: number) => centralAngle(a, b) * radius

/**
 * Points of places described in words (0.19.0). Places are placed in input order, a place that
 * another is described from first; a described point that falls outside its region (a
 * neighbour's bay, a strait) is moved towards the region's centre until it is inside
 * (`pulledIn`), or reported with `pullIn: false`. Unknown regions and places, cycles of
 * descriptions, malformed descriptions and (with `minSeparationM`) two unstacked places on one
 * spot are reported in `problems`; the other places are still placed. O(places) plus the region
 * tests; the label point of each region is computed once.
 */
export function placeDescribed(items: readonly DescribedPlace[], options: PlacingOptions): PlacingResult {
  const frame = options.frame
  const relative = frame.shape === 'relative'
  if (relative ? !((frame.step ?? 1) > 0) : frame.shape === 'plane' ? !(frame.unitM > 0) : !(frame.radiusM > 0)) throw new RangeError('placeDescribed: the frame needs a positive unitM, radiusM or step')
  if (relative && options.minSeparationM) throw new RangeError('placeDescribed: a relative frame has no metres; give minSeparation in frame units')
  if (options.stepM !== undefined && !(options.stepM > 0)) throw new RangeError('placeDescribed: stepM must be positive')
  const regionList = Array.isArray(options.regions) ? options.regions as readonly Region[] : (options.regions as RegionLayer).regions
  const regionById = new Map<string, Region>()
  for (const region of regionList) if (!regionById.has(region.id)) regionById.set(region.id, region)
  const centres = new Map<Region, [number, number]>(), extents = new Map<Region, [number, number, number, number]>()
  const centreOf = (region: Region) => {
    let c = centres.get(region)
    if (!c) {const p = regionLabelPoint(region)?.point; if (!p) throw Error(`region ${region.id} has no coordinates`); centres.set(region, c = [p[0], p[1]])}
    return c
  }
  const extentFor = (region: Region) => {let e = extents.get(region); if (!e) extents.set(region, e = extentOf(region)); return e}
  const describers = options.describers ? {...PLACE_DESCRIBERS, ...options.describers} : PLACE_DESCRIBERS as Readonly<Record<string, PlaceDescriber>>
  const step = options.pullIn === false ? 0 : options.pullIn?.step ?? 0.15, maxSteps = options.pullIn === false ? 0 : options.pullIn?.maxSteps ?? 40
  const digits = options.round, roundAnchors = options.roundAnchors !== false
  if (digits !== undefined && !(Number.isInteger(digits) && digits >= 0 && digits <= 100)) throw new RangeError('placeDescribed: round is a whole number of decimals')
  const distance = frame.shape === 'sphere'
    ? (a: readonly [number, number], b: readonly [number, number]) => sphereMetres(a, b, frame.radiusM)
    : (a: readonly [number, number], b: readonly [number, number]) => Math.hypot(b[0] - a[0], b[1] - a[1]) * (frame.shape === 'plane' ? frame.unitM : 1)
  const planeStep = (from: readonly [number, number], bearing: number, r: number): [number, number] => [from[0] + Math.sin(bearing * RAD) * r, from[1] + Math.cos(bearing * RAD) * r]
  const toward = frame.shape === 'relative'
    ? () => {throw Error('a relative frame has no distances')}
    : frame.shape === 'plane'
      ? (from: readonly [number, number], bearing: number, m: number): [number, number] => planeStep(from, bearing, m / frame.unitM)
      : (from: readonly [number, number], bearing: number, m: number) => destination(from, bearing, m, frame.radiusM)
  const stepper = (from: readonly [number, number], bearing: number, steps: number): [number, number] => {
    if (frame.shape === 'relative') return planeStep(from, bearing, steps * (frame.step ?? 1))
    if (options.stepM === undefined) throw Error('toward needs stepM (metres of a step) in a frame with distances')
    return toward(from, bearing, steps * options.stepM)
  }
  const nameOf = (language: 'en' | 'zh') => (id: string) => {
    const own = options.nameOf?.(id, language)
    if (own !== undefined) return own
    const region = regionById.get(id)
    return region ? (language === 'zh' ? region.name.zh : undefined) ?? region.name.en : id
  }
  const byId = new Map<string, DescribedPlace>()
  for (const item of items) if (!byId.has(item.id)) byId.set(item.id, item)
  const places = new Map<string, PlacedPoint>(), failed = new Map<string, string>()
  const problems: PlacingResult['problems'] = []
  const visiting = new Set<string>()
  const place = (id: string): PlacedPoint => {
    const done = places.get(id)
    if (done) return done
    const fault = failed.get(id)
    if (fault !== undefined) throw Error(fault)
    const item = byId.get(id)
    if (!item) throw Error(`no place ${id}`)
    if (visiting.has(id)) throw Error(`${id} is described through itself`)
    visiting.add(id)
    try {
      const region = item.region === undefined ? undefined : regionById.get(item.region)
      if (item.region !== undefined && !region) throw Error(`no region ${item.region}`)
      const where = expandWhere(item.where)
      const kind = where?.kind
      const describer = typeof kind === 'string' ? describers[kind] : undefined
      if (!describer) throw Error(`unknown description kind ${kind}`)
      const context: DescribeContext = {
        frame, item, region,
        centre: (r = region) => {if (!r) throw Error('no region'); return centreOf(r)},
        extent: (r = region) => {if (!r) throw Error('no region'); return extentFor(r)},
        placed: ref => {
          try {return place(ref)} catch (error) {throw Error(`through ${ref}: ${error instanceof Error ? error.message : error}`)}
        },
        destination: toward, distance, step: stepper,
      }
      const resolved = describer.resolve(where, context)
      let [x, y] = resolved.position
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw Error('the description gives no finite point')
      let pulledIn = false
      if (region && resolved.level === undefined && !inside(region, x, y)) {
        const c = centreOf(region)
        for (let k = 0; k < maxSteps && !inside(region, x, y); k++) {x += (c[0] - x) * step; y += (c[1] - y) * step; pulledIn = true}
        if (!inside(region, x, y)) throw Error(`does not come out inside ${region.id}`)
      }
      // Decimal rounding (as `toFixed`), so that the points equal those written with it.
      if (digits !== undefined && roundAnchors) {x = Number(x.toFixed(digits)); y = Number(y.toFixed(digits))}
      const note: LocalizedText = {en: describer.describe(where, 'en', nameOf('en'), item.region), zh: describer.describe(where, 'zh', nameOf('zh'), item.region)}
      const placement: Placement = {basis: item.basis ?? resolved.basis ?? 'inferred', note}
      if (item.claims?.length) placement.claims = item.claims.slice()
      const out: PlacedPoint = {id, position: [x, y], pulledIn, placement, where}
      if (resolved.level !== undefined) out.level = resolved.level
      places.set(id, out)
      return out
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (!failed.has(id)) {failed.set(id, message); problems.push({id, message})}
      throw error
    } finally {visiting.delete(id)}
  }
  for (const item of items) try {place(item.id)} catch {/* reported */}
  const min = (relative ? options.minSeparation : options.minSeparationM) ?? 0
  if (min > 0) {
    // Grid of cells of the separation (in frame units on a plane, degrees of latitude on a sphere): neighbours only.
    const cell = frame.shape === 'relative' ? min : frame.shape === 'plane' ? min / frame.unitM : min / frame.radiusM / RAD
    const grid = new Map<number, PlacedPoint[]>()
    const key = (gx: number, gy: number) => gx * 0x4000000 + gy
    const list = [...places.values()]
    for (const p of list) {
      // On a sphere a row of latitude is one cell: degrees of longitude shrink towards the poles.
      const gx = frame.shape !== 'sphere' ? Math.floor(p.position[0] / cell) : 0, gy = Math.floor(p.position[1] / cell)
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const q of grid.get(key(gx + dx, gy + dy)) ?? []) {
        if (p.level === undefined && q.level === undefined && distance(p.position, q.position) < min) problems.push({id: p.id, message: `${q.id} and ${p.id} fall on one spot; describe one beside the other`})
      }
      const k = key(gx, gy)
      const bucket = grid.get(k)
      if (bucket) bucket.push(p); else grid.set(k, [p])
    }
  }
  if (digits !== undefined && !roundAnchors) for (const p of places.values()) p.position = [Number(p.position[0].toFixed(digits)), Number(p.position[1].toFixed(digits))]
  return {places, problems}
}

/** A place reference of a placed point (0.19.0): its position, level and placement, in `frame`. */
export function placedRef(point: PlacedPoint, options: {frame?: string; ref?: ContentRef; label?: LocalizedText} = {}): PlaceRef {
  const out: PlaceRef = {kind: 'place', position: [point.position[0], point.position[1]], placement: point.placement}
  if (options.frame !== undefined) out.frame = options.frame
  if (options.ref !== undefined) out.ref = options.ref
  if (options.label !== undefined) out.label = options.label
  if (point.level !== undefined) out.level = {index: point.level}
  return out
}

/**
 * The anchor of a line place (0.19.0): the point halfway along a line by length in frame units
 * (the longest line of a MultiLineString), for `PlaceRef.position` beside `geometry`.
 */
export function lineAnchor(line: readonly (readonly number[])[] | readonly (readonly (readonly number[])[])[]): [number, number] {
  const lines = (typeof (line[0] as readonly unknown[] | undefined)?.[0] === 'number' ? [line] : line) as readonly (readonly (readonly number[])[])[]
  let best: readonly (readonly number[])[] | undefined, bestLength = -1
  for (const l of lines) {
    let length = 0
    for (let i = 1; i < l.length; i++) length += Math.hypot(l[i][0] - l[i - 1][0], l[i][1] - l[i - 1][1])
    if (length > bestLength) {bestLength = length; best = l}
  }
  if (!best?.length) throw new RangeError('lineAnchor: no positions')
  let left = bestLength / 2
  for (let i = 1; i < best.length; i++) {
    const a = best[i - 1], b = best[i], d = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (d >= left && d > 0) {const t = left / d; return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]}
    left -= d
  }
  return [best[0][0], best[0][1]]
}
