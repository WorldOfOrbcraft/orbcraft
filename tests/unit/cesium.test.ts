import {afterEach, expect, it, vi} from 'vitest'
import type {EntityCollection} from 'cesium'
import type {VectorLayer} from '../../src/core/types'
import {mountCesium} from '../../src/integrations/engines'

let liveEntities: EntityCollection
const setBaseUrl = vi.fn()

vi.mock('cesium', async importOriginal => {
  const cesium = await importOriginal<typeof import('cesium')>()
  return {...cesium,
    buildModuleUrl: Object.assign(vi.fn(), {setBaseUrl}),
    Viewer: class {
      entities = liveEntities = new cesium.EntityCollection()
      camera = {setView: vi.fn()}
      scene = {globe: {}, requestRender: vi.fn()}
      destroy = vi.fn()
    },
  }
})

afterEach(() => vi.unstubAllGlobals())

it('resolves the asset directory and atomically replaces multipart entities', async () => {
  await import('cesium')
  vi.stubGlobal('document', {baseURI: 'https://example.test/preview/engines.html'})
  vi.stubGlobal('devicePixelRatio', 1)
  const backend = await mountCesium({} as HTMLElement, {id: 'test', name: 'Test', radiusM: 1000, coordinates: 'body-fixed-east-north-degrees'}, {longitude: 0, latitude: 0, zoom: 1}, undefined, './cesium')
  expect(setBaseUrl).toHaveBeenCalledWith('https://example.test/preview/cesium/')
  const layers: VectorLayer[] = [{id: 'world', visible: true, features: [{id: 'places', label: 'Places', geometry: {
    type: 'GeometryCollection', geometries: [
      {type: 'MultiPoint', coordinates: [[0, 0], [1, 1]]},
      {type: 'GeometryCollection', geometries: [
        {type: 'MultiLineString', coordinates: [[[0, 0], [1, 1]], [[1, 0], [0, 1]]]},
        {type: 'MultiPolygon', coordinates: [[[[0, 0], [5, 0], [0, 5], [0, 0]], [[1, 1], [1, 2], [2, 1], [1, 1]]]]},
      ]},
    ],
  }}]}]
  const changed = vi.fn()
  liveEntities.collectionChanged.addEventListener(changed)
  backend.setVectors(layers)
  const initial = [...liveEntities.values]
  expect(initial).toHaveLength(5)
  expect(initial.filter(entity => entity.label)).toHaveLength(2)
  expect(initial.filter(entity => entity.polyline)).toHaveLength(2)
  expect(initial.find(entity => entity.polygon)?.polygon?.hierarchy?.getValue().holes).toHaveLength(1)
  expect(changed).toHaveBeenCalledTimes(1)

  const [layer] = layers, [feature] = layer.features
  expect(() => backend.setVectors([{...layer, features: [feature, {...feature, id: 'invalid', stroke: 'bad-color'}]}])).toThrow('Invalid Cesium vector color')
  expect(liveEntities.values).toEqual(initial)
  expect(changed).toHaveBeenCalledTimes(1)

  backend.setVectors(layers)
  expect(changed).toHaveBeenCalledTimes(2)
  expect(changed.mock.calls[1][1]).toHaveLength(5)
  expect(changed.mock.calls[1][2]).toEqual(initial)
  backend.setVectors([])
  expect(liveEntities.values).toHaveLength(0)
  backend.dispose()
})
