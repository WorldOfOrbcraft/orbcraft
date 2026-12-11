// `./editor/check` (0.18.0): the editor's edits checked and repaired by `./content`'s partition topology
// (`checkRegionTopology`, `repairRegionLayer`), for `VectorEditorOptions.check`. An entry of its own: an editor that
// does not check carries none of `./content`.
//
// The polygons of the features are read as the regions of one partition, in their own coordinates as a plane (as
// `./content` reads a frame: degrees of longitude and latitude on the sphere, which suits regions away from the
// antimeridian and the poles). Lines and points are not checked.
import type {VectorFeature} from '../core/types'
import type {Region, RegionLayer} from '../content/types'
import {checkRegionTopology, type TopologyProblem} from '../content/regions'
import {repairRegionLayer, type RepairOptions, type RepairReport} from '../content/repair'
import type {EditCheck, EditProblem} from './controller'
import type {VectorCommand} from './vector'

export interface TopologyCheckOptions {
  /** Vertices closer than this are one vertex (frame units). Default 1e-9. */
  tolerance?: number
  /** The features that form the partition. Default every Polygon and MultiPolygon. */
  only?(feature: VectorFeature): boolean
  /** Which problems count. Default every kind `checkRegionTopology` finds that geometry can have (not `parent`, `adjacency`). */
  kinds?: readonly TopologyProblem['kind'][]
  /** Report only problems of the features an edit changed (and those they meet). Default true. */
  changedOnly?: boolean
}
const GEOMETRY: readonly TopologyProblem['kind'][] = ['degenerate', 'self-intersection', 'overlap', 't-junction', 'duplicate']

/** The polygons of the features as a region layer (inputs are not copied, nor changed). */
export function featuresAsRegions(features: readonly VectorFeature[], only?: (feature: VectorFeature) => boolean): RegionLayer {
  const regions: Region[] = []
  for (const feature of features) {
    const geometry = feature.geometry
    if ((geometry.type === 'Polygon' || geometry.type === 'MultiPolygon') && (!only || only(feature))) regions.push({id: feature.id, name: {en: feature.label ?? feature.id}, geometry})
  }
  return {id: 'edit', title: {en: 'edit'}, regions, claims: []}
}

/**
 * A check of the partition the polygons form (`checkRegionTopology`): crossings, overlaps, T-junctions (a vertex of
 * one region on another's edge without a vertex there: the border no longer shared), slivers. With
 * `VectorEditorOptions.checkPolicy: 'reject'` an edit that breaks the partition is not taken. Costs a check of the
 * whole partition per step of the history (the edits of a drag are one step).
 */
export function topologyCheck(options: TopologyCheckOptions = {}): EditCheck {
  const kinds = options.kinds ?? GEOMETRY
  return (features, changed) => {
    const problems = checkRegionTopology(featuresAsRegions(features, options.only), {tolerance: options.tolerance})
    const touched = new Set(changed), out: EditProblem[] = []
    for (const p of problems) {
      if (!kinds.includes(p.kind)) continue
      if (options.changedOnly !== false && !touched.has(p.region) && !(p.other && touched.has(p.other))) continue
      out.push({featureId: p.region, code: p.kind, message: p.message, other: p.other})
    }
    return out
  }
}

/**
 * Repairs the partition the polygons form (`repairRegionLayer`: snapping, noding, untwisting, overlaps given up) and
 * returns the repair as one command for `editor.execute` (a step of the history) with the report; the command is null
 * when nothing changed. The features given are not changed.
 */
export function repairFeatures(features: readonly VectorFeature[], options: RepairOptions & {only?(feature: VectorFeature): boolean} = {}): {command: VectorCommand | null; report: RepairReport} {
  const {only, ...repair} = options
  const {layer, report} = repairRegionLayer(featuresAsRegions(features, only), repair)
  const byId = new Map(features.map(f => [f.id, f]))
  const replace: VectorFeature[] = [], kept = new Set(layer.regions.map(r => r.id)), remove: string[] = []
  for (const id of report.changed) {
    const region = layer.regions.find(r => r.id === id)
    if (region) replace.push({...byId.get(id)!, geometry: region.geometry})
  }
  for (const region of featuresAsRegions(features, only).regions) if (!kept.has(region.id)) remove.push(region.id)
  return {command: replace.length || remove.length ? {type: 'replace-features', replace, remove} : null, report}
}
