import {expect, test} from 'bun:test'
import * as THREE from 'three'
import {EARTH_ATMOSPHERE_FULL, atmosphereTable, atmosphereTableAsync, atmosphereTableReady, atmosphereUniforms, checkAtmosphere,
  atmosphereScatteringGLSL} from '../../src/gpu/atmosphereScattering.ts'
import {addPointFlux, addPointIrradiance, createPointLights, pointLightGLSL, pointLightUniformNames} from '../../src/gpu/pointLights.ts'
import {prolateTide, tidalFrame, tidalMatrices} from '../../src/gpu/tide.ts'
import {rasterPlanetDisc, type DiscRaster} from '../../src/gpu/discs/canvas.ts'
import {naturalFragment} from '../../src/gpu/discs/natural.ts'
import type {PlanetDisc} from '../../src/gpu/planetDiscs.ts'
import {syncAirDefines} from '../../src/three/airDefines.ts'
import {PlanetObject} from '../../src/three/PlanetObject.ts'
import {setMaterialToneMapping} from '../../src/three/toneMapping.ts'
import * as legacyTide from '../../src/three/tide.ts'

// docs/render-0300.md
const earth = () => new PlanetObject({id: 'e', name: 'E', radiusM: 6378137, coordinates: 'body-fixed-east-north-degrees'})
const disc: PlanetDisc = {x: 100, y: 100, radius: 80, seed: 7, angle: 0, biome: 'desert', color: '#806040', accent: '#c0a070',
  shadow: '#201810', atmosphere: 0}
const raster: DiscRaster = {left: 10, top: 10, width: 180, height: 180, step: 1}
function render(body: PlanetDisc, options = {}) {
  const out = new Uint8ClampedArray(raster.width * raster.height * 4)
  rasterPlanetDisc(body, raster, out, options)
  return out
}
// The Canvas path caches a surface map once a disc has been drawn a few times (as in 0.29), which changes its pixels:
// compare in the cached state.
for (let i = 0; i < 4; i++) render(disc)
/** Covered extent in pixels across and down. */
function extent(px: Uint8ClampedArray) {
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity
  for (let y = 0; y < raster.height; y++) for (let x = 0; x < raster.width; x++) {
    if (px[4 * (x + raster.width * y) + 3] < 128) continue
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y)
  }
  return {width: right - left + 1, height: bottom - top + 1}
}

test('§1 tidal matrices: inverse pair, symmetric, long semiaxis 1 along the axis, the other two as prolateTide', () => {
  const tide = {axis: [1, 0, 1] as [number, number, number], elongation: .25}
  const {forward, inverse} = tidalMatrices(tide)
  const F = new THREE.Matrix3().fromArray(forward), Finv = new THREE.Matrix3().fromArray(inverse)
  const I = new THREE.Matrix3().multiplyMatrices(F, Finv).elements
  for (let i = 0; i < 9; i++) expect(I[i]).toBeCloseTo(+(i % 4 === 0), 6)
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) expect(forward[3 * i + j]).toBeCloseTo(forward[3 * j + i], 6)
  const {ratios} = prolateTide(.25), {rows} = tidalFrame(tide)
  for (let k = 0; k < 3; k++) {
    const v = new THREE.Vector3(...rows[k]).applyMatrix3(F)
    // Rows: middle, short, long (tidalFrame).
    expect(v.length()).toBeCloseTo([ratios[1], ratios[2], 1][k], 6)
  }
  // The Three import path re-exports the same functions.
  expect(legacyTide.tidalFrame).toBe(tidalFrame)
})

test('§1 Canvas tide: the outline is the projected ellipsoid; without a tide the disc is unchanged', () => {
  // +X body (90° E) lies across the screen at angle 0, +Y up: the long axis across, the polar ratio down.
  const elongation = .3, {ratios} = prolateTide(elongation)
  const sphere = extent(render(disc)), tidal = extent(render({...disc, tide: {axis: [1, 0, 0], elongation}}))
  expect(sphere.width).toBeCloseTo(160, -1)
  expect(Math.abs(tidal.width - 160)).toBeLessThanOrEqual(2)
  expect(Math.abs(tidal.height - 160 * ratios[2])).toBeLessThanOrEqual(2)
  expect(tidal.height).toBeLessThan(sphere.height - 10)
  expect(render({...disc, tide: undefined})).toEqual(render(disc))
})

