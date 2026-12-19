// A canvas's drawing context and its loss (0.35.0: moved out of view/viewport, which re-exports both, so gpu/layers
// takes them without importing the view layer).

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
