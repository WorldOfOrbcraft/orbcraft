export type Surface = HTMLCanvasElement | OffscreenCanvas

export function spriteCanvas(w: number, h: number): Surface | null {
  if (typeof OffscreenCanvas === 'function') return new OffscreenCanvas(w, h)
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas'); c.width = w; c.height = h; return c
  }
  return null
}
