import type {Feature as GeoFeature, FeatureCollection as GeoFeatureCollection, Geometry, Point, Position} from '../core/geojson'

type Feature = GeoFeature<Geometry | null>
type FeatureCollection = GeoFeatureCollection<Geometry | null>

// Writers for the formats that points.ts reads. Each writes what the caller passes and nothing else: no notice,
// licence or source line is added (pass one as a document name or description, or as a property). What a writer
// cannot write so that its reader gives it back is refused with an error rather than dropped or changed.

/** A value of a table cell or a written property. */
export type WrittenValue = string | number | boolean | null | undefined
type Features = FeatureCollection | readonly Feature[]
const featuresOf = (input: Features): readonly Feature[] => Array.isArray(input) ? input : (input as FeatureCollection).features

/** A number as the readers parse it back: the shortest text of the double, and `-0` kept. */
function numberText(value: number, where: string): string {
  if (!Number.isFinite(value)) throw new RangeError(`${where}: ${value} cannot be written; the readers take decimal numbers only`)
  return Object.is(value, -0) ? '-0' : String(value)
}
/**
 * A coordinate (longitude, latitude or height) as written: as `numberText`, but -0 is written as 0, which reads back
 * as 0. Since 0.15.5; 0.15.4 wrote `-0`. Property values keep `-0`.
 */
const coordinateText = (value: number, where: string) => value === 0 ? '0' : numberText(value, where)
function positionCheck(position: Position, where: string) {
  const [x, y] = position
  if (position.length < 2 || position.length > 3) throw new RangeError(`${where}: a position is [longitude, latitude] or [longitude, latitude, height]`)
  numberText(x, where); numberText(y, where)
  if (position.length === 3) numberText(position[2], where)
  if (x < -180 || x > 180 || y < -90 || y > 90) throw new RangeError(`${where}: (${x}, ${y}) is outside longitude −180…180 or latitude −90…90`)
}

// ---------------------------------------------------------------------------------------------------------------
// Delimited tables

export interface DelimitedWriteOptions {
  /** Field delimiter; default `,`. One character other than a quote or a line break. */
  delimiter?: string
  /** Line ending; default `\r\n`, as RFC 4180 has it. Every record ends with one, the last too. */
  newline?: '\r\n' | '\n'
  /** Start with a byte order mark, which spreadsheet programs take as a sign of UTF-8. `parseDelimited` skips it. Default false. */
  bom?: boolean
  /**
   * Put an apostrophe before text that starts with `=`, `+`, `-` or `@`, so that a spreadsheet program shows it
   * rather than running it as a formula. Numbers are not changed. The apostrophe is part of the field when it is
   * read back, so a table written this way does not give back such text unchanged. Default false.
   */
  formulaGuard?: boolean
}
function cellText(value: WrittenValue, guard: boolean, where: string): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'number') return numberText(value, where)
  if (typeof value === 'boolean') return String(value)
  if (typeof value !== 'string') throw new TypeError(`${where}: a cell is a string, number, boolean or null`)
  return guard && /^[=+\-@]/.test(value) ? `'${value}` : value
}
function delimiterCheck(delimiter: string) {
  if (delimiter.length !== 1 || delimiter === '"' || delimiter === '\n' || delimiter === '\r') throw new RangeError('Delimiter must be one character other than a quote or a line break')
}
/**
 * RFC 4180 text of records, which `parseDelimited` with the same delimiter reads back as the same strings. A field
 * is quoted when it holds the delimiter, a quote, a line break or a byte order mark, or when it is the only field of
 * its record and empty (else the record would read as a blank line). Numbers are written as their shortest exact
 * text, null and undefined as empty fields, booleans as `true` and `false`.
 */
