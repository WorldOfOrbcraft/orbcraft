/** Store only the persistent planes. Mutable scratch, geometry, source data
 * and flux buffers overwritten on every step stay with the solver. */
type Plane = Float32Array | Float64Array | Int32Array | Uint8Array

export function capturePlanes(...planes: Plane[]) {
  const saved = planes.map(p => p.slice())
  return () => {
    for (let i=0; i<planes.length; ++i) planes[i].set(saved[i])
  }
}

/** Only for the small, flat records of active sources. Each restore gets a
 * private copy because the next step advances their ages in place. */
export function captureRecords<T extends object>(values: readonly T[]) {
  const copy = (v: T) => ({...v})
  const saved = values.map(copy)
  return () => saved.map(copy)
}
