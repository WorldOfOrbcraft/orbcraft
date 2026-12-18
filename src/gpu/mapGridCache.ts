import {
  mapGridBytes, mapGridKey, mapGridLonLat, mapPixelGrid,
  type MapGridProjection, type MapGridSize, type MapPixelGrid,
} from './mapGrid'

export const GRID_BYTES_PER_PIXEL = Uint8Array.BYTES_PER_ELEMENT + 3 * Float64Array.BYTES_PER_ELEMENT
export const LON_LAT_BYTES_PER_PIXEL = 2 * Float64Array.BYTES_PER_ELEMENT

export interface MapGridCacheOptions {
  /** Maximum retained projections. Zero disables retention. Defaults to four. */
  capacity?: number
  /** Bound for all retained typed arrays. Temporary grids can exceed it. */
  maxBytes?: number
  /** Fraction of the byte budget allowed to any single grid. Defaults to one. */
  maxShare?: number
  /** During camera motion keep only the latest projection for a raster size and density. */
  onePerSize?: boolean
}

export interface MapGridCache {
  grid(projection: MapGridProjection, id: string | undefined, size: MapGridSize): MapPixelGrid
  readonly size: number
  clear(): void
}

export interface ManagedMapGridCache extends MapGridCache {
  readonly bytes: number
  readonly budget: number
  setBudget(bytes: number): void
  /** Look up without allocating or changing recency. */
  peek(projection: MapGridProjection, id: string | undefined, size: MapGridSize): MapPixelGrid | undefined
  /** Read the table and immediately reconcile retention with its extra cost. */
  lonLat(grid: MapPixelGrid): Float64Array
  fits(pixels: number, withLonLat?: boolean): boolean
}

function validBudget(bytes: number) {
  if (bytes !== Infinity && (!Number.isFinite(bytes) || bytes < 0)) throw new RangeError('Invalid map grid byte budget')
  return bytes
}

/** LRU for sibling layers. The old numeric argument continues to limit entry count.
 * Oversize results remain usable by the caller, without displacing smaller entries.
 * A nonanalytic grid includes its exact latitude table from the first request. */
export function createMapGridCache(options: MapGridCacheOptions | number = 4): ManagedMapGridCache {
  const {capacity = 4, maxBytes = Infinity, maxShare = 1, onePerSize = false} =
    typeof options === 'number' ? {capacity: options} : options
  if (!Number.isSafeInteger(capacity) || capacity < 0 || !(maxShare > 0 && maxShare <= 1))
    throw new RangeError('Invalid map grid capacity or share')
  let budget = validBudget(maxBytes)
  const grids = new Map<string, MapPixelGrid>()

  // Also account for tables materialised through the standalone mapGridLonLat API.
  // No per-pixel callback or strongly held reference back to this cache is needed.
  function trim() {
    let bytes = 0
    for (const [key, grid] of grids) {
      const cost = mapGridBytes(grid)
      if (cost > budget * maxShare) grids.delete(key)
      else bytes += cost
    }
    for (const [key, grid] of grids) {
      if (grids.size <= capacity && bytes <= budget) break
      bytes -= mapGridBytes(grid)
      grids.delete(key)
    }
    return bytes
  }
  function touch(grid: MapPixelGrid) {
    grids.delete(grid.key)
    grids.set(grid.key, grid)
  }

  return {
    grid(projection, id, size) {
      const key = mapGridKey(projection, id, size)
      trim()
      const found = grids.get(key)
      if (found) { touch(found); return found }
      const grid = mapPixelGrid(projection, id, size)
      if (!capacity || mapGridBytes(grid) > budget * maxShare) return grid
      if (onePerSize) for (const [other, old] of grids) {
        if (old.width === size.width && old.height === size.height && old.ratio === size.ratio) grids.delete(other)
      }
      grids.set(key, grid)
      trim()
      return grid
    },
    peek(projection, id, size) {
      trim()
      return grids.get(mapGridKey(projection, id, size))
    },
    lonLat(grid) {
      const table = mapGridLonLat(grid)
      if (grids.get(grid.key) === grid) { touch(grid); trim() }
      return table
    },
    fits(pixels, withLonLat = false) {
      return capacity > 0 && Number.isSafeInteger(pixels) && pixels > 0 &&
        pixels * (GRID_BYTES_PER_PIXEL + (withLonLat ? LON_LAT_BYTES_PER_PIXEL : 0)) <= budget * maxShare
    },
    get size() { trim(); return grids.size },
    get bytes() { return trim() },
    get budget() { return budget },
    setBudget(bytes) { budget = validBudget(bytes); trim() },
    clear() { grids.clear() },
  }
}
