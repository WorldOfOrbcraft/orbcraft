import type {GeoProjection} from 'd3-geo'
import {createProjection} from '../core/projection'
import type {Viewport} from '../core/types'
import {createPlaneProjection} from '../view/planeCamera'
import {hitPath} from '../overlays/pickPath'
import type {FromWorker, RasterProjection, RasterRequest, ToWorker} from './protocol'
import {serveWorkerRpc} from '../render/workerRpc'

// The Worker's side of `./raster` (0.16.0, #90): decodes the page's data files with the page's own `decode`, draws
// frames with the page's own `draw` on an OffscreenCanvas, and sends each frame to the page as an ImageBitmap,
// transferred. What `draw` returns as hits ({id, path}) answers `pick`.

export type {RasterProjection, RasterRequest} from './protocol'

/** What the Worker's `draw` is given. */
export interface RasterDraw<D, P> {
  /** The projection of the request, made in the Worker; it draws in CSS pixels (the context is scaled by pixelRatio). */
  projection: GeoProjection
  viewport: Viewport
  pixelRatio: number
  params: P
  /** The decoded data files, by name. */
  data: ReadonlyMap<string, D>
  request: RasterRequest<P>
}
/**
 * A thing drawn that `pick` may find: its id and its path in CSS pixels, as `drawRegions` returns paths. Since 0.17.0 a
 * line (`line: true`, drawn `width` CSS pixels wide) is found within the pick's tolerance of its stroke, as
 * `pathPicker` of `./overlays/pick` finds it on the page; other paths by their fill (even-odd).
 */
export interface RasterHit {id: string; path: Path2D; line?: boolean; width?: number}
/**
 * What `draw` may return in place of its hits (0.18.0): the hits, and the boxes of the labels it drew (`[left, top,
 * right, bottom]` in CSS pixels: `labelBoxes` of the region painter, `placedLabelBoxes` of `./labels`), which reach the
 * page with the frame (`RasterFrame.labels`) so that labels placed there keep clear of them.
 */
export interface RasterDrawn {hits?: readonly RasterHit[]; labels?: readonly (readonly number[])[]}

export interface MapRasterService<D, P> {
  /** Turns a data file into what `draw` reads (`decodeRecords`, `decodeRegionTopology` and painters made of it, ...). */
  decode(name: string, bytes: Uint8Array): D | Promise<D>
  /**
   * Draws a frame on the context, which is cleared and scaled by the pixel ratio. Returns what `pick` may find, topmost
   * last (the paths `drawRegions` returns, as {id: region.id, path}), or nothing.
   */
  draw(ctx: OffscreenCanvasRenderingContext2D, frame: RasterDraw<D, P>): readonly RasterHit[] | RasterDrawn | void
  /**
   * Makes the projection of a request, when the default does not: `createProjection` for {kind: 'map'} (the map must
   * be registered in the Worker: import `/projections/<id>` and call `register()` here, or do it in this function,
   * which may be async) and `createPlaneProjection` for {kind: 'plane'}.
   */
  projection?(spec: RasterProjection, viewport: Viewport): GeoProjection | Promise<GeoProjection>
  /**
   * Answers `pick` for the last frame itself (0.19.0), from its projection and data (a region painter's `pick`, an
   * index of points): the id, or null for nothing. Return undefined to fall back on the hits `draw` returned.
   */
  pick?(pixel: [number, number], frame: RasterDraw<D, P>, tolerance: number): string | null | undefined
}
/** The Worker's global scope, or a port. */
export interface RasterScope {
  postMessage(message: unknown, transfer: Transferable[]): void
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void
}

const makeProjection = (spec: RasterProjection, viewport: Viewport): GeoProjection =>
  spec.kind === 'plane' ? createPlaneProjection(spec.frame, spec.camera, viewport) : createProjection(spec.id, spec.camera, viewport)

/**
 * Serves `createMapRaster` of `./raster` from this Worker. Messages are answered in order; `decode` and `draw` run
 * here, off the page's thread.
 *
 * ```ts
 * // map.worker.ts
 * import {serveMapRaster} from '@dajiaohuang/orbcraft/raster/worker'
 * import {decodeRecords} from '@dajiaohuang/orbcraft/content'
 * import {geoPath} from 'd3-geo'
 * serveMapRaster({
 *   decode: (name, bytes) => decodeRecords(bytes),
 *   draw(ctx, {projection, data}) {
 *     const path = geoPath(projection, ctx)
 *     ctx.beginPath(); for (const record of data.get('world') ?? []) path(record.geometry); ctx.fill()
 *   },
 * })
 * ```
 */
