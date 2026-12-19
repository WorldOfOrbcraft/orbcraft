import {arcKernel} from '../native/regions'
import type {RegionLayer} from './types'
import {rankTopologyWith, type DetailLevels} from './detailRank'
import type {TopologyOptions} from './regions'
import {buildRegionTopology, topologyToLayers, type RegionTopology} from './topology'

/**
 * Display simplification of region partitions with levels of detail. Each arc is thinned by
 * Douglas–Peucker, so a boundary shared by regions, hierarchy levels or time slices is thinned
 * once and stays shared. Points are only removed, never moved, and no boundary ends up farther
 * than the tolerance from its source. Where thinning would make boundaries cross, touch or pass
 * on the wrong side of another vertex, the points that prevent it are kept, so every level is a
 * valid partition with the same neighbours as the source. Distances are planar, in frame units.
 */

export {detailLevelFor, type DetailLevels} from './detailRank'

/**
 * Ranks every point of a topology for levels of detail at the given tolerances (frame units,
 * ascending). Level `k` keeps the points with a rank of at least `k`; `topologyAtLevel` builds
 * it. Arcs that never appear in the same layer may cross each other; arcs that do stay apart.
 */
export function rankRegionTopology(topology: RegionTopology, tolerances: readonly number[]): DetailLevels {
  return rankTopologyWith(topology, tolerances, arcs => arcKernel(arcs))
}

/**
 * The topology at one level of detail. Regions and arc references are those of the source; the
 * arcs hold fewer points. Layers are marked as simplified for display.
 */
export function topologyAtLevel(topology: RegionTopology, detail: DetailLevels, level: number): RegionTopology {
  if (!Number.isInteger(level) || level < 0 || level >= detail.tolerances.length) throw new RangeError(`no detail level ${level}`)
  if (level === 0) return topology
  const tolerance = detail.tolerances[level]
  const arcs = topology.arcs.map((xy, a) => {
    const rank = detail.ranks[a]
    let kept = 0
    for (let k = 0; k < rank.length; k++) if (rank[k] >= level) kept++
    const out = new Float64Array(kept * 2)
    for (let k = 0, at = 0; k < rank.length; k++) if (rank[k] >= level) {out[at++] = xy[k * 2]; out[at++] = xy[k * 2 + 1]}
    return out
  })
  return {...topology, arcs, layers: topology.layers.map(layer => ({...layer, simplification: {method: 'douglas-peucker', tolerance, source: layer.simplification?.source ?? layer.id, nature: 'display' as const}}))}
}

/** A topology simplified to one tolerance (frame units). */
export function simplifyRegionTopology(topology: RegionTopology, tolerance: number): RegionTopology {
  return topologyAtLevel(topology, rankRegionTopology(topology, [tolerance]), 1)
}

/**
 * Layers simplified together for display: boundaries shared between regions, hierarchy levels
 * and time slices are thinned once and stay identical, and each result is a valid partition
 * with the neighbours of its source. `tolerance` is the largest distance a boundary may move,
 * in frame units; `options.tolerance` is the distance below which vertices are the same vertex.
 * Rings may start at a different vertex than in the source.
 */
export function simplifyRegionLayers(layers: readonly RegionLayer[], tolerance: number, options: TopologyOptions = {}): RegionLayer[] {
  return topologyToLayers(simplifyRegionTopology(buildRegionTopology(layers, {tolerance: options.tolerance, ringStarts: false}), tolerance))
}
export function simplifyRegionLayer(layer: RegionLayer, tolerance: number, options: TopologyOptions = {}): RegionLayer {
  return simplifyRegionLayers([layer], tolerance, options)[0]
}
/** The layers at several tolerances (ascending), finest first: `result[k]` holds every layer simplified to `tolerances[k]`. */
export function regionLayerLevels(layers: readonly RegionLayer[], tolerances: readonly number[], options: TopologyOptions = {}): RegionLayer[][] {
  const topology = buildRegionTopology(layers, {tolerance: options.tolerance, ringStarts: false})
  const detail = rankRegionTopology(topology, tolerances)
  return tolerances.map((_, k) => topologyToLayers(topologyAtLevel(topology, detail, k + 1)))
}
