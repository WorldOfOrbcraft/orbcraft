import {describe, expect, test} from 'bun:test'
import {createCameraUrl, createMapCameraUrl, mapCameraFromQuery, withMapCameraQuery} from '../../src/view/interact'
import {fromLegacyView, toLegacyView, updateLegacyView} from '../../src/adapters'
import {normalizeCamera} from '../../src/core/projection'

// 0.27.0 lib-ui (docs/ui-0270.md): the camera link of a page with its own router, the map and camera of a page whose
// maps have different camera models, and the bearing of the legacy view adapters.
const timersOf = () => {
  const waiting = new Map<number, () => void>()
  let next = 0
  return {waiting, timers: {set: (callback: () => void) => {waiting.set(++next, callback); return next}, clear: (handle: unknown) => void waiting.delete(handle as number)}}
}
const pageOf = (start: string) => {
  const page = {href: start, calls: [] as string[]}
  return {
    page,
    history: {state: null as unknown, replaceState: (_: unknown, __: string, url: URL | string) => {page.href = String(url); page.calls.push('replace ' + page.href)}, pushState: (_: unknown, __: string, url: URL | string) => {page.href = String(url); page.calls.push('push ' + page.href)}},
    location: {get href() {return page.href}},
  }
}

describe('createCameraUrl with a router (azeroth)', () => {
  test('commit takes the write: the history is not touched, the other parameters are the ones of the moment of the write', () => {
    const {page, history, location} = pageOf('https://example.org/map?at=1,2,3&year=1200')
    const routed: [string, string | undefined][] = []
    const {waiting, timers} = timersOf()
    const url = createCameraUrl({key: 'at', history, location, timers, commit: (next, camera) => {routed.push([next.pathname + next.search, camera && String(camera.zoom)]); page.href = next.href}})
    expect(url.read()).toEqual({longitude: 1, latitude: 2, zoom: 3})
    url.write({longitude: 4, latitude: 5, zoom: 6})
    // The router moved on while the camera waited: another path and another parameter. The write keeps both.
    page.href = 'https://example.org/entry/7?at=1,2,3&year=1300&tab=names'
    ;[...waiting.values()][0]()
    expect(routed).toEqual([['/entry/7?at=4%2C5%2C6&year=1300&tab=names', '6']])
    expect(page.calls).toEqual([])
    // A camera the URL holds is not committed again.
    url.write({longitude: 4, latitude: 5, zoom: 6}); url.flush()
    expect(routed).toHaveLength(1)
  })
  test('without commit it is the history as before', () => {
    const {page, history, location} = pageOf('https://example.org/map?x=1')
    const url = createCameraUrl({delayMs: 0, history, location})
    url.write({longitude: 1, latitude: 2, zoom: 3})
    expect(page.calls).toEqual(['replace https://example.org/map?x=1&view=1%2C2%2C3'])
  })
})

