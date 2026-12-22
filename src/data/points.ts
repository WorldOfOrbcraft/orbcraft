import type {Feature, FeatureCollection, Geometry, LineString, MultiLineString, Point, Position} from '../core/geojson'
import {child, childText, childrenNamed, parseXml, type XmlElement} from './xml'

export {parseXml, XmlError, type XmlElement} from './xml'
export {writeDelimited, writePointTable, writeKml, writeKmlPoints, writeGpx, writeGpxWaypoints, writeGeoJSON} from './pointWriters'
export type {WrittenValue, DelimitedWriteOptions, PointTableWriteOptions, XmlWriteOptions, KmlWriteOptions, GpxWriteOptions} from './pointWriters'

/**
 * Points and tracks from text formats: delimited tables with coordinate columns, GPX 1.0/1.1 and KML 2.2, and
 * writers for each (pointWriters.ts) that these readers read back.
 * Longitude is east-positive and latitude north-positive in degrees; heights are metres as the formats store them.
 */
export class PointFormatError extends Error {override name = 'PointFormatError'}

const DECIMAL = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/
/** A decimal number written in full; empty text, `NaN`, `Infinity`, hex and thousands separators are refused. */
export function strictNumber(text: string): number | null {
  const trimmed = text.trim()
  return DECIMAL.test(trimmed) ? Number(trimmed) : null
}
function coordinate(lon: string | undefined, lat: string | undefined, where: string): Position {
  const x = lon === undefined ? null : strictNumber(lon), y = lat === undefined ? null : strictNumber(lat)
  if (x === null || y === null) throw new PointFormatError(`${where}: longitude and latitude must be decimal numbers`)
  if (x < -180 || x > 180 || y < -90 || y > 90) throw new PointFormatError(`${where}: (${x}, ${y}) is outside longitude −180…180 or latitude −90…90`)
  return [x, y]
}

// ---------------------------------------------------------------------------------------------------------------
// Delimited tables

/** Records of RFC 4180 text: quoted fields may hold the delimiter, line breaks and doubled quotes. */
export function parseDelimited(text: string, delimiter = ','): string[][] {
  if (delimiter.length !== 1 || delimiter === '"' || delimiter === '\n' || delimiter === '\r') throw new RangeError('Delimiter must be one character other than a quote or a line break')
  const rows: string[][] = []
  let row: string[] = [], field = '', i = text.charCodeAt(0) === 0xfeff ? 1 : 0, quoted = false, wasQuoted = false
  const endField = () => {row.push(field); field = ''; wasQuoted = false}
  const endRow = () => {endField(); rows.push(row); row = []}
  for (; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c !== '"') field += c
      else if (text[i + 1] === '"') {field += '"'; i++}
      else quoted = false
    } else if (c === '"') {
      if (field || wasQuoted) throw new PointFormatError(`Quote inside an unquoted field on line ${rows.length + 1}`)
      quoted = wasQuoted = true
    } else if (c === delimiter) endField()
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      endRow()
    } else {
      if (wasQuoted) throw new PointFormatError(`Text after a closing quote on line ${rows.length + 1}`)
      field += c
    }
  }
  if (quoted) throw new PointFormatError('Unterminated quoted field')
  if (field || wasQuoted || row.length) endRow()
  return rows
}

export interface PointTableOptions {
  /** Field delimiter; default `,`, or a tab when the header line holds a tab and no comma. */
  delimiter?: string
  /** Header of the longitude column; default the first of longitude, lon, lng, long (any case). */
  longitude?: string
  /** Header of the latitude column; default the first of latitude, lat (any case). */
  latitude?: string
  /** Header of a column whose values become feature ids. */
  id?: string
  /** Headers whose values are parsed as strict decimal numbers (empty text becomes null). Others stay strings. */
  numeric?: readonly string[]
  /** `throw` (default) stops at the first bad row; `skip` leaves bad rows out and lists them in `rejected`. */
  invalid?: 'throw' | 'skip'
}
export interface PointTable extends FeatureCollection<Point> {
  /** Rows left out under `invalid: 'skip'`, by line number (the header is line 1). */
  rejected: {line: number; reason: string}[]
}

