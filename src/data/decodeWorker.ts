// Tile decoding off the page (`@dajiaohuang/orbcraft/data/decode-worker`), 0.50.
//
// The 0.49 streaming sources decode on the page: one 256² Terrarium PNG takes 2–3 ms, so a frame in which several
// tiles arrive loses several milliseconds. A decoder from `createTileDecoder` runs the same decoders (`decodeDemTile`,
// `readQuantizedMesh`, `decodePng`) in a small pool of module Workers and hands back the same values; the page only
// copies the encoded bytes out and receives the decoded arrays (moved, not copied). Where Workers do not exist or do
// not start, it decodes on the page, so a caller never needs a second path. Pass it to `rgbDemTileSource` or
// `quantizedMeshTileSource` as `decoder`.
import {WorkerPool, type RpcEndpoint} from '../core/workerRpc'
import {decodeTileJob, type DecodeJob, type DecodeResult, type DemValueOptions} from './decodeJobs'
import {PngError, type PngImage} from './png'
import {QuantizedMeshError, type QuantizedMesh} from './quantizedMesh'
import type {DemEncoding, DemTile} from './rgbDem'

export type {DemValueOptions} from './decodeJobs'

export interface TileDecoderOptions {
  /** Workers at most (default hardwareConcurrency − 1, from 1 to 4); false decodes on the page. */
  readonly workers?: number | false
  /** Start a Worker (default the module Worker of ./decode.worker.ts next to this file). */
  readonly createWorker?: () => RpcEndpoint | null
  /** An idle Worker is let go after this long (default 30 s). */
  readonly idleMs?: number
}

export interface TileDecoderDiagnostics {
  /** Decodes that ran in a Worker, and on the page. */
  readonly worker: number
  readonly page: number
  /** Whether the Workers failed to start and the decoder fell back to the page for good. */
  readonly fellBack: boolean
}

export interface TileDecoder {
  decodeDem(bytes: Uint8Array, encoding: DemEncoding, options?: DemValueOptions & {signal?: AbortSignal}): Promise<DemTile>
  decodeQuantizedMesh(bytes: Uint8Array, options?: {signal?: AbortSignal}): Promise<QuantizedMesh>
  decodePng(bytes: Uint8Array, options?: {signal?: AbortSignal}): Promise<PngImage>
  readonly diagnostics: TileDecoderDiagnostics
  /** Terminates the Workers; later calls decode on the page. */
  dispose(): void
}

const moduleWorker = () => typeof Worker === 'function' ? new Worker(new URL('./decode.worker.ts', import.meta.url), {type: 'module'}) as unknown as RpcEndpoint : null

/** Errors of the decoders keep their class across the Worker boundary (a `PngError` stays one). */
function reviveError(message: string): Error {
  const colon = message.indexOf(': ')
  const name = colon > 0 ? message.slice(0, colon) : '', text = colon > 0 ? message.slice(colon + 2) : message
  if (name === 'PngError') return new PngError(text)
  if (name === 'QuantizedMeshError') return new QuantizedMeshError(text)
  const error = new Error(text)
  if (name) error.name = name
  return error
}

/** Errors the decoders themselves raised in a Worker: a bad tile, not a Worker that does not work. */
const replyErrors = new WeakSet<object>()
const tileError = (message: string) => { const error = reviveError(message); replyErrors.add(error); return error }

/** A decoder of tiles that runs in Workers where it can (see the module comment). */
export function createTileDecoder(options: TileDecoderOptions = {}): TileDecoder {
  const size = options.workers === false ? 0 : options.workers ?? Math.min(4, Math.max(1, (globalThis.navigator?.hardwareConcurrency ?? 2) - 1))
  let pool: WorkerPool<DecodeJob, DecodeResult> | null = size > 0 && (typeof Worker === 'function' || options.createWorker)
    ? new WorkerPool<DecodeJob, DecodeResult>({
      size, idleMs: options.idleMs,
      create: options.createWorker ?? moduleWorker,
      encode: (id, job) => ({id, job}),
      replyError: tileError,
    })
    : null
  const counts = {worker: 0, page: 0}
  let fellBack = false
  const run = async <R extends DecodeResult>(job: DecodeJob, signal?: AbortSignal): Promise<R> => {
    signal?.throwIfAborted()
    if (pool) {
      try {
        const result = await pool.call(job, {signal})
        counts.worker++
        return result as R
      } catch (error) {
        if (signal?.aborted) throw error
        // A decoder error from the Worker is the tile's error; anything else (no Worker, a crash, a blocked script)
        // means the Workers do not work here, and the page decodes from now on.
        if (error && typeof error === 'object' && replyErrors.has(error)) throw error
        fellBack = true
        pool.dispose()
        pool = null
      }
    }
    counts.page++
    return await decodeTileJob(job) as R
  }
  return {
    decodeDem: (bytes, encoding, {signal, ...values} = {}) => run<DemTile>({kind: 'dem', bytes, encoding, options: values}, signal),
    decodeQuantizedMesh: (bytes, {signal} = {}) => run<QuantizedMesh>({kind: 'quantized-mesh', bytes}, signal),
    decodePng: (bytes, {signal} = {}) => run<PngImage>({kind: 'png', bytes}, signal),
    get diagnostics() { return {...counts, fellBack} },
    dispose() { pool?.dispose(); pool = null },
  }
}
