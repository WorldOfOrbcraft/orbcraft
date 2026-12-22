// Topology-keeping edits of a pack's region layers (0.49): split a region along a cut, merge two neighbours, reshape a
// border, with snapping. The geometry is worked out by the editor's topology edits (`./topology`: shared vertices and
// borders move together) on the layer's regions read as features; the result is a pack edit (`EditOp`) and the
// partition is checked before and after with `checkRegionTopology`, the check `validateContentPack` runs: an edit that
// brings a problem the layer did not have is refused (or, with `policy: 'report'`, returned with it).
import type {Geometry, Position} from '../core/geojson'
import type {VectorFeature} from '../core/types'
import {PACK_KEYS, applyDocOps, getAt, sameDocValue, setOp, type DocOp} from '../content/docPath'
import {checkRegionTopology, regionAdjacency, type TopologyOptions, type TopologyProblem} from '../content/regions'
import type {ContentPack, LocalizedText, Region, RegionLayer} from '../content/types'
import type {EditSurface} from './plane'
import {fixWinding} from './validate'
import type {EditOp} from './session'
import {joinRegions, reshapeBorder, snapPosition, splitRegion} from './topology'
import type {VectorCommand} from './vector'

export interface RegionEditOptions extends TopologyOptions {
  /** What the coordinates lie on. Default `sphere` (longitude and latitude). */
  surface?: EditSurface
  /** Snap distance in coordinate units: ends go to vertices (or onto borders) and path vertices to vertices within it. Default 0. */
  snap?: number
  /** `reject` (default): throw `RegionEditError` when the edit brings topology problems; `report`: return them. */
  policy?: 'reject' | 'report'
}
export interface RegionEditResult {
  edit: EditOp
  /** Problems of the layer after the edit that it did not have before (`checkRegionTopology`). */
  problems: TopologyProblem[]
  /** Regions whose boundary changed, were added or removed. */
  changed: string[]
}
/** An edit refused because it brings topology problems. */
export class RegionEditError extends Error {
  constructor(readonly problems: readonly TopologyProblem[]) {
    super(`The edit breaks the partition: ${problems.slice(0, 3).map(p => p.message).join('; ')}${problems.length > 3 ? ` (+${problems.length - 3} more)` : ''}`)
    this.name = 'RegionEditError'
  }
}

function layerOf(pack: ContentPack, layerId: string): RegionLayer {
  const layer = getAt(pack, ['regionLayers', layerId], PACK_KEYS) as RegionLayer | undefined
  if (!layer) throw new RangeError(`No region layer ${layerId}`)
  return layer
}
/**
 * The regions as features wound as the editor's topology edits read them (`fixWinding`: on the sphere d3's, where a
 * ring's inside is on its right), and the ids of those whose winding that turned: their edited boundaries are turned
 * back, so a layer keeps the winding it was written with.
 */
function featuresOf(layer: RegionLayer, surface: EditSurface): {features: VectorFeature[]; turned: Set<string>} {
  const turned = new Set<string>()
  const features = layer.regions.map(r => {
    const geometry = fixWinding(r.geometry, surface)
    if (geometry !== r.geometry && !sameDocValue(geometry, r.geometry)) turned.add(r.id)
    return {id: r.id, geometry}
  })
  return {features, turned}
}
function unturn(geometry: Geometry, turn: boolean): Region['geometry'] {
  if (!turn) return geometry as Region['geometry']
  const back = (rings: Position[][]) => rings.map(ring => ring.slice().reverse())
  if (geometry.type === 'Polygon') return {...geometry, coordinates: back(geometry.coordinates)}
  if (geometry.type === 'MultiPolygon') return {...geometry, coordinates: geometry.coordinates.map(back)}
  throw new Error(`A region cannot be a ${geometry.type}`)
}
const signature = (p: TopologyProblem) => `${p.kind}|${p.region}|${p.other ?? ''}|${p.message}`

/**
 * Turns a `replace-features` command over the layer's regions into pack edits: changed boundaries, removed regions
 * (highest index first), added regions (each after the one named), then the edits `more` adds. The layer's declared
 * adjacency, when it has one, is brought up to date.
 */
