import type {WaterBasin} from '../simulation/planetForces/basins'
import {earthBedKey} from './earthBedKey'
import {earthOceans} from './earthOceanSeeds'

// Approximate, independent of the date of the colour image. Datum offsets,
// official references and omitted basins are documented in earth-waters.md.
const caspian: WaterBasin = {levelM: -29, seeds: [[51,39]]}
const coarse = [caspian]
const fine: WaterBasin[] = [
  caspian,
  {levelM: 183.2, seeds: [[-87,47.6]]},
  {levelM: 176, seeds: [[-86.8,44.5],[-82.5,44.8]]},
]

/** Initial volumes for the supported 256 × 128 and 512 × 256 reductions
 * of the two shipped Earth overviews. Returns undefined for other beds.
 * Pass with elevation to createPlanetForces or createAdvectedForces.
 * Coordinates and levels are read-only, illustrative model inputs. */
export function earthForceWaters(bed: Float32Array) {
  if (bed.length !== 256*128 && bed.length !== 512*256) return
  const oceanSeeds = earthOceans[earthBedKey(bed)]
  if (oceanSeeds) return {oceanSeeds, waterBasins: (bed.length === 256*128 ? coarse : fine) as readonly WaterBasin[]}
}
