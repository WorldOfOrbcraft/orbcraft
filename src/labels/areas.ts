// Area names without a region painter (0.26.0): the names of regions that are drawn by `drawRegions` or
// `drawPlaneRegions` (which keep no label anchors), only outlined (`painter.outline`), or are a list of anchors or
// points the page already has, handed to a `createMapLabels` set as the painter's `regions` hand theirs over.
// Anchors, candidates, fallbacks and the request are those of `labels.regions`; only the source differs.
import type {Position} from '../core/geojson'
import {labelProjector, nudgeOffsets, offsetLabelCandidates, type LabelOffset, type LabelProjection, type LabelProjector} from './candidates'
import type {MapLabels} from './compose'
import {shrinkOrShift, withFallbacks, type LabelVariant} from './fallback'
import type {LabelRequest} from './layout'
import {regionAnchorRadius, regionLabelAnchors, regionLabelCandidates, type RegionAnchorOptions, type RegionCandidateOptions, type RegionLabelAnchor, type RegionLabelSource} from './regions'

/**
 * One area to name: a region of a layer (`Region` of /content has `id` and `geometry`), a GeoJSON feature with an id,
 * or anything the page keeps. Where the name goes comes from, in this order: `anchors` (worked out by the page or a
 * painter's `labelAnchors`), `geometry` (`regionLabelAnchors`, kept per geometry object), or `point` (one place, in the
 * frame's units).
 */
export interface AreaLabelItem<S = unknown> {
  id: string
  /** The text, when `AreaLabelOptions.text` is not given. */
  text?: string | null
  anchors?: readonly RegionLabelAnchor[]
  geometry?: RegionLabelSource | null
  /** A place for the name when the area has no geometry: longitude, latitude (or the plane's units). */
  point?: Position
  /** What the label carries back as `MapLabelData.source` (default the item). */
  source?: S
  /** Multiplies the area's priority (default 1). */
  priority?: number
}

/** The areas of a layer (`RegionLayer` of /content) or any list of them. */
export type AreaLabelSource<S> = Iterable<AreaLabelItem<S>> | {readonly regions: Iterable<AreaLabelItem<S>>}

export interface AreaLabelOptions<S = unknown> extends Omit<RegionCandidateOptions, 'offsets'> {
  /** The text of an area (default `item.text`); null or empty leaves the area unnamed. */
  text?: (item: AreaLabelItem<S>) => string | null | undefined
  /** Size of a name's box in pixels: `ctx.measureText(text).width + 4` and the line's height, or `estimateTextWidth` for SVG. */
  measure: (text: string, item: AreaLabelItem<S>) => readonly [width: number, height: number]
  /** The font the names are drawn in (carried in each label's data). */
  font?: string
  /**
   * Anchors of each area (default: the item's own `anchors`, else `regionLabelAnchors` of its geometry, kept per geometry
   * object). Returning `undefined` or `null` (0.28.0) means no anchors for this area: its `point` is used instead, and
   * the geometry is not consulted, so a page can decline per area without branching.
   */
  anchors?: (item: AreaLabelItem<S>) => readonly RegionLabelAnchor[] | null | undefined
  /** Options of `regionLabelAnchors` for the default anchors (a seed from the page's data, the number of parts). Kept per geometry and options object. */
  anchorOptions?: RegionAnchorOptions
  /** Shifted copies of each candidate (default `nudgeOffsets`), a list, a function of the size, or false. */
  offsets?: false | readonly LabelOffset[] | ((width: number, height: number) => readonly LabelOffset[])
  /** Fallbacks before a name is given up (default `shrinkOrShift(height)`), or false. */
  fallbacks?: false | ((height: number) => readonly LabelVariant[])
  /** Category of the requests (default `region`). */
  kind?: string
  /** Put before each area's id in the label's id: two layers whose ids overlap keep their labels apart (`mapLabelKey`). */
  idPrefix?: string
  /** Multiplies the priority, which is the room the area gives on the canvas (the widest circle in it, in pixels). Default 1. */
  priority?: number
}

