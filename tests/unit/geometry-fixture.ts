import type {Geometry} from '../../src/core/geojson'

type Shape = Exclude<Geometry, GeoJSON.GeometryCollection>

/** Fail at the fixture boundary when an edit or decoder changes the geometry kind. */
export function coordinatesOf<K extends Shape['type']>(geometry: Geometry, kind: K) {
  if (geometry.type !== kind) throw new Error(`Expected ${kind}, received ${geometry.type}`)
  return (geometry as Extract<Shape, {type: K}>).coordinates as Extract<Shape, {type: K}>['coordinates']
}
