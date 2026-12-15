import type {GeoProjection} from 'd3-geo'
import type {Viewport} from '../core/types'
import type {RegionInfo, RegionTopology} from '../content/topology'
import {decodeRegionTopology, type DecodedRegions} from '../content/encode'
import {createRegionPainter, type RegionPainter, type RegionPainterOptions, type RegionPaintStyle} from '../overlays/regions'
import type {MapKeepOut} from '../overlays/layout'
import {serveMapRaster, type RasterDraw, type RasterScope} from './worker'
import type {RasterProjection, RegionRasterLayer, RegionRasterParams} from './protocol'

// Region maps drawn whole in a Worker (0.19.0, #154): `serveMapRaster` with the decode, draw and pick of region
// topologies already written. A drag frame of a region map spends most of its time projecting region geometry (d3),
// which here runs off the page's thread; the page sends plain `RegionRasterParams` with each request and paints the
// bitmap (`createMapRaster` of `./raster`).

export type {RegionRasterLayer, RegionRasterOutline, RegionRasterParams} from './protocol'

/** A decoded region file: its topology, its levels of detail, and a painter per layer, made on first use. */
export interface RegionRasterData extends DecodedRegions {
  painters: Map<number, RegionPainter>
}
export interface RegionRasterOptions {
  /**
   * Options of the painter of each file and layer (`polar`, `seams`, `straightEdges`, `pixelTolerance`…). The detail
   * levels shipped in the file are used unless this gives `detail`.
   */
  painter?: (name: string, layer: number, topology: RegionTopology) => RegionPainterOptions | undefined
  /**
   * The style of a layer for a frame, over the one made from its plain data: where colours, labels or border classes
   * are functions, which cannot cross from the page. Return undefined to keep the plain style.
   */
  style?: (layer: RegionRasterLayer, base: RegionPaintStyle, frame: RasterDraw<RegionRasterData, RegionRasterParams>) => RegionPaintStyle | undefined
  /** Turns bytes into a topology when the files are not `encodeRegionTopology`'s. */
  decode?: (name: string, bytes: Uint8Array) => DecodedRegions | Promise<DecodedRegions>
  /** As `MapRasterService.projection` (register the maps the page asks for). */
  projection?: (spec: RasterProjection, viewport: Viewport) => GeoProjection | Promise<GeoProjection>
}

function painterOf(data: RegionRasterData, name: string, layer: number, options: RegionRasterOptions): RegionPainter {
  let painter = data.painters.get(layer)
  if (!painter) {
    const own = options.painter?.(name, layer, data.topology)
    data.painters.set(layer, painter = createRegionPainter(data.topology, {...(data.detail ? {detail: data.detail} : {}), ...own, layer}))
  }
  return painter
}
/** The style of a layer from its plain data. */
function plainStyle(layer: RegionRasterLayer, keepOut: MapKeepOut[], boxes: MapKeepOut[]): RegionPaintStyle {
  const fill = layer.fill, labels = layer.labels
  const style: RegionPaintStyle = {labelKeepOut: keepOut, labelBoxes: boxes}
  if (fill === null) style.fill = () => null
  else if (typeof fill === 'string') style.fill = () => fill
  else if (fill) style.fill = (region: RegionInfo) => fill[region.id]
  if (labels === true) style.label = (region: RegionInfo) => region.name?.en ?? null
  else if (labels) style.label = (region: RegionInfo) => labels[region.id] ?? null
  for (const key of ['depth', 'fillOpacity', 'stroke', 'strokeWidth', 'selected', 'hovered', 'selectedStroke', 'labelMinSize', 'font', 'labelColor'] as const) {
    if (layer[key] !== undefined) (style as Record<string, unknown>)[key] = layer[key]
  }
  return style
}

/**
 * Serves `createMapRaster` of `./raster` with region maps: every loaded file is a region topology (decoded here, with
 * its levels of detail), every request's `params` a `RegionRasterParams`. A frame fills the background, draws each
 * layer with its file's region painter (made once per file and layer), and returns the boxes of the labels it placed;
 * `pick` answers with the id of the region under the pixel in the topmost pickable layer, by the painter's own pick
 * (no paths are kept for it). The painter is `createRegionPainter`'s, so its levels of detail (the file's, or the
 * `painter` option's `detail`), `selected` and `hovered` strokes and, since 0.25.0, `outlines` of several regions
 * are drawn in the Worker as on the page.
 *
 * ```ts
 * // regions.worker.ts
 * import {serveRegionRaster} from '@dajiaohuang/orbcraft/raster/regions'
 * import {isSeamStep} from '@dajiaohuang/orbcraft/content/antimeridian'
 * serveRegionRaster({painter: () => ({polar: 'd3', seams: isSeamStep}), style: (layer, base) => ({...base, fill: r => hue(r)})})
 * // page
 * const raster = createMapRaster<RegionRasterParams>(new Worker(new URL('./regions.worker.ts', import.meta.url), {type: 'module'}))
 * await raster.load('realms', '/realms.bin')
 * raster.render({projection, viewport, params: {layers: [{data: 'realms', selected}]}})
 * ```
 */
export function serveRegionRaster(options: RegionRasterOptions = {}, scope?: RasterScope): void {
  serveMapRaster<RegionRasterData, RegionRasterParams>({
    async decode(name, bytes) {
      const decoded = options.decode ? await options.decode(name, bytes) : decodeRegionTopology(bytes)
      return {...decoded, painters: new Map()}
    },
    draw(ctx, frame) {
      const params = frame.params ?? {layers: []}, boxes: MapKeepOut[] = []
      const keepOut: MapKeepOut[] = [...(params.labelKeepOut ?? [])]
      if (params.background) {ctx.fillStyle = params.background; ctx.fillRect(0, 0, frame.viewport.width, frame.viewport.height)}
      for (const layer of params.layers) {
        const data = frame.data.get(layer.data)
        if (!data) continue
        const base = plainStyle(layer, keepOut, boxes)
        const style = options.style?.(layer, base, frame) ?? base
        const painter = painterOf(data, layer.data, layer.layer ?? 0, options)
        painter.draw(ctx as unknown as CanvasRenderingContext2D, frame.projection, style)
        for (const {ids, ...outline} of layer.outlines ?? []) painter.outline(ctx as unknown as CanvasRenderingContext2D, frame.projection, ids, outline)
        // Labels of the layers above keep clear of those placed here.
        for (const box of boxes) if (!keepOut.includes(box)) keepOut.push(box)
      }
      return {labels: boxes}
    },
    pick(pixel, frame) {
      const layers = frame.params?.layers ?? []
      for (let k = layers.length - 1; k >= 0; k--) {
        const layer = layers[k], data = frame.data.get(layer.data)
        if (!data || layer.pickable === false) continue
        const region = painterOf(data, layer.data, layer.layer ?? 0, options).pick(frame.projection, pixel, layer.depth === undefined ? {} : {depth: layer.depth})
        if (region) return region.id
      }
      return null
    },
    ...(options.projection ? {projection: options.projection} : {}),
  }, scope)
}
