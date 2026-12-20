import {describe, expect, test} from 'bun:test'
import {gzipSync} from 'node:zlib'
import {createProjection, registeredProjections, registerProjection} from '../../src/core/projection'
import {projectionFrames, registerProjectionFrame, type ProjectionFrame} from '../../src/core/frames'
import {geoEqualEarth} from 'd3-geo'
import {definition as millerDefinition, millerFrame} from '../../src/projections/by-id/miller'
import {fastInverse, registerRowInverse} from '../../src/terrain/fastInverse'
import {registerFastInverse, visitProjectedPixels} from '../../src/terrain/projectedPixels'
import {proportionalField, getFieldModel, registerFieldModel} from '../../src/physics/field'
import {getMaterial, listMaterials, registerMaterial, unregisterMaterial} from '../../src/physics/materials'
import {registerTerrainGenerator, terrainGenerator, terrainGeneratorIds, unregisterTerrainGenerator} from '../../src/terrain/procedural'
import {elevationPalette, elevationPaletteNames, registerElevationPalette, unregisterElevationPalette} from '../../src/terrain/palette'
import {decodeStoredBytes, registerStoredDecoder, storedEncoding} from '../../src/data/bytes'
import {registerWorldPack, worldPacks} from '../../src/worlds'
import {outlineWorldPack} from '../../src/worlds/outlines'
import {interactionStepKinds, registerInteractionStep} from '../../src/perf/steps'
import {preloadKernels, type KernelPreloader} from '../../src/render/afterPaint'
import {setUndoably} from '../../src/core/registration'

// 0.48: every extension point of docs/guides/extending.md can be taken back. A registration that replaced an entry
// puts it back when undone, an undo after a later registration of the same name changes nothing, and undoing twice is
// harmless. Each case leaves the registries of the realm as it found them.

describe('setUndoably, the undo every name registry shares', () => {
  test('restores what it replaced, removes what it added, and never takes out a later entry', () => {
    const table = new Map([['a', 1]])
    const undoA = setUndoably(table, 'a', 2), undoB = setUndoably(table, 'b', 3)
    expect([...table]).toEqual([['a', 2], ['b', 3]])
    undoA(); undoB(); undoB()
    expect([...table]).toEqual([['a', 1]])
    const first = setUndoably(table, 'a', 4), second = setUndoably(table, 'a', 5)
    first()
    expect(table.get('a')).toBe(5)
    second()
    expect(table.get('a')).toBe(4)
    first()
    expect(table.get('a')).toBe(1)
  })
})

describe('projections and frames', () => {
  test('registerProjection returns the undo of its definition and its frame', () => {
    const frame: ProjectionFrame = {...millerFrame}
    const definition = {...millerDefinition, id: 'custom:undo-0480' as never, frame}
    const view = {longitude: 10, latitude: 20, zoom: 1}, size = {width: 400, height: 300}
    const undo = registerProjection(definition)
    expect(registeredProjections()).toContain('custom:undo-0480')
    expect(projectionFrames).toContain(frame)
    const made = createProjection('custom:undo-0480' as never, view, size)
    const point = made([12, 21])!
    // Registering the same object again adds nothing, so its undo takes nothing out.
    registerProjection(definition)()
    expect(registeredProjections()).toContain('custom:undo-0480')
    undo(); undo()
    expect(registeredProjections()).not.toContain('custom:undo-0480')
    expect(projectionFrames).not.toContain(frame)
    expect(() => createProjection('custom:undo-0480' as never, view, size)).toThrow()
    // A projection made before the undo keeps working.
    expect(made([12, 21])).toEqual(point)
  })

  test('a core id or a definition registered before stays', () => {
    registerProjection(millerDefinition)
    const before = registeredProjections()
    registerProjection(millerDefinition)()
    expect(registeredProjections()).toEqual(before)
    expect(projectionFrames).toContain(millerFrame)
    const mercator = createProjection('mercator', {longitude: 0, latitude: 0, zoom: 1}, {width: 400, height: 300})
    expect(mercator).toBeDefined()
    expect(registeredProjections()).toContain('mercator')
  })

  test('registerProjectionFrame takes out only the frames it added', () => {
    const old: ProjectionFrame = {...millerFrame}, fresh: ProjectionFrame = {...millerFrame}
    const undoOld = registerProjectionFrame(old)
    const undo = registerProjectionFrame(old, fresh)
    expect(projectionFrames).toContain(fresh)
    undo()
    expect(projectionFrames).toContain(old)
    expect(projectionFrames).not.toContain(fresh)
    undoOld()
    expect(projectionFrames).not.toContain(old)
  })
})