describe('the map and camera of a link (dune, westeros)', () => {
  const options = {maps: {sphere: {limits: {min: 0, max: 8}}, chart: {bounds: [0, 0, 1000, 500] as const, limits: {min: 0, max: 5}}}}
  test('each map reads its camera by its own rules', () => {
    expect(mapCameraFromQuery('?view=12.5,-3,2', options)).toEqual({map: 'sphere', camera: {longitude: 12.5, latitude: -3, zoom: 2}})
    expect(mapCameraFromQuery('?map=chart&view=120,40,1.5', options)).toEqual({map: 'chart', camera: {longitude: 120, latitude: 40, zoom: 1.5}})
    // A chart camera in plane units is no sphere camera: refused for the sphere, kept for the chart.
    expect(mapCameraFromQuery('?map=sphere&view=120,400,1.5', options)).toEqual({map: 'sphere'})
    expect(mapCameraFromQuery('?map=chart&view=120,400,1.5', options)).toEqual({map: 'chart', camera: {longitude: 120, latitude: 400, zoom: 1.5}})
    // A map that is not known is the default map, with no camera.
    expect(mapCameraFromQuery('?map=moon&view=1,2,3', options)).toEqual({map: 'sphere'})
    expect(mapCameraFromQuery('', options)).toEqual({map: 'sphere'})
    expect(mapCameraFromQuery('?map=chart', {...options, defaultMap: 'chart'})).toEqual({map: 'chart'})
  })
  test('withMapCameraQuery leaves the default map out and keeps the other parameters', () => {
    expect(withMapCameraQuery('https://example.org/a?x=1#h', 'sphere', {longitude: 1, latitude: 2, zoom: 3}, options).href).toBe('https://example.org/a?x=1&view=1%2C2%2C3#h')
    expect(withMapCameraQuery('https://example.org/a?map=sphere&x=1', 'chart', {longitude: 1, latitude: 2, zoom: 3}, options).href).toBe('https://example.org/a?map=chart&x=1&view=1%2C2%2C3')
    expect(withMapCameraQuery('https://example.org/a?map=chart&view=1,2,3', 'sphere', undefined, options).href).toBe('https://example.org/a')
  })
  test('a view of one map reads and writes its own camera; a switch writes the map and drops the camera', () => {
    const {page, history, location} = pageOf('https://example.org/atlas?focus=a&map=chart&view=100,50,2')
    const {waiting, timers} = timersOf()
    const link = createMapCameraUrl({...options, history, location, timers})
    expect(link.read()).toEqual({map: 'chart', camera: {longitude: 100, latitude: 50, zoom: 2}})
    const chart = link.forMap('chart'), sphere = link.forMap('sphere')
    expect(chart.read()).toEqual({longitude: 100, latitude: 50, zoom: 2})
    expect(sphere.read()).toBeUndefined()
    chart.write({longitude: 110, latitude: 60, zoom: 2}); waiting.values().next().value!()
    expect(page.href).toBe('https://example.org/atlas?focus=a&map=chart&view=110%2C60%2C2')
    // The chart's camera waits when the reader switches: the switch drops it and writes the new map alone.
    chart.write({longitude: 120, latitude: 70, zoom: 2})
    link.setMap('sphere')
    expect(waiting.size).toBe(0)
    expect(page.href).toBe('https://example.org/atlas?focus=a')
    sphere.write({longitude: 12, latitude: -3, zoom: 4}); sphere.flush()
    expect(page.href).toBe('https://example.org/atlas?focus=a&view=12%2C-3%2C4')
    link.setMap('chart')
    expect(page.href).toBe('https://example.org/atlas?focus=a&map=chart')
    expect(link.read()).toEqual({map: 'chart'})
    expect(link.href('chart', {longitude: 1, latitude: 2, zoom: 3})).toBe('https://example.org/atlas?focus=a&map=chart&view=1%2C2%2C3')
    // The same map again writes nothing.
    const before = page.calls.length
    link.setMap('chart')
    expect(page.calls).toHaveLength(before)
  })
  test('a link needs maps, and a default map that is one of them', () => {
    expect(() => createMapCameraUrl({maps: {}})).toThrow('at least one map')
    expect(() => createMapCameraUrl({maps: {a: {}}, defaultMap: 'b' as 'a'})).toThrow('not one of the maps')
  })
  test('a router takes the writes of the map link too', () => {
    const {page, location} = pageOf('https://example.org/atlas')
    const routed: string[] = []
    const link = createMapCameraUrl({...options, location, delayMs: 0, commit: (next, camera) => {routed.push(next.search + (camera ? '' : ' (switch)')); page.href = next.href}})
    link.write('chart', {longitude: 1, latitude: 2, zoom: 3})
    link.setMap('sphere')
    expect(routed).toEqual(['?map=chart&view=1%2C2%2C3', ' (switch)'])
  })
})

describe('the legacy view adapters carry the bearing (homo, evo-neon)', () => {
  test('both ways, and no key for a map turned to north', () => {
    expect(fromLegacyView({center: [10, 20], zoom: 3})).toEqual({longitude: 20, latitude: 10, zoom: 3})
    expect('bearing' in fromLegacyView({center: [10, 20], zoom: 3, bearing: 0})).toBe(false)
    expect(fromLegacyView({center: [10, 20], zoom: 3, bearing: 35})).toEqual({longitude: 20, latitude: 10, zoom: 3, bearing: 35})
    expect(toLegacyView({longitude: 20, latitude: 10, zoom: 3, bearing: -35})).toEqual({center: [10, 20], zoom: 3, bearing: -35})
    expect(Object.keys(toLegacyView({longitude: 20, latitude: 10, zoom: 3}))).toEqual(['center', 'zoom'])
    expect(Object.keys(toLegacyView({longitude: 20, latitude: 10, zoom: 3, bearing: 0}))).toEqual(['center', 'zoom'])
  })
  test('clearBearing names the key, so a merge into a state clears an old turn', () => {
    const view = toLegacyView({longitude: 20, latitude: 10, zoom: 3}, {clearBearing: true})
    expect('bearing' in view && view.bearing === undefined).toBe(true)
    expect({bearing: 40, ...view}.bearing).toBeUndefined()
    expect(toLegacyView({longitude: 20, latitude: 10, zoom: 3, bearing: 12}, {clearBearing: true}).bearing).toBe(12)
  })
  test('updateLegacyView keeps the turn a camera function drops', () => {
    const turned = {center: [95, 190] as [number, number], zoom: 9, bearing: 25}
    const moved = updateLegacyView(turned, camera => normalizeCamera(camera, 'equal-earth', {min: 1, max: 6}))
    expect(moved).toEqual({center: [normalizeCamera({longitude: 190, latitude: 95, zoom: 9}, 'equal-earth').latitude, -170], zoom: 6, bearing: 25})
    expect(updateLegacyView(turned, camera => ({...camera, bearing: 0})).bearing).toBeUndefined()
    expect(updateLegacyView(turned, camera => ({...camera, bearing: 90})).bearing).toBe(90)
    const flat = {center: [1, 2] as [number, number], zoom: 2}
    expect('bearing' in updateLegacyView(flat, camera => camera)).toBe(false)
    expect('bearing' in updateLegacyView(flat, camera => camera, {clearBearing: true})).toBe(true)
  })
})
