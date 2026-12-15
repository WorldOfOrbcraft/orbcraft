// 0.23.0 lib-interact (docs/interact-0230.md, audit group 19): the canvas doubles of the unit tests, one of each. Bun
// has no canvas: `RecordedPath` stands in for Path2D, `recordingContext` for a 2D context and `installOffscreenCanvas`
// for OffscreenCanvas (the Worker side of ./raster). The hit tests answer by the bounding box of a path's points, which
// is enough for the shapes the tests pick.

/**
 * A Path2D that keeps every call, as SVG-like codes (`'M', x, y`, `'L', x, y`, `'A', x, y, r`, `'R', x, y, w, h`,
 * `'C'` and `'Q'` with their control points, `'Z'`); `points` are the points of its moves, lines and arc centres, read from the calls when asked.
 */
const CALL_SIZE: Record<string, number> = {M: 3, L: 3, A: 4, R: 5, C: 7, Q: 5, Z: 1}
export class RecordedPath {
  calls: (string | number)[] = []
  beginPath() {}
  moveTo(x: number, y: number) {this.calls.push('M', x, y)}
  lineTo(x: number, y: number) {this.calls.push('L', x, y)}
  arc(x: number, y: number, r: number) {this.calls.push('A', x, y, r)}
  rect(x: number, y: number, w: number, h: number) {this.calls.push('R', x, y, w, h)}
  bezierCurveTo(x1: number, y1: number, x2: number, y2: number, x: number, y: number) {this.calls.push('C', x1, y1, x2, y2, x, y)}
  quadraticCurveTo(x1: number, y1: number, x: number, y: number) {this.calls.push('Q', x1, y1, x, y)}
  closePath() {this.calls.push('Z')}
  addPath(path: RecordedPath) {for (const call of path.calls) this.calls.push(call)}
  get points(): number[][] {
    const out: number[][] = [], calls = this.calls
    for (let i = 0; i < calls.length;) {
      const code = calls[i]
      const size = CALL_SIZE[code as string]
      if (code === 'M' || code === 'L' || code === 'A') out.push([calls[i + 1] as number, calls[i + 2] as number])
      i += size
    }
    return out
  }
}
/** A recorded path as the library's types see it. */
export type PathRecord = RecordedPath & Path2D

/** Puts `RecordedPath` in place of Path2D; returns what puts the old one back. */
export function installPath2D(): () => void {
  const before = globalThis.Path2D
  Object.assign(globalThis, {Path2D: RecordedPath})
  return () => {globalThis.Path2D = before}
}

/** What a recording context keeps, besides the context's own state. */
export interface Recording {
  canvas: {width: number; height: number}
  /** Calls of methods the double does not implement, by name, with their arguments. */
  calls: unknown[][]
  texts: [string, number, number][]
  filled: PathRecord[]
  stroked: PathRecord[]
  /** fillRect calls. */
  rects: number
  lineWidth: number
  globalCompositeOperation: string
  lineJoin: string
  miterLimit: number
  font: string
  strokeStyle: unknown
  fillStyle: unknown
}
/** A recording context, typed as the context the library takes. */
export type RecordingContext<T = object> = Recording & T & CanvasRenderingContext2D

/** Text `n` characters long measures 6n pixels wide, 8 above the baseline and 2 below. */
export const measureText = (text: string) => ({width: text.length * 6, actualBoundingBoxLeft: 0, actualBoundingBoxRight: 0, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2})

/**
 * A 2D context that records: the transform (with save and restore), fills, strokes and text, `isPointInPath` and
 * `isPointInStroke` by the bounding box of the path (in device pixels, under the current transform, as a canvas
 * answers), and any other call in `calls`. `overrides` replace or add members (methods see the context as `this`).
 */
