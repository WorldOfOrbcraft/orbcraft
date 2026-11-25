import {describe, expect, it} from 'vitest'
import {ByteCache, FrameBudget, LatestRequest, mountModules, timeBracket, resolveQuality} from '../../src/index'
import {cubeDirection, selectCubeLod, adaptiveTerrainMesh, generateTerrain, sampleElevation} from '../../src/terrain'
import {paintTerrain, EditHistory, encodeProject, decodeProject} from '../../src/editor'
import {rotatePosition, rotateGeometry, boundaryMotion, diffuseTerrain} from '../../src/simulation'
import {worldPacks} from '../../src/worlds'
import {decodeElevationPixels} from '../../src/data'
import {geoDistance} from 'd3-geo'
describe('composition and resource budgets', () => {
  it('resolves presets, applies overrides and rejects invalid public budgets', () => {
    expect(resolveQuality({preset: 'performance'}).lodMaxChunks).toBeLessThan(resolveQuality({preset: 'quality'}).lodMaxChunks)
    expect(resolveQuality({preset: 'balanced', labelLimit: 0}).labelLimit).toBe(0)
    expect(() => resolveQuality({pixelRatio: NaN})).toThrow('pixelRatio')
    expect(() => resolveQuality({lodMaxChunks: 2})).toThrow('lodMaxChunks')
  })
  it('orders dependencies and disposes in reverse, once', () => {
    const order: string[] = [], context = {invalidate() {}}
    const dispose = mountModules(context, [{id: 'b', requires: ['a'], attach() {order.push('b'); return () => {order.push('-b')}}}, {id: 'a', attach() {order.push('a'); return () => {order.push('-a')}}}])
    expect(order).toEqual(['a', 'b']); dispose(); dispose(); expect(order).toEqual(['a', 'b', '-b', '-a'])
  })
  it('rejects missing dependencies and cycles before mounting', () => {
    expect(() => mountModules({invalidate() {}}, [{id: 'a', requires: ['b'], attach() {}}])).toThrow('Missing module')
    expect(() => mountModules({invalidate() {}}, [{id: 'a', requires: ['b'], attach() {}}, {id: 'b', requires: ['a'], attach() {}}])).toThrow('cycle')
  })
  it('evicts least recently used bytes and releases owned values', () => {
    const freed: number[] = [], cache = new ByteCache<string, number>(10, value => freed.push(value))
    cache.set('a', 1, 5); cache.set('b', 2, 5); cache.get('a'); cache.set('c', 3, 5)
    expect(freed).toEqual([2]); expect(cache.bytes).toBe(10); expect(cache.set('d', 4, 11)).toBe(false)
    cache.clear(); expect(cache.bytes).toBe(0)
  })
  it('reduces resolution only after sustained slow frames', () => {
    const budget = new FrameBudget(1.75)
    for (let i = 0; i < 23; i++) expect(budget.observe(40)).toBe(false)
    expect(budget.observe(40)).toBe(true); expect(budget.ratio).toBe(1.5)
  })
  it('does not publish superseded asynchronous input', async () => {
    const request = new LatestRequest<number>(), published: number[] = []; let finish!: (value: number) => void
    const first = request.run(() => new Promise<number>(resolve => {finish = resolve}), value => published.push(value))
    await request.run(async () => 2, value => published.push(value)); finish(1); await first
    expect(published).toEqual([2])
  })
})
describe('terrain models and editing', () => {
  it('keeps cube directions normalized and covers all faces within a chunk budget', () => {
    expect(Math.hypot(...cubeDirection(0, .1, .2))).toBeCloseTo(1)
    const nodes = selectCubeLod([0, 0, 1.1], 1000, 7, 48)
    expect(nodes.length).toBeLessThanOrEqual(48); expect(new Set(nodes.map(node => node.face)).size).toBe(6)
    expect(Math.max(...nodes.map(node => node.level))).toBeGreaterThan(1)
    expect(nodes.reduce((area, node) => area + 4 ** -node.level, 0)).toBeCloseTo(6)
  })
  it('lets RTIN remove flat terrain vertices under an error budget', () => {
    const mesh = adaptiveTerrainMesh(new Float32Array(17 * 17), 17, 1)
    expect(mesh.vertices.length / 2).toBeLessThan(17 * 17); expect(mesh.triangles.length).toBeGreaterThan(0)
  })
  it('generates deterministic seam-continuous spherical fields', () => {
    const recipe = {seed: 10, width: 33, height: 17, amplitudeM: 5000, oceanBiasM: 700, frequency: 3}, a = generateTerrain(recipe), b = generateTerrain(recipe)
    expect(a.values).toEqual(b.values)
    for (let y = 0; y < a.height; y++) expect(a.values[y * a.width]).toBeCloseTo(a.values[(y + 1) * a.width - 1], 3)
  })
  it('paints by geodesic distance without touching distant or missing terrain', () => {
    const project = worldPacks[0].create(), before = project.terrain.values.slice()
    const painted = paintTerrain(project.terrain, project.planet, [0, 0], {mode: 'raise', radiusM: 500000, strengthM: 500})
    expect(sampleElevation(painted, 0, 0)! - sampleElevation(project.terrain, 0, 0)!).toBeCloseTo(500)
    expect(sampleElevation(painted, 100, 0)).toBe(sampleElevation(project.terrain, 100, 0))
    expect(project.terrain.values).toEqual(before)
  })
  it('roundtrips authored project state and rejects malformed geometry', () => {
    const project = worldPacks[1].create(); project.terrain.values[0] = NaN
    const restored = decodeProject(encodeProject(project)); expect(restored.planet).toEqual(project.planet); expect(restored.layers).toEqual(project.layers); expect(restored.terrain.values[0]).toBeNaN()
    const bad = JSON.parse(encodeProject(project)); bad.layers.find((layer: {id: string}) => layer.id === 'places').features[0].geometry.coordinates = [0, 200]
    expect(() => decodeProject(JSON.stringify(bad))).toThrow('Invalid position')
  })
  it('keeps edits reversible and clears redo on a new branch', () => {
    const history = new EditHistory(0); history.commit(1); history.commit(2); expect(history.undo()).toBe(1); expect(history.redo()).toBe(2); history.undo(); history.commit(3); expect(history.canRedo).toBe(false)
  })
  it('does not interpolate between categorical source IDs', () => {
    const grid = {width: 2, height: 2, values: new Float32Array([1, 9, 1, 9]), bounds: [-180, -90, 180, 90] as [number, number, number, number]}
    expect(sampleElevation(grid, 0, 0, 'nearest')).toBe(9)
  })
  it('decodes explicit terrain image formats in metres', () => {
    const pixels = new Uint8ClampedArray([128, 0, 0, 255, 128, 0, 0, 255, 128, 0, 0, 255, 128, 0, 0, 255])
    expect(decodeElevationPixels(pixels, 2, 2, [-180, -90, 180, 90], 'terrarium').values[0]).toBe(0)
  })
})
describe('time and simulation', () => {
  it('distinguishes discrete frames, continuous interpolation and uncovered times', () => {
    const frames = [{time: 0, value: 'a'}, {time: 10, value: 'b'}]
    expect(timeBracket(frames, 5)).toEqual({a: 'a', b: 'a', mix: 0})
    expect(timeBracket(frames, 5, true)).toEqual({a: 'a', b: 'b', mix: .5})
    expect(timeBracket(frames, 20)).toBeNull()
  })
  it('rotates rigid plates reversibly, preserving angular distances', () => {
    const motion = {id: 'a', pole: [0, 90] as [number, number], degreesPerMyr: 1}
    expect(rotatePosition([0, 0], motion, 90)[0]).toBeCloseTo(90)
    const a = [20, 30] as [number, number], b = [-10, 60] as [number, number]
    expect(geoDistance(rotatePosition(a, motion, 10), rotatePosition(b, motion, 10))).toBeCloseTo(geoDistance(a, b))
    expect(rotatePosition(rotatePosition(a, motion, 10), motion, -10)[0]).toBeCloseTo(a[0])
    const geometry = {type: 'Point' as const, coordinates: [0, 0]}; rotateGeometry(geometry, motion, 20); expect(geometry.coordinates).toEqual([0, 0])
  })
  it('classifies boundary opening with a tangent normal and radius-dependent speed', () => {
    const planet = worldPacks[0].create().planet, a = {id: 'a', pole: [0, 90] as [number, number], degreesPerMyr: 0}, b = {...a, id: 'b', degreesPerMyr: 1}
    expect(boundaryMotion(planet, [0, 0], [0, 1, 0], a, b).kind).toBe('divergent')
  })
  it('diffuses an impulse without creating or destroying grid-integrated height', () => {
    const grid = {width: 3, height: 3, values: new Float32Array([0, 0, 0, 0, 100, 0, 0, 0, 0]), bounds: [0, 0, 2, 2] as [number, number, number, number]}
    const next = diffuseTerrain(grid, 10)
    expect(next.values.reduce((a, b) => a + b, 0)).toBeCloseTo(100, 4); expect(next.values[4]).toBeLessThan(100)
  })
})
