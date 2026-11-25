import {expect, it} from 'vitest'
import type {VectorLayer} from '../../src/core/types'
import {reconstructPlateDrift, type KinematicPlate} from '../../src/simulation/tectonics'
import {sampleElevation, type ElevationGrid} from '../../src/terrain/grid'

const terrain: ElevationGrid = {
  width: 37, height: 19, bounds: [-180, -90, 180, 90],
  values: Float32Array.from({length: 37 * 19}, (_, i) => (i % 37) % 36),
}
const plates: KinematicPlate[] = [
  {id: 'west', center: [-90, 0], pole: [0, 90], degreesPerMyr: 1},
  {id: 'east', center: [90, 0], pole: [0, 90], degreesPerMyr: -1},
]
const layers: VectorLayer[] = [
  {id: 'labels', visible: true, features: [{id: 'duplicate', geometry: {type: 'Point', coordinates: [-90, 0, 500]}}]},
  {id: 'paths', visible: false, features: [{id: 'duplicate', geometry: {type: 'LineString', coordinates: [[90, 0], [100, 0]]}}]},
]

it('moves terrain and feature anchors together irrespective of layer order, visibility, and duplicate feature IDs', () => {
  const result = reconstructPlateDrift(terrain, layers, plates, 20)
  const point = result.layers[0].features[0]
  const path = result.layers[1].features[0]
  expect([point.id, path.id]).toEqual(['duplicate', 'duplicate'])
  expect(result.layers[1].visible).toBe(false)
  if (point.geometry.type !== 'Point' || path.geometry.type !== 'LineString') throw Error('Unexpected geometry')
  expect(point.geometry.coordinates[0]).toBeCloseTo(-70)
  expect(point.geometry.coordinates[2]).toBe(500)
  expect(path.geometry.coordinates[0][0]).toBeCloseTo(70)
  expect(path.geometry.coordinates[1][0]).toBeCloseTo(80)
  expect(sampleElevation(result.terrain, -70, 0)).toBeCloseTo(sampleElevation(terrain, -90, 0)!)
  expect(sampleElevation(result.terrain, 70, 0)).toBeCloseTo(sampleElevation(terrain, 90, 0)!)
  const reversed = reconstructPlateDrift(terrain, [...layers].reverse(), plates, 20)
  expect(reversed.layers.reverse()).toEqual(result.layers)
  expect(reversed.terrain.values).toEqual(result.terrain.values)
})

it('reconstructs signed time from the unchanged source and preserves data gaps across the seam', () => {
  const original = terrain.values.slice()
  const reference = reconstructPlateDrift(terrain, layers, plates, 0)
  expect(reference.terrain).toBe(terrain)
  expect(reference.layers).toBe(layers)
  const past = reconstructPlateDrift(terrain, layers, plates, -20)
  expect(sampleElevation(past.terrain, -110, 0)).toBeCloseTo(sampleElevation(terrain, -90, 0)!)
  expect(sampleElevation(past.terrain, 0, 0)).toBeNull()
  const future = reconstructPlateDrift(terrain, layers, plates, 20)
  expect(sampleElevation(future.terrain, -180, 0)).toBeNull()
  expect(sampleElevation(future.terrain, 180, 0)).toBeNull()
  expect(terrain.values).toEqual(original)
  expect(layers[0].features[0].geometry).toEqual({type: 'Point', coordinates: [-90, 0, 500]})
})