describe('row inverses and the fast inverse', () => {
  test('registerRowInverse puts back the factory it replaced', () => {
    const kind = 'custom:rows-0480' as never, plan = (name: string) => () => ({row: () => undefined, name})
    const projection = createProjection('mercator', {longitude: 0, latitude: 0, zoom: 1}, {width: 40, height: 30})
    const which = () => (fastInverse.plan!(projection, kind, {longitude: 0, latitude: 0, zoom: 1}, {width: 40, height: 30}) as {name?: string} | undefined)?.name
    const offA = registerRowInverse(kind, plan('a')), offB = registerRowInverse(kind, plan('b'))
    expect(which()).toBe('b')
    // The first undo finds a later entry and leaves it; the second puts back the first.
    offA()
    expect(which()).toBe('b')
    offB()
    expect(which()).toBe('a')
    offA(); offA()
    expect(which()).toBe(undefined)
  })

  test('registerFastInverse returns the undo, which puts back the method it replaced; undefined still takes it away', () => {
    // A method that counts the plans 'fast' asks of it for a projection without a built-in plan, and leaves every
    // pixel to the exact inverse.
    const counted = (name: string) => {const method = {name, calls: 0, plan() {method.calls++; return undefined}, row: () => false}; return method}
    const a = counted('a-0480'), b = counted('b-0480')
    const projection = geoEqualEarth().scale(10).translate([32, 16])
    const ask = () => visitProjectedPixels(projection, 'equal-earth', {viewport: {width: 64, height: 32}, width: 16, height: 8, inverse: 'fast'}, () => {})
    const clear = registerFastInverse(undefined)
    const undoA = registerFastInverse(a as never), undoB = registerFastInverse(b as never)
    ask()
    expect([a.calls, b.calls]).toEqual([0, 1])
    undoB(); undoB()
    ask()
    expect([a.calls, b.calls]).toEqual([1, 1])
    undoA()
    // With no method left, 'fast' paints exactly and warns once per realm.
    const warn = console.warn
    console.warn = () => {}
    try {ask()} finally {console.warn = warn}
    expect([a.calls, b.calls]).toEqual([1, 1])
    clear()
  })
})

describe('physics', () => {
  test('a field model replaced and added, then undone', () => {
    const even = () => ({requested: [], relief: [], energyJ: 0})
    const replace = registerFieldModel('proportional', even), add = registerFieldModel('even-0480', even)
    expect(getFieldModel('proportional')).toBe(even)
    expect(getFieldModel('even-0480')).toBe(even)
    replace(); add()
    expect(getFieldModel('proportional')).toBe(proportionalField)
    expect(() => getFieldModel('even-0480')).toThrow('Unknown field model')
  })

  test('unregisterMaterial brings back the built-in it replaced, and never removes a built-in', () => {
    const builtIn = getMaterial('lattice-alloy'), count = listMaterials().length
    const replaced = registerMaterial({...builtIn, densityKgpm3: 4300})
    expect(getMaterial('lattice-alloy')).toBe(replaced)
    expect(unregisterMaterial('lattice-alloy')).toBe(true)
    expect(getMaterial('lattice-alloy')).toBe(builtIn)
    expect(unregisterMaterial('lattice-alloy')).toBe(false)
    registerMaterial({...builtIn, id: 'undo-0480'})
    expect(listMaterials().length).toBe(count + 1)
    expect(unregisterMaterial('undo-0480')).toBe(true)
    expect(() => getMaterial('undo-0480')).toThrow('Unknown material')
    expect(unregisterMaterial('undo-0480')).toBe(false)
    expect(listMaterials().length).toBe(count)
  })
})

