import {afterAll, beforeAll, describe, expect, test} from 'bun:test'
import {projectionDefinition} from '../../src/core/projection.ts'
import {inverseShader, inverseUniforms, glslInverseIds, hasGlslInverse, loadGlslInverse} from '../../src/gpu/index.ts'
import {measure, openRenderer} from './gpu-inverse-harness.ts'

// The GLSL inverses of /gpu, compiled and run in headless Chromium (WebGL 2 on SwiftShader, 32-bit floats), held to
// d3's inverse (invertPoint of createProjection) pixel by pixel: where each draws, and how far apart the points are.
// docs/glsl-0158.md has the full table (`bun tests/unit/gpu-inverse-harness.ts`); this runs a part of it.
let renderer: Awaited<ReturnType<typeof openRenderer>>
beforeAll(async () => {renderer = await openRenderer()}, 60000)
afterAll(async () => {await renderer?.close()})

describe('each inverse lands where d3 does, within what its module states', () => {
  test.each(glslInverseIds)('%s', async id => {
    const inverse = await loadGlslInverse(id)
    expect(inverse!.id).toBe(id)
    expect(inverse!.accuracy.maxZoom).toBe(14)
    const results = [
      ...await measure(renderer, id, [0, 7, 14], {width: 128, height: 96}),
      // The whole outline in the viewport.
      ...await measure(renderer, id, ['fit', 0], {width: 400, height: 300}),
    ]
    for (const result of results) {
      expect(result.both).toBeGreaterThan(1000)
      expect(result.pixelError).toBeLessThanOrEqual(inverse!.accuracy.pixels)
      expect(result.degreeError).toBeLessThanOrEqual(inverse!.accuracy.degrees)
      // Where one draws and the other does not, the pixel touches the outline: at most one pixel off it.
      expect(result.mismatchReach).toBeLessThanOrEqual(1)
      expect(result.mismatches).toBeLessThanOrEqual(64)
    }
  }, 60000)
})

describe('the numbers of each inverse are those of its definition', () => {
  test.each(glslInverseIds)('%s', async id => {
    const inverse = await loadGlslInverse(id)
    const {definition} = id === 'mercator' || !projectionDefinition(id)
      ? await import(`../../src/projections/by-id/${id}.ts`).catch(() => ({definition: projectionDefinition(id)}))
      : {definition: projectionDefinition(id)}
    expect(inverse!.camera).toBe(definition.camera)
    const width = definition.unitWidth ?? definition.bounds()[1][0] - definition.bounds()[0][0]
    expect(inverse!.unitWidth).toBe(width)
  })
})

describe('the functions inverseShader writes', () => {
  test.each([1, 2])('compile and link in WebGL %d, two maps in one shader', async version => {
    const mollweide = await loadGlslInverse('mollweide'), equalEarth = await loadGlslInverse('equal-earth')
    const text = inverseShader(mollweide!) + inverseShader(equalEarth!, {name: 'equalEarthInverse'})
    expect(await renderer.compiles(text, 'orbcraftInverse(gl_FragCoord.xy,screen,origin,rotation,l)&&equalEarthInverseDirection(gl_FragCoord.xy,screen,origin,rotation,d)', version)).toBe(true)
    for (const id of glslInverseIds) expect(await renderer.compiles(inverseShader((await loadGlslInverse(id))!), 'orbcraftInverse(gl_FragCoord.xy,screen,origin,rotation,l)', version)).toBe(true)
  }, 60000)
  test('refuse a name that is not one', async () => {
    const inverse = await loadGlslInverse('gnomonic')
    for (const name of ['1x', 'a-b', 'gl_x', '']) expect(() => inverseShader(inverse!, {name})).toThrow()
  })
})

describe('inverseUniforms', () => {
  test('places the camera as createProjection does: the zoom within 0 … 14, Mercator\'s latitude within its band', async () => {
    const mercator = await loadGlslInverse('mercator'), ortho = await loadGlslInverse('orthographic')
    const viewport = {width: 300, height: 200}
    expect(inverseUniforms(ortho!, {longitude: 0, latitude: 0, zoom: 20}, viewport).screen).toEqual(inverseUniforms(ortho!, {longitude: 0, latitude: 0, zoom: 14}, viewport).screen)
    expect(inverseUniforms(ortho!, {longitude: 0, latitude: 0, zoom: -3}, viewport).screen).toEqual([150, 100, Math.PI / 256])
    expect(inverseUniforms(mercator!, {longitude: 0, latitude: 89, zoom: 2}, viewport).origin[1]).toBeCloseTo(Math.PI, 12)
    // Mercator turns about the axis only.
    expect(inverseUniforms(mercator!, {longitude: 90, latitude: 60, zoom: 2}, viewport).rotation.map(x => +x.toFixed(12) + 0)).toEqual([0, 1, 0, -1, 0, 0, 0, 0, 1])
    // The first column is the camera point.
    const [x, y, z] = inverseUniforms(ortho!, {longitude: 90, latitude: 30, zoom: 2}, viewport).rotation
    expect([x, y, z].map(v => +v.toFixed(12))).toEqual([0, +(Math.sqrt(3) / 2).toFixed(12), .5])
  })
})

test('ids: the seventeen with an inverse (seven since 0.18.0), and none else', async () => {
  expect([...glslInverseIds].sort()).toEqual(['azimuthal-equal-area', 'azimuthal-equidistant', 'eckert-4', 'eckert-6', 'equal-earth', 'equirectangular', 'gnomonic', 'hammer', 'kavrayskiy-7', 'mercator', 'mollweide', 'natural-earth', 'natural-earth-2', 'orthographic', 'sinusoidal', 'stereographic', 'wagner-6'])
  expect(hasGlslInverse('mollweide')).toBe(true)
  expect(hasGlslInverse('robinson')).toBe(false)
  expect(await loadGlslInverse('robinson')).toBeUndefined()
  for (const id of glslInverseIds) expect(await loadGlslInverse(id)).toBe((await import(`../../src/gpu/by-id/${id}.ts`)).inverse)
})