/** Point features from a CSV or TSV table with a header row. Every column other than the coordinates is a property. */
export function readPointTable(text: string, options: PointTableOptions = {}): PointTable {
  const firstLine = text.slice(0, text.search(/\r|\n/) >>> 0)
  const delimiter = options.delimiter ?? (firstLine.includes('\t') && !firstLine.includes(',') ? '\t' : ',')
  const rows = parseDelimited(text, delimiter)
  if (!rows.length) return {type: 'FeatureCollection', features: [], rejected: []}
  const header = rows[0].map(h => h.trim())
  if (new Set(header).size !== header.length) throw new PointFormatError('Repeated column header')
  const find = (given: string | undefined, candidates: string[], what: string) => {
    if (given !== undefined) {const index = header.indexOf(given); if (index < 0) throw new PointFormatError(`No ${what} column ${given}`); return index}
    for (const candidate of candidates) {const index = header.findIndex(h => h.toLowerCase() === candidate); if (index >= 0) return index}
    throw new PointFormatError(`No ${what} column among ${header.join(', ')}`)
  }
  const lonIndex = find(options.longitude, ['longitude', 'lon', 'lng', 'long'], 'longitude')
  const latIndex = find(options.latitude, ['latitude', 'lat'], 'latitude')
  const idIndex = options.id === undefined ? -1 : find(options.id, [], 'id')
  const numeric = new Set(options.numeric ?? [])
  for (const name of numeric) if (!header.includes(name)) throw new PointFormatError(`No numeric column ${name}`)
  const features: Feature<Point>[] = [], rejected: PointTable['rejected'] = []
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r], line = r + 1
    if (row.length === 1 && row[0].trim() === '') continue
    try {
      if (row.length !== header.length) throw new PointFormatError(`Line ${line}: ${row.length} fields where the header has ${header.length}`)
      const position = coordinate(row[lonIndex], row[latIndex], `Line ${line}`)
      const properties: Record<string, string | number | null> = {}
      header.forEach((name, k) => {
        if (k === lonIndex || k === latIndex || k === idIndex) return
        if (!numeric.has(name)) {properties[name] = row[k]; return}
        if (!row[k].trim()) {properties[name] = null; return}
        const value = strictNumber(row[k])
        if (value === null) throw new PointFormatError(`Line ${line}: ${name} is not a decimal number`)
        properties[name] = value
      })
      const feature: Feature<Point> = {type: 'Feature', geometry: {type: 'Point', coordinates: position}, properties}
      if (idIndex >= 0) feature.id = row[idIndex]
      features.push(feature)
    } catch (error) {
      if (options.invalid !== 'skip' || !(error instanceof PointFormatError)) throw error
      rejected.push({line, reason: error.message})
    }
  }
  return {type: 'FeatureCollection', features, rejected}
}

// ---------------------------------------------------------------------------------------------------------------
// GPX

type Properties = Record<string, unknown>
function gpxPoint(element: XmlElement, where: string): {position: Position; time?: string} {
  const position = coordinate(element.attributes.lon, element.attributes.lat, where)
  const ele = childText(element, 'ele')
  if (ele !== undefined) {
    const height = strictNumber(ele)
    if (height === null) throw new PointFormatError(`${where}: ele is not a decimal number`)
    position.push(height)
  }
  return {position, time: childText(element, 'time')}
}
function gpxProperties(element: XmlElement, kind: string): Properties {
  const properties: Properties = {kind}
  for (const name of ['name', 'cmt', 'desc', 'src', 'sym', 'type', 'time']) {const value = childText(element, name); if (value !== undefined) properties[name] = value}
  const links = childrenNamed(element, 'link').map(link => link.attributes.href).filter(Boolean)
  if (links.length) properties.links = links
  return properties
}

