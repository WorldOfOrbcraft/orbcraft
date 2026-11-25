import Martini from '@mapbox/martini'
/** RTIN error is measured in the same units as the supplied height samples. */
export function adaptiveTerrainMesh(values: Float32Array, gridSize: number, maxErrorM: number) {
  if (values.length !== gridSize * gridSize || gridSize < 3 || ((gridSize - 1) & (gridSize - 2)) !== 0) throw Error('RTIN requires a square (2^n + 1) grid')
  return new Martini(gridSize).createTile(values).getMesh(maxErrorM)
}
