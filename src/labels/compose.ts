// One label set for a map frame (0.25.0): region names handed over by the region painters, place names beside their
// markers, line names and graticule labels gathered into one list and laid out once (`layoutLabels`, or a
// `createLabelLayoutCache` during a gesture). Every site wrote this gathering itself (nirn, westeros, teyvat, arda,
// azeroth, serina...); the generators, the fallbacks and the layout are the ones of this module, unchanged.
import type {MultiPolygon, Polygon} from '../core/geojson'
import type {GraticuleLine} from '../guides/graticule'
import type {LabelLayoutCache} from './cache'
import {lineLabelCandidates, nudgeOffsets, pointLabelCandidates, type LabelOffset, type LabelProjection, type LineLabelOptions, type PointLabelOptions} from './candidates'
import {labelVariant, shrinkOrShift, withFallbacks, type LabelVariant} from './fallback'
import {graticuleLabelRequests, type GraticuleLabelData, type GraticuleRequestOptions} from './graticule'
import {layoutLabels, type LabelCandidates, type LabelLayoutOptions, type LabelRequest, type PlacedLabel} from './layout'
import {labelMarkers} from './markers'
import {regionLabelAnchors, regionLabelCandidates, type RegionCandidateOptions, type RegionLabelAnchor} from './regions'

/** What every label of a `createMapLabels` set carries: its category, text and font, and what it is of. */
export interface MapLabelData<S = unknown> {
  /** `region`, `point`, `line`, `graticule` or the page's own: the request's `kind` too. */
  kind: string
  text: string
  /** The font the label was measured in, when the page gave it. */
  font?: string
  /** Who it is from frame to frame (`mapLabelKey`): a region's or place's id. Default the text. */
  id?: string
  /** The region (`RegionInfo` of the painter), the graticule label's data, or the page's own feature. */
  source?: S
  /** Text along a curve (0.26.0, `addCurvedLineLabels`): the glyphs and where each candidate puts them. Drawn by `drawCurvedLabel` or `svgCurvedLabel`. */
  curve?: MapLabelCurve
}

/** What a curved label of a map set carries to be drawn: its glyphs, and each candidate's glyphs placed (`CurvedLabelCandidates.glyphs`). */
export interface MapLabelCurve {
  glyphs: readonly string[]
  /** Each glyph's centre and turn (radians, clockwise on the canvas) for candidate `c`: `[x0, y0, angle0, ...]`. */
  placed(candidate: number): ArrayLike<number>
}

/** The part of a region painter (`createRegionPainter` of `./overlays`) that the hand-over uses: its anchors. */
export interface LabelAnchorSource {
  labelAnchors<T>(id: string, generate: (geometry: Polygon | MultiPolygon) => T[]): readonly T[]
}

/** A region label as a region painter hands it to `labelLayout` (`RegionLabelRequest` of `./overlays`). */
export interface HandedRegionLabel {
  kind: 'region'
  priority: number
  width: number
  height: number
  candidates: ArrayLike<number>
  data: {region: {id: string}; text: string}
}

/** Options of `MapLabels.regions`. */
export interface MapRegionLabelOptions extends Omit<RegionCandidateOptions, 'offsets'> {
  /** The painter's font (its `font` style): carried in each label's data for drawing. */
  font?: string
  /**
   * Shifted copies of each candidate (default `nudgeOffsets(width, height)`): a function of the label's size, a list,
   * or false for none.
   */
  offsets?: false | readonly LabelOffset[] | ((width: number, height: number) => readonly LabelOffset[])
  /** Fallbacks before a name is given up (default `shrinkOrShift(height)`): a function of the label's height, or false. */
  fallbacks?: false | ((height: number) => readonly LabelVariant[])
  /** Category of the requests (default `region`), e.g. `province` under an `order` of one's own. */
  kind?: string
  /**
   * Put before every region's id in the label's `id` (0.26.0), so that two painters whose regions share ids (a biome
   * painter and a province painter, snaiad) keep their labels apart across frames (`mapLabelKey`, the layout cache).
   * Default none.
   */
  idPrefix?: string
  /** Multiplies the painter's priority (the room the region gives, in pixels; default 1). */
  priority?: number
}

/** Options of `MapLabels.point`. */
export interface MapPointLabelOptions extends PointLabelOptions {
  /**
   * Another generator for the label's candidates (0.26.0), in place of `pointLabelCandidates` and its `positions`,
   * `offset` and `cost`: `mapLabelCandidates` for the four places of `placeMapLabels`, or one's own.
   */
  candidates?: (x: number, y: number, width: number, height: number) => LabelCandidates
  priority?: number
  /** Category (default `point`). */
  kind?: string
  /** Radius of the point's marker in pixels: the marker is added to the set's markers (`MapLabels.marker`). */
  marker?: number
  font?: string
  id?: string
  /** Least gap to other labels (`LabelRequest.gap`). */
  gap?: LabelRequest['gap']
}

