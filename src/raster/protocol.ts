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
