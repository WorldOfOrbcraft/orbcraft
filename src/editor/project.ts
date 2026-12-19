import type {Camera, Planet, VectorLayer} from '../core/types'
import {definePlanet} from '../core/types'
import {defineElevationGrid, type ElevationGrid} from '../core/elevationGrid'
import {resolveQuality, type QualityOptions} from '../core/quality'
import {coreProjectionIds, extendedProjectionIds} from '../core/projectionIds'
export interface StudioSettings {backend: 'three' | 'canvas'; projection: import('../core/types').ProjectionId; lod: 'sphere' | 'quadtree'; seaLevelM: number; exaggeration: number; seed: number; scalar: boolean; classes: boolean; timeMyr: number; drift: boolean; quality?: QualityOptions}
export interface WorldProject {version: 1; name: string; planet: Planet; camera: Camera; layers: VectorLayer[]; terrain: ElevationGrid; notes: string; referenceUrls: string[]; settings?: StudioSettings}
export function encodeProject(project: WorldProject): string {return JSON.stringify({...project, terrain: {...project.terrain, values: Array.from(project.terrain.values, value => Number.isFinite(value) ? value : null)}}, null, 2)}
export function decodeProject(text: string): WorldProject {
  const value = JSON.parse(text)
  if (value.version !== 1 || typeof value.name !== 'string' || !Array.isArray(value.layers) || !value.terrain || !Array.isArray(value.terrain.values) || !value.camera || !['longitude', 'latitude', 'zoom'].every(key => Number.isFinite(value.camera[key])) || typeof value.notes !== 'string' || !Array.isArray(value.referenceUrls)) throw Error('Invalid Orbcraft project schema')
  const ids = new Set<string>()
  for (const layer of value.layers) {
    if (typeof layer.id !== 'string' || ids.has(layer.id) || typeof layer.visible !== 'boolean' || !Array.isArray(layer.features)) throw Error('Invalid or duplicate vector layer')
    ids.add(layer.id)
    for (const feature of layer.features) {
      if (typeof feature.id !== 'string' || !feature.geometry) throw Error('Invalid vector feature')
      validateGeometry(feature.geometry)
    }
  }
  if (value.terrain.values.some((v: unknown) => v !== null && (typeof v !== 'number' || !Number.isFinite(v)))) throw Error('Invalid terrain values')
  if (value.settings) {const s = value.settings; if (!['three', 'canvas'].includes(s.backend) || !['sphere', 'quadtree'].includes(s.lod) || !isProjectionId(s.projection) || !['seaLevelM', 'exaggeration', 'seed', 'timeMyr'].every(key => Number.isFinite(s[key])) || !['scalar', 'classes', 'drift'].every(key => typeof s[key] === 'boolean') || s.exaggeration < 0) throw Error('Invalid studio settings')}
  if (value.settings?.quality) resolveQuality(value.settings.quality)
  return {...value, planet: definePlanet(value.planet), terrain: defineElevationGrid({...value.terrain, values: Float32Array.from(value.terrain.values, (v: number | null) => v === null ? NaN : v)})}
}
function validateGeometry(geometry: {type: string; coordinates?: unknown; geometries?: unknown[]}) {
  if (geometry.type === 'GeometryCollection') {if (!Array.isArray(geometry.geometries)) throw Error('Invalid geometry collection'); for (const child of geometry.geometries) validateGeometry(child as typeof geometry); return}
  const depths: Record<string, number> = {Point: 0, MultiPoint: 1, LineString: 1, MultiLineString: 2, Polygon: 2, MultiPolygon: 3}, depth = depths[geometry.type]
  if (depth === undefined) throw Error('Unsupported geometry type')
  function visit(value: unknown, d: number) {if (!Array.isArray(value)) throw Error('Invalid coordinates'); if (!d) {if (value.length < 2 || !value.every(Number.isFinite) || Math.abs(value[1]) > 90) throw Error('Invalid position')} else for (const child of value) visit(child, d - 1)}
  visit(geometry.coordinates, depth)
}
export {EditHistory} from './history'

// Built on first use: a spread at the top of the module stays in every bundle that imports from it.
let knownIds: ReadonlySet<string> | undefined
/** Whether a value names a projection of the catalogue or a custom one (`custom:<name>`); it need not be registered yet. */
export function isProjectionId(value: unknown): value is import('../core/types').ProjectionId {
  return typeof value === 'string' && ((knownIds ??= new Set([...coreProjectionIds, ...extendedProjectionIds])).has(value) || /^custom:.+/.test(value))
}