export function serveMapRaster<D, P = unknown>(service: MapRasterService<D, P>, scope: RasterScope = globalThis as unknown as RasterScope): void {
  const data = new Map<string, D>()
  let canvas: OffscreenCanvas | null = null, ctx: OffscreenCanvasRenderingContext2D | null = null
  let hits: readonly RasterHit[] = [], hitFrame = 0, decodeMs = 0, lastDraw: RasterDraw<D, P> | null = null
  type Reply = {value?: unknown} | Extract<FromWorker, {t: 'frame'}>
  const reply = (message: FromWorker): Reply => message.t === 'frame' ? message : {value: message.value}
  // One message at a time, in order: a load finishes decoding before the render after it draws (serveWorkerRpc
  // `serial`, 0.23.0); the wire format is 0.16.0's.
  serveWorkerRpc<ToWorker, Reply>(handle, {
    scope,
    listen: 'listener', serial: true,
    decode: data => {
      const message = data as ToWorker
      return message && typeof message === 'object' && typeof message.id === 'number' ? {id: message.id, request: message} : undefined
    },
    transfer: result => 'bitmap' in (result as object) ? [(result as {bitmap: ImageBitmap}).bitmap] : [],
    encodeReply: answer => answer.error !== undefined ? {t: 'done', id: answer.id, error: answer.error}
      : 'bitmap' in (answer.data as object) ? answer.data : {t: 'done', id: answer.id, value: (answer.data as {value?: unknown}).value},
    errorMessage: error => String((error as Error)?.stack ?? error),
  })
  async function handle(message: ToWorker): Promise<Reply> {
    switch (message.t) {
      case 'hello': {
        let ok = false
        try {ok = typeof OffscreenCanvas === 'function' && !!new OffscreenCanvas(1, 1).getContext('2d')} catch {}
        return reply({t: 'done', id: message.id, value: ok})
      }
      case 'load': {
        let bytes = message.bytes
        if (!bytes) {
          const response = await fetch(message.url!)
          if (!response.ok) throw new Error(`${message.url}: HTTP ${response.status}`)
          bytes = await response.arrayBuffer()
        }
        const start = performance.now()
        data.set(message.name, await service.decode(message.name, new Uint8Array(bytes)))
        decodeMs += performance.now() - start
        return reply({t: 'done', id: message.id})
      }
      case 'drop':
        data.delete(message.name)
        return reply({t: 'done', id: message.id})
      case 'render': {
        const request = message.request, ratio = request.pixelRatio ?? 1, {width, height} = request.viewport
        const w = Math.max(1, Math.round(width * ratio)), h = Math.max(1, Math.round(height * ratio))
        const projection = await (service.projection ?? makeProjection)(request.projection, request.viewport)
        const start = performance.now()
        if (!canvas) {canvas = new OffscreenCanvas(w, h); ctx = canvas.getContext('2d')}
        if (!ctx) throw new Error('No 2D context on an OffscreenCanvas in this Worker')
        if (canvas.width !== w || canvas.height !== h) {canvas.width = w; canvas.height = h}
        ctx.setTransform(1, 0, 0, 1, 0, 0)
        ctx.clearRect(0, 0, w, h)
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
        ctx.save()
        const frame: RasterDraw<D, P> = {projection, viewport: request.viewport, pixelRatio: ratio, params: request.params as P, data, request: request as RasterRequest<P>}
        const found = service.draw(ctx, frame)
        lastDraw = frame
        ctx.restore()
        const drawn = found && !Array.isArray(found) ? found as RasterDrawn : null
        hits = (drawn ? drawn.hits : found as readonly RasterHit[] | void) ?? []; hitFrame = message.id
        const bitmap = canvas.transferToImageBitmap(), spent = decodeMs
        decodeMs = 0
        return reply({t: 'frame', id: message.id, bitmap, ms: performance.now() - start, decodeMs: spent, labels: drawn?.labels?.map(box => [box[0], box[1], box[2], box[3]])})
      }
      case 'pick': {
        let id: string | null = null
        const own = service.pick && lastDraw && message.frame === hitFrame ? service.pick(message.pixel, lastDraw, message.tolerance ?? 0) : undefined
        if (own !== undefined) id = own
        else if (ctx && message.frame === hitFrame) {
          // CSS pixels against paths in CSS pixels, the transform reset: as `hitPath` does on the page.
          const i = hitPath(ctx, hits, message.pixel[0], message.pixel[1], message.tolerance ?? 0)
          if (i >= 0) id = hits[i].id
        }
        return reply({t: 'done', id: message.id, value: id})
      }
    }
  }
}
