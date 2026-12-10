// graticule.ts as released in 0.15.4 (fb961e9), kept to prove that graticuleLabels without the 0.15.5 options gives the
// same labels to the byte. Do not edit.
import type {LonLat} from '../../../src/core/types'

/** Options of a graticule. Steps and bounds in degrees. */
export interface GraticuleOptions {
  /** Spacing of meridians and of parallels (default 10 and 10). */
  step?:[longitude:number, latitude:number]
  /** [[west, south], [east, north]]; west may exceed east for a range across the antimeridian (default the world). */
  extent?:[LonLat, LonLat]
  /** Greatest spacing of the positions along each line, in degrees (default 1), so that it follows its parallel or meridian under any projection. */
  precision?:number
  /** Leave meridians short of the poles by this many degrees of latitude, as many atlases do (default 0). */
  poleGap?:number
}
export type GraticuleLine = GeoJSON.Feature<GeoJSON.LineString, {kind:'meridian'|'parallel'; value:number}>
export interface GraticuleLabel {kind:'meridian'|'parallel'; value:number; position:LonLat; text:string}

const eps = 1e-9
const wrap = (lon:number) => {
  const x = ((lon + 180) % 360 + 360) % 360 - 180
  return x === -180 && lon > 0 ? 180 : x
}
function range(lo:number, hi:number, step:number) {
  const out:number[] = []
  for (let k = Math.ceil(lo / step - eps); k * step <= hi + eps; k++) out.push(+(k * step).toFixed(12))
  return out
}
function lonSpan(extent:[LonLat, LonLat]) {
  const [[west], [east]] = extent
  return east >= west ? [west, east] : [west, east + 360]
}
function dense(from:number, to:number, precision:number) {
  const n = Math.max(1, Math.ceil(Math.abs(to - from) / precision)), out:number[] = []
  for (let i = 0; i <= n; i++) out.push(from + (to - from) * i / n)
  return out
}

/**
 * Meridians and parallels at the given spacing within the extent, as GeoJSON lines that carry their kind and value
 * (longitude or latitude in degrees, longitudes in [-180, 180]). The poles are left out as parallels. Positions are
 * spaced at most `precision` degrees apart, so that d3 (which joins them by great-circle arcs) draws parallels
 * as parallels. The values are multiples of the step from 0, so lines stay where they are as the extent changes.
 */
