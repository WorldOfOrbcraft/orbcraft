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

/** Demand-driven viewport shared by HTML, SVG, Canvas and GPU renderers. */
export function mountViewport(host: Element, options: ViewportOptions) {
  let pending: number | null = null
  let disposed = false
  let previous: ViewportFrame | undefined
  function measure(): ViewportFrame {
    const bounds = host.getBoundingClientRect()
    const ratio = window.devicePixelRatio || 1
    return {viewport: {width: Math.max(1, bounds.width), height: Math.max(1, bounds.height)},
      pixelRatio: Math.min(ratio, options.pixelRatio?.() ?? ratio)}
  }
  function flush() {
    if (disposed) return
    if (pending !== null) cancelAnimationFrame(pending)
    pending = null
    const frame = measure()
    if (!previous || previous.viewport.width !== frame.viewport.width || previous.viewport.height !== frame.viewport.height || previous.pixelRatio !== frame.pixelRatio) {
      previous = frame
      options.onResize?.(frame)
    }
    options.render(frame)
  }
  function invalidate() {
    if (!disposed && pending === null) pending = requestAnimationFrame(flush)
  }
  const observer = new ResizeObserver(invalidate)
  observer.observe(host)
  let resolution: MediaQueryList
  function observeRatio() {
    resolution?.removeEventListener('change', observeRatio)
    resolution = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
    resolution.addEventListener('change', observeRatio)
    invalidate()
  }
  observeRatio()
  return {measure, invalidate, flush, dispose() {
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