/** Options of `MapLabels.layout`: those of `layoutLabels`, a cache for gestures, and what markers cost. */
export interface MapLabelLayoutOptions<S = unknown> extends LabelLayoutOptions<MapLabelData<S>> {
  /** Lay out through this cache (`createLabelLayoutCache({key: mapLabelKey})`) instead of `layoutLabels`. */
  cache?: LabelLayoutCache<MapLabelData<S>>
  /** With `cache`: true during a gesture. */
  interacting?: boolean
  /** Cost per marker of the set a label covers (default `Infinity`: never). Ignored when `markers` is given. */
  markerCost?: number
}

/** A label set of one frame; see `createMapLabels`. */
export interface MapLabels<S = unknown> {
  /** The requests so far, in the order added (region names come in when their painter draws). */
  readonly requests: LabelRequest<MapLabelData<S>>[]
  /** Markers so far, `[x, y, radius, ...]` in pixels. */
  readonly markers: number[]
  /** Adds a request of one's own. */
  add(request: LabelRequest<MapLabelData<S>>): void
  /** Adds a marker that labels keep off (`LabelMarkers`). */
  marker(x: number, y: number, radius: number): void
  /** A place name of `width` × `height` pixels beside the point at `x`, `y` (`pointLabelCandidates`). */
  point(x: number, y: number, width: number, height: number, text: string, options?: MapPointLabelOptions & {source?: S}): void
  /** A name along a line on the canvas, `[x0, y0, x1, y1, ...]` in pixels (`lineLabelCandidates`). Default kind `line`. */
  line(line: ArrayLike<number>, width: number, height: number, text: string, options?: LineLabelOptions & {kind?: string; priority?: number; font?: string; id?: string; source?: S}): void
  /** The graticule's labels (`graticuleLabelRequests`), each with its `GraticuleLabelData` as `source`. */
  graticule(lines: readonly GraticuleLine[], project: LabelProjection, options: GraticuleRequestOptions & {font?: string}): void
  /**
   * The style of a region painter's `draw` that hands its names to this set instead of drawing them:
   * `painter.draw(ctx, projection, {...style, ...labels.regions(painter, {font, minSize: 46})})`. Candidates come
   * from the painter's anchors (`regionLabelAnchors`) through `regionLabelCandidates` with `nudgeOffsets`, and each
   * name may move aside or shrink (`shrinkOrShift`) before it gives way. The page draws the names it gets back
   * (`drawMapLabel` keeps a fallback's scale).
   */
  regions(painter: LabelAnchorSource, options?: MapRegionLabelOptions): {
    labelCandidates(region: {id: string}, size: {width: number; height: number}, project: (point: readonly [number, number]) => [number, number] | null): Float64Array
    labelLayout(requests: HandedRegionLabel[]): never[]
  }
  /** Lays out every request in one collision set, with the set's markers; see `MapLabelLayoutOptions`. */
  layout(options?: MapLabelLayoutOptions<S>): PlacedLabel<MapLabelData<S>>[]
  /** Empties the set for the next frame. */
  clear(): void
}

/** A label's identity across frames for `createLabelLayoutCache`: its kind and id (or text). */
export function mapLabelKey(request: LabelRequest<MapLabelData>): string {
  const data = request.data
  return data ? `${data.kind}\u0000${data.id ?? data.text}` : `${request.kind ?? ''}\u0000`
}

/**
 * A label set for one frame of a map: region names from the painters, place, line and graticule labels and the
 * markers, laid out once.
 *
 * ```ts
 * const labels = createMapLabels()
 * painter.draw(ctx, projection, {...style, label: r => name(r), ...labels.regions(painter, {font, minSize: 46})})
 * for (const place of places) labels.point(x, y, ctx.measureText(text).width + 2, 14, text, {marker: 3, id: place.id})
 * labels.graticule(lines, projection, {measure, extent: [[0, 0], [width, height]]})
 * for (const label of labels.layout({width, height, order: zoomedIn ? POINTS_FIRST : REGIONS_FIRST})) drawMapLabel(ctx, label)
 * ```
 *
 * Nothing is drawn by the set and no input is changed; the requests are plain `LabelRequest`s, so a page may add its
 * own, re-rank them (`cost`, `compare`) or lay them out with its own solver.
 */
