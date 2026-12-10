import type {LonLat} from '../core/types'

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
/**
 * Where to put the labels of a graticule: each meridian's at latitude `meridianLatitude` (default the extent's
 * southern edge) and each parallel's at longitude `parallelLongitude` (default the western edge). Positions are on
 * the sphere; a page projects them and may drop the ones its projection hides.
 */
export function graticuleLabels(lines:readonly GraticuleLine[], options:{meridianLatitude?:number; parallelLongitude?:number} = {}):GraticuleLabel[] {
  return lines.map(line => {
    const {kind, value} = line.properties, first = line.geometry.coordinates[0]
    const position:LonLat = kind === 'meridian' ? [value, options.meridianLatitude ?? first[1]] : [options.parallelLongitude ?? first[0], value]
    return {kind, value, position, text: graticuleText(kind, value)}
  })
}
