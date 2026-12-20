import type {Camera, Pixel} from '../core/types'
import type {FromWorker, RasterRequest, ToWorker} from './protocol'
import {WorkerRpc} from '../render/workerRpc'

// The page's side of drawing a map in a Worker (0.16.0, #90). The Worker (`serveMapRaster` of `./raster/worker`)
// decodes the map's data, projects and draws it on an OffscreenCanvas and hands the page an ImageBitmap without a
// copy; the page only puts the bitmap on its canvas. Decoding a topology or a records file, building region painters
// and projecting every path, which on a phone are the long tasks of a map page, leave the main thread. Path2D objects
// cannot cross to the page, so picking is asked of the Worker, which keeps the paths of the last frame.
//
// This entry has no d3 and no projection in it: only the messages and the library's WorkerRpc (0.23.0, audit group 18),
// which keeps the wire format of 0.16.0: `{t, id, ...}` each way.

export type {RasterProjection, RasterRequest, RegionRasterLayer, RegionRasterOutline, RegionRasterParams} from './protocol'
export {afterFirstPaint, runAfterFirstPaint, preloadKernels, type AfterPaintOptions, type KernelPreloader, type PreloadKernelsOptions} from '../render/afterPaint'

/** A frame drawn by the Worker. */
export interface RasterFrame<P = unknown> {
  /** Its number, counted from 1: what `pick` asks about. */
  frame: number
  /** viewport × pixelRatio device pixels. Owned by the page: `close()` it when no longer shown (`MapRaster` does for frames it replaces). */
  bitmap: ImageBitmap
  request: RasterRequest<P>
  /** Milliseconds the Worker spent drawing it, and decoding data for it (data that arrived since the frame before). */
  ms: number
  decodeMs: number
  /** The boxes of the labels the Worker drew, when its `draw` returned them (0.18.0): `keepOut` for labels placed here. */
  labels?: readonly (readonly [left: number, top: number, right: number, bottom: number])[]
}

export interface MapRaster<P = unknown> {
  /**
   * Resolves true when the Worker can draw (OffscreenCanvas with a 2D context, in every current browser); false
   * otherwise, and the page then draws on its own thread. Asked once.
   */
  readonly supported: Promise<boolean>
  /**
   * Gives the Worker a data file under a name: bytes (an ArrayBuffer, or a view of one: moved, not copied, so the page's
   * copy is emptied unless `copy` is set) or a URL, which the Worker fetches itself. The Worker's `decode` turns it
   * into what `draw` reads. Resolves once it is decoded.
   */
  load(name: string, data: ArrayBuffer | ArrayBufferView | string | URL, options?: {copy?: boolean}): Promise<void>
  /** Forgets a data file in the Worker. */
  drop(name: string): Promise<void>
  /**
   * Asks for a frame. One frame is drawn at a time; a request made while one is drawn waits, and a later request
   * replaces it: the replaced request resolves to null. Resolves to the frame, which is also `latest()`.
   */
  render(request: RasterRequest<P>): Promise<RasterFrame<P> | null>
  /** The last frame drawn, or null. */
  latest(): RasterFrame<P> | null
  /**
   * Draws the last frame on a context in CSS pixels of the viewport (as `prepareMapCanvas` sets one up); returns
   * false when there is none. Under a plane frame, given the camera the page shows now, the frame is moved and scaled
   * to it exactly (a plane maps lengths alike everywhere), so panning and zooming show the last frame in place until
   * the next one comes. A frame of a map of a sphere is drawn as it is.
   */
  paint(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, camera?: Camera): boolean
  /**
   * The id of what is drawn topmost under a pixel (CSS pixels from the canvas's top left) of the last frame, as the
   * Worker's `draw` returned its hits; null for none. Lines (`RasterHit.line`) are found within `tolerance` CSS pixels
   * of their stroke (default 0), as `pathPicker` of `./overlays/pick` finds them on the page.
   */
  pick(pixel: Pixel, options?: {tolerance?: number}): Promise<string | null>
  /** Closes the last frame's bitmap and stops answering; the Worker is the page's to terminate. */
  dispose(): void
}

/** A Worker as `createMapRaster` uses it (a dedicated Worker, or a port). */
export interface RasterPort {
  postMessage(message: unknown, transfer: Transferable[]): void
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void
  removeEventListener(type: 'message', listener: (event: MessageEvent) => void): void
}

