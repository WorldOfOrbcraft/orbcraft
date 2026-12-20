// The decodes `createTileDecoder` (./decodeWorker.ts) runs, the same on the page and in ./decode.worker.ts (0.50).
import {decodePng, type PngImage} from './png'
import {decodeDemTile, type DemEncoding, type DemTile} from './rgbDem'
import {readQuantizedMesh, type QuantizedMesh} from './quantizedMesh'
import type {ElevationMetadata} from './units'

export type DemValueOptions = Pick<ElevationMetadata, 'scale' | 'offset' | 'unit' | 'nodata'>
export type DecodeJob =
  | {kind: 'dem'; bytes: Uint8Array; encoding: DemEncoding; options: DemValueOptions}
  | {kind: 'quantized-mesh'; bytes: Uint8Array}
  | {kind: 'png'; bytes: Uint8Array}
export type DecodeResult = DemTile | QuantizedMesh | PngImage

export function decodeTileJob(job: DecodeJob): Promise<DecodeResult> {
  switch (job.kind) {
    case 'dem': return decodeDemTile(job.bytes, job.encoding, job.options)
    case 'quantized-mesh': return readQuantizedMesh(job.bytes)
    case 'png': return decodePng(job.bytes)
  }
}

/** The distinct buffers of a result's typed arrays, moved rather than copied. */
export function transferablesOf(result: DecodeResult): Transferable[] {
  const buffers = new Set<ArrayBufferLike>()
  const visit = (value: unknown, depth: number) => {
    if (ArrayBuffer.isView(value)) { if (value.buffer instanceof ArrayBuffer) buffers.add(value.buffer); return }
    if (depth > 2 || !value || typeof value !== 'object') return
    for (const item of Object.values(value)) visit(item, depth + 1)
  }
  visit(result, 0)
  return [...buffers] as ArrayBuffer[]
}