test('§1 Canvas fracture: off by default as in 0.29; on, one end or both open', () => {
  const intact = render(disc)
  const fracture = {direction: [-.97, 0, .243] as const, progress: .3}
  // 0.29: the Canvas fallback ignores fracture unless asked.
  expect(render({...disc, fracture})).toEqual(intact)
  const changed = (px: Uint8ClampedArray) => {
    let left = 0, right = 0
    for (let y = 0; y < raster.height; y++) for (let x = 0; x < raster.width; x++) {
      const i = 4 * (x + raster.width * y)
      if (Math.abs(px[i] - intact[i]) + Math.abs(px[i + 1] - intact[i + 1]) + Math.abs(px[i + 2] - intact[i + 2]) < 30) continue
      if (x < raster.width / 2) left++; else right++
    }
    return {left, right}
  }
  const one = changed(render({...disc, fracture}, {fracture: true})), two = changed(render({...disc, fracture: {...fracture, ends: 2}}, {fracture: true}))
  // The impact end is on the left (screen x of the direction is negative).
  expect(one.left).toBeGreaterThan(200)
  expect(one.right).toBeLessThan(one.left / 4)
  expect(two.left).toBeGreaterThanOrEqual(one.left * .9)
  expect(two.right).toBeGreaterThan(one.right + 100)
})

test('§1 disc programs declare the tide and the second fracture end', () => {
  const source = naturalFragment(false)
  for (const name of ['uniform mat3 uFigure, uFigureInverse;', 'uniform float uTide;', 'uFractureEnds']) expect(source).toContain(name)
})

test('§2 point lights: layers off by default; addPointFlux is the unshadowed 1/d² flux and the planet shades it', () => {
  const source = {x: 0, y: 0, z: 3 * 6378e3, radius: 50e3, temperatureK: 5000}
  const ground = createPointLights(6378e3, [source])!
  expect('layers' in ground).toBe(false)
  const field = createPointLights(6378e3, [source], 1, {layers: true})!
  expect(field.layers).toBe(true)
  expect([...field.colors]).toEqual([...ground.colors])
  expect(pointLightUniformNames).toContain('ocPointLayers')
  expect(pointLightGLSL).toContain('uniform float ocPointLayers;')
  // Above the sub-source point at height 0.01: normal incidence, so flux = irradiance on the upward normal.
  const flux = addPointFlux(field, 0, 0, 1.01, [0, 0, 0]), lit = addPointIrradiance(field, 0, 0, 1.01, 0, 0, 1, [0, 0, 0])
  for (let c = 0; c < 3; c++) expect(flux[c]).toBeCloseTo(lit[c], 8)
  expect(flux[0]).toBeCloseTo(field.colors[0] / (3 - 1.01) ** 2, 8)
  // Air behind the planet is in its shadow.
  expect(addPointFlux(field, 0, 0, -1.02, [0, 0, 0])[0]).toBe(0)
  // A point off to the side but above the source's horizon sees it.
  expect(addPointFlux(field, .9, 0, .9, [0, 0, 0])[0]).toBeGreaterThan(0)
  // Past the horizon seen from the source (acos 1/3 from the sub-source point) it does not.
  expect(addPointFlux(field, 1.02, 0, 0, [0, 0, 0])[0]).toBe(0)
})