/**
 * GPX waypoints as Point features, routes as LineString features and tracks as LineString (one segment) or
 * MultiLineString features, with `kind` set to `waypoint`, `route` or `track`. Point times are kept in `times`
 * (one list per line, null where a point has none). Extensions are not read.
 */
export function readGpx(text: string): FeatureCollection {
  const root = parseXml(text)
  if (root.local !== 'gpx') throw new PointFormatError(`Root element is <${root.name}>, not <gpx>`)
  const features: Feature[] = []
  root.children.forEach((element, index) => {
    const where = `${element.local} ${index + 1}`
    if (element.local === 'wpt') {
      const {position} = gpxPoint(element, where)
      features.push({type: 'Feature', geometry: {type: 'Point', coordinates: position}, properties: gpxProperties(element, 'waypoint')})
    } else if (element.local === 'rte' || element.local === 'trk') {
      const segments = element.local === 'rte' ? [element] : childrenNamed(element, 'trkseg')
      const lines: Position[][] = [], times: (string | null)[][] = []
      for (const segment of segments) {
        const points = childrenNamed(segment, element.local === 'rte' ? 'rtept' : 'trkpt').map((p, k) => gpxPoint(p, `${where} point ${k + 1}`))
        if (points.length < 2) continue
        lines.push(points.map(p => p.position)); times.push(points.map(p => p.time ?? null))
      }
      if (!lines.length) return
      const properties = gpxProperties(element, element.local === 'rte' ? 'route' : 'track')
      if (times.some(list => list.some(Boolean))) properties.times = times
      const geometry: LineString | MultiLineString = lines.length === 1 ? {type: 'LineString', coordinates: lines[0]} : {type: 'MultiLineString', coordinates: lines}
      features.push({type: 'Feature', geometry, properties})
    }
  })
  return {type: 'FeatureCollection', features}
}

// ---------------------------------------------------------------------------------------------------------------
// KML

const UNSUPPORTED_KML = new Set(['NetworkLink', 'GroundOverlay', 'PhotoOverlay', 'ScreenOverlay', 'Model', 'Track', 'MultiTrack'])
function kmlCoordinates(element: XmlElement | undefined, where: string): Position[] {
  if (!element) throw new PointFormatError(`${where}: no coordinates`)
  const tuples = element.text.trim().split(/\s+/).filter(Boolean)
  return tuples.map((tuple, k) => {
    const parts = tuple.split(',')
    if (parts.length < 2 || parts.length > 3) throw new PointFormatError(`${where}: coordinate ${k + 1} is not lon,lat[,alt]`)
    const position = coordinate(parts[0], parts[1], `${where} coordinate ${k + 1}`)
    if (parts.length === 3) {
      const height = strictNumber(parts[2])
      if (height === null) throw new PointFormatError(`${where} coordinate ${k + 1}: altitude is not a decimal number`)
      position.push(height)
    }
    return position
  })
}
function kmlGeometry(element: XmlElement, where: string): Geometry {
  switch (element.local) {
    case 'Point': {
      const points = kmlCoordinates(child(element, 'coordinates'), where)
      if (points.length !== 1) throw new PointFormatError(`${where}: a Point has ${points.length} coordinates`)
      return {type: 'Point', coordinates: points[0]}
    }
    case 'LineString': {
      const points = kmlCoordinates(child(element, 'coordinates'), where)
      if (points.length < 2) throw new PointFormatError(`${where}: a LineString needs two coordinates`)
      return {type: 'LineString', coordinates: points}
    }
    case 'LinearRing': case 'Polygon': {
      const ringOf = (ring: XmlElement | undefined, what: string) => {
        const points = kmlCoordinates(ring && child(ring, 'coordinates'), `${where} ${what}`)
        if (points.length < 4) throw new PointFormatError(`${where} ${what}: a ring needs four coordinates`)
        const first = points[0], last = points[points.length - 1]
        if (first[0] !== last[0] || first[1] !== last[1]) throw new PointFormatError(`${where} ${what}: ring is not closed`)
        return points
      }
      if (element.local === 'LinearRing') return {type: 'Polygon', coordinates: [ringOf(element, 'ring')]}
      const outer = child(element, 'outerBoundaryIs')
      if (!outer) throw new PointFormatError(`${where}: Polygon without outerBoundaryIs`)
      return {type: 'Polygon', coordinates: [
        ringOf(child(outer, 'LinearRing'), 'outer ring'),
        ...childrenNamed(element, 'innerBoundaryIs').flatMap(inner => childrenNamed(inner, 'LinearRing')).map((ring, k) => ringOf(ring, `inner ring ${k + 1}`)),
      ]}
    }
    case 'MultiGeometry': {
      const members = element.children.filter(c => GEOMETRIES.has(c.local) || UNSUPPORTED_KML.has(c.local)).map((c, k) => kmlGeometryChecked(c, `${where} member ${k + 1}`))
      return {type: 'GeometryCollection', geometries: members}
    }
    default: throw new PointFormatError(`${where}: unknown geometry <${element.name}>`)
  }
}
const GEOMETRIES = new Set(['Point', 'LineString', 'LinearRing', 'Polygon', 'MultiGeometry'])
function kmlGeometryChecked(element: XmlElement, where: string): Geometry {
  if (UNSUPPORTED_KML.has(element.local)) throw new PointFormatError(`${where}: <${element.name}> is not supported`)
  return kmlGeometry(element, where)
}
function kmlExtendedData(placemark: XmlElement, properties: Properties) {
  const extended = child(placemark, 'ExtendedData')
  if (!extended) return
  for (const data of childrenNamed(extended, 'Data')) {
    const name = data.attributes.name
    if (name) properties[name] = childText(data, 'value') ?? ''
  }
  for (const schema of childrenNamed(extended, 'SchemaData')) for (const simple of childrenNamed(schema, 'SimpleData')) {
    const name = simple.attributes.name
    if (name) properties[name] = simple.text.trim()
  }
}

