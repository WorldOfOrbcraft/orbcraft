import {Worker} from 'node:worker_threads'
import {availableParallelism} from 'node:os'
import {createRenderer} from './render'
import {png} from './png'
import {builtinPlugins} from './plugins'
import type {Production} from './scene'

export interface FrameOptions {
  width?: number
  height?: number
  /** Worker threads; 0 or 1 renders on the calling thread. Default: cores − 1, at most 8. */
  threads?: number
  /** Frames in flight per worker. Default 2. */
  depth?: number
  /**
   * The consumer calls `release()` itself, e.g. from a stream write callback, so a buffer is not reused
   * while a sink still holds it. Otherwise each frame is released when the next one is requested.
   */
  manualRelease?: boolean
  /** Pooled buffers on the calling thread path. Default 3. */
  buffers?: number
  /** Also encode each frame as PNG (`bytes`), on the worker that rendered it. */
  encode?: 'png'
}
export interface RenderedFrame {
  index: number
  /** Pooled RGBA buffer; valid until released. */
  pixels: Uint8ClampedArray
  /** Encoded frame when `encode` is set. Owned by the caller. */
  bytes?: Uint8Array
  release(): void
}

/** Workers can only rebuild built-in cameras and materials; custom plugins hold functions. */
export function canThread(scene: Production) {
  const plugins = scene.plugins
  if (!plugins || plugins === builtinPlugins) return true
  const camera = scene.settings.camera ?? (scene.settings.path ? 'path' : 'turntable')
  return plugins.get('camera',camera) === builtinPlugins.get('camera',camera)
}

function workerUrl() {
  // Source runs (Bun) load the TypeScript worker; the build ships it as the production-worker entry.
  const own = import.meta.url
  const name = own.endsWith('.ts') ? './worker.ts' : '../production-worker.js'
  return new URL(name, own)
}

/**
 * Render frames in order. Each yielded frame is a view on a pooled buffer that stays valid until
 * `release()` is called (or the next iteration when `release` is not used); no per-frame allocation.
 * Output is byte-identical for any thread count.
 */
export async function* renderFrames(scene: Production, count: number, options: FrameOptions = {}): AsyncGenerator<RenderedFrame> {
  const width = options.width ?? scene.settings.width, height = options.height ?? scene.settings.height
  const size = width*height*4
  const requested = options.threads ?? Math.min(8, Math.max(1, availableParallelism()-1))
  const threads = canThread(scene) ? Math.max(0, Math.min(requested, count)) : 0
  const manual = options.manualRelease ?? false
  if (threads <= 1) {
    const renderer = createRenderer(scene,width,height)
    const free = Array.from({length: Math.max(1, options.buffers ?? 3)}, () => new Uint8ClampedArray(size))
    let wait: (() => void) | undefined
    for (let i = 0; i < count; i++) {
      while (!free.length) await new Promise<void>(resolve => { wait = resolve })
      const frame = free.pop()!
      renderer.renderInto(frame,i)
      const bytes = options.encode === 'png' ? png(width,height,frame) : undefined
      let released = false
      const release = () => {
        if (released) return
        released = true
        free.push(frame)
        const w = wait; wait = undefined; w?.()
      }
      yield {index: i, pixels: frame, bytes, release}
      if (!manual) release()
    }
    return
  }
  const {plugins: _, ...portable} = scene
  const workers = Array.from({length: threads}, () => new Worker(workerUrl(), {workerData: {scene: portable, width, height, encode: options.encode}}))
  const depth = Math.max(1, options.depth ?? 2)
  const free: ArrayBuffer[] = Array.from({length: threads*depth+2}, () => new ArrayBuffer(size))
  const done = new Map<number, {buffer: ArrayBuffer, bytes?: Uint8Array}>()
  let next = 0, failure: unknown, wake: (() => void) | undefined
  const notify = () => { const w = wake; wake = undefined; w?.() }
  const dispatch = (worker: Worker) => {
    while (next < count && free.length && pending.get(worker)! < depth) {
      const buffer = free.pop()!
      pending.set(worker, pending.get(worker)!+1)
      worker.postMessage({frame: next++, buffer},[buffer])
    }
  }
  const pending = new Map(workers.map(w => [w, 0]))
  for (const worker of workers) {
    worker.on('message', ({frame, buffer, bytes}: {frame: number, buffer: ArrayBuffer, bytes?: Uint8Array}) => {
      pending.set(worker, pending.get(worker)!-1)
      done.set(frame, {buffer, bytes})
      notify()
    })
    worker.on('error', error => { failure = error; notify() })
  }
  try {
    workers.forEach(dispatch)
    for (let i = 0; i < count; i++) {
      while (!done.has(i)) {
        if (failure) throw failure
        workers.forEach(dispatch)
        await new Promise<void>(resolve => { wake = resolve })
      }
      const {buffer, bytes} = done.get(i)!
      done.delete(i)
      let released = false
      const release = () => {
        if (released) return
        released = true
        free.push(buffer)
        workers.forEach(dispatch)
      }
      yield {index: i, pixels: new Uint8ClampedArray(buffer), bytes, release}
      if (!manual) release()
    }
  } finally {
    await Promise.all(workers.map(w => w.terminate()))
  }
}