const kept = new WeakMap<object, WeakMap<object, RegionLabelAnchor[]>>()
const DEFAULT_OPTIONS = {}
/**
 * The anchors of a region, a geometry or a feature (`regionLabelAnchors`), worked out once per object (and per
 * `options` object) and kept: they do not depend on the view. Read-only; nothing is changed.
 */
export function areaLabelAnchors(source: RegionLabelSource, options: RegionAnchorOptions = DEFAULT_OPTIONS): readonly RegionLabelAnchor[] {
  let byOptions = kept.get(options)
  if (!byOptions) kept.set(options, byOptions = new WeakMap())
  const key = source as object
  let anchors = byOptions.get(key)
  if (!anchors) byOptions.set(key, anchors = regionLabelAnchors(source, options))
  return anchors
}

/**
 * Hands the names of areas to a label set (0.26.0, warhammer, toril, lands-between): for a layer drawn with
 * `drawRegions` or `drawPlaneRegions`, a layer that is only outlined, or a list of anchors or points. `project` puts
 * the frame's positions on the canvas as the layer was drawn (a d3 projection, a plane frame's, or any function). Each
 * named area that has a candidate on the canvas becomes a `region` request with the room it gives as priority, shifted
 * copies of its candidates and the fallbacks of `labels.regions`; the label's `source` is the item (or its `source`).
 *
 * ```ts
 * drawPlaneRegions(ctx, projection, layer, {fill})          // shapes only
 * addAreaLabels(labels, layer, projection, {text: r => name(r.name), measure: t => [ctx.measureText(t).width + 4, 14], font})
 * ```
 *
 * Nothing is changed and nothing is drawn; `drawMapLabel` draws what `labels.layout` returns.
 */
export function addAreaLabels<S = unknown>(labels: MapLabels<S>, areas: AreaLabelSource<S>, project: LabelProjection | LabelProjector, options: AreaLabelOptions<S>): void {
  const to: LabelProjector = 'stream' in project && typeof project.stream === 'function' ? labelProjector(project as LabelProjection, {offCanvas: options.offCanvas}) : project as LabelProjector
  const {text: textOf, measure, font, anchors: anchorsOf, anchorOptions, offsets, fallbacks, kind = 'region', idPrefix = '', priority = 1, ...candidateOptions} = options
  const list = Symbol.iterator in areas ? areas as Iterable<AreaLabelItem<S>> : (areas as {regions: Iterable<AreaLabelItem<S>>}).regions
  for (const item of list) {
    const text = textOf ? textOf(item) : item.text
    if (!text) continue
    const [width, height] = measure(text, item)
    const shift = offsets === false ? undefined : typeof offsets === 'function' ? offsets(width, height) : offsets ?? nudgeOffsets(width, height)
    let candidates: ArrayLike<number>, room: number
    const anchors = anchorsOf ? anchorsOf(item) : item.anchors ?? (item.geometry ? areaLabelAnchors(item.geometry, anchorOptions) : null)
    if (anchors) {
      candidates = regionLabelCandidates(anchors, to, width, height, {...candidateOptions, offsets: shift})
      room = 0
      for (const anchor of anchors) room = Math.max(room, 2 * regionAnchorRadius(to, anchor))
    } else if (item.point) {
      const at = to(item.point as [number, number])
      if (!at) continue
      candidates = shift?.length ? offsetLabelCandidates([at[0], at[1], candidateOptions.cost ?? 0], shift) : [at[0], at[1], candidateOptions.cost ?? 0]
      room = width
    } else continue
    if (!candidates.length) continue
    const own: LabelRequest<{kind: string; text: string; font?: string; id: string; source?: S}> = {kind, priority: room * priority * (item.priority ?? 1), width, height, candidates,
      data: {kind, text, font, id: idPrefix + item.id, source: (item.source ?? item) as S}}
    labels.add(fallbacks === false ? own : withFallbacks(own, (fallbacks ?? shrinkOrShift)(height)))
  }
}