export function writeDelimited(rows: readonly (readonly WrittenValue[])[], options: DelimitedWriteOptions = {}): string {
  const delimiter = options.delimiter ?? ',', newline = options.newline ?? '\r\n', guard = !!options.formulaGuard
  delimiterCheck(delimiter)
  let out = options.bom ? '﻿' : ''
  rows.forEach((row, r) => {
    out += row.map((value, k) => {
      const text = cellText(value, guard, `Row ${r + 1} field ${k + 1}`)
      return text.includes(delimiter) || /["\r\n﻿]/.test(text) || (text === '' && row.length === 1) ? `"${text.replace(/"/g, '""')}"` : text
    }).join(delimiter) + newline
  })
  return out
}

export interface PointTableWriteOptions extends DelimitedWriteOptions {
  /** Header of the longitude column; default `longitude`. */
  longitude?: string
  /** Header of the latitude column; default `latitude`. */
  latitude?: string
  /** Header of a column for the feature ids; none by default. A feature without an id gets an empty field. */
  id?: string
  /** The property columns, in order; default every property name in the order the features first give them. */
  columns?: readonly string[]
}
/**
 * A CSV or TSV table with a header row: the coordinate columns first (longitude, latitude), then the id column when
 * asked, then one column per property. Only Point features without a height can be written; a property that is an
 * object or an array is refused (write it as JSON text if it is wanted).
 *
 * `readPointTable` with the same delimiter, `id` and the numeric columns in `numeric` gives back the same features:
 * coordinates and numbers exactly, strings unchanged. A property missing from a feature reads back as an empty
 * string (or null in a numeric column), as does null; booleans read back as the strings `true` and `false`. Headers
 * must be distinct and have no space at either end (the reader trims them).
 */
export function writePointTable(input: Features, options: PointTableWriteOptions = {}): string {
  const features = featuresOf(input)
  const lon = options.longitude ?? 'longitude', lat = options.latitude ?? 'latitude', id = options.id
  let columns = options.columns
  if (!columns) {
    const seen = new Set<string>()
    for (const feature of features) for (const name of Object.keys(feature.properties ?? {})) seen.add(name)
    columns = [...seen]
  }
  const header = [lon, lat, ...(id === undefined ? [] : [id]), ...columns]
  if (new Set(header).size !== header.length) throw new RangeError(`Repeated column header among ${header.join(', ')}`)
  for (const name of header) if (name !== name.trim() || !name) throw new RangeError(`Column header "${name}" is empty or has a space at an end; the reader trims headers`)
  const rows: WrittenValue[][] = [header]
  features.forEach((feature, n) => {
    const where = `Feature ${n + 1}`, geometry = feature.geometry
    if (!geometry || geometry.type !== 'Point') throw new TypeError(`${where}: a point table holds Point features only`)
    positionCheck(geometry.coordinates, where)
    if (geometry.coordinates.length > 2) throw new RangeError(`${where}: a point table has no height column; write the height as a property`)
    const properties = feature.properties ?? {}
    // -0 is written as 0 (`|| 0` changes nothing else: the position is checked to be finite).
    const row: WrittenValue[] = [geometry.coordinates[0] || 0, geometry.coordinates[1] || 0]
    if (id !== undefined) row.push(feature.id as WrittenValue)
    for (const name of columns) {
      const value = properties[name]
      if (value !== null && typeof value === 'object') throw new TypeError(`${where}: property ${name} is an object; write it as text`)
      row.push(value as WrittenValue)
    }
    rows.push(row)
  })
  return writeDelimited(rows, options)
}

// ---------------------------------------------------------------------------------------------------------------
// XML

/** Options the KML and GPX writers share. */
export interface XmlWriteOptions {
  /**
   * Write `"` as `&quot;` and `'` as `&apos;` in text and in attribute values, as many hand-written exporters do.
   * The parsed text is the same either way (`readKml` and `readGpx` give back the same features); only the bytes
   * differ. Default false: quotes are written as they are in text, and `"` as `&quot;` in attributes.
   */
  quoteEntities?: boolean
}
const ENTITIES: Record<string, string> = {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;'}
/** `quoteEntities` of the document being written: the writers are synchronous, and each sets it before it writes. */
let quotes = false
/**
 * Text as XML character data or an attribute value. `\r` and, in attributes, tabs and line breaks are written as
 * references, which XML parsers do not normalise away. Characters XML 1.0 does not allow are refused.
 */
function xml(value: string, where: string, attribute = false): string {
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f￾￿]/.test(value)) throw new RangeError(`${where}: the text holds a character XML 1.0 does not allow`)
  const out = value.replace(attribute ? /[&<>"\t\n\r]/g : /[&<>\r]/g, c => ENTITIES[c] ?? `&#${c.charCodeAt(0)};`)
  // An attribute value holds no " by now.
  return quotes ? out.replace(/["']/g, c => ENTITIES[c]) : out
}
function propertyText(value: unknown, where: string): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number') return numberText(value, where)
  if (typeof value === 'boolean') return String(value)
  throw new TypeError(`${where} is an object; write it as text`)
}
const element = (name: string, value: unknown, where: string) => `<${name}>${xml(propertyText(value, where), where)}</${name}>`

// ---------------------------------------------------------------------------------------------------------------
// KML

export interface KmlWriteOptions extends XmlWriteOptions {
  /** Name of the Document. */
  name?: string
  /** Description of the Document. */
  description?: string
}
const KML_ELEMENTS = ['name', 'description', 'styleUrl']
function kmlCoordinates(positions: readonly Position[], where: string): string {
  return `<coordinates>${positions.map(position => {
    positionCheck(position, where)
    return position.map(v => coordinateText(v, where)).join(',')
  }).join(' ')}</coordinates>`
}
function kmlRing(ring: readonly Position[], where: string): string {
  const first = ring[0], last = ring[ring.length - 1]
  if (ring.length < 4 || first[0] !== last[0] || first[1] !== last[1]) throw new RangeError(`${where}: a ring is closed and has four positions or more`)
  return `<LinearRing>${kmlCoordinates(ring, where)}</LinearRing>`
}
const kmlPointElement = (coordinates: Position, where: string) => `<Point>${kmlCoordinates([coordinates], where)}</Point>`
/** The geometry of `writeKmlPoints`: a Point, or an error that names `writeKml`. */
function kmlPoint(geometry: Geometry, where: string): string {
  if (geometry.type !== 'Point') throw new TypeError(`${where}: writeKmlPoints writes Point geometries only; writeKml writes a ${geometry.type}`)
  return kmlPointElement(geometry.coordinates, where)
}
function kmlGeometry(geometry: Geometry, where: string): string {
  switch (geometry.type) {
    case 'Point': return kmlPointElement(geometry.coordinates, where)
    case 'LineString':
      if (geometry.coordinates.length < 2) throw new RangeError(`${where}: a LineString has two positions or more`)
      return `<LineString>${kmlCoordinates(geometry.coordinates, where)}</LineString>`
    case 'Polygon': {
      const [outer, ...inner] = geometry.coordinates
      if (!outer) throw new RangeError(`${where}: a Polygon without rings`)
      return `<Polygon><outerBoundaryIs>${kmlRing(outer, where)}</outerBoundaryIs>${inner.map(ring => `<innerBoundaryIs>${kmlRing(ring, where)}</innerBoundaryIs>`).join('')}</Polygon>`
    }
    case 'MultiPoint': return `<MultiGeometry>${geometry.coordinates.map(coordinates => kmlPointElement(coordinates, where)).join('')}</MultiGeometry>`
    case 'MultiLineString': return `<MultiGeometry>${geometry.coordinates.map(coordinates => kmlGeometry({type: 'LineString', coordinates}, where)).join('')}</MultiGeometry>`
    case 'MultiPolygon': return `<MultiGeometry>${geometry.coordinates.map(coordinates => kmlGeometry({type: 'Polygon', coordinates}, where)).join('')}</MultiGeometry>`
    case 'GeometryCollection': return `<MultiGeometry>${geometry.geometries.map(member => kmlGeometry(member, where)).join('')}</MultiGeometry>`
    default: throw new TypeError(`${where}: unknown geometry type`)
  }
}
function kmlDocument(input: Features, options: KmlWriteOptions, geometryText: (geometry: Geometry, where: string) => string): string {
  const features = featuresOf(input)
  quotes = !!options.quoteEntities
  let body = '', open: string[] = []
  features.forEach((feature, n) => {
    const where = `Feature ${n + 1}`, properties = feature.properties ?? {}
    const folders = properties.folders === undefined ? [] : properties.folders
    if (!Array.isArray(folders) || folders.some(name => typeof name !== 'string')) throw new TypeError(`${where}: folders is a list of names`)
    let same = 0
    while (same < open.length && same < folders.length && open[same] === folders[same]) same++
    body += '</Folder>'.repeat(open.length - same)
    for (let k = same; k < folders.length; k++) body += `<Folder><name>${xml(folders[k], where)}</name>`
    open = folders.slice()
    let mark = feature.id === undefined ? '<Placemark>' : `<Placemark id="${xml(propertyText(feature.id, `${where} id`), where, true)}">`
    for (const name of KML_ELEMENTS) if (properties[name] !== undefined) mark += element(name, properties[name], `${where} ${name}`)
    const data = Object.keys(properties).filter(name => name !== 'folders' && !KML_ELEMENTS.includes(name) && properties[name] !== undefined)
    if (data.length) mark += `<ExtendedData>${data.map(name => `<Data name="${xml(name, where, true)}"><value>${xml(propertyText(properties[name], `${where} ${name}`), where)}</value></Data>`).join('')}</ExtendedData>`
    if (feature.geometry) mark += geometryText(feature.geometry, where)
    body += mark + '</Placemark>\n'
  })
  body += '</Folder>'.repeat(open.length)
  const head = (options.name === undefined ? '' : element('name', options.name, 'Document name')) + (options.description === undefined ? '' : element('description', options.description, 'Document description'))
  return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document>${head}\n${body}</Document></kml>\n`
}
/**
 * KML 2.2: a Document with one Placemark per feature. The properties `name`, `description` and `styleUrl` become
 * those elements, `folders` (names, outermost first) puts the Placemark in nested Folders, and every other property
 * becomes an ExtendedData `Data` element; `feature.id` becomes the Placemark's `id`. Geometries: Point, LineString,
 * Polygon with holes, and the Multi types and GeometryCollection as MultiGeometry; a null geometry writes a
 * Placemark without one. Heights are written as altitudes. A coordinate of -0 is written as 0 (since 0.15.5).
 *
 * `readKml` gives back the same features, with these differences that KML itself makes: ExtendedData values and ids
 * are text (a number or boolean reads back as its text, null as an empty string); a Multi geometry reads back as a
 * GeometryCollection of its parts; and the reader trims space at both ends of text elements. Folders are opened and
 * closed in feature order, so a feature list read back keeps its order.
 *
 * A page that writes points only can import `writeKmlPoints`, which leaves the other geometries' code out of its
 * bundle.
 */
export function writeKml(input: Features, options: KmlWriteOptions = {}): string {
  return kmlDocument(input, options, kmlGeometry)
}
/**
 * `writeKml` for features whose geometry is a Point or null, with the same output byte for byte; any other
 * geometry is refused with a TypeError. It does not bring the code for lines, polygons and Multi geometries into
 * a bundle that imports it by name.
 */
export function writeKmlPoints(input: Features, options: KmlWriteOptions = {}): string {
  return kmlDocument(input, options, kmlPoint)
}

// ---------------------------------------------------------------------------------------------------------------
// GPX

export interface GpxWriteOptions extends XmlWriteOptions {
  /** The `creator` attribute, which GPX 1.1 requires: the program or site that writes the file. */
  creator: string
  /** The metadata element: a name, a description, links (hrefs) and a time (xsd:dateTime text), as given. */
  metadata?: {name?: string; desc?: string; links?: readonly string[]; time?: string}
  /**
   * What to do with a property GPX has no element for: `throw` (the default) refuses the feature, `skip` writes it
   * without that property.
   */
  unwritable?: 'throw' | 'skip'
}
const GPX_TEXT = ['name', 'cmt', 'desc', 'src']
const linksOf = (value: unknown, where: string): string => {
  if (value === undefined) return ''
  if (!Array.isArray(value) || value.some(href => typeof href !== 'string')) throw new TypeError(`${where}: links is a list of hrefs`)
  return value.map(href => `<link href="${xml(href, where, true)}"/>`).join('')
}
function gpxPoint(tag: string, position: Position, time: unknown, inner: string, where: string): string {
  positionCheck(position, where)
  const ele = position.length > 2 ? `<ele>${coordinateText(position[2], where)}</ele>` : ''
  const at = time === null || time === undefined ? '' : element('time', time, `${where} time`)
  return `<${tag} lat="${coordinateText(position[1], where)}" lon="${coordinateText(position[0], where)}">${ele}${at}${inner}</${tag}>`
}
/** The elements a waypoint, route or track takes before its points, after checking its properties. */
function gpxInner(feature: Feature, tag: 'wpt' | 'rte' | 'trk', where: string, skip: boolean): string {
  const properties = feature.properties ?? {}, type = feature.geometry?.type
  const kind = tag === 'wpt' ? 'waypoint' : tag === 'rte' ? 'route' : 'track'
  if (properties.kind !== undefined && properties.kind !== kind) throw new RangeError(`${where}: kind ${String(properties.kind)} does not fit a ${type}`)
  const known = new Set(['kind', ...GPX_TEXT, 'links', 'type', ...(tag === 'wpt' ? ['sym', 'time'] : ['times'])])
  for (const name of Object.keys(properties)) if (!known.has(name) && !skip) throw new RangeError(`${where}: GPX has no element for property ${name} of a ${tag}`)
  if (feature.id !== undefined && !skip) throw new RangeError(`${where}: GPX has no element for a feature id`)
  let inner = ''
  for (const name of GPX_TEXT) if (properties[name] !== undefined) inner += element(name, properties[name], `${where} ${name}`)
  inner += linksOf(properties.links, where)
  if (tag === 'wpt' && properties.sym !== undefined) inner += element('sym', properties.sym, `${where} sym`)
  if (properties.type !== undefined) inner += element('type', properties.type, `${where} type`)
  return inner
}
type GpxFeature = (feature: Feature, where: string, skip: boolean) => string
/** A Point feature as a waypoint. */
const gpxWpt: GpxFeature = (feature, where, skip) =>
  gpxPoint('wpt', (feature.geometry as Point).coordinates, feature.properties?.time, gpxInner(feature, 'wpt', where, skip), where)
/** The feature of `writeGpxWaypoints`: a waypoint, or an error that names `writeGpx`. */
const gpxWaypoint: GpxFeature = (feature, where, skip) => {
  if (feature.geometry?.type !== 'Point') throw new TypeError(`${where}: writeGpxWaypoints writes Point features only; writeGpx writes lines as routes and tracks`)
  return gpxWpt(feature, where, skip)
}
const gpxFeature: GpxFeature = (feature, where, skip) => {
  const properties = feature.properties ?? {}, geometry = feature.geometry, type = geometry?.type
  const tag = type === 'Point' ? 'wpt' : type === 'MultiLineString' || (type === 'LineString' && properties.kind !== 'route') ? 'trk' : type === 'LineString' ? 'rte' : null
  if (!tag) throw new TypeError(`${where}: GPX holds points and lines only`)
  if (tag === 'wpt') return gpxWpt(feature, where, skip)
  const inner = gpxInner(feature, tag, where, skip)
  const lines = geometry!.type === 'LineString' ? [geometry!.coordinates] : (geometry as {coordinates: Position[][]}).coordinates
  const times = properties.times
  if (times !== undefined && (!Array.isArray(times) || times.length !== lines.length || times.some((list, k) => !Array.isArray(list) || list.length !== lines[k].length))) throw new RangeError(`${where}: times has one list per line and one entry per point`)
  const points = (line: Position[], k: number, pointTag: string) => {
    if (line.length < 2) throw new RangeError(`${where}: a GPX line has two points or more`)
    return line.map((position, j) => gpxPoint(pointTag, position, (times as unknown[][] | undefined)?.[k][j], '', `${where} point ${j + 1}`)).join('')
  }
  return tag === 'rte' ? `<rte>${inner}${points(lines[0], 0, 'rtept')}</rte>` : `<trk>${inner}${lines.map((line, k) => `<trkseg>${points(line, k, 'trkpt')}</trkseg>`).join('')}</trk>`
}
function gpxDocument(input: Features, options: GpxWriteOptions, write: GpxFeature): string {
  if (typeof options?.creator !== 'string') throw new TypeError('GPX 1.1 requires a creator')
  const features = featuresOf(input), skip = options.unwritable === 'skip'
  quotes = !!options.quoteEntities
  const parts = features.map((feature, n) => write(feature, `Feature ${n + 1}`, skip))
  const meta = options.metadata
  const head = meta ? `<metadata>${meta.name === undefined ? '' : element('name', meta.name, 'Metadata name')}${meta.desc === undefined ? '' : element('desc', meta.desc, 'Metadata desc')}${linksOf(meta.links, 'Metadata')}${meta.time === undefined ? '' : element('time', meta.time, 'Metadata time')}</metadata>` : ''
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="${xml(options.creator, 'creator', true)}" xmlns="http://www.topografix.com/GPX/1/1">${head}\n${parts.join('\n')}${parts.length ? '\n' : ''}</gpx>\n`
}
/**
 * GPX 1.1. A Point feature becomes a waypoint (`wpt`), a LineString a route (`rte`) when its `kind` is `route` and
 * a track (`trk`) of one segment otherwise, and a MultiLineString a track of one segment per line; `kind`, when
 * given, must agree (`waypoint`, `route`, `track`). The properties `name`, `cmt`, `desc`, `src` and `type`, and
 * `links` (hrefs), become those elements; a waypoint also takes `sym` and `time`, and a line's `times` (one list per
 * line, null where a point has none, as `readGpx` gives them) become the times of its points. Heights are written
 * as `ele`. GPX has no element for other properties (see `unwritable`), for a Polygon or for a feature id. A
 * coordinate or height of -0 is written as 0 (since 0.15.5).
 *
 * `readGpx` gives back the same features: coordinates and heights exactly, text unchanged but for space at either
 * end (the reader trims text elements), and `kind` set as above.
 *
 * A page that writes waypoints only can import `writeGpxWaypoints`, which leaves the routes' and tracks' code out
 * of its bundle.
 */
export function writeGpx(input: Features, options: GpxWriteOptions): string {
  return gpxDocument(input, options, gpxFeature)
}
/**
 * `writeGpx` for Point features (waypoints), with the same output byte for byte; a feature of any other geometry,
 * or none, is refused with a TypeError. It does not bring the code for routes and tracks into a bundle that
 * imports it by name.
 */
export function writeGpxWaypoints(input: Features, options: GpxWriteOptions): string {
  return gpxDocument(input, options, gpxWaypoint)
}

// ---------------------------------------------------------------------------------------------------------------
// GeoJSON

/**
 * RFC 7946 text of the features as a FeatureCollection, with what they hold and nothing more; `JSON.parse` gives
 * them back. Numbers that JSON cannot hold (NaN, ±Infinity) are refused rather than written as null. `space` is
 * passed to `JSON.stringify`.
 */
export function writeGeoJSON(input: Features, options: {space?: string | number} = {}): string {
  const collection = {type: 'FeatureCollection', features: featuresOf(input)}
  return JSON.stringify(collection, (key, value) => {
    if (typeof value === 'number' && !Number.isFinite(value)) throw new RangeError(`${key}: ${value} cannot be written in JSON`)
    return value
  }, options.space)
}
