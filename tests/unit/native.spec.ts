import {test, expect} from 'bun:test'
import {renderTerrain} from '../../dist/terrain.js'
import {reconstructPlateDrift} from '../../dist/simulation.js'

test('terrain paints valid nodes and leaves missing samples transparent', () => {
  const frame = {id: 1, width: 1, height: 1, viewport: {width: 200, height: 100},
    camera: {longitude: 0, latitude: 0, zoom: 1}, projection: 'orthographic' as const,
    planet: {id: 'test', name: 'Test', coordinates: 'body-fixed-east-north-degrees' as const, radiusM: 4200000}, style: {seaLevelM: 0, exaggeration: 1, hillshade: true}}
  const grid = {width: 3, height: 3, bounds: [-180,-90,180,90] as [number, number, number, number], values: new Float32Array(9).fill(600), noData: -9999}
  expect([...renderTerrain(grid, frame)]).toEqual([129,151,100,255])
  grid.values[4] = grid.noData
  expect([...renderTerrain(grid, frame)]).toEqual([0,0,0,0])
})

test('rigid eastward drift inverse-samples the reference grid across the seam', () => {
  const grid = {width: 5, height: 3, bounds: [-180,-90,180,90] as [number, number, number, number], values: Float32Array.from([0,0,0,0,0, 1,2,3,4,1, 0,0,0,0,0])}
  const plate = {id: 'p', center: [0,0] as [number, number], pole: [0,90] as [number, number], degreesPerMyr: 90}
  const result = reconstructPlateDrift(grid, [], [plate], 1)
  expect([...result.terrain.values.slice(5,10)]).toEqual([4,1,2,3,4])
})

