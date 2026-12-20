import {geoPath, type GeoPermissibleObjects} from 'd3-geo'
import {createProjection, fitZoom, visiblePointProjector} from '../core/projection'
import type {LonLat, ProjectionId} from '../core/types'
import {contourLines} from '../data/contours'
import {graticule} from '../guides/graticule'
import {pointLabelCandidates} from '../labels/candidates'
import {layoutLabels, type LabelRequest} from '../labels/layout'
import {estimateTextWidth} from '../labels/measure'
import {canonicalJson} from './canonical'
import type {ColourMode, PrintSafeOptions} from './color'
import {paperSizes, type PaperSize} from './paper'
import {projectedRaster} from './projected'
import type {Production} from './scene'
import {decimate, gridView, heights, sampleGrid} from './svg/terrain'
import {PathRecorder, type LabelItem, type VectorDocument, type VectorLayer} from './vector'

/**
 * A print map page as a vector document: an optional relief raster of the planet, the projection's outline, graticule,
 * the coastline traced at sea level from the original elevations, routes, places and their labels (kept as text), and
 * a title. Each layer has an input key; with a `cache`, an edit rebuilds only the layers whose inputs changed (moving
 * a label keeps the relief raster, the coastline and the graticule).
 */
export interface MapPoint {id: string; at: LonLat; label?: string}
export interface MapLine {id: string; points: readonly LonLat[]}
export interface MapDocumentOptions {
  paper?: PaperSize
  widthMm?: number
  heightMm?: number
  /** Default true for named paper. */
  landscape?: boolean
  marginMm?: number
  projection?: ProjectionId
  longitude?: number
  latitude?: number
  zoom?: number
  /** Relief raster resolution in dpi, or false for a pure vector page. Default 150 when a scene is given. */
  reliefDpi?: number | false
  /** Graticule step in degrees, or false. Default 30. */
  graticule?: number | false
  coastline?: boolean
  points?: readonly MapPoint[]
  lines?: readonly MapLine[]
  title?: string
  fontSize?: number
  colour?: ColourMode
  printSafe?: PrintSafeOptions
  /** Stable key of the scene's mesh (e.g. `meshDigest`); without it, scene layers are never cached. */
  meshKey?: string
}
export interface MapDocumentResult {
  doc: VectorDocument
  layers: {id: string; key: string; cached: boolean}[]
  labels: {placed: number; dropped: number}
}

const MM = 72/25.4
const style = {
  ink: '#1f2933', water: '#dbe8f2', grid: '#9aa5b1', coast: '#243b53', route: '#c2410c', place: '#b45309', halo: '#ffffff',
}

