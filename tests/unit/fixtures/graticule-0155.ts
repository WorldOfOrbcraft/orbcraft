// graticule.ts as released in 0.15.5 (ca94858), kept to prove that graticuleLabels without the 0.15.6 options gives the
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
   * kept before it (see `graticuleLabels` for the order). Needs `projection`. A pair `[x, y]` (added in 0.15.5)
   * spaces across and down separately: two anchors crowd when they lie less than x apart across and less than y apart
   * down. With `measure` it is the least gap between the labels' boxes instead.
   */
  minSpacingPx?:number|readonly [x:number, y:number]
  /** Where an anchor goes on the map, in pixels: a d3 projection or any function like one. */
  projection?:(point:[number, number]) => [number, number]|null
  /**
   * Added in 0.15.5: the size of a label's text on the map, in pixels, `[width, height]` with the box centred on the
   * projected anchor, or `[width, height, dx, dy]` with its centre `dx` across and `dy` down from the anchor. Labels
   * are then left out when their boxes overlap, or lie closer than `minSpacingPx` (default 0) across and down, to the
   * box of a label kept before. Needs `projection`; called once for each label the projection puts somewhere.
   */
  measure?:(text:string, label:GraticuleLabel) => readonly [width:number, height:number]|readonly [width:number, height:number, dx:number, dy:number]
  /**
   * Added in 0.15.5. `both`: a meridian whose anchor the projection puts on one edge of the map (its seam, such as
   * ±180° on an unrotated world map) is labelled on the other edge too, so the edge without a label does not end at
   * an orphan 150°E. A meridian is on the seam when moving its anchor a millionth of a degree east or west puts it
   * more than half a pixel away. The second label carries the same value and text, and a position the projection puts
   * on the other edge: the value ± 360° (180° for -180°), or where rounding at ±180° tips that back, the value moved
   * by that millionth of a degree. It follows its first in the result. Needs `projection`. Default `one`, as 0.15.4.
   */
  seamLabels?:'one'|'both'
}
/** Round values first: a label's rank is the first of these that its value is a multiple of (0 is one of all). */
const ROUND = [90, 60, 45, 30, 20, 15, 10, 5, 2, 1, 0.5, 0.25, 0.2, 0.1, 0.05, 0.02, 0.01]
/** How far, in degrees, a meridian's anchor is moved to find whether it lies on the map's seam. */
const SEAM_NUDGE = 1e-6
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
 *
 * Added in 0.15.5: with `measure` the labels' boxes, not their anchors, must keep apart; a pair `minSpacingPx`
 * spaces across and down separately; `seamLabels: 'both'` labels a meridian on both edges of the map where the
 * projection splits it. Without these the result is 0.15.4's.
 */
export function graticuleLabels(lines:readonly GraticuleLine[], options:GraticuleLabelOptions = {}):GraticuleLabel[] {
  const labels = lines.map(line => {
    const {kind, value} = line.properties, first = line.geometry.coordinates[0]
    const position:LonLat = kind === 'meridian' ? [value, options.meridianLatitude ?? first[1]] : [options.parallelLongitude ?? first[0], value]
    return {kind, value, position, text: graticuleText(kind, value)}
  })
  const spacing = options.minSpacingPx, project = options.projection, measure = options.measure, both = options.seamLabels === 'both'
  if (spacing === undefined && !measure && !both) return labels
  const [sx, sy] = typeof spacing === 'object' ? spacing : [spacing ?? 0, spacing ?? 0]
  if (!(sx >= 0 && sy >= 0) || !project) throw new RangeError('minSpacingPx needs a projection')
  const where = (position:LonLat) => {
    const at = project(position)
    return at && isFinite(at[0] + at[1]) ? at : null
  }
  // Each label with its anchor on the map; a seam meridian's second label follows its first.
  const candidates:{label:GraticuleLabel; at:[number, number]|null}[] = []
  for (const label of labels) {
    const at = where(label.position)
    candidates.push({label, at})
    if (!(both && at && label.kind === 'meridian')) continue
    // A seam meridian: a nudge of its longitude one way lands on the other edge. The second label takes the value
    // ± 360° there when the projection puts that on the same edge (it does unless rounding at ±180° tips it back).
    const lat = label.position[1]
    for (const side of [-1, 1]) {
      const nudged:LonLat = [label.value + side * SEAM_NUDGE, lat], other = where(nudged)
      if (!other || Math.hypot(other[0] - at[0], other[1] - at[1]) <= 0.5) continue
      const clean:LonLat = [label.value - side * 360, lat], there = where(clean)
      const position = there && Math.hypot(there[0] - other[0], there[1] - other[1]) <= 0.5 ? clean : nudged
      candidates.push({label: {...label, position}, at: there && position === clean ? there : other})
      break
    }
  }
  // Without measure or a pair, the distance between anchors decides, as in 0.15.4; otherwise boxes [x, y, half width, half height].
  const euclidean = typeof spacing === 'number' && !measure
  const box = (label:GraticuleLabel, at:[number, number]) => {
    if (!measure) return [at[0], at[1], 0, 0]
    const [width, height, dx = 0, dy = 0] = measure(label.text, label)
    return [at[0] + dx, at[1] + dy, width / 2, height / 2]
  }
  const clear = (a:number[], b:number[]) => euclidean ? Math.hypot(a[0] - b[0], a[1] - b[1]) >= sx
    : Math.abs(a[0] - b[0]) - a[2] - b[2] >= sx || Math.abs(a[1] - b[1]) - a[3] - b[3] >= sy
  const kept:number[][] = [], keep = new Set<GraticuleLabel>()
  for (const {label, at} of candidates.slice().sort((a, b) => rank(a.label.value) - rank(b.label.value))) {
    // A label the projection puts nowhere takes no room.
    if (!at) {keep.add(label); continue}
    const room = box(label, at)
    if (kept.every(other => clear(room, other))) {kept.push(room); keep.add(label)}
  }
  return candidates.map(c => c.label).filter(label => keep.has(label))
}
