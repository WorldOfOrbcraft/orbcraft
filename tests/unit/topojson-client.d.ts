declare module 'topojson-client' {
  type Topology = import('../../src/data/topojson').Topology
  type ObjectGeometry = import('../../src/data/topojson').TopoGeometry
  export function feature(topology: Topology, object: ObjectGeometry): GeoJSON.Feature | GeoJSON.FeatureCollection
  export function mesh(topology: Topology, object?: ObjectGeometry, filter?: import('../../src/data/topojson').MeshFilter): GeoJSON.MultiLineString
}
