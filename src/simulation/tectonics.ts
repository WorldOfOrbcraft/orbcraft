import type {Geometry, Position} from '../core/geojson'
import type {LonLat, Planet, VectorLayer} from '../core/types'
import {copyGridResult, prepareKernel} from '../native/kernels'
import type {ElevationGrid} from '../core/elevationGrid'
import {RAD as rad} from '../core/angles'
export interface PlateMotion {id: string; pole: LonLat; degreesPerMyr: number}
export interface KinematicPlate extends PlateMotion {
  /** Centre of this plate's spherical Voronoi cell at the authored epoch. */
  center: LonLat
}
export interface PlateDriftResult {terrain: ElevationGrid; layers: VectorLayer[]}
type V3 = [number, number, number]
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
  // One rotation per geometry instead of per vertex.
  const rotate = timeMyr === 0 || motion.degreesPerMyr === 0 ? undefined : positionRotation(motion, timeMyr)
  return rotateWith(geometry, rotate)
}
/** `coordinates(rotation(motion, t)(vector(p)))` fused without intermediate arrays; same arithmetic. */
function positionRotation(motion: PlateMotion, timeMyr: number): (longitude: number, latitude: number) => Position {
  const [ax, ay, az] = vector(motion.pole), angle = motion.degreesPerMyr * timeMyr * rad, c = Math.cos(angle), s = Math.sin(angle)
  return (longitude, latitude) => {
    const px = Math.cos(latitude * rad) * Math.cos(longitude * rad), py = Math.cos(latitude * rad) * Math.sin(longitude * rad), pz = Math.sin(latitude * rad)
    const cx = ay * pz - az * py, cy = az * px - ax * pz, cz = ax * py - ay * px
    const d = (ax * px + ay * py + az * pz) * (1 - c)
    const x = px * c + cx * s + ax * d, y = py * c + cy * s + ay * d, z = pz * c + cz * s + az * d
    return [Math.atan2(y, x) / rad, Math.atan2(z, Math.hypot(x, y)) / rad]
  }
}
function rotateWith(geometry: Geometry, rotate: ((longitude: number, latitude: number) => Position) | undefined): Geometry {
  const point = (p: Position): Position => {
    const moved = rotate ? rotate(p[0], p[1]) : [p[0], p[1]]
    return p.length > 2 ? [moved[0], moved[1], ...p.slice(2)] : moved
  }
  switch (geometry.type) {
    case 'Point': return {...geometry, coordinates: point(geometry.coordinates)}
    case 'MultiPoint': case 'LineString': return {...geometry, coordinates: geometry.coordinates.map(point)}
    case 'MultiLineString': case 'Polygon': return {...geometry, coordinates: geometry.coordinates.map(line => line.map(point))}
    case 'MultiPolygon': return {...geometry, coordinates: geometry.coordinates.map(polygon => polygon.map(line => line.map(point)))}
    case 'GeometryCollection': return {...geometry, geometries: geometry.geometries.map(child => rotateWith(child, rotate))}
  }
}
/** Kinematic scenario, positive time moves forward from the authored reference. */
export function reconstructLayers(layers: readonly VectorLayer[], motions: Readonly<Record<string, PlateMotion>>, timeMyr: number): VectorLayer[] {
  return layers.map(layer => ({...layer, features: layer.features.map(feature => motions[feature.id] ? {...feature, geometry: rotateGeometry(feature.geometry, motions[feature.id], timeMyr)} : feature)}))
}

interface PreparedPlate {motion: KinematicPlate; center: V3}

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
  const plates = model.map(motion => ({motion, center: vector(motion.center)}))
  const reconstructedLayers = layers.map(layer => ({...layer, features: layer.features.map(feature => {
    const anchor = firstPosition(feature.geometry)
    if (!anchor) return feature
    const {motion} = owningPlate(vector([anchor[0], anchor[1]]), plates)
    return {...feature, geometry: rotateGeometry(feature.geometry, motion, timeMyr)}
  })}))

  const {width, height, bounds} = terrain
  const {wasm, args} = prepareKernel(terrain, terrain.values.length, 4 + 5 * model.length)
  args.set(bounds)
  model.forEach((plate, i) => args.set([...plate.center, ...plate.pole, -timeMyr * plate.degreesPerMyr * rad], 4 + i * 5))
  const address = wasm.drift(width, height, terrain.noData ?? NaN)
  const values = copyGridResult(wasm.memory, address, terrain.values.length)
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
