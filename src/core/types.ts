import type { Geometry } from './geojson'

export type LonLat = [longitude: number, latitude: number]
export type Pixel = [x: number, y: number]
export type Bounds = [west: number, south: number, east: number, north: number]
export interface Viewport {width: number; height: number}
export type CoreProjectionId = typeof import('./projectionIds').coreProjectionIds[number]
export type ExtendedProjectionId = typeof import('./projectionIds').extendedProjectionIds[number]
/** A core projection, one of `./projections` (usable once registered) or one an application registers as `custom:<name>`. */
export type ProjectionId = CoreProjectionId | ExtendedProjectionId | `custom:${string}`
export interface Camera {
  longitude: number
  latitude: number
  zoom: number
  /**
   * 0.18.0: the compass direction, in degrees clockwise from north, that points up on the screen (0 or absent: north
   * up; 90: east up, the map turned a quarter turn anticlockwise). Read only by camera models that turn the view
   * (`rotatingCameras` of `./view/interact`); every other function ignores it, as before. On a plane frame "north" is +y.
   */
  bearing?: number
}
export interface ZoomLimits {min: number; max: number}
export const DEFAULT_ZOOM_LIMITS: Readonly<ZoomLimits> = {min: 0, max: 14}
export interface Planet {
  id: string
  name: string
  radiusM: number
  coordinates: 'body-fixed-east-north-degrees'
}
export interface VectorFeature {
  id: string
  geometry: Geometry
  label?: string
  fill?: string
  stroke?: string
  width?: number
  radius?: number
  opacity?: number
}
export interface VectorLayer {id: string; visible: boolean; features: readonly VectorFeature[]}
export interface MapSelection {layerId: string; featureId: string; position: LonLat}

/** Validate external planet definitions once, at the data boundary. */
export function definePlanet(planet: Planet): Planet {
  if (!planet.id || !planet.name || !Number.isFinite(planet.radiusM) || planet.radiusM <= 0 || planet.coordinates !== 'body-fixed-east-north-degrees') {
    throw new Error('Planet requires an id, name, positive radiusM and a supported coordinate convention')
  }
  return {...planet}
}
export interface ElevationGridView {
  width: number
  height: number
  /** Row-major nodes, north to south; bounding endpoints are included. Metres. */
  values: ArrayLike<number>
  bounds: Bounds
  noData?: number
}
export interface GridRegion {x: number; y: number; width: number; height: number}
/** Owned editable storage; sampling also accepts existing scientific integer grids. */
export interface ElevationGrid extends ElevationGridView {values: Float32Array; dirtyRegion?: GridRegion}
export interface GridRun {start: number; count: number}
