// An unchanged view can keep waking its host indefinitely if its sprites evict
// one another. Count each requested layer once, including cache hits and layers
// still being made. Repeated depth clips of the same rock share the reservation.
export function createStillSpriteBudget(maxEntries: number, maxPixels: number, minStep: number, area: (step: number) => number) {
  const layers = new Set<string>()
  let cap = Infinity, largest = -Infinity, pixels = 0, blocked = false, shrink = false
  let target = 0, nextPixels = 0, limited = false
  const canGrow = () => limited && !blocked && (layers.size <= 1 || nextPixels <= maxPixels)
  return {
    begin(keep: boolean, complete = false) {
      if (!keep) cap = Infinity
      else if (shrink) cap = largest - 1
      // A redraw request can be unrelated to the rocks. Keep the current cap
      // until all layers (including heat) are present and a larger step fits.
      else if (complete && !blocked && !limited) cap = Infinity
      else if (complete && canGrow()) cap++
      layers.clear()
      largest = -Infinity
      pixels = nextPixels = 0
      limited = blocked = shrink = false
    },
    step(desired: number) { target = desired; return Math.min(desired, cap) },
    reserve(id: string, step: number) {
      if (layers.has(id)) return true
      if (layers.size >= maxEntries) { blocked = true; return false }
      largest = Math.max(largest, step)
      const cost = area(step)
      // As in the LRU, a single sprite may occupy the cache on its own.
      if (layers.size && pixels + cost > maxPixels) {
        blocked = true
        if (largest > minStep) shrink = true
        return false
      }
      layers.add(id)
      pixels += cost
      if (target > step) limited = true
      nextPixels += target > step ? area(step + 1) : cost
      return true
    },
    // At the smallest size or the entry limit the remaining layers use the
    // painter's direct fallback. Never request frames to retry an impossible fit.
    get constrained() { return cap < Infinity || blocked },
    get blocked() { return blocked },
    canGrow,
    get retry() { return shrink },
  }
}
