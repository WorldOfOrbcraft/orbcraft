import {geoDistance, geoInterpolate} from 'd3-geo'
import type {FeatureCollection, MultiPolygon, Polygon} from 'geojson'
import {wrapLongitude} from '../core/projection'
import type {LonLat, Planet, VectorFeature, VectorLayer} from '../core/types'
import {sphericalMapCollection} from '../geometry/projectionGeometry'
import {sampleElevation, type ElevationGridView} from '../terrain/grid'

interface NamedFeature {id: string; label?: string}
export interface ChoroplethRegion extends NamedFeature {
  geometry: Polygon | MultiPolygon
  value: number | null
}

export interface ChoroplethStyle {
  /** Ascending lower bounds for every class after the first. */
  thresholds: readonly number[]
  colors: readonly string[]
  noDataColor: string
  stroke?: string
}

/** Display polygons use their smaller spherical interpretation, with holes preserved. */
export function choroplethLayer(id: string, regions: readonly ChoroplethRegion[], style: ChoroplethStyle): VectorLayer {
  const {thresholds, colors, noDataColor, stroke} = style
  if (colors.length !== thresholds.length + 1 || thresholds.some((value, i) => !Number.isFinite(value) || (i > 0 && value <= thresholds[i - 1]))) {
    throw new Error('Choropleth thresholds must increase and have one fewer entry than colors')
  }
  const source: FeatureCollection<Polygon | MultiPolygon> = {
    type: 'FeatureCollection',
    features: regions.map(({geometry}) => ({type: 'Feature', geometry, properties: null})),
  }
  const display = sphericalMapCollection(source)
  return {id, visible: true, features: regions.map(({id, label, value}, i) => ({
    id, label, geometry: display.features[i].geometry, stroke,
    fill: value === null || !Number.isFinite(value) ? noDataColor : colors[thresholds.filter(threshold => value >= threshold).length],
  }))}
}

export interface GreatCircleRoute extends NamedFeature {
  from: LonLat
  to: LonLat
  color?: string
}

const radiansPerDegree = Math.PI / 180

/** Surface arcs follow the shorter great circle. Supply intermediate waypoints for antipodal routes. */
export function greatCircleArcLayer(id: string, routes: readonly GreatCircleRoute[], stepDegrees = 3): VectorLayer {
  if (!Number.isFinite(stepDegrees) || stepDegrees < 0.1 || stepDegrees > 180) throw new Error('Arc step must be 0.1 to 180 degrees')
  return {id, visible: true, features: routes.map(({id, label, color, from, to}) => {
    const interpolate = geoInterpolate(from, to), distance = geoDistance(from, to)
    if (Math.PI - distance < 1e-10) throw new Error(`Route ${id} needs a waypoint between antipodal locations`)
    const segments = Math.max(1, Math.ceil(distance / (stepDegrees * radiansPerDegree)))
    const coordinates = [[...from], ...Array.from({length: segments - 1}, (_, i) => interpolate((i + 1) / segments)), [...to]]
    return {id, label, geometry: {type: 'LineString', coordinates}, stroke: color ?? '#f2ba67', width: 2.5}
  })}
}

/** Velocity in surface metres per second along local east and north. Null represents absent coverage. */
export type FlowField = (position: LonLat) => readonly [eastMps: number, northMps: number] | null
export interface FlowSeed extends NamedFeature {position: LonLat}
export interface FlowOptions {steps: number; stepSeconds: number; color?: string}

export function gridFlowField(east: ElevationGridView, north: ElevationGridView): FlowField {
  return ([lon, lat]) => {
    const u = sampleElevation(east, lon, lat), v = sampleElevation(north, lon, lat)
    return u === null || v === null ? null : [u, v]
  }
}

function destination([lon, lat]: LonLat, bearing: number, angle: number): LonLat {
  const latitude = lat * radiansPerDegree
  const sinLat = Math.sin(latitude), cosLat = Math.cos(latitude)
  const sinAngle = Math.sin(angle), cosAngle = Math.cos(angle)
  // Rotate in the local tangent direction, keeping the basis well-defined at the poles.
  const north = Math.cos(bearing) * sinAngle
  const x = cosLat * cosAngle - sinLat * north
  const y = Math.sin(bearing) * sinAngle
  const z = sinLat * cosAngle + cosLat * north
  return [wrapLongitude(lon + Math.atan2(y, x) / radiansPerDegree), Math.atan2(z, Math.hypot(x, y)) / radiansPerDegree]
}

function bearing(from: LonLat, to: LonLat): number {
  const startLat = from[1] * radiansPerDegree, endLat = to[1] * radiansPerDegree
  const deltaLon = (to[0] - from[0]) * radiansPerDegree
  return Math.atan2(Math.sin(deltaLon) * Math.cos(endLat), Math.cos(startLat) * Math.sin(endLat) - Math.sin(startLat) * Math.cos(endLat) * Math.cos(deltaLon))
}

/** Trace static streamlines by sampling the current position at each step. Missing or calm cells end a path. */
export function flowLayer(id: string, planet: Pick<Planet, 'radiusM'>, seeds: readonly FlowSeed[], field: FlowField, options: FlowOptions): VectorLayer {
  const {stepSeconds, steps, color = '#70dfd2'} = options
  if (!Number.isInteger(steps) || steps < 1 || !Number.isFinite(stepSeconds) || stepSeconds <= 0 || !Number.isFinite(planet.radiusM) || planet.radiusM <= 0) {
    throw new Error('Flow requires positive steps, seconds and planet radius')
  }
  const features: VectorFeature[] = []
  for (const {id, label, position} of seeds) {
    const trace: LonLat[] = [[...position]]
    let current = trace[0]
    for (let i = 0; i < steps; i++) {
      const velocity = field(current)
      if (!velocity) break
      const [east, north] = velocity
      const angle = Math.hypot(east, north) * stepSeconds / planet.radiusM
      if (!Number.isFinite(angle) || angle === 0) break
      if (angle >= Math.PI) throw new Error(`Flow ${id} crosses half the planet in one step; lower stepSeconds`)
      current = destination(current, Math.atan2(east, north), angle)
      trace.push(current)
    }
    if (trace.length < 2) continue
    const previous = trace[trace.length - 2]
    const reverse = bearing(current, previous), headLength = Math.min(2.5 * radiansPerDegree, geoDistance(current, previous) * 0.7)
    const head = [destination(current, reverse - Math.PI / 5, headLength), current, destination(current, reverse + Math.PI / 5, headLength)]
    features.push({id, label, stroke: color, width: 2, geometry: {type: 'MultiLineString', coordinates: [trace, head]}})
  }
  return {id, visible: true, features}
}
