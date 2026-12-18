/** Identity check for the reduced float bed, independent of host byte order.
 * Source integrity is checked separately when the elevation file is read. */
export function earthBedKey(bed: Float32Array) {
  const bits = new Uint32Array(bed.buffer, bed.byteOffset, bed.length)
  let code = 0x811c9dc5
  for (let i = 0; i < bits.length; i++) code = Math.imul(code ^ bits[i], 0x01000193)
  return (code >>> 0).toString(16).padStart(8, '0')
}