test('§2–3 the air options compile in only while on: 0.29 source otherwise', () => {
  const planet = earth()
  try {
    planet.setAtmosphere({...EARTH_ATMOSPHERE_FULL})
    const shell = planet.children.find(c => c.name === 'scattering-atmosphere') as THREE.Mesh
    const surface = planet.surface.material, sky = shell.material as THREE.ShaderMaterial
    for (const material of [surface, sky]) {
      expect(material.fragmentShader).not.toMatch(/^\s*#define OC_AIR_POINT_LIGHTS/m)
      expect(material.defines?.OC_AIR_POINT_LIGHTS).toBeUndefined()
      expect(material.defines?.OC_AIR_ECLIPSE_TRANSPORT).toBeUndefined()
    }
    expect(surface.uniforms.ocAirOzone.value.w).toBe(0)
    planet.setAtmosphere({...EARTH_ATMOSPHERE_FULL, eclipseTransport: true})
    expect(surface.uniforms.ocAirOzone.value.w).toBe(1)
  } finally {planet.dispose()}
  // The define follows the uniforms before each draw and bumps the program once per switch.
  const uniforms = {ocPointLayers: {value: 0}, ocAirOzone: {value: new THREE.Vector4()}}
  const material = new THREE.ShaderMaterial({uniforms})
  let calls = 0
  material.onBeforeRender = () => {calls++}
  syncAirDefines(material, uniforms)
  const draw = () => material.onBeforeRender(null!, null!, null!, null!, null!, null!)
  const version = () => material.version
  draw(); const v0 = version()
  expect(material.defines.OC_AIR_POINT_LIGHTS).toBeUndefined()
  uniforms.ocPointLayers.value = 1; uniforms.ocAirOzone.value.w = 1; draw()
  expect(material.defines.OC_AIR_POINT_LIGHTS).toBe('')
  expect(material.defines.OC_AIR_ECLIPSE_TRANSPORT).toBe('')
  expect(version()).toBe(v0 + 1)
  draw(); expect(version()).toBe(v0 + 1)
  uniforms.ocPointLayers.value = 0; uniforms.ocAirOzone.value.w = 0; draw()
  expect('OC_AIR_POINT_LIGHTS' in material.defines).toBe(false)
  expect(calls).toBe(4)
  expect(atmosphereScatteringGLSL).toContain('#ifdef OC_AIR_ECLIPSE_TRANSPORT')
})

test('§3 eclipse transport: off by default, needs multiple scattering, shares the table, validated', () => {
  const R = 6378137
  expect(atmosphereUniforms(EARTH_ATMOSPHERE_FULL, R).transport).toBe(0)
  expect(atmosphereUniforms({...EARTH_ATMOSPHERE_FULL, eclipseTransport: true}, R).transport).toBe(1)
  expect(atmosphereUniforms({...EARTH_ATMOSPHERE_FULL, multipleScattering: false, eclipseTransport: true}, R).transport).toBe(0)
  expect(atmosphereTable({...EARTH_ATMOSPHERE_FULL, eclipseTransport: true}, R).data).toBe(atmosphereTable(EARTH_ATMOSPHERE_FULL, R).data)
  expect(() => checkAtmosphere({...EARTH_ATMOSPHERE_FULL, eclipseTransport: 1 as unknown as boolean}, R)).toThrow()
})

test('§5 the worker table is the synchronous table to the bit, shared while in flight', async () => {
  const R = 6371000, air = {...EARTH_ATMOSPHERE_FULL, groundAlbedo: .27}
  // The same parameters under another cache key (key order), built on this thread for reference.
  const reordered = Object.fromEntries(Object.entries(air).reverse()) as typeof air
  expect(atmosphereTableReady(air, R)).toBe(false)
  const first = atmosphereTableAsync(air, R), second = atmosphereTableAsync(air, R)
  expect(second).toBe(first)
  const built = await first
  expect(atmosphereTableReady(air, R)).toBe(true)
  const reference = atmosphereTable(reordered, R).data
  expect(reference).not.toBe(built.data)
  expect(built.data.length).toBe(reference.length)
  let differing = 0
  for (let i = 0; i < reference.length; i++) if (built.data[i] !== reference[i]) differing++
  expect(differing).toBe(0)
  expect(atmosphereTable(air, R).data).toBe(built.data)
})

test('§5 background setAtmosphere draws single scattering until the table arrives, then the full air', async () => {
  const planet = earth()
  try {
    const air = {...EARTH_ATMOSPHERE_FULL, groundAlbedo: .23}
    planet.setAtmosphere(air, {background: true})
    const layer = planet.surface.material.uniforms.ocAirLayer.value
    expect(layer.x).toBe(0)
    await planet.atmosphereReady
    expect(layer.x).toBe(1)
    expect(layer.y).toBe(1)
    // A cached table applies at once.
    planet.setAtmosphere(air, {background: true})
    expect(planet.surface.material.uniforms.ocAirLayer.value.x).toBe(1)
  } finally {planet.dispose()}
})

test('§4 per-material tone mapping: own curve, off or the page, with distinct programs and a clean restore', () => {
  const a = new THREE.MeshBasicMaterial(), b = new THREE.MeshStandardMaterial()
  const originalKey = a.customProgramCacheKey()
  setMaterialToneMapping(a, {knee: .7})
  expect(a.toneMapped).toBe(false)
  const shader = {uniforms: {}, fragmentShader: 'void main(){\n#include <tonemapping_fragment>\n}', vertexShader: ''} as unknown as THREE.WebGLProgramParametersWithUniforms
  a.onBeforeCompile(shader, null!)
  expect(shader.fragmentShader).not.toContain('#include <tonemapping_fragment>')
  expect(shader.fragmentShader).toContain('ocMaterialShoulder(gl_FragColor.rgb)')
  const shoulderKey = a.customProgramCacheKey()
  setMaterialToneMapping(a, false)
  const offKey = a.customProgramCacheKey()
  expect(offKey).not.toBe(shoulderKey)
  const offShader = {uniforms: {}, fragmentShader: '#include <tonemapping_fragment>', vertexShader: ''} as unknown as THREE.WebGLProgramParametersWithUniforms
  a.onBeforeCompile(offShader, null!)
  expect(offShader.fragmentShader).toBe('#include <tonemapping_fragment>')
  // Materials whose own hooks differ keep distinct keys.
  b.onBeforeCompile = shader => {shader.fragmentShader = '// b\n' + shader.fragmentShader}
  setMaterialToneMapping(b, {})
  expect(b.customProgramCacheKey()).not.toBe(shoulderKey)
  expect(() => setMaterialToneMapping(b, {exposure: 0})).toThrow(RangeError)
  setMaterialToneMapping(a, null)
  expect(a.toneMapped).toBe(true)
  expect(a.customProgramCacheKey()).toBe(originalKey)
})
