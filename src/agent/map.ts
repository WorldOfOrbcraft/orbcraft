import {agentProfile} from './profile'
import {geoPath, type GeoPermissibleObjects} from 'd3-geo'
import {createProjection, fitZoom, visiblePointProjector} from '../core/projection'
import {coreProjectionIds} from '../core/projectionIds'
import {DEG} from '../core/angles'
import {centralAngle} from '../core/sphereMath'
import {greatCircleLine, isAntipodalRoute} from '../guides/routes'
import {DEFAULT_ZOOM_LIMITS, type LonLat, type Viewport} from '../core/types'
import {graticule, viewGraticule} from '../guides/graticule'
import {pointLabelCandidates} from '../labels/candidates'
import {layoutLabels, type LabelRequest} from '../labels/layout'
import {estimateTextWidth} from '../labels/measure'
import {viewExtent} from '../view/extent'
import type {VectorLayer} from '../production/vector'
import {AgentFault, fields, record, type Prepare} from './contracts'

import {mapFiles as files} from './formats'
const maxVertices = 20_000
const worldGrid = graticule({step: [30, 30], precision: 3})
const limits = {points: 512, lines: 256, text: 256, id: 128}

function invalid(message: string): never {throw new AgentFault('invalid_input', message)}

function number(value: unknown, min: number, max: number, field: string, integer = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    invalid(`${field} must be ${integer ? 'an integer' : 'a number'} from ${min} to ${max}`)
  }
  return value
}

function coordinate(value: unknown, field: string): LonLat {
  if (!Array.isArray(value) || value.length !== 2) invalid(`${field} must be [longitude, latitude]`)
  return [number(value[0], -180, 180, `${field} longitude`), number(value[1], -90, 90, `${field} latitude`)]
}

function list(value: unknown, limit: number, field: string, minimum = 0): unknown[] {
  if (!Array.isArray(value) || value.length < minimum || value.length > limit) invalid(`${field} must have ${minimum}–${limit} entries`)
  return value
}

const xmlInvalid = /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u
function text(value: unknown, limit: number, field: string): string {
  if (typeof value !== 'string' || value.length > limit || xmlInvalid.test(value)) {
    invalid(`${field} must be valid XML text of at most ${limit} UTF-16 code units`)
  }
  return value
}

