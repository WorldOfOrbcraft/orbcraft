import {oceanFromSeeds, type OceanSeeds} from '../../terrain/ocean'

/** Initial water in a closed basin. Metres in the elevation grid's vertical
 * reference. Multiple anchors can identify disconnected lobes at one level. */
export interface WaterBasin {
  readonly levelM: number
  readonly seeds: OceanSeeds
}

/** Resolve the terrain once. Only initial volumes are prescribed. There is no
 * persistent wall, sea-level clamp or reservoir replenishing the water. */
export function initialWaters(width: number, height: number, ground: Float32Array, source: ArrayLike<number> | undefined,
  ocean: OceanSeeds | undefined, basins: readonly WaterBasin[] | undefined, limitM: number) {
  if (!ocean && !basins?.length) return {connected: undefined, datum: undefined, highest: 0}
  if (!ocean) throw RangeError('Specify oceanSeeds (or [] for inland water alone) with waterBasins')
  const fill = (level: number, seeds: OceanSeeds) => oceanFromSeeds(width, height,
    i => ground[i] < level && (!source || Number.isFinite(source[i])), seeds)
  const connected = fill(0, ocean).filled
  let datum: Float32Array | undefined, highest = 0
  for (const basin of basins ?? []) {
    const level = Math.fround(basin.levelM)
    if (!Number.isFinite(level) || Math.abs(level) > limitM) throw RangeError('Invalid basin level')
    const {filled, cells} = fill(level, basin.seeds)
    if (!cells) throw RangeError('No submerged basin anchor on this grid')
    datum ??= new Float32Array(ground.length)
    // Two different free surfaces in one connected depression would create
    // a fictitious dam break. Reject ambiguous inputs in either seed order.
    for (let i = 0; i < filled.length; i++) if (filled[i]) {
      if (connected[i] && datum[i] !== level) throw RangeError('Connected water has conflicting levels')
      connected[i] = 1
      datum[i] = level
    }
    highest = Math.max(highest, level)
  }
  // Dry hollows below sea level have a dry ground reference. If a spill
  // reaches them, report the inundation there rather than a negative crest.
  for (let i = 0; i < connected.length; i++) if (!connected[i] && ground[i] < 0) {
    datum ??= new Float32Array(ground.length)
    datum[i] = ground[i]
  }
  return {connected, datum, highest}
}