/**
 * KML Placemarks as features: Point, LineString, LinearRing (as a Polygon), Polygon with holes and MultiGeometry
 * (as a GeometryCollection). Properties hold name, description, styleUrl, the names of the enclosing folders in
 * `folders` (outermost first) and the values of ExtendedData (Data and SchemaData/SimpleData, as strings).
 * NetworkLink, overlays, Model, gx:Track and gx:MultiTrack are refused with an error; KMZ archives must be unzipped
 * first. A Placemark without geometry becomes a feature with a null geometry.
 */
export function readKml(text: string): FeatureCollection<Geometry | null> {
  const root = parseXml(text)
  if (root.local !== 'kml') throw new PointFormatError(`Root element is <${root.name}>, not <kml>`)
  const features: Feature<Geometry | null>[] = []
  let count = 0
  const visit = (element: XmlElement, folders: string[]) => {
    for (const node of element.children) {
      if (UNSUPPORTED_KML.has(node.local)) throw new PointFormatError(`<${node.name}> is not supported`)
      if (node.local === 'Document' || node.local === 'Folder') {
        const name = childText(node, 'name')
        visit(node, node.local === 'Folder' ? [...folders, name ?? ''] : folders)
      } else if (node.local === 'Placemark') {
        const where = `Placemark ${++count}`
        const properties: Properties = {}
        for (const name of ['name', 'description', 'styleUrl']) {const value = childText(node, name); if (value !== undefined) properties[name] = value}
        if (folders.length) properties.folders = folders
        kmlExtendedData(node, properties)
        const shapes = node.children.filter(c => GEOMETRIES.has(c.local) || UNSUPPORTED_KML.has(c.local))
        if (shapes.length > 1) throw new PointFormatError(`${where}: more than one geometry`)
        const feature: Feature<Geometry | null> = {type: 'Feature', geometry: shapes.length ? kmlGeometryChecked(shapes[0], where) : null, properties}
        const id = node.attributes.id
        if (id) feature.id = id
        features.push(feature)
      }
    }
  }
  visit(root, [])
  return {type: 'FeatureCollection', features}
}