const entities: Record<string, string> = {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;', '\t': '&#9;', '\n': '&#10;', '\r': '&#13;'}
const escape = (value: string) => value.replace(/[&<>"'\t\n\r]/g, match => entities[match])

interface MapPoint {id: string; at: LonLat; label?: string}
interface MapLine {id: string; points: LonLat[]}
interface MapLabel {id: string; text: string; x: number; y: number}

// Only session-owned, validated arrays survive edit(). A fresh caller's arrays
// are cloned at the session boundary, even if it submits the same object twice.
class MapFeatures {
  constructor(readonly points: MapPoint[], readonly lines: MapLine[], readonly vertexCount: number) {}
}

function mapProjection(value: unknown) {
  for (const kind of coreProjectionIds) if (kind === value) return kind
  return invalid(`projection must be one of ${coreProjectionIds.join(', ')}`)
}

function readFeatures(input: Record<string, unknown>, previous: unknown): MapFeatures {
  const prior = previous instanceof MapFeatures ? previous : undefined
  const keptPoints = prior && input.points === prior.points ? prior.points : undefined
  if (prior && keptPoints && input.lines === prior.lines) return prior
  const seen = new Set<string>()
  function id(value: unknown, context: string) {
    const id = text(value, limits.id, `${context}.id`)
    if (!id.trim() || seen.has(id)) invalid(`${context}.id must be non-empty and unique`)
    seen.add(id)
    return id
  }
  if (keptPoints) for (const point of keptPoints) seen.add(point.id)
  const points: MapPoint[] = keptPoints ?? Array.from(list(input.points === undefined ? [] : input.points, limits.points, 'points'), (value, i) => {
    const context = `points[${i}]`
    record(value, context)
    fields(value, ['id', 'at', 'label'], context)
    const point: MapPoint = {id: id(value.id, context), at: coordinate(value.at, `${context}.at`)}
    if (value.label !== undefined) point.label = text(value.label, limits.text, `${context}.label`)
    return point
  })
  if (prior && input.lines === prior.lines) {
    for (const line of prior.lines) if (seen.has(line.id)) invalid('Point and line IDs must be unique')
    return new MapFeatures(points, prior.lines, prior.vertexCount)
  }
  let remaining = maxVertices
  const lines: MapLine[] = Array.from(list(input.lines === undefined ? [] : input.lines, limits.lines, 'lines'), (value, i) => {
    const context = `lines[${i}]`
    record(value, context)
    fields(value, ['id', 'points'], context)
    if (Array.isArray(value.points) && value.points.length > remaining) invalid(`lines may contain at most ${maxVertices} vertices in total`)
    const vertices = list(value.points, remaining, `${context}.points`, 2)
    remaining -= vertices.length
    const line = Array.from(vertices, (position, j) => coordinate(position, `${context}.points[${j}]`))
    for (let j = 1; j < line.length; j++) {
      if (isAntipodalRoute(line[j - 1], line[j])) invalid(`${context} has antipodal points at ${j - 1} and ${j}. Add an intermediate point.`)
    }
    return {id: id(value.id, context), points: line}
  })
  return new MapFeatures(points, lines, maxVertices - remaining)
}

function gridFor(projection: ReturnType<typeof createProjection>, viewport: Viewport, zoom: number) {
  const extent = zoom > 4 ? viewExtent(projection, viewport, {samples: 5}) : null
  if (!extent) return worldGrid
  const [[west, south], [east, north]] = extent
  const span = Math.max((east < west ? east + 360 : east) - west, north - south)
  if (!(span > 0)) return worldGrid
  const step = 2 ** Math.ceil(Math.log2(span / 8))
  return viewGraticule({step: [step, step], precision: Math.min(3, step / 3)})(extent)
}

/** A DOM-free vector map. The prepared scene retains source coordinates for export. */
export const prepareMap: Prepare = (input, previous) => {
  record(input, 'map scene')
  const profile=agentProfile(input.profile)
  fields(input, ['profile','projection', 'longitude', 'latitude', 'zoom', 'width', 'height', 'points', 'lines'], 'map scene')
  const projectionId = mapProjection(input.projection === undefined ? 'equal-earth' : input.projection)
  const width = number(input.width === undefined ? 768 : input.width, 64, 4096, 'width', true)
  const height = number(input.height === undefined ? 480 : input.height, 64, 4096, 'height', true)
  const longitude = number(input.longitude === undefined ? 0 : input.longitude, -180, 180, 'longitude')
  const latitude = number(input.latitude === undefined ? 0 : input.latitude, -90, 90, 'latitude')
  const viewport = {width, height}
  const zoom = input.zoom === undefined ? Math.max(DEFAULT_ZOOM_LIMITS.min, fitZoom(projectionId, viewport, 16)) :
    number(input.zoom, DEFAULT_ZOOM_LIMITS.min, DEFAULT_ZOOM_LIMITS.max, 'zoom')
  const cache = readFeatures(input, previous?.cache)
  const {points, lines, vertexCount} = cache
  const camera = {longitude, latitude, zoom}
  const projection = createProjection(projectionId, camera, viewport)
  if(profile.mode==='offline')projection.precision(.05)
  const project = visiblePointProjector(projection)
  const visible = points.flatMap(point => {
    const pixel = project(point.at)
    return pixel ? [{point, pixel}] : []
  })
  let graticuleGeometry: GeoJSON.FeatureCollection | undefined
  const gridGeometry = () => graticuleGeometry ??= {type: 'FeatureCollection', features: gridFor(projection, viewport, zoom)}
  let placedLabels: MapLabel[] | undefined
  function labels(): MapLabel[] {
    if (placedLabels) return placedLabels
    const requests: LabelRequest<MapPoint>[] = []
    for (const {point, pixel: [x, y]} of visible) {
      if (!point.label) continue
      const labelWidth = estimateTextWidth(point.label, 12) + 6, labelHeight = 16
      requests.push({width: labelWidth, height: labelHeight, data: point, candidates: pointLabelCandidates(x, y, labelWidth, labelHeight)})
    }
    return placedLabels = layoutLabels(requests, viewport).map(({x, y, request}) =>
      ({x, y, id: request.data!.id, text: request.data!.label!}))
  }
  let svg: string | undefined
  function draw(): string {
    if (svg !== undefined) return svg
    const path = geoPath(projection).digits(profile.map.decimals)
    const outline = path({type: 'Sphere'}) ?? ''
    const grid = path(gridGeometry()) ?? ''
    const routes = lines.map(line => {
      const geometry = path({type: 'LineString', coordinates: line.points})
      return geometry ? `<path data-id="${escape(line.id)}" d="${geometry}"/>` : ''
    }).join('')
    const circles = visible.map(({point, pixel: [x, y]}) =>
      `<circle data-id="${escape(point.id)}" cx="${x}" cy="${y}" r="3.5"><title>${escape(point.label || point.id)}</title></circle>`)
    const text = labels().map(({x, y, id, text}) =>
      `<text x="${x}" y="${y}" data-for="${escape(id)}">${escape(text)}</text>`).join('')
    svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img">` +
      '<title>Orbcraft map</title><rect width="100%" height="100%" fill="#f1f5f9"/>' +
      `<path d="${outline}" fill="#fff" stroke="#94a3b8"/><path d="${grid}" fill="none" stroke="#cbd5e1" stroke-width="0.8"/>` +
      `<g fill="none" stroke="#1d4ed8" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${routes}</g>` +
      `<g fill="#b45309" stroke="#fff" stroke-width="1.25">${circles.join('')}</g>` +
      '<g fill="#0f172a" stroke="#fff" stroke-width="3" paint-order="stroke" text-anchor="middle" dominant-baseline="central" font-family="sans-serif" font-size="12">' +
      `${text}</g></svg>`
    return svg
  }

  async function drawPdf() {
    const [{vectorPdf}, {PathRecorder}, {deflateSync}] = await Promise.all([
      import('../production/pdf'), import('../production/vector'), import('node:zlib'),
    ])
    const recorder = new PathRecorder()
    const path = geoPath(projection, recorder)
    const projected = (geometry: GeoPermissibleObjects) => {
      path(geometry)
      return {d: recorder.take()}
    }
    const layers: VectorLayer[] = [
      {kind: 'paths', id: 'outline', style: {fill: '#ffffff', stroke: '#94a3b8'}, items: [projected({type: 'Sphere'})]},
      {kind: 'paths', id: 'grid', style: {stroke: '#cbd5e1', strokeWidth: .8}, items: [projected(gridGeometry())]},
      {kind: 'paths', id: 'routes', style: {stroke: '#1d4ed8', strokeWidth: 1.75, lineCap: 'round', lineJoin: 'round'},
        items: lines.map(line => projected({type: 'LineString', coordinates: line.points}))},
      {kind: 'paths', id: 'points', style: {fill: '#b45309', stroke: '#ffffff', strokeWidth: 1.25},
        items: visible.map(({pixel: [x, y]}) => {
          recorder.arc(x, y, 3.5, 0, 2 * Math.PI)
          recorder.closePath()
          return {d: recorder.take()}
        })},
      {kind: 'labels', id: 'labels', style: {fontSize: 12, fill: '#0f172a', halo: '#ffffff', haloWidth: 3},
        // SVG positions are centered vertically. PDF text positions are baselines.
        items: labels().map(label => ({...label, y: label.y + 12 * .35, anchor: 'middle'}))},
    ]
    return vectorPdf({...viewport, title: 'Orbcraft map', background: '#f1f5f9', layers}, {deflate: deflateSync})
  }
  return {
    kind: 'map', cache, scene: {profile:profile.mode,projection: projectionId, longitude, latitude, ...(input.zoom === undefined ? {} : {zoom}), ...viewport, points, lines},
    summary: {profile:profile.mode,projection: projectionId, zoom, ...viewport, points: points.length, visiblePoints: visible.length, lines: lines.length, vertices: vertexCount}, files,
    probe(at) {
      const source = coordinate(at, 'probe point'), pixel = project(source)
      return {at: source, visible: pixel !== null, pixel}
    },
    preview(mode) {
      if (mode !== 'single') throw new AgentFault('invalid_input', 'map preview only supports single')
      return {mimeType: 'image/svg+xml', data: Buffer.from(draw()).toString('base64')}
    },
    async write(format, path) {
      const {writeFile} = await import('node:fs/promises')
      if (format === 'svg') return writeFile(path, draw(), {flag: 'wx'})
      if (format === 'pdf') {
        const {bytes, ...metadata} = await drawPdf()
        await writeFile(path, bytes, {flag:'wx'})
        return metadata
      }
      if (format === 'png') {
        const {rasterMap} = await import('./mapRaster')
        const {bytes, ...metadata} = await rasterMap(viewport, projection, gridGeometry(), lines, visible, labels())
        await writeFile(path, bytes, {flag:'wx'})
        return metadata
      }
      if (format !== 'geojson') throw new AgentFault('invalid_input', 'map export supports svg, geojson, png and pdf')
      // The SVG follows short arcs. Plain lon/lat consumers need samples and explicit seam cuts.
      // Bound extra samples even when the input consists of thousands of half-world legs.
      let length = 0
      for (const line of lines) for (let i = 1; i < line.points.length; i++)
        length += centralAngle(line.points[i - 1], line.points[i])
      const precision = Math.max(profile.map.maxStepDeg, length * DEG / 180_000)
      const features: GeoJSON.Feature[] = [
        ...points.map(({id, label, at}): GeoJSON.Feature<GeoJSON.Point> => ({type: 'Feature', id, properties: label === undefined ? {} : {label}, geometry: {type: 'Point', coordinates: at}})),
        ...lines.map(({id, points}): GeoJSON.Feature => ({type: 'Feature', id, properties: {}, geometry: greatCircleLine(points, {precision})})),
      ]
      await writeFile(path, JSON.stringify({type: 'FeatureCollection', features}) + '\n', {flag: 'wx'})
      return {lineModel: 'short-great-circle', maxStepDeg: precision, source: 'manifest.scene'}
    },
  }
}
