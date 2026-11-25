import {definePlanet, sphericalMapCollection, type VectorLayer} from '../src/index'
import {defineElevationGrid} from '../src/terrain/grid'
export const planet = definePlanet({id: 'pelagos', name: 'Pelagos / 佩拉戈斯', radiusM: 4_200_000, coordinates: 'body-fixed-east-north-degrees'})
export function makeTerrain() {
  const width = 361, height = 181, values = new Float32Array(width * height)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const lon = (x - 180) * Math.PI / 180, lat = (90 - y) * Math.PI / 180
    const u = Math.cos(lat) * Math.cos(lon), v = Math.cos(lat) * Math.sin(lon), w = Math.sin(lat)
    values[y * width + x] = 2400 * Math.sin(3 * u + 2 * v) * Math.cos(3 * w - u) + 1700 * Math.cos(5 * v + w) - 900
  }
  return defineElevationGrid({width, height, values, bounds: [-180, -90, 180, 90]})
}
const shapes = sphericalMapCollection({type: 'FeatureCollection', features: [{type: 'Feature', properties: {}, geometry: {type: 'Polygon', coordinates: [[[-35, -15], [10, -20], [28, 15], [-10, 35], [-35, -15]]]}}]})
export const layers: VectorLayer[] = [
  {id: 'regions', visible: true, features: [{id: 'survey', geometry: shapes.features[0].geometry!, fill: '#e2b46533', stroke: '#e2b465', width: 1.5}]},
  {id: 'places', visible: true, features: [{id: 'harbor', geometry: {type: 'Point', coordinates: [0, 10]}, label: '示例地点', fill: '#ffe0a0', stroke: '#102c43', radius: 5}]},
]
