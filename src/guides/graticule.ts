import type {LonLat} from '../core/types'

/** A rectangle in pixels, `[left, top, right, bottom]`: the same as `MapKeepOut` of /overlays, which guides do not import. */
export type GraticuleLabelBox = readonly [left:number, top:number, right:number, bottom:number]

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
export interface GraticuleLabel {
  kind:'meridian'|'parallel'; value:number; position:LonLat; text:string
  /**
   * Added in 0.15.6, only on the two labels of a meridian that `seamLabels: 'both'` labels at both edges of the map: the
   * edge this one stands at, by its anchor's x against its partner's. A page runs the text inwards from it: from the
   * anchor rightwards at `left` (text-anchor start), leftwards at `right` (text-anchor end).
   */
  side?:'left'|'right'
}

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
  /**
   * Where an anchor goes on the map, in pixels: a d3 projection or any function like one. Under `seamLabels: 'both'`
   * an anchor that the projection's `stream` clips away (a d3 projection's clip angle or clip extent) is put nowhere.
   */
  projection?:(point:[number, number]) => [number, number]|null
  /**
   * Added in 0.15.5: the size of a label's text on the map, in pixels, `[width, height]` with the box centred on the
   * projected anchor, or `[width, height, dx, dy]` with its centre `dx` across and `dy` down from the anchor. Labels
   * are then left out when their boxes overlap or touch (since 0.15.6; 0.15.5 let boxes that touch both stay), or lie
   * closer than `minSpacingPx` (default 0) across and down, to the box of a label kept before. Needs `projection`;
   * called once for each label the projection puts somewhere, after the label's `side` is known.
   */
  measure?:(text:string, label:GraticuleLabel) => readonly [width:number, height:number]|readonly [width:number, height:number, dx:number, dy:number]
  /**
   * Added in 0.15.5. `both`: a meridian whose anchor the projection puts on one edge of the map (its seam, such as
   * ±180° on an unrotated world map) is labelled on the other edge too, so the edge without a label does not end at
   * an orphan 150°E. A meridian is on the seam when moving its anchor a millionth of a degree east or west puts it
   * more than half a pixel away. The second label carries the same value and text, and a position the projection puts
   * on the other edge: the value ± 360° (180° for -180°), or where rounding at ±180° tips that back, the value moved
   * by that millionth of a degree. It follows its first in the result. Needs `projection`. Default `one`, as 0.15.4.
   *
   * Since 0.15.6: a map with no seam that still puts -180° and 180° apart (a linear plane frame such as an
   * equirectangular author's frame, d3's geoIdentity) labels the ±180° meridian at both ends as well. Both labels of a
   * pair carry `side`. And a label whose anchor the projection puts nowhere, or d3 clips away, is left out (0.15.5 kept
   * it, and on an azimuthal map with a clip angle put a second 180° off the disc).
   */
  seamLabels?:'one'|'both'
  /**
   * Added in 0.15.6: the order in which labels claim their room (see `graticuleLabels`). `roundest` (default): roundest
   * value first. `parallels-first`: every parallel before every meridian, each in the order of `lines`, as a page that
   * keeps the latitudes along its edge before the longitudes along its foot does.
   */
  order?:'roundest'|'parallels-first'
  /**
   * Added in 0.15.6: label only the meridians whose value is a multiple of the first (degrees of longitude) and the
   * parallels whose value is a multiple of the second (degrees of latitude), as a page whose label spacing follows its
   * zoom does over one fine graticule. Other lines get no label and take no room. Needs no projection.
   */
  step?:readonly [longitude:number, latitude:number]
  /**
   * Added in 0.15.8 (#69): the canvas, `[[x0, y0], [x1, y1]]` in the pixels of `projection`. A label whose anchor lies
   * outside it is left out and takes no room. Under `seamLabels: 'both'`, an anchor that the projection's stream clips
   * away outside it (a clip rectangle no larger than the canvas) is taken to be off the canvas, not nowhere, so that a
   * seam meridian whose other label lies off the canvas is still known for one and its label on the canvas gets its
   * `side`. Needs `projection`. Without it the result is 0.15.7's.
   */
  extent?:readonly [readonly [number, number], readonly [number, number]]
  /**
   * Added in 0.15.8 (#57): rectangles `[left, top, right, bottom]` in the pixels of `projection` that labels keep
   * clear of as they keep clear of each other (`minSpacingPx`, `measure`): the boxes of labels placed before, such as
   * those of regions or places (`mapLabelBoxes`), or the map's controls. A label whose box, or without `measure` its
   * anchor, meets one is left out. Needs `projection`. Without it the result is 0.15.7's.
   */
  avoid?:readonly GraticuleLabelBox[]
}
/** Round values first: a label's rank is the first of these that its value is a multiple of (0 is one of all). */
const ROUND = [90, 60, 45, 30, 20, 15, 10, 5, 2, 1, 0.5, 0.25, 0.2, 0.1, 0.05, 0.02, 0.01]
/** How far, in degrees, a meridian's anchor is moved to find whether it lies on the map's seam. */
const SEAM_NUDGE = 1e-6
const multiple = (value:number, m:number) => Math.abs(value / m - Math.round(value / m)) < 1e-9
const rank = (value:number) => {
  const k = ROUND.findIndex(m => multiple(value, m))
  return k < 0 ? ROUND.length : k
}
type Projector = NonNullable<GraticuleLabelOptions['projection']> & {stream?:(sink:object) => {point(x:number, y:number):void}}
/** Whether the projection's stream keeps a point (what d3 draws of it); always true without a stream. */
function shownBy(projection:Projector) {
  if (typeof projection.stream !== 'function') return () => true
  let shown = false
  const noop = () => {}, stream = projection.stream({point() {shown = true}, lineStart: noop, lineEnd: noop, polygonStart: noop, polygonEnd: noop, sphere: noop})
  return (p:LonLat) => {shown = false; stream.point(p[0], p[1]); return shown}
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
 *
 * Added in 0.15.6: `order` and `step`; under `seamLabels: 'both'` the ±180° of a linear plane frame at both ends, a
 * `side` on each label of a pair and no label where the projection puts or d3 clips its anchor nowhere; boxes that
 * touch crowd. Without `order` and `step` the result is 0.15.5's, but for those three changes under `seamLabels:
 * 'both'` and labels whose boxes touch exactly under `measure`.
 */
export function graticuleLabels(lines:readonly GraticuleLine[], options:GraticuleLabelOptions = {}):GraticuleLabel[] {
  const steps = options.step
  if (steps && !(steps[0] > 0 && steps[1] > 0)) throw new RangeError('Label steps must be positive')
  const labels:GraticuleLabel[] = []
  for (const line of lines) {
    const {kind, value} = line.properties, first = line.geometry.coordinates[0]
    if (steps && !multiple(value, steps[kind === 'meridian' ? 0 : 1])) continue
    const position:LonLat = kind === 'meridian' ? [value, options.meridianLatitude ?? first[1]] : [options.parallelLongitude ?? first[0], value]
    labels.push({kind, value, position, text: graticuleText(kind, value)})
  }
  const spacing = options.minSpacingPx, project = options.projection as Projector|undefined, measure = options.measure, both = options.seamLabels === 'both'
  const extent = options.extent, avoid = options.avoid?.length ? options.avoid : null
  if (spacing === undefined && !measure && !both && !extent && !avoid) return labels
  const [sx, sy] = typeof spacing === 'object' ? spacing : [spacing ?? 0, spacing ?? 0]
  if (!(sx >= 0 && sy >= 0) || !project) throw new RangeError('minSpacingPx needs a projection')
  if (extent && !(extent[1][0] >= extent[0][0] && extent[1][1] >= extent[0][1])) throw new RangeError('extent must be [[x0, y0], [x1, y1]]')
  const onCanvas = (at:[number, number]) => !extent || at[0] >= extent[0][0] && at[0] <= extent[1][0] && at[1] >= extent[0][1] && at[1] <= extent[1][1]
  // Under seamLabels 'both', what d3 clips away is nowhere (0.15.5 saw the rim of an azimuthal map there), unless it is
  // clipped off the canvas (#69).
  const shown = both ? shownBy(project) : () => true
  const where = (position:LonLat) => {
    const at = project(position)
    return at && isFinite(at[0] + at[1]) && (shown(position) || !onCanvas(at)) ? at : null
  }
  const apart = (a:[number, number], b:[number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]) > 0.5
  // Each label with its anchor on the map; a seam meridian's second label follows its first.
  const candidates:{label:GraticuleLabel; at:[number, number]|null}[] = []
  for (const label of labels) {
    const at = where(label.position)
    if (both && !at) continue
    candidates.push({label, at})
    if (!(both && at && label.kind === 'meridian')) continue
    // A seam meridian: a nudge of its longitude one way lands on the other edge. The second label takes the value
    // ± 360° there when the projection puts that on the same edge (it does unless rounding at ±180° tips it back).
    const lat = label.position[1]
    let second:{label:GraticuleLabel; at:[number, number]}|null = null
    for (const side of [-1, 1]) {
      const nudged:LonLat = [label.value + side * SEAM_NUDGE, lat], other = where(nudged)
      if (!other || !apart(other, at)) continue
      const clean:LonLat = [label.value - side * 360, lat], there = where(clean)
      const position = there && !apart(there, other) ? clean : nudged
      second = {label: {...label, position}, at: there && position === clean ? there : other}
      break
    }
    // No seam, but -180° and 180° lie apart: a linear plane frame, whose two ends are the one meridian.
    if (!second && Math.abs(label.value) === 180) {
      const end:LonLat = [-label.value, lat], there = where(end)
      if (there && apart(there, at)) second = {label: {...label, position: end}, at: there}
    }
    if (!second) continue
    // The edge each stands on, so that a page runs its text inwards from it.
    const leftFirst = at[0] < second.at[0]
    candidates[candidates.length - 1].label = {...label, side: leftFirst ? 'left' : 'right'}
    second.label.side = leftFirst ? 'right' : 'left'
    candidates.push(second)
  }
  // Without measure or a pair, the distance between anchors decides, as in 0.15.4; otherwise boxes [x, y, half width, half height].
  const euclidean = typeof spacing === 'number' && !measure
  const box = (label:GraticuleLabel, at:[number, number]) => {
    if (!measure) return [at[0], at[1], 0, 0]
    const [width, height, dx = 0, dy = 0] = measure(label.text, label)
    return [at[0] + dx, at[1] + dy, width / 2, height / 2]
  }
  // Boxes that touch crowd (gap 0 with spacing 0); anchors as in 0.15.5.
  const fits = (gap:number, least:number) => gap >= least && (!measure || gap > 0)
  const clear = (a:number[], b:number[]) => euclidean ? Math.hypot(a[0] - b[0], a[1] - b[1]) >= sx
    : fits(Math.abs(a[0] - b[0]) - a[2] - b[2], sx) || fits(Math.abs(a[1] - b[1]) - a[3] - b[3], sy)
  const first = options.order === 'parallels-first'
    ? (c:{label:GraticuleLabel}) => c.label.kind === 'parallel' ? 0 : 1
    : (c:{label:GraticuleLabel}) => rank(c.label.value)
  // The rectangles to avoid, as boxes [x, y, half width, half height], are kept clear of across or down (#57).
  const avoided = avoid ? avoid.map(([left, top, right, bottom]) => [(left + right) / 2, (top + bottom) / 2, (right - left) / 2, (bottom - top) / 2]) : []
  const meets = (room:number[]) => avoided.some(other => !(fits(Math.abs(room[0] - other[0]) - room[2] - other[2], sx) || fits(Math.abs(room[1] - other[1]) - room[3] - other[3], sy)))
  const kept:number[][] = [], keep = new Set<GraticuleLabel>()
  for (const {label, at} of candidates.slice().sort((a, b) => first(a) - first(b))) {
    // A label the projection puts nowhere takes no room; one off the canvas is left out (#69).
    if (!at) {keep.add(label); continue}
    if (!onCanvas(at)) continue
    const room = box(label, at)
    if (avoided.length && meets(room)) continue
    if (kept.every(other => clear(room, other))) {kept.push(room); keep.add(label)}
  }
  return candidates.map(c => c.label).filter(label => keep.has(label))
}

/**
 * Added in 0.15.8 (#57): the boxes of graticule labels on the map, `[left, top, right, bottom]` in the pixels of
 * `projection`, for other labels to keep clear of (`labelKeepOut` of a region painter, `keepOut` of `placeMapLabels`,
 * `avoid` of another `graticuleLabels`). With `measure` a label's box is the one `graticuleLabels` keeps apart; without
 * it, its anchor as a box of no size. A label the projection puts nowhere has none.
 */
export function graticuleLabelBoxes(labels:readonly GraticuleLabel[], options:Pick<GraticuleLabelOptions, 'projection'|'measure'>):GraticuleLabelBox[] {
  const project = options.projection, measure = options.measure
  if (!project) throw new RangeError('graticuleLabelBoxes needs a projection')
  const boxes:GraticuleLabelBox[] = []
  for (const label of labels) {
    const at = project(label.position)
    if (!at || !isFinite(at[0] + at[1])) continue
    if (!measure) {boxes.push([at[0], at[1], at[0], at[1]]); continue}
    const [width, height, dx = 0, dy = 0] = measure(label.text, label)
    const x = at[0] + dx, y = at[1] + dy
    boxes.push([x - width / 2, y - height / 2, x + width / 2, y + height / 2])
  }
  return boxes
}

/** Options of `viewGraticule` (0.20.0): a graticule's, and how far the extent is rounded out. */
export interface ViewGraticuleOptions extends Omit<GraticuleOptions, 'extent'> {
  /**
   * The extent is rounded out to multiples of this many steps (default 4), so that a view moved a little keeps the
   * same lines: the same array, which `graticuleProjectionCache` of ./labels needs to reuse its pixels.
   */
  snap?: number
}
/** The graticule for one view after another: a function of the view's extent, and what it did. */
export interface ViewGraticule {
  /** The lines within the extent rounded out (`viewExtent` of ./view; null or undefined: the whole world). */
  (extent?: readonly [LonLat, LonLat] | null): GraticuleLine[]
  /** Calls answered with the lines of the call before, and calls that made new lines. */
  readonly reused: number
  readonly made: number
}

/**
 * A graticule that follows the view (0.20.0, #178): call it with the view's extent each frame (`viewExtent(projection,
 * viewport)` of ./view) and it returns the meridians and parallels of that extent rounded out to `snap` steps, made
 * again only when the rounded extent changes: a page draws and labels only the lines near the view (at 2° over the
 * world, a regional view takes a tenth of the lines), and a drag within the rounded extent gets the same array.
 * Lines are those `graticule()` makes for the rounded extent (values are multiples of the step from 0, so a line is
 * the same line in every extent). An extent of 360° of longitude or more is the whole circle. Inputs are not changed.
 */
export function viewGraticule(options: ViewGraticuleOptions = {}): ViewGraticule {
  const [stepLon, stepLat] = options.step ?? [10, 10], snap = Math.max(1, options.snap ?? 4)
  if (!(stepLon > 0 && stepLat > 0)) throw new RangeError('Graticule steps must be positive')
  const sx = stepLon * snap, sy = stepLat * snap
  let key = '', lines: GraticuleLine[] = []
  const state = {reused: 0, made: 0}
  const of = (extent?: readonly [LonLat, LonLat] | null): GraticuleLine[] => {
    let west = -180, east = 180, south = -90, north = 90
    if (extent) {
      const w = extent[0][0], e = extent[1][0] >= w ? extent[1][0] : extent[1][0] + 360
      south = Math.max(-90, Math.floor(extent[0][1] / sy) * sy); north = Math.min(90, Math.ceil(extent[1][1] / sy) * sy)
      if (e - w < 360) {
        west = Math.floor(w / sx) * sx; east = Math.ceil(e / sx) * sx
        if (east - west >= 360) {west = -180; east = 180}
      }
    }
    const next = `${west},${south},${east},${north}`
    if (next === key) {state.reused++; return lines}
    key = next; state.made++
    const full = east - west >= 360
    lines = graticule({...options, extent: full ? [[-180, south], [180, north]] : [[wrap(west), south], [wrap(east), north]]})
    return lines
  }
  return Object.defineProperties(of, {
    reused: {get: () => state.reused},
    made: {get: () => state.made},
  }) as ViewGraticule
}