export function recordingContext<T extends object = object>(canvas: {width: number; height: number} = {width: 300, height: 150}, overrides?: T & ThisType<RecordingContext<T>>): RecordingContext<T> {
  const saved: number[][] = []
  let m = [1, 0, 0, 1, 0, 0]
  // Device pixel → user space of the current transform (scale and translate; the tests turn nothing).
  const user = (x: number, y: number) => [(x - m[4]) / m[0], (y - m[5]) / m[3]]
  const box = (path: RecordedPath) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const [x, y] of path.points) {x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y)}
    return [x0, y0, x1, y1]
  }
  const target = {
    canvas, calls: [] as unknown[][], texts: [] as [string, number, number][], filled: [] as PathRecord[], stroked: [] as PathRecord[], rects: 0,
    lineWidth: 1, globalCompositeOperation: 'source-over', lineJoin: 'round', miterLimit: 10, font: '', strokeStyle: '' as unknown, fillStyle: '' as unknown,
    getTransform: () => ({a: m[0], b: m[1], c: m[2], d: m[3], e: m[4], f: m[5]}),
    setTransform(...t: number[]) {m = t},
    resetTransform() {m = [1, 0, 0, 1, 0, 0]},
    transform(a: number, b: number, c: number, d: number, e: number, f: number) {
      m = [m[0] * a + m[2] * b, m[1] * a + m[3] * b, m[0] * c + m[2] * d, m[1] * c + m[3] * d, m[0] * e + m[2] * f + m[4], m[1] * e + m[3] * f + m[5]]
    },
    save() {saved.push(m)}, restore() {m = saved.pop() ?? m},
    fill(path: PathRecord) {if (path) this.filled.push(path)},
    stroke(path: PathRecord) {if (path) this.stroked.push(path)},
    fillText(text: string, x: number, y: number) {this.texts.push([text, x, y])},
    fillRect() {this.rects++},
    measureText,
    isPointInPath(path: RecordedPath, x: number, y: number) {
      const [px, py] = user(x, y), [x0, y0, x1, y1] = box(path)
      return px >= x0 && px <= x1 && py >= y0 && py <= y1
    },
    // Within half the line width of a horizontal line through the path's points, within its extent.
    isPointInStroke(path: RecordedPath, x: number, y: number) {
      const [px, py] = user(x, y), [x0, , x1] = box(path)
      return path.points.some(p => Math.abs(p[1] - py) <= this.lineWidth / 2) && px >= x0 && px <= x1
    },
  }
  if (overrides) Object.defineProperties(target, Object.getOwnPropertyDescriptors(overrides))
  return new Proxy(target, {
    get: (t, key) => key in t ? Reflect.get(t, key) : (...args: unknown[]) => {t.calls.push([key, ...args])},
    set: (t, key, value) => Reflect.set(t, key, value),
  }) as unknown as RecordingContext<T>
}

/** A stand-in OffscreenCanvas whose 2D context is a recording context (one per canvas) and whose bitmaps can be closed. */
export class RecordingOffscreenCanvas {
  /** Every context made by any canvas of this class, oldest first (to count what a Worker drew). */
  static contexts: RecordingContext[] = []
  ctx?: RecordingContext
  constructor(public width: number, public height: number) {}
  getContext() {return this.ctx ??= (RecordingOffscreenCanvas.contexts.push(recordingContext(this)), RecordingOffscreenCanvas.contexts[RecordingOffscreenCanvas.contexts.length - 1])}
  transferToImageBitmap() {return {width: this.width, height: this.height, closed: false, close() {this.closed = true}}}
}
/** Puts `RecordedPath` and `RecordingOffscreenCanvas` in place of Path2D and OffscreenCanvas; returns what restores them. */
export function installOffscreenCanvas(): () => void {
  const before = globalThis.OffscreenCanvas, path = installPath2D()
  Object.assign(globalThis, {OffscreenCanvas: RecordingOffscreenCanvas})
  return () => {globalThis.OffscreenCanvas = before; path()}
}

/** A context double typed as the context the library takes; it implements only what the case draws with. */
export function testContext<T extends {canvas: {width: number; height: number}}>(context: T) {
  return context as T & CanvasRenderingContext2D
}
