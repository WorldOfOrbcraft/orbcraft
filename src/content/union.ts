import type {MultiPolygon, Polygon} from '../core/geojson'
import type {RegionLayer} from './types'
import type {TopologyOptions} from './regions'
import {buildRegionTopology, dissolveTopologyLayer, topologyGeometry, type RegionTopology} from './topology'

/**
 * One geometry for several regions of a partition (#98, `/content/union`): a gang's turf from
 * the districts it holds, a realm's extent at one date, an overlay drawn over a map. Unlike
 * `dissolveRegions`, which gives each region one group and returns a layer, the groups here may
 * share regions (turfs overlap), and each comes back as a geometry, not a region.
 *
 * The regions must form a clean partition of their own frame (`checkRegionTopology` finds no
 * overlap or T-junction; `repairRegionLayer` makes one): the union is made from the shared arcs,
 * so a border between two members disappears, every outline vertex is a source vertex, and two
 * unions that meet share their boundary exactly. Parts that only touch at a point stay separate
 * polygons, and ground enclosed by members but not in any becomes a hole. The topology is built
 * once for all groups. Inputs are never modified.
 */
export interface UnionOptions extends TopologyOptions {}

function unionIn(topology: RegionTopology, ids: readonly string[], name: string): Polygon | MultiPolygon | null {
  const source = topology.layers[0], wanted = new Set(ids)
  const found = new Set<string>()
  const members = source.regions.filter(region => {
    if (!wanted.has(region.id) || found.has(region.id)) return false
    found.add(region.id)
    return true
  })
  for (const id of wanted) if (!found.has(id)) throw new RangeError(`unionRegions: ${name}: no region ${id} in layer ${source.id}`)
  if (!members.length) return null
  const merged = dissolveTopologyLayer({...topology, layers: [{...source, regions: members}]}, 0, {group: () => name}).regions[0]
  return merged ? topologyGeometry(topology, merged) : null
}

/** The union of some regions of a layer as one Polygon or MultiPolygon (null for no regions). */
export function unionRegions(layer: RegionLayer, ids: readonly string[], options: UnionOptions = {}): Polygon | MultiPolygon | null {
  return unionIn(buildRegionTopology(layer, {tolerance: options.tolerance, ringStarts: false}), ids, 'union')
}

/** The union of each group (groups may share regions), in the order of `groups`. */
export function unionRegionGroups(layer: RegionLayer, groups: Readonly<Record<string, readonly string[]>>, options: UnionOptions = {}): Map<string, Polygon | MultiPolygon | null> {
  const topology = buildRegionTopology(layer, {tolerance: options.tolerance, ringStarts: false})
  const out = new Map<string, Polygon | MultiPolygon | null>()
  for (const name in groups) out.set(name, unionIn(topology, groups[name], name))
  return out
}

export {nestRings, linkDirectedEdges, type NestRingsOptions} from '../geometry/nestRings'
