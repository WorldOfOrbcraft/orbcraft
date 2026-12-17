// Add a label placement cost to the same screen-space index used for box selection.
import {createDiscIndex, type DiscIndex} from './discIndex'
import type {LabelMarkers} from './layout'

/**
 * Markers for `LabelLayoutOptions.markers`: discs in pixels, flat in threes `[x0, y0, radius0, x1, ...]` (a plain
 * array or a Float64Array, read when made). A disc counts when it meets a box with area (one that only touches it
 * does not). `cost` per marker covered (default `Infinity`: never cover one); `cell` the least size of the grid's cells
 * in pixels (default 32). A point label's own marker is left
 * alone as long as its radius is smaller than the label's offset (`pointLabelCandidates`' `offset`, default 6).
 */
export function labelMarkers(discs: ArrayLike<number>, options: {cost?: number; cell?: number} = {}): LabelMarkers & DiscIndex {
  const index = createDiscIndex(discs, options.cell)
  return Object.assign(index, {cost: options.cost ?? Infinity})
}
