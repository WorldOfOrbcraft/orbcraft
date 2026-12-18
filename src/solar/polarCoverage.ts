import {decodeGzipBytes} from '../data/stream'
import {decodeBase64} from '../native/compute'

// Each little-endian record holds a linear offset, a byte count and XOR bytes.
// Check the entire table before touching the private working buffer. A host
// unable to unpack the optional refinement can still display the source.
function valid(runs: DataView, width: number, size: number) {
  let min = 0
  for (let i = 0; i < runs.byteLength;) {
    if (runs.byteLength - i < 6) return false
    const start = runs.getUint32(i, true), count = runs.getUint16(i + 4, true)
    i += 6
    if (!count || start < min || start + count > size || start % width + count > width || i + count > runs.byteLength) return false
    min = start + count
    i += count
  }
  return runs.byteLength > 0
}

/** Only use with freshly decoded, privately owned R8 bytes, after the source digest has been verified.
 * Published masks and DEMs never pass through this operation. */
export async function refinePolarCoverage(data: Uint8Array, width: number, encoded: string, signal?: AbortSignal) {
  signal?.throwIfAborted()
  let runs: DataView
  try {
    const bytes = decodeBase64(encoded)
    runs = new DataView(await decodeGzipBytes(bytes, 1024 * 1024, signal))
  } catch {
    signal?.throwIfAborted()
    return false
  }
  signal?.throwIfAborted()
  if (!valid(runs, width, data.length)) return false
  for (let i = 0; i < runs.byteLength;) {
    const start = runs.getUint32(i, true), count = runs.getUint16(i + 4, true)
    i += 6
    for (let j = 0; j < count; j++) data[start + j] ^= runs.getUint8(i++)
  }
  return true
}