export function graticule(options:GraticuleOptions = {}):GraticuleLine[] {
  const [stepLon, stepLat] = options.step ?? [10, 10], precision = options.precision ?? 1
  if (!(stepLon > 0 && stepLat > 0 && precision > 0)) throw new RangeError('Graticule steps and precision must be positive')
  const extent = options.extent ?? [[-180, -90], [180, 90]], [west, east] = lonSpan(extent)
  const south = Math.max(-90, extent[0][1]), north = Math.min(90, extent[1][1]), gap = options.poleGap ?? 0
  const lines:GraticuleLine[] = []
  const meridianLats = dense(Math.max(south, -90 + gap), Math.min(north, 90 - gap), precision)
  const seen = new Set<number>()
  for (const lon of range(west, east, stepLon)) {
    const value = wrap(lon)
    // A world-wide extent meets the antimeridian at both -180 and 180: draw it once.
    if (seen.has(value === -180 ? 180 : value)) continue
    seen.add(value === -180 ? 180 : value)
    lines.push({type: 'Feature', properties: {kind: 'meridian', value}, geometry: {type: 'LineString', coordinates: meridianLats.map(lat => [value, lat])}})
  }
  const parallelLons = dense(west, east, precision)
  for (const lat of range(south, north, stepLat)) {
    if (Math.abs(lat) >= 90) continue
    lines.push({type: 'Feature', properties: {kind: 'parallel', value: lat},
      geometry: {type: 'LineString', coordinates: parallelLons.map(lon => [east - west >= 360 ? lon : wrap(lon), lat])}})
  }
  return lines
}
/** The text of a graticule value: 30°E, 15°S, 0°, 180°. Fractional values keep up to four decimals. */
export function graticuleText(kind:'meridian'|'parallel', value:number) {
  const magnitude = +Math.abs(value).toFixed(4)
  if (magnitude === 0 || (kind === 'meridian' && magnitude === 180)) return `${magnitude}°`
  return `${magnitude}°${kind === 'meridian' ? (value > 0 ? 'E' : 'W') : (value > 0 ? 'N' : 'S')}`
}
export interface GraticuleLabelOptions {
  /** Latitude of the meridians' labels; default each meridian's first position (the extent's southern edge). */
  meridianLatitude?:number
  /** Longitude of the parallels' labels; default each parallel's first position (the extent's western edge). */
  parallelLongitude?:number
  /**
   * Leave out a label whose anchor, projected by `projection`, lies less than this many pixels from that of a label
   * kept before it (see `graticuleLabels` for the order). Needs `projection`.
   */
  minSpacingPx?:number
  /** Where an anchor goes on the map, in pixels: a d3 projection or any function like one. */
  projection?:(point:[number, number]) => [number, number]|null
}
/** Round values first: a label's rank is the first of these that its value is a multiple of (0 is one of all). */
const ROUND = [90, 60, 45, 30, 20, 15, 10, 5, 2, 1, 0.5, 0.25, 0.2, 0.1, 0.05, 0.02, 0.01]
const rank = (value:number) => {
  const k = ROUND.findIndex(m => Math.abs(value / m - Math.round(value / m)) < 1e-9)
  return k < 0 ? ROUND.length : k
}
/**
 * Where to put the labels of a graticule: each meridian's at latitude `meridianLatitude` (default the extent's
 * southern edge) and each parallel's at longitude `parallelLongitude` (default the western edge). Positions are on
 * the sphere; a page projects them and may drop the ones its projection hides.
 *
 * With `minSpacingPx` and `projection`, labels whose projected anchors would crowd are left out. Labels are taken
 * roundest value first: by the first of 90, 60, 45, 30, 20, 15, 10, 5, 2, 1, 0.5, 0.25, 0.2, 0.1, 0.05, 0.02, 0.01
 * degrees that the value is a multiple of (0 with 90), and among values as round in the order of `lines`
 * (meridians and parallels both count; `graticule` gives meridians west to east, then parallels south to north). A
 * label is kept when its anchor lies at least `minSpacingPx` pixels (Euclidean distance) from every label kept
 * before it. A label the projection puts nowhere (null or not finite) is kept and takes no room. The labels kept
 * are returned in the order of `lines`. The result depends only on the lines, the options and where the projection
 * puts the anchors.
 */
export function graticuleLabels(lines:readonly GraticuleLine[], options:GraticuleLabelOptions = {}):GraticuleLabel[] {
  const labels = lines.map(line => {
    const {kind, value} = line.properties, first = line.geometry.coordinates[0]
    const position:LonLat = kind === 'meridian' ? [value, options.meridianLatitude ?? first[1]] : [options.parallelLongitude ?? first[0], value]
    return {kind, value, position, text: graticuleText(kind, value)}
  })
  const spacing = options.minSpacingPx, project = options.projection
  if (spacing === undefined) return labels
  if (!(spacing >= 0) || !project) throw new RangeError('minSpacingPx needs a projection')
  const kept:number[][] = [], keep = new Set<GraticuleLabel>()
  for (const label of labels.slice().sort((a, b) => rank(a.value) - rank(b.value))) {
    const at = project(label.position)
    // A label the projection puts nowhere takes no room.
    if (!(at && isFinite(at[0] + at[1]))) keep.add(label)
    else if (kept.every(p => Math.hypot(at[0] - p[0], at[1] - p[1]) >= spacing)) {kept.push(at); keep.add(label)}
  }
  return labels.filter(label => keep.has(label))
}