function commandEdits(pack: ContentPack, layerId: string, command: VectorCommand, turned: ReadonlySet<string>, label: string, added: (feature: VectorFeature) => Region, options: RegionEditOptions, more: (next: ContentPack) => DocOp[] = () => []): RegionEditResult {
  if (command.type !== 'replace-features') throw new Error('Unexpected command')
  const layer = layerOf(pack, layerId), base = ['regionLayers', layerId, 'regions'] as const
  const ops: DocOp[] = [], changed: string[] = []
  for (const feature of command.replace ?? []) {
    const region = layer.regions.find(r => r.id === feature.id)
    if (!region) throw new RangeError(`No region ${feature.id}`)
    const geometry = unturn(feature.geometry, turned.has(feature.id))
    if (sameDocValue(region.geometry, geometry)) continue
    ops.push(setOp(pack, [...base, feature.id, 'geometry'], geometry, PACK_KEYS))
    changed.push(feature.id)
  }
  const removed = (command.remove ?? []).map(id => ({id, index: layer.regions.findIndex(r => r.id === id)})).sort((a, b) => b.index - a.index)
  for (const {id, index} of removed) {
    if (index < 0) throw new RangeError(`No region ${id}`)
    ops.push({op: 'remove', path: [...base, id], index, prior: layer.regions[index]})
    changed.push(id)
  }
  let state = applyDocOps(pack, ops, {keys: PACK_KEYS})
  for (const {feature, after} of command.add ?? []) {
    const regions = layerOf(state, layerId).regions
    const index = after === undefined ? regions.length : regions.findIndex(r => r.id === after) + 1
    const op: DocOp = {op: 'insert', path: [...base, feature.id], index, value: added(feature)}
    ops.push(op)
    state = applyDocOps(state, [op], {keys: PACK_KEYS})
    changed.push(feature.id)
  }
  const extra = more(state)
  ops.push(...extra)
  state = applyDocOps(state, extra, {keys: PACK_KEYS})
  const next = layerOf(state, layerId)
  if (layer.adjacency) {
    const computed = Object.fromEntries([...regionAdjacency(next, options)].map(([id, list]) => [id, [...list].sort()]).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
    if (!sameDocValue(computed, next.adjacency)) ops.push(setOp(state, ['regionLayers', layerId, 'adjacency'], computed, PACK_KEYS))
  }
  const before = new Set(checkRegionTopology(layer, options).map(signature))
  const ignore = layer.adjacency ? new Set(['adjacency']) : new Set<string>()
  const problems = checkRegionTopology(next, options).filter(p => !before.has(signature(p)) && !ignore.has(p.kind))
  if (problems.length && options.policy !== 'report') throw new RegionEditError(problems)
  return {edit: {op: 'group', label, ops}, problems, changed}
}

/**
 * Splits a region of a layer in two along `cut` (`splitRegion`): its ends on the boundary (snapped there with
 * `snap`; an end on a border adds the vertex to the region across it too), its other vertices inside. The region
 * keeps its id and fields; `region` names the other piece (`id`, and `name`, default the region's), which takes the
 * region's other fields (kind, parent, placement, attributes) and none of its ref, claims or provenance.
 */
export function splitPackRegion(pack: ContentPack, layerId: string, regionId: string, cut: readonly Position[], region: {id: string; name?: LocalizedText} & Partial<Omit<Region, 'geometry'>>, options: RegionEditOptions = {}): RegionEditResult {
  const layer = layerOf(pack, layerId), source = layer.regions.find(r => r.id === regionId)
  if (!source) throw new RangeError(`No region ${regionId} in ${layerId}`)
  if (layer.regions.some(r => r.id === region.id)) throw new RangeError(`Layer ${layerId} has a region ${region.id} already`)
  const surface = options.surface ?? 'sphere', {features, turned} = featuresOf(layer, surface)
  let path = cut.map(p => [p[0], p[1]] as Position)
  if (options.snap && path.length >= 2) {
    const own = features.filter(f => f.id === regionId)
    path = path.map((p, i) => snapPosition(i === 0 || i === path.length - 1 ? own : features, p, options.snap!, surface).position)
  }
  const command = splitRegion(features, regionId, path, region.id, {surface, ...(options.snap ? {tolerance: options.snap} : {})})
  const {ref: _ref, claims: _claims, provenance: _provenance, id: _id, name: _name, geometry: _geometry, ...inherited} = source
  return commandEdits(pack, layerId, command, turned, 'split region', feature => ({...inherited, ...region, name: region.name ?? source.name, geometry: unturn(feature.geometry, turned.has(regionId))}), options)
}

/**
 * Merges `absorb` into its neighbour `keep` (`joinRegions`: the border between them goes; they must share one stretch of
 * it). `keep` keeps its id and fields. Region assignments of `absorb` move to `keep` and its child regions take `keep`
 * as parent, unless `assignments: 'keep'` leaves them (they then name a region that is gone).
 */
export function mergePackRegions(pack: ContentPack, layerId: string, keep: string, absorb: string, options: RegionEditOptions & {assignments?: 'move' | 'keep'} = {}): RegionEditResult {
  const layer = layerOf(pack, layerId)
  const surface = options.surface ?? 'sphere', {features, turned} = featuresOf(layer, surface)
  const command = joinRegions(features, keep, absorb, surface)
  return commandEdits(pack, layerId, command, turned, 'merge regions', () => {throw new Error('unexpected region')}, options, next => {
    if (options.assignments === 'keep') return []
    const ops: DocOp[] = []
    for (const assignment of next.regionAssignments ?? []) if (assignment.layer === layerId && assignment.region === absorb) ops.push(setOp(next, ['regionAssignments', assignment.id, 'region'], keep, PACK_KEYS))
    for (const region of layerOf(next, layerId).regions) if (region.parent === absorb) ops.push(setOp(next, ['regionLayers', layerId, 'regions', region.id, 'parent'], keep, PACK_KEYS))
    return ops
  })
}

/**
 * Redraws the border of a region from `from` to `to` along `path` (`reshapeBorder`): the region across the border,
 * and any line drawn along it, get the same new course, so the border stays shared. `direction` picks which way round
 * the ring the replaced stretch runs (default the shorter).
 */
export function reshapePackBorder(pack: ContentPack, layerId: string, regionId: string, from: Position, to: Position, path: readonly Position[], options: RegionEditOptions & {direction?: 'forward' | 'backward' | 'shorter'} = {}): RegionEditResult {
  const layer = layerOf(pack, layerId)
  const surface = options.surface ?? 'sphere', {features, turned} = featuresOf(layer, surface)
  // `direction` is along the ring as the layer stores it, which the editor's winding may have turned.
  const swap = {forward: 'backward', backward: 'forward', shorter: 'shorter'} as const
  const direction = options.direction && turned.has(regionId) ? swap[options.direction] : options.direction
  const command = reshapeBorder(features, regionId, from, to, path, {surface, snap: options.snap, direction})
  return commandEdits(pack, layerId, command, turned, 'reshape border', () => {throw new Error('unexpected region')}, options)
}

/** The problems of a layer of a pack (`checkRegionTopology`), for a check after edits made otherwise. */
export function packLayerProblems(pack: ContentPack, layerId: string, options: TopologyOptions = {}): TopologyProblem[] {
  return checkRegionTopology(layerOf(pack, layerId), options)
}
