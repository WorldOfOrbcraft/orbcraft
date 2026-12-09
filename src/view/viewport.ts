import type {Viewport} from '../core/types'

export interface ViewportFrame {
  viewport: Viewport
  pixelRatio: number
}
export interface ViewportOptions {
  render(frame: ViewportFrame): void
  pixelRatio?(): number
  onResize?(frame: ViewportFrame): void
}

/**
 * Demand-driven viewport shared by HTML, SVG, Canvas and GPU renderers.
 *
 * The size of the host is read when it is first needed and again after the host has been
 * resized, not for every frame: reading it makes the browser lay the page out there and then,
 * which a frame that follows a change to the page pays for in full. `frame()` gives the frame
 * from the size as it was last read, and the frames drawn after `invalidate()` use it;
 * `measure()` and `flush()` read the size anew, for a host whose box has changed in a way a
 * ResizeObserver does not tell of (a CSS transform) or within the same task.
 */
export function mountViewport(host: Element, options: ViewportOptions) {
  let pending: number | null = null
  let disposed = false
  let previous: ViewportFrame | undefined
  // The size of the host as it was last read; null when it has to be read again.
  let size: {width: number; height: number} | null = null
  function frameOf(viewport: {width: number; height: number}): ViewportFrame {
    const ratio = window.devicePixelRatio || 1
    return {viewport: {width: viewport.width, height: viewport.height}, pixelRatio: Math.min(ratio, options.pixelRatio?.() ?? ratio)}
  }
  function measure(): ViewportFrame {
    const bounds = host.getBoundingClientRect()
    return frameOf(size = {width: Math.max(1, bounds.width), height: Math.max(1, bounds.height)})
  }
  function frame(): ViewportFrame {
    return size ? frameOf(size) : measure()
  }
  function draw(next: ViewportFrame) {
    if (!previous || previous.viewport.width !== next.viewport.width || previous.viewport.height !== next.viewport.height || previous.pixelRatio !== next.pixelRatio) {
      previous = next
      options.onResize?.(next)
    }
    options.render(next)
  }
  function flush() {
    if (disposed) return
    if (pending !== null) cancelAnimationFrame(pending)
    pending = null
    draw(measure())
  }
  function scheduled() {
    pending = null
    if (!disposed) draw(frame())
  }
  function invalidate() {
    if (!disposed && pending === null) pending = requestAnimationFrame(scheduled)
  }
  // The box that getBoundingClientRect measures is the border box.
  const observer = new ResizeObserver(() => {size = null; invalidate()})
  observer.observe(host, {box: 'border-box'})
  let resolution: MediaQueryList
  function observeRatio() {
    resolution?.removeEventListener('change', observeRatio)
    resolution = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
    resolution.addEventListener('change', observeRatio)
    invalidate()
  }
  observeRatio()
  return {measure, frame, invalidate, flush, dispose() {
    disposed = true
    if (pending !== null) cancelAnimationFrame(pending)
    observer.disconnect()
    resolution.removeEventListener('change', observeRatio)
  }}
}

export function resizeViewportCanvas(canvas: HTMLCanvasElement | OffscreenCanvas, frame: ViewportFrame) {
  const width = Math.max(1, Math.round(frame.viewport.width * frame.pixelRatio))
  const height = Math.max(1, Math.round(frame.viewport.height * frame.pixelRatio))
  const changed = canvas.width !== width || canvas.height !== height
  if (canvas.width !== width) canvas.width = width
  if (canvas.height !== height) canvas.height = height
  return changed
}
export function createViewportContext(canvas: HTMLCanvasElement, kind: '2d', attributes?: CanvasRenderingContext2DSettings): CanvasRenderingContext2D | null
export function createViewportContext(canvas: HTMLCanvasElement, kind: 'webgl', attributes?: WebGLContextAttributes): WebGLRenderingContext | null
export function createViewportContext(canvas: HTMLCanvasElement, kind: 'webgl2', attributes?: WebGLContextAttributes): WebGL2RenderingContext | null
export function createViewportContext(canvas: HTMLCanvasElement, kind: string, attributes?: object) {
  return canvas.getContext(kind, attributes)
}
export function observeContextLoss(canvas: HTMLCanvasElement, handlers: {lost(): void; restored(): void}) {
  const lost = (event: Event) => { event.preventDefault(); handlers.lost() }
  canvas.addEventListener('webglcontextlost', lost)
  canvas.addEventListener('webglcontextrestored', handlers.restored)
  return () => {
    canvas.removeEventListener('webglcontextlost', lost)
    canvas.removeEventListener('webglcontextrestored', handlers.restored)
  }
}
