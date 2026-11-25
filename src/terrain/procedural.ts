import type {ElevationGrid} from './grid'
export interface TerrainRecipe {seed: number; width: number; height: number; amplitudeM: number; oceanBiasM: number; frequency: number}
/** Periodic spherical value field, deterministic and continuous at the seam. */
export function generateTerrain(recipe: TerrainRecipe): ElevationGrid {
  const {width, height, seed, amplitudeM, frequency, oceanBiasM} = recipe, values = new Float32Array(width * height)
  const phase = seed * 1.61803398875
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const lon = (x / (width - 1) * 2 - 1) * Math.PI, lat = (.5 - y / (height - 1)) * Math.PI
    const u = Math.cos(lat) * Math.cos(lon), v = Math.cos(lat) * Math.sin(lon), w = Math.sin(lat)
    let value = 0, weight = .6
    for (let octave = 0; octave < 5; octave++) {const f = frequency * 2 ** octave; value += weight * Math.sin(f * u + phase) * Math.cos(f * v - phase * .7) * Math.cos(f * w + .3); weight *= .5}
    values[y * width + x] = value * amplitudeM - oceanBiasM
  }
  return {width, height, values, bounds: [-180, -90, 180, 90]}
}
