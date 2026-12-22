// GeoJSON shapes used by Orbcraft. Positions remain arrays for caller compatibility.
export type Position = number[]

export type BBox = [number, number, number, number] | [number, number, number, number, number, number]

export interface GeoJsonObject {
  type: Geometry['type'] | 'Feature' | 'FeatureCollection'
  bbox?: BBox | undefined
}

export interface Point extends GeoJsonObject {
  type: 'Point'
  coordinates: Position
}

export interface MultiPoint extends GeoJsonObject {
  type: 'MultiPoint'
  coordinates: Position[]
}

export interface LineString extends GeoJsonObject {
  type: 'LineString'
  coordinates: Position[]
}

export interface MultiLineString extends GeoJsonObject {
  type: 'MultiLineString'
  coordinates: Position[][]
}

export interface Polygon extends GeoJsonObject {
  type: 'Polygon'
  coordinates: Position[][]
}

export interface MultiPolygon extends GeoJsonObject {
  type: 'MultiPolygon'
  coordinates: Position[][][]
}

export interface GeometryCollection<G extends Geometry = Geometry> extends GeoJsonObject {
  type: 'GeometryCollection'
  geometries: G[]
}

export type Geometry = Point | MultiPoint | LineString | MultiLineString | Polygon | MultiPolygon | GeometryCollection

// Preserve the permissive default properties type used by existing callers.
export type GeoJsonProperties = Record<string, any> | null

export interface Feature<G extends Geometry | null = Geometry, P = GeoJsonProperties> extends GeoJsonObject {
  type: 'Feature'
  geometry: G
  id?: string | number | undefined
  properties: P
}

export interface FeatureCollection<G extends Geometry | null = Geometry, P = GeoJsonProperties> extends GeoJsonObject {
  type: 'FeatureCollection'
  features: Feature<G, P>[]
}