describe('terrain', () => {
  test('unregisterTerrainGenerator brings back sine-product and removes an added generator', () => {
    const builtIn = terrainGenerator('sine-product'), ids = terrainGeneratorIds()
    const generate = () => ({width: 2, height: 2, values: new Float32Array(4), bounds: [-180, -90, 180, 90] as [number, number, number, number]})
    registerTerrainGenerator({id: 'sine-product', illustrative: true, generate})
    registerTerrainGenerator({id: 'flat-0480', illustrative: true, generate})
    expect(terrainGenerator('sine-product')).not.toBe(builtIn)
    expect([unregisterTerrainGenerator('sine-product'), unregisterTerrainGenerator('flat-0480'), unregisterTerrainGenerator('sine-product')]).toEqual([true, true, false])
    expect(terrainGenerator('sine-product')).toBe(builtIn)
    expect(terrainGeneratorIds()).toEqual(ids)
  })

  test('unregisterElevationPalette brings back a built-in and removes an added palette', () => {
    const relief = elevationPalette('relief'), names = elevationPaletteNames()
    const stops = [[-100, [0, 0, 0]], [100, [255, 255, 255]]] as const
    registerElevationPalette('relief', stops as never)
    registerElevationPalette('grey-0480', stops as never)
    expect(elevationPalette('relief')).not.toBe(relief)
    expect([unregisterElevationPalette('relief'), unregisterElevationPalette('grey-0480'), unregisterElevationPalette('relief')]).toEqual([true, true, false])
    expect(elevationPalette('relief')).toBe(relief)
    expect(elevationPaletteNames()).toEqual(names)
    expect(() => elevationPalette('grey-0480')).toThrow('Unknown elevation palette')
  })
})

describe('stored decoders', () => {
  test('the undo takes the decoder out and puts back the gzip it replaced, last in the list', async () => {
    const plain = Uint8Array.of(1, 2, 3), gz = new Uint8Array(gzipSync(plain))
    const other = registerStoredDecoder({name: 'other-0480', test: b => b[0] === 0xef, decode: async b => b.subarray(1)})
    const undo = registerStoredDecoder({name: 'gzip', test: b => b[0] === 0x1f, decode: async () => Uint8Array.of(9)})
    expect(Array.from(await decodeStoredBytes(gz))).toEqual([9])
    undo(); undo()
    expect(storedEncoding(gz)).toBe('gzip')
    expect(Array.from(await decodeStoredBytes(gz))).toEqual([1, 2, 3])
    expect(storedEncoding(Uint8Array.of(0xef, 4))).toBe('other-0480')
    other()
    expect(storedEncoding(Uint8Array.of(0xef, 4))).toBe(null)
  })
})

describe('world packs', () => {
  test('registerWorldPack lists a pack, refuses a listed id, and its undo takes the pack away', () => {
    const before = worldPacks.map(pack => pack.id)
    const pack = outlineWorldPack({
      id: 'isle-0480', title: 'Isle', seed: 5, radiusM: 3_000_000, referenceUrls: [], description: 'An illustrative isle.',
      regions: [{id: 'isle', label: 'Isle', position: [10, 5], outline: [[0, 0], [20, 0], [20, 10], [0, 10]]}],
    })
    const remove = registerWorldPack(pack)
    expect(worldPacks.map(p => p.id)).toEqual([...before, 'isle-0480'])
    expect(() => registerWorldPack({...pack})).toThrow('listed already')
    expect(() => registerWorldPack({...pack, id: before[0]})).toThrow('listed already')
    const world = pack.create()
    expect(world.planet.radiusM).toBe(3_000_000)
    remove(); remove()
    expect(worldPacks.map(p => p.id)).toEqual(before)
  })
})

describe('interaction steps', () => {
  test('a built-in step replaced and a new kind added, then undone', () => {
    const kinds = interactionStepKinds()
    const runner = async () => {}
    const replace = registerInteractionStep('tap', runner), add = registerInteractionStep('double-click-0480', runner)
    expect(interactionStepKinds()).toEqual([...kinds, 'double-click-0480'])
    replace(); add()
    expect(interactionStepKinds()).toEqual(kinds)
  })
})

describe('kernel loaders', () => {
  test('preloadKernels runs the host\'s own loaders one by one, passes compile, and turns a failure into false', async () => {
    // Bun's test realm has no document: the loaders start after the idle wait, as in a Worker.
    const calls: unknown[] = []
    const mine: KernelPreloader = async options => {calls.push(['mine', options]); return true}
    const broken: KernelPreloader = async options => {calls.push(['broken', options]); throw Error('no chunk')}
    const pending = preloadKernels([mine, broken], {idleTimeoutMs: 0})
    expect(calls).toEqual([])
    expect(await pending).toEqual([true, false])
    expect(calls).toEqual([['mine', {compile: true}], ['broken', {compile: true}]])
    calls.length = 0
    expect(await preloadKernels([mine], {idleTimeoutMs: 0, compile: false})).toEqual([true])
    expect(calls).toEqual([['mine', {compile: false}]])
  })
})
