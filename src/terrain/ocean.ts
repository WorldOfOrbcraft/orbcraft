import {globalCellIndex} from '../core/globalCell'
import {floodFill} from './coastEstimate'

/** Open-sea anchors in degrees, east longitude then north latitude. */
export type OceanSeeds = readonly (readonly [number, number])[]

/** The same cell convention for the epoch kernel, the reference painter and
 * the initial water column of a globe. Out-of-range latitudes are invalid. */
export function oceanSeedCells(seeds: OceanSeeds | undefined, width: number, height: number) {
  return seeds?.map(([lon, lat]) => globalCellIndex(lon, lat, width, height))
}

/** Four-neighbour connectivity through strictly submerged cells. Longitude
 * wraps, the two polar rows stay separate, and a dry anchor is ignored. */
export function oceanFromSeeds(width: number, height: number, open: (i: number) => boolean, seeds: OceanSeeds) {
  return floodFill(width, height, open, oceanSeedCells(seeds, width, height)!, {wrapX: true})
}
