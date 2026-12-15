import type {Camera, ProjectionId, Viewport} from '../core/types'
import type {PlaneCameraFrame} from '../view/planeCamera'

// What the page and the Worker of `./raster` say to each other (0.16.0, #90). Everything here is plain data that a
// structured clone carries: the projection is described, not sent, and the Worker makes it.

/** The projection of a frame: a map of a sphere under a camera (`createProjection`) or a plane frame (`createPlaneProjection`). */
export type RasterProjection =
  | {kind: 'map'; id: ProjectionId; camera: Camera}
  | {kind: 'plane'; frame: PlaneCameraFrame; camera: Camera}

/** What to draw: the projection, the size in CSS pixels, the device pixel ratio, and the page's own settings for its draw. */
export interface RasterRequest<P = unknown> {
  projection: RasterProjection
  viewport: Viewport
  /** Device pixels per CSS pixel; the bitmap is viewport × this. Default 1. */
  pixelRatio?: number
  /** Passed to the Worker's `draw` as it is (layers to show, the selection, colours): anything a structured clone carries. */
  params?: P
}

export type ToWorker =
  | {t: 'hello'; id: number}
  | {t: 'load'; id: number; name: string; bytes?: ArrayBuffer; url?: string}
  | {t: 'drop'; id: number; name: string}
  | {t: 'render'; id: number; request: RasterRequest}
  | {t: 'pick'; id: number; frame: number; pixel: [number, number]; tolerance?: number}

export type FromWorker =
  | {t: 'done'; id: number; value?: unknown; error?: string}
  | {t: 'frame'; id: number; bitmap: ImageBitmap; ms: number; decodeMs: number; labels?: [number, number, number, number][]}

/**
 * One layer of regions in a frame of `serveRegionRaster` (`./raster/regions`, 0.19.0, #154): plain data, so that the
 * page can send it with each request. Colours and texts that need functions come from the Worker's `style` hook.
 */
export interface RegionRasterLayer {
  /** Name of the loaded file (a region topology, `encodeRegionTopology`) to draw. */
  data: string
  /** Layer of the topology. Default 0. */
  layer?: number
  /** Draw only regions at this depth of the parent hierarchy. */
  depth?: number
  /** One fill colour, or a colour per region id (others take the default of their kind); null leaves regions unfilled. */
  fill?: string | Readonly<Record<string, string>> | null
  fillOpacity?: number
  stroke?: string
  strokeWidth?: number
  selected?: string | null
  hovered?: string | null
  selectedStroke?: string
  /** Label regions by their English name (or by this map of id → text); the Worker's `style` may label otherwise. */
  labels?: boolean | Readonly<Record<string, string>>
  labelMinSize?: number
  font?: string
  labelColor?: string
  /** False: `pick` skips this layer. Default true. */
  pickable?: boolean
  /**
   * Regions outlined (and optionally tinted) after the layer is drawn, at its level of detail (0.25.0, hyborian):
   * `RegionPainter.outline` in the Worker, for a selection of several regions or a highlighted group.
   */
  outlines?: readonly RegionRasterOutline[]
}
/** One outline of `RegionRasterLayer.outlines`: region ids and the stroke (as `RegionOutlineStyle` of `./overlays`). */
export interface RegionRasterOutline {
  ids: readonly string[]
  stroke?: string
  strokeWidth?: number
  fill?: string | null
  fillOpacity?: number
}
/** What a request of `serveRegionRaster` carries in `params`. */
export interface RegionRasterParams {
  /** Layers bottom first. */
  layers: readonly RegionRasterLayer[]
  /** Fill of the whole frame before the layers. Default none (transparent). */
  background?: string
  /** Rectangles in CSS pixels no label may meet (the page's controls). */
  labelKeepOut?: readonly (readonly [number, number, number, number])[]
}