export function createMapLabels<S = unknown>(): MapLabels<S> {
  const requests: LabelRequest<MapLabelData<S>>[] = [], markers: number[] = []
  return {
    requests, markers,
    add(request) {requests.push(request)},
    marker(x, y, radius) {markers.push(x, y, radius)},
    point(x, y, width, height, text, options = {}) {
      const {priority, kind = 'point', marker, font, id, gap, source, candidates: generate, ...rest} = options
      if (marker !== undefined) markers.push(x, y, marker)
      requests.push({kind, priority, width, height, gap, candidates: generate ? generate(x, y, width, height) : pointLabelCandidates(x, y, width, height, rest), data: {kind, text, font, id, source}})
    },
    line(line, width, height, text, options = {}) {
      const {kind = 'line', priority, font, id, source, ...rest} = options
      const candidates = lineLabelCandidates(line, width, height, rest)
      if (candidates.length) requests.push({kind, priority, width, height, candidates, data: {kind, text, font, id, source}})
    },
    graticule(lines, project, options) {
      const font = options.font
      for (const request of graticuleLabelRequests(lines, project, options)) {
        const kind = request.kind ?? 'graticule', label = request.data as GraticuleLabelData
        requests.push({...request, data: {kind, text: label.text, font, id: `${label.kind}${label.value}${label.side ?? ''}`, source: label as S}})
      }
    },
    regions(painter, options = {}) {
      const {font, offsets, fallbacks, kind = 'region', priority = 1, idPrefix = '', ...candidateOptions} = options
      return {
        labelCandidates(region, {width, height}, project) {
          const shift = offsets === false ? undefined : typeof offsets === 'function' ? offsets(width, height) : offsets ?? nudgeOffsets(width, height)
          return regionLabelCandidates(painter.labelAnchors<RegionLabelAnchor>(region.id, regionLabelAnchors), project, width, height, {...candidateOptions, offsets: shift})
        },
        labelLayout(handed) {
          for (const request of handed) {
            const own: LabelRequest<MapLabelData<S>> = {kind, priority: request.priority * priority, width: request.width, height: request.height,
              candidates: request.candidates, data: {kind, text: request.data.text, font, id: idPrefix + request.data.region.id, source: request.data.region as S}}
            requests.push(fallbacks === false ? own : withFallbacks(own, (fallbacks ?? shrinkOrShift)(request.height)))
          }
          return []
        },
      }
    },
    layout(options = {}) {
      const {cache, interacting, markerCost, ...rest} = options
      const call: LabelLayoutOptions<MapLabelData<S>> = rest.markers || !markers.length ? rest : {...rest, markers: labelMarkers(markers, {cost: markerCost})}
      return cache ? cache.layout(requests, {...call, interacting}) : layoutLabels(requests, call)
    },
    clear() {requests.length = 0; markers.length = 0},
  }
}

/** How `drawMapLabel` draws a label's text. */
export interface MapLabelStyle {
  /** Default the label's own font (`MapLabelData.font`), else the context's. */
  font?: string
  fill?: string
  /** A halo round the text (`strokeText` under the fill), and its width in pixels (default 3). */
  halo?: string
  haloWidth?: number
  /** `center` (default) or `left`: the text from the left edge of its box plus `inset` (default 1), as place names. */
  align?: 'center' | 'left'
  inset?: number
}

/**
 * Draws a placed label's text where the layout put it, at the scale of the fallback it took (`labelVariant`), in the
 * context's current fill unless `style` says otherwise. For upright labels; text along a curve is `drawGlyphs`.
 */
export function drawMapLabel(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, label: PlacedLabel<MapLabelData | {text: string; font?: string}>,
  style: MapLabelStyle = {}): void {
  const data = label.request.data
  if (!data) return
  const {scale} = labelVariant(label as PlacedLabel)
  ctx.save()
  const font = style.font ?? data.font
  if (font) ctx.font = font
  if (style.fill) ctx.fillStyle = style.fill
  ctx.textBaseline = 'middle'
  const left = style.align === 'left'
  ctx.textAlign = left ? 'left' : 'center'
  ctx.translate(left ? label.box[0] + (style.inset ?? 1) * scale : label.x, label.y)
  if (scale !== 1) ctx.scale(scale, scale)
  if (style.halo) {ctx.lineWidth = style.haloWidth ?? 3; ctx.lineJoin = 'round'; ctx.strokeStyle = style.halo; ctx.strokeText(data.text, 0, 0)}
  ctx.fillText(data.text, 0, 0)
  ctx.restore()
}