export function mapDocument(scene: Production | undefined, options: MapDocumentOptions = {}, cache?: Map<string, VectorLayer>): MapDocumentResult {
  let [wMm, hMm] = options.paper ? paperSizes[options.paper] ?? [NaN, NaN] : [options.widthMm ?? 297, options.heightMm ?? 210]
  if (options.paper && options.landscape !== false) [wMm, hMm] = [Math.max(wMm, hMm), Math.min(wMm, hMm)]
  else if (options.landscape) [wMm, hMm] = [hMm, wMm]
  const margin = options.marginMm ?? 10
  if (!(wMm > 0 && hMm > 0 && wMm <= 5000 && hMm <= 5000 && margin >= 0 && 2*margin < Math.min(wMm, hMm))) throw RangeError('Invalid page size or margin')
  const width = wMm*MM, height = hMm*MM, m = margin*MM
  const fontSize = options.fontSize ?? 9
  const titleBand = options.title ? fontSize*2.4 : 0
  const area = {width: width - 2*m, height: height - 2*m - titleBand}
  const kind = options.projection ?? 'equal-earth'
  const zoom = options.zoom ?? fitZoom(kind, area, 2)
  const camera = {longitude: options.longitude ?? 0, latitude: options.latitude ?? 0, zoom}
  // A small page would clamp the zoom: project into a larger viewport and scale the paths down.
  const k = zoom < 0 ? 2**Math.ceil(-zoom) : 1
  const projection = createProjection(kind, {...camera, zoom: zoom + Math.log2(k)}, {width: area.width*k, height: area.height*k})
  const ox = m, oy = m + titleBand
  const view = {kind, camera, area, ox, oy}
  const layers: VectorLayer[] = [], report: MapDocumentResult['layers'] = []
  const build = (id: string, inputs: unknown, make: () => VectorLayer | undefined, cacheable = true) => {
    const key = canonicalJson({id, view, inputs})
    const hit = cacheable ? cache?.get(key) : undefined
    const layer = hit ?? make()
    if (!layer) return
    if (!hit && cacheable) cache?.set(key, layer)
    layers.push(layer)
    report.push({id, key, cached: !!hit})
  }
  const path = (geometry: GeoPermissibleObjects) => {
    const recorder = new PathRecorder(ox, oy, 1/k)
    geoPath(projection, recorder)(geometry)
    return recorder.take()
  }
  build('sphere', null, () => ({kind: 'paths', id: 'sphere', style: {fill: style.water}, items: [{d: path({type: 'Sphere'})}]}))
  const relief = options.reliefDpi ?? (scene ? 150 : false)
  if (scene && relief !== false) {
    if (!(relief >= 36 && relief <= 1200)) throw RangeError('reliefDpi must be 36 to 1200')
    build('relief', {mesh: options.meshKey, dpi: relief, colour: options.colour, printSafe: options.printSafe}, () => {
      const px = Math.max(1, Math.round(area.width*relief/72)), py = Math.max(1, Math.round(area.height*relief/72))
      const raster = projectedRaster(scene, px, py, {projection: kind, longitude: camera.longitude, latitude: camera.latitude,
        zoom: zoom + Math.log2(px/area.width), background: 'transparent', colour: options.colour, printSafe: options.printSafe})
      return {kind: 'image', id: 'relief', x: ox, y: oy, width: area.width, height: area.height,
        image: {width: px, height: py, channels: 4, pixels: raster.rows(0, py)}}
    }, options.meshKey !== undefined)
  }
  if (options.graticule !== false) {
    const step = options.graticule ?? 30
    if (!(step > 0 && step <= 90)) throw RangeError('graticule must be 0 to 90 degrees')
    build('graticule', step, () => ({kind: 'paths', id: 'graticule', style: {stroke: style.grid, strokeWidth: .35, opacity: .8},
      items: graticule({step: [step, step], precision: 2}).map(f => ({d: path(f)}))}))
  }
  if (scene && options.coastline !== false) {
    build('coastline', {mesh: options.meshKey, sea: scene.settings.seaLevelM}, () => {
      const g = decimate(scene.settings.segments, 1)
      const [lines] = contourLines(gridView(g, sampleGrid(g, heights(scene).values)), [0])
      return {kind: 'paths', id: 'coastline', style: {stroke: style.coast, strokeWidth: .5, lineJoin: 'round', lineCap: 'round'},
        items: [{d: path({type: 'MultiLineString', coordinates: lines?.lines ?? []})}]}
    }, options.meshKey !== undefined)
  }
  build('outline', null, () => ({kind: 'paths', id: 'outline', style: {stroke: style.ink, strokeWidth: .8}, items: [{d: path({type: 'Sphere'})}]}))
  const lines = options.lines ?? [], points = options.points ?? []
  if (lines.length) build('routes', lines, () => ({kind: 'paths', id: 'routes', style: {stroke: style.route, strokeWidth: 1.2, lineJoin: 'round', lineCap: 'round'},
    items: lines.map(line => ({id: line.id, d: path({type: 'LineString', coordinates: line.points.map(p => [...p])})}))}))
  let placed = 0, dropped = 0
  if (points.length) {
    const project = visiblePointProjector(projection)
    const visible = points.flatMap(point => { const p = project(point.at); return p ? [{point, p: [p[0]/k, p[1]/k] as const}] : [] })
    build('places', visible.map(v => v.point), () => {
      const recorder = new PathRecorder(ox, oy)
      return {kind: 'paths', id: 'places', style: {fill: style.place, stroke: style.halo, strokeWidth: .6},
        items: visible.map(({point, p}) => { recorder.arc(p[0], p[1], 2.2, 0, 2*Math.PI); recorder.closePath(); return {id: point.id, d: recorder.take()} })}
    })
    const labelled = visible.filter(v => v.point.label)
    const requests: LabelRequest<MapPoint>[] = labelled.map(({point, p}) => {
      const w = estimateTextWidth(point.label!, fontSize) + 4, h = fontSize*1.3
      return {width: w, height: h, data: point, candidates: pointLabelCandidates(p[0], p[1], w, h, {offset: 4})}
    })
    const result = layoutLabels(requests, area)
    placed = result.length
    dropped = requests.length - placed
    if (result.length) build('labels', {fontSize, labels: result.map(l => [l.request.data!.id, l.request.data!.label, l.x, l.y])}, () => ({
      kind: 'labels', id: 'labels', style: {fontSize, fill: style.ink, halo: style.halo, haloWidth: fontSize/3.5},
      items: result.map(({x, y, request}): LabelItem => ({id: request.data!.id, text: request.data!.label!, x: x + ox, y: y + oy + fontSize*.35, anchor: 'middle'}))}))
  }
  if (options.title) build('title', {title: options.title, fontSize}, () => ({kind: 'labels', id: 'title',
    style: {fontSize: fontSize*1.6, fill: style.ink}, items: [{text: options.title!, x: m, y: m + fontSize*1.6}]}))
  return {doc: {width, height, title: options.title, layers}, layers: report, labels: {placed, dropped}}
}
