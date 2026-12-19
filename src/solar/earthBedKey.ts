import {fnv1aWords} from '../core/hash'

/** Identity check for the reduced float bed, independent of host byte order.
 * Source integrity is checked separately when the elevation file is read. */
export function earthBedKey(bed: Float32Array) {
  const bits = new Uint32Array(bed.buffer, bed.byteOffset, bed.length)
  return fnv1aWords(bits).toString(16).padStart(8, '0')
}
