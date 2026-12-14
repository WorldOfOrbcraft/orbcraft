import {expect, test} from 'bun:test'
import {matchZoom, registeredProjections} from '../../src/index.ts'

// 0.16.0 lib-worlds2 (docs/worlds2-0160.md, #79): the SCP atlas reported that matchZoom throws for a lazy map that
// is not registered yet. Since 0.15.6 either side may be a definition, which needs no registration: matching the zoom
// with the module's `definition` gives the same zoom as with the registered id, before and after `register()`, both
// ways round. Only an id that is neither one of the nine known without definitions nor registered throws.
const camera = {longitude: 30, latitude: 40, zoom: 2.5}
const lazy: import('../../src/core/types').ProjectionId[] = ['robinson', 'van-der-grinten', 'eckert-4', 'loximuthal']

test('a definition stands in for a map that is not registered', async () => {
  for (const id of lazy) {
    const module = await import(`../../src/projections/by-id/${id}.ts`)
    const before = registeredProjections().includes(id)
    if (!before) expect(() => matchZoom('equal-earth', id, camera)).toThrow()
    const there = matchZoom('equal-earth', module.definition, camera), back = matchZoom(module.definition, 'mercator', {...camera, zoom: there})
    expect(Number.isFinite(there)).toBe(true)
    module.register()
    expect(matchZoom('equal-earth', id, camera)).toBe(there)
    expect(matchZoom(id, 'mercator', {...camera, zoom: there})).toBe(back)
    // There and back again is the zoom it started from.
    expect(matchZoom(module.definition, 'equal-earth', {...camera, zoom: there})).toBeCloseTo(camera.zoom, 12)
  }
})

test('the nine maps known without their definitions need neither', () => {
  for (const id of ['equal-earth', 'orthographic', 'equirectangular', 'natural-earth', 'mercator', 'azimuthal-equal-area', 'azimuthal-equidistant', 'stereographic', 'gnomonic'] as const) {
    expect(Number.isFinite(matchZoom('equal-earth', id, camera))).toBe(true)
  }
})
