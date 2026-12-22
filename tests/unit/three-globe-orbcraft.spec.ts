import {expect, test} from 'bun:test'
import {PerspectiveCamera} from 'three'
import type {VectorLayer} from '../../src/core/types'
import {applyCamera} from '../../src/three/PlanetObject'
import {createOrbcraftGlobe, setOrbcraftGlobeVectors} from '../../src/integrations/three-globe-orbcraft'

test('Three-only globe renders vector types, replaces layers and preserves input', () => {
  const globe = createOrbcraftGlobe()
  const layers: VectorLayer[] = [{id: 'shown', visible: true, features: [
    {id: 'point', geometry: {type: 'Point', coordinates: [90, 0]}},
    {id: 'line', geometry: {type: 'LineString', coordinates: [[170, 0], [-170, 0]]}},
    {id: 'polygon', geometry: {type: 'Polygon', coordinates: [[[0, 0], [5, 0], [5, 5], [0, 0]]] }},
    {id: 'collection', geometry: {type: 'GeometryCollection', geometries: [{type: 'MultiPoint', coordinates: [[0, 0], [0, 45]]}]}},
  ]}, {id: 'hidden', visible: false, features: [{id: 'hidden-point', geometry: {type: 'Point', coordinates: [0, 0]}}]}]
  const original = JSON.stringify(layers)
  setOrbcraftGlobeVectors(globe, layers)
  expect(globe.vectors.children.length).toBe(5)
  expect(JSON.stringify(layers)).toBe(original)
  const point = globe.vectors.children[0]
  expect(point.type).toBe('Mesh')
  let disposed = 0
  globe.vectors.traverse(object => {const geometry = (object as typeof point & {geometry?: {addEventListener: (type: 'dispose', listener: () => void) => void}}).geometry; geometry?.addEventListener('dispose', () => disposed++)})
  setOrbcraftGlobeVectors(globe, [])
  expect(globe.vectors.children).toHaveLength(0)
  expect(disposed).toBe(5)
  globe.dispose()
})

test('camera faces the requested body-fixed longitude and latitude', () => {
  const camera = new PerspectiveCamera()
  applyCamera(camera, {longitude: 90, latitude: 0, zoom: 1})
  expect(camera.position.x).toBeCloseTo(5)
  expect(camera.position.z).toBeCloseTo(0)
})