/**
 * The page's side of a map drawn in a Worker that runs `serveMapRaster`.
 *
 * ```ts
 * const raster = createMapRaster(new Worker(new URL('./map.worker.ts', import.meta.url), {type: 'module'}))
 * if (await raster.supported) {
 *   await raster.load('world', worldUrl)
 *   const frame = await raster.render({projection: {kind: 'map', id: 'orthographic', camera}, viewport, pixelRatio: devicePixelRatio})
 *   if (frame) raster.paint(ctx)
 * }
 * ```
 */
export function createMapRaster<P = unknown>(worker: RasterPort): MapRaster<P> {
  let disposed = false, last: RasterFrame<P> | null = null
  let drawing = false, queued: {request: RasterRequest<P>; resolve(frame: RasterFrame<P> | null): void; reject(error: Error): void} | null = null
  type Ask = ToWorker extends infer T ? T extends unknown ? Omit<T, 'id'> : never : never
  // The port is the page's: listened to beside its own handlers, never terminated here.
  const rpc = new WorkerRpc<Ask, unknown>({
    create: () => worker, listen: 'listener', terminate: false,
    encode: (id, message) => ({...message, id}),
    decode: data => {
      const message = data as FromWorker
      if (!message || typeof message !== 'object' || typeof message.id !== 'number') return undefined
      if (message.t === 'frame') return {id: message.id, data: message}
      return message.error !== undefined ? {id: message.id, error: message.error} : {id: message.id, data: message.value}
    },
  })
  function ask<T>(message: Ask, transfer: Transferable[] = []): Promise<T> {
    if (disposed) return Promise.reject(new Error('The map raster was disposed'))
    return rpc.call(message, {transfer}) as Promise<T>
  }
  function draw(request: RasterRequest<P>): Promise<RasterFrame<P> | null> {
    drawing = true
    return ask<Extract<FromWorker, {t: 'frame'}>>({t: 'render', request}).then(message => {
      if (disposed) {message.bitmap.close(); return null}
      last?.bitmap.close()
      last = {frame: message.id, bitmap: message.bitmap, request, ms: message.ms, decodeMs: message.decodeMs, labels: message.labels}
      return last
    }).finally(() => {
      drawing = false
      const waiting = queued
      queued = null
      if (waiting) draw(waiting.request).then(waiting.resolve, waiting.reject)
    })
  }
  const supported = ask<boolean>({t: 'hello'}).catch(() => false)
  return {
    supported,
    load(name, data, options = {}) {
      if (typeof data === 'string' || data instanceof URL) return ask({t: 'load', name, url: String(data)})
      let bytes: ArrayBuffer
      if (data instanceof ArrayBuffer) bytes = options.copy ? data.slice(0) : data
      else {
        const view = new Uint8Array(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength)
        // A view of part of a buffer, or one asked to be copied, crosses as a copy of its bytes.
        bytes = !options.copy && data.byteOffset === 0 && data.byteLength === data.buffer.byteLength ? data.buffer as ArrayBuffer : view.slice().buffer
      }
      return ask({t: 'load', name, bytes}, [bytes])
    },
    drop: name => ask({t: 'drop', name}),
    render(request) {
      if (!drawing) return draw(request)
      queued?.resolve(null)
      return new Promise((resolve, reject) => {queued = {request, resolve, reject}})
    },
    latest: () => last,
    paint(ctx, camera) {
      if (!last) return false
      const {request, bitmap} = last, {width, height} = request.viewport, projection = request.projection
      if (camera && projection.kind === 'plane') {
        // The frame's camera point moves by the change of the camera at the new scale; the frame scales by 2^Δzoom about the middle.
        const scale = 2 ** (camera.zoom - projection.camera.zoom), extent = projection.frame.extent
        const k = 256 * 2 ** camera.zoom / (projection.frame.unitWidth ?? extent[2] - extent[0])
        const x = width / 2 + (projection.camera.longitude - camera.longitude) * k - scale * width / 2
        const y = height / 2 - (projection.camera.latitude - camera.latitude) * k - scale * height / 2
        ctx.drawImage(bitmap, x, y, width * scale, height * scale)
      } else ctx.drawImage(bitmap, 0, 0, width, height)
      return true
    },
    pick: (pixel, options) => last ? ask<string | null>({t: 'pick', frame: last.frame, pixel: [pixel[0], pixel[1]], tolerance: options?.tolerance}) : Promise.resolve(null),
    dispose() {
      if (disposed) return
      disposed = true
      last?.bitmap.close()
      last = null
      queued?.resolve(null)
      queued = null
      rpc.fail(new Error('The map raster was disposed'))
    },
  }
}
