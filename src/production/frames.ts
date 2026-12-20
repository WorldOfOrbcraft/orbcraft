import {Worker} from 'node:worker_threads'
import {availableParallelism} from 'node:os'
import {raceAbort} from '../data/concurrency'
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
  /** Cancel pending frame requests and stop background workers. */
  signal?: AbortSignal
  /**
   * Render only these distinct frame indices of the clip, in this order, for incremental re-renders. Each must be in
   * [0, count). Default: every frame in order.
   */
  frames?: readonly number[]
}
export interface RenderedFrame {
  index: number
  /** Pooled RGBA buffer; valid until released. */
  pixels: Uint8ClampedArray
  /** Encoded frame when `encode` is set. Owned by the caller. */
  bytes?: Uint8Array
  release(): void
}

/** Workers rebuild the camera. Materials are already baked into the prepared scene. */
export function canThread(scene: Production) {
  const plugins = scene.plugins
  if (!plugins || plugins === builtinPlugins) return true
  const camera = scene.settings.camera ?? (scene.settings.rig ? 'rig' : scene.settings.path ? 'path' : 'turntable')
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
  const {signal} = options
  signal?.throwIfAborted()
  if (!Number.isSafeInteger(count)) throw new RangeError('Frame count must be a safe integer')
  if (count <= 0) return
  const order = options.frames
  if (order !== undefined && (!Array.isArray(order) || new Set(order).size !== order.length ||
      order.some(i => !Number.isSafeInteger(i) || i < 0 || i >= count))) throw new RangeError('frames must be distinct indices below count')
  const total = order ? order.length : count, frameAt = (p: number) => order ? order[p] : p
  if (!total) return
  for (const key of ['threads', 'depth', 'buffers'] as const) {
    const value = options[key]
    if (value !== undefined && (!Number.isSafeInteger(value) || value < 0)) throw new RangeError(key + ' must be a non-negative integer')
  }
  const width = options.width ?? scene.settings.width, height = options.height ?? scene.settings.height
  const size = width*height*4
  const requested = options.threads ?? Math.min(8, Math.max(1, availableParallelism()-1))
  const threads = canThread(scene) ? Math.min(requested, total) : 0
  const manual = options.manualRelease ?? false
  let wake: (() => void) | undefined
  const notify = () => { const pending = wake; wake = undefined; pending?.() }
  const wait = () => raceAbort(new Promise<void>(resolve => { wake = resolve }), signal)
  if (threads <= 1) {
    const renderer = createRenderer(scene,width,height)
    const limit = Math.max(1, options.buffers ?? 3)
    const free: Uint8ClampedArray[] = []
    let allocated = 0, stopped = false
    try {
      for (let p = 0; p < total; p++) {
        const i = frameAt(p)
        signal?.throwIfAborted()
        while (!free.length && allocated >= limit) await wait()
        signal?.throwIfAborted()
        let frame = free.pop()
        if (!frame) {
          frame = new Uint8ClampedArray(size)
          allocated++
        }
        const pixels = frame
        renderer.renderInto(pixels,i)
        const bytes = options.encode === 'png' ? png(width,height,pixels) : undefined
        let released = false
        const release = () => {
          if (released || stopped) return
          released = true
          free.push(pixels)
          notify()
        }
        yield {index: i, pixels, bytes, release}
        if (!manual) release()
      }
    } finally {
      stopped = true
      free.length = 0
      notify()
    }
    return
  }
  const {plugins: _, ...portable} = scene
  const workers: Worker[] = []
  const depth = Math.max(1, options.depth ?? 2)
  const free: ArrayBuffer[] = Array.from({length: Math.min(total, threads*depth+2)}, () => new ArrayBuffer(size))
  const done = new Map<number, {buffer: ArrayBuffer, bytes?: Uint8Array}>()
  let next = 0, failure: unknown, stopped = false
  const pending = new Map<Worker, number>()
  let stopping: Promise<number[]> | undefined
  const stop = () => {
    if (stopping) return stopping
    stopped = true
    free.length = 0
    done.clear()
    notify()
    return stopping = Promise.all(workers.map(worker => worker.terminate()))
  }
  const abort = () => { void stop().catch(() => {}) }
  const dispatch = (worker: Worker) => {
    if (stopped || signal?.aborted || failure) return
    while (next < total && free.length && pending.get(worker)! < depth) {
      const buffer = free.pop()!
      pending.set(worker, pending.get(worker)!+1)
      worker.postMessage({frame: frameAt(next++), buffer},[buffer])
    }
  }
  signal?.addEventListener('abort', abort, {once: true})
  try {
    for (let i = 0; i < threads; i++) {
      const worker = new Worker(workerUrl(), {workerData: {scene: portable, width, height, encode: options.encode}})
      workers.push(worker)
      pending.set(worker, 0)
      worker.on('message', ({frame, buffer, bytes}: {frame: number, buffer: ArrayBuffer, bytes?: Uint8Array}) => {
        if (stopped) return
        pending.set(worker, pending.get(worker)!-1)
        done.set(frame, {buffer, bytes})
        notify()
      })
      worker.on('error', error => { failure = error; notify() })
      worker.on('exit', code => {
        if (stopped) return
        failure ??= new Error(`Frame worker exited unexpectedly (${code})`)
        notify()
      })
    }
    workers.forEach(dispatch)
    for (let p = 0; p < total; p++) {
      const i = frameAt(p)
      signal?.throwIfAborted()
      while (!done.has(i)) {
        if (failure) throw failure
        workers.forEach(dispatch)
        await wait()
      }
      signal?.throwIfAborted()
      const {buffer, bytes} = done.get(i)!
      done.delete(i)
      let released = false
      const release = () => {
        if (released || stopped) return
        released = true
        free.push(buffer)
        workers.forEach(dispatch)
      }
      yield {index: i, pixels: new Uint8ClampedArray(buffer), bytes, release}
      if (!manual) release()
    }
  } finally {
    signal?.removeEventListener('abort', abort)
    await stop()
  }
}
