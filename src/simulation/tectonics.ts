import type {Geometry, Position} from 'geojson'
import type {LonLat, Planet, VectorLayer} from '../core/types'
import {sampleElevation, type ElevationGrid} from '../terrain/grid'
export interface PlateMotion {id: string; pole: LonLat; degreesPerMyr: number}
export interface KinematicPlate extends PlateMotion {
  /** Centre of this plate's spherical Voronoi cell at the authored epoch. */
  center: LonLat
}
export interface PlateDriftResult {terrain: ElevationGrid; layers: VectorLayer[]}
type V3 = [number, number, number]
const rad = Math.PI / 180
function vector([lon, lat]: LonLat): V3 {return [Math.cos(lat * rad) * Math.cos(lon * rad), Math.cos(lat * rad) * Math.sin(lon * rad), Math.sin(lat * rad)]}
function cross(a: V3, b: V3): V3 {return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]}
function dot(a: V3, b: V3) {return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]}
function rotation(motion: PlateMotion, timeMyr: number) {
  const axis = vector(motion.pole), angle = motion.degreesPerMyr * timeMyr * rad, c = Math.cos(angle), s = Math.sin(angle)
  return (point: V3): V3 => {
    const cp = cross(axis, point), d = dot(axis, point) * (1 - c)
    return [point[0] * c + cp[0] * s + axis[0] * d, point[1] * c + cp[1] * s + axis[1] * d, point[2] * c + cp[2] * s + axis[2] * d]
  }
}
function coordinates(point: V3): LonLat {
  return [Math.atan2(point[1], point[0]) / rad, Math.atan2(point[2], Math.hypot(point[0], point[1])) / rad]
}
export function rotatePosition(position: LonLat, motion: PlateMotion, timeMyr: number): LonLat {
  if (timeMyr === 0 || motion.degreesPerMyr === 0) return position
  return coordinates(rotation(motion, timeMyr)(vector(position)))
}
export function rotateGeometry(geometry: Geometry, motion: PlateMotion, timeMyr: number): Geometry {
  const point = (p: Position): Position => [...rotatePosition([p[0], p[1]], motion, timeMyr), ...p.slice(2)]
  switch (geometry.type) {
    case 'Point': return {...geometry, coordinates: point(geometry.coordinates)}
    case 'MultiPoint': case 'LineString': return {...geometry, coordinates: geometry.coordinates.map(point)}
    case 'MultiLineString': case 'Polygon': return {...geometry, coordinates: geometry.coordinates.map(line => line.map(point))}
    case 'MultiPolygon': return {...geometry, coordinates: geometry.coordinates.map(polygon => polygon.map(line => line.map(point)))}
    case 'GeometryCollection': return {...geometry, geometries: geometry.geometries.map(child => rotateGeometry(child, motion, timeMyr))}
  }
}
/** Kinematic scenario, positive time moves forward from the authored reference. */
export function reconstructLayers(layers: readonly VectorLayer[], motions: Readonly<Record<string, PlateMotion>>, timeMyr: number): VectorLayer[] {
  return layers.map(layer => ({...layer, features: layer.features.map(feature => motions[feature.id] ? {...feature, geometry: rotateGeometry(feature.geometry, motions[feature.id], timeMyr)} : feature)}))
}

interface PreparedPlate {motion: KinematicPlate; center: V3; inverse: (point: V3) => V3}

function owningPlate(point: V3, plates: readonly PreparedPlate[]) {
  let owner = plates[0], score = -Infinity
  for (const plate of plates) {
    const similarity = dot(point, plate.center)
    if (similarity > score) {owner = plate; score = similarity}
  }
  return owner
}

function firstPosition(geometry: Geometry): Position | undefined {
  switch (geometry.type) {
    case 'Point': return geometry.coordinates.length >= 2 ? geometry.coordinates : undefined
    case 'MultiPoint': case 'LineString': return geometry.coordinates[0]
    case 'MultiLineString': case 'Polygon': return geometry.coordinates.find(line => line.length)?.[0]
    case 'MultiPolygon': return geometry.coordinates.flat().find(line => line.length)?.[0]
    case 'GeometryCollection':
      for (const child of geometry.geometries) {
        const position = firstPosition(child)
        if (position) return position
      }
  }
}

/** A kinematic preview from source data at time zero. Each rigid feature follows the
 * plate under its first reference coordinate. Terrain is inverse-sampled within
 * moving plate footprints. Input order breaks exact ties, overlaps favour the
 * nearest moved centre, and gaps have no elevation data. */
export function reconstructPlateDrift(terrain: ElevationGrid, layers: VectorLayer[], model: readonly KinematicPlate[], timeMyr: number): PlateDriftResult {
  if (timeMyr === 0 || !model.some(plate => plate.degreesPerMyr !== 0)) return {terrain, layers}
  const plates = model.map(motion => ({motion, center: vector(motion.center), inverse: rotation(motion, -timeMyr)}))
  const reconstructedLayers = layers.map(layer => ({...layer, features: layer.features.map(feature => {
    const anchor = firstPosition(feature.geometry)
    if (!anchor) return feature
    const {motion} = owningPlate(vector([anchor[0], anchor[1]]), plates)
    return {...feature, geometry: rotateGeometry(feature.geometry, motion, timeMyr)}
  })}))

  const [west, south, east, north] = terrain.bounds
  const {width, height, bounds} = terrain
  const values = new Float32Array(width * height)
  for (let y = 0; y < height; y++) {
    const latitude = north - y / (height - 1) * (north - south)
    for (let x = 0; x < width; x++) {
      const longitude = west + x / (width - 1) * (east - west)
      const destination = vector([east - west === 360 && x === width - 1 ? west : longitude, latitude])
      let heightM = NaN, best = -Infinity
      for (const plate of plates) {
        const source = plate.inverse(destination), score = dot(source, plate.center)
        if (score <= best || owningPlate(source, plates) !== plate) continue
        best = score
        const [lon, lat] = coordinates(source)
        heightM = sampleElevation(terrain, lon, lat) ?? NaN
      }
      values[y * width + x] = heightM
    }
  }
  return {terrain: {width, height, bounds, values}, layers: reconstructedLayers}
}
export function boundaryMotion(planet: Planet, point: LonLat, normalTowardB: V3, a: PlateMotion, b: PlateMotion) {
  const p = vector(point)
  const velocity = (motion: PlateMotion) => cross(vector(motion.pole).map(value => value * motion.degreesPerMyr * rad * planet.radiusM / 1e6) as V3, p)
  const va = velocity(a), vb = velocity(b), relative = vb.map((value, i) => value - va[i]) as V3
  const normal = normalTowardB.map((value, i) => value - dot(normalTowardB, p) * p[i]) as V3, length = Math.hypot(...normal)
  if (!length) throw Error('Boundary normal must have a tangent component')
  const openingMPerYear = dot(relative, normal) / length
  return {openingMPerYear, speedMPerYear: Math.hypot(...relative), kind: Math.abs(openingMPerYear) < 1e-6 ? 'transform' as const : openingMPerYear > 0 ? 'divergent' as const : 'convergent' as const}
}
