import {expect, test} from 'bun:test'
import * as THREE from 'three'
import {ATMOSPHERE_TABLE_SIZE, EARTH_ATMOSPHERE, EARTH_ATMOSPHERE_FULL, atmosphereNeedsTable, atmosphereTable, atmosphereUniforms, chapman,
  checkAtmosphere, type AtmosphereScattering} from '../../src/gpu/atmosphereScattering.ts'
import {addPointIrradiance, createPointLights, POINT_LIGHT_CAPACITY} from '../../src/gpu/pointLights.ts'
import {thermalRadiance} from '../../src/gpu/physicalSurface.ts'
import {BASALT_COOLING, radiativeCooling, STEFAN_BOLTZMANN} from '../../src/gpu/radiativeCooling.ts'
import {forceFieldShader} from '../../src/gpu/discs/forceShader.ts'
import {naturalFragment} from '../../src/gpu/discs/natural.ts'
import {SHAKE_LOG_SCALE, logFieldScale, logFieldTicks, logFieldValue} from '../../src/overlays/fieldScale.ts'
import {createSurfaceMaterial} from '../../src/three/material.ts'
import {PlanetObject} from '../../src/three/PlanetObject.ts'
import {SHOULDER_TONE_MAPPING, shoulderToneMap, shoulderToneMappingGLSL, useShoulderToneMapping} from '../../src/three/toneMapping.ts'
import {equilibriumElongation, prolateTide, tidalFrame} from '../../src/three/tide.ts'

// docs/render-0290.md
const earth = () => new PlanetObject({id: 'e', name: 'E', radiusM: 6378137, coordinates: 'body-fixed-east-north-degrees'})

test('§1 the air sees a caster: both scattering programs gate sunlight by the eclipse visibility and share its uniforms', () => {
  const planet = earth()
  try {
    planet.setAtmosphere()
    const shell = planet.children.find(c => c.name === 'scattering-atmosphere') as THREE.Mesh
    const surface = planet.surface.material, sky = shell.material as THREE.ShaderMaterial
    for (const material of [surface, sky]) {
      expect(material.fragmentShader).toContain('#define OC_AIR_SUN_VISIBLE(p) (ocCasterCount>0?ocVisibility(p):1.)')
      expect(material.fragmentShader).toContain('OC_AIR_SUN_VISIBLE(p) * (toSun')
    }
    // Same uniform objects: a host clearing the field (or Solar's check setting the count to 0) clears both.
    for (const name of ['ocSun', 'ocCasters', 'ocCasterCount', 'ocParallax', 'ocFigure', 'ocAirTable'])
      expect(sky.uniforms[name]).toBe(surface.uniforms[name])
  } finally {planet.dispose()}
})

test('§2 shoulder tone mapping: identity up to the knee, C¹ there, monotonic, bounded by 1', () => {
  const {knee} = SHOULDER_TONE_MAPPING
  for (const v of [0, 1e-4, .003, .02, .08, .3, .5, knee]) {
    const out = shoulderToneMap([v, v * .5, v * .25])
    expect([...out]).toEqual([v, v * .5, v * .25])
  }
  const peak = (v: number) => shoulderToneMap([v, v, v])[0]
  const h = 1e-6
  expect((peak(knee + h) - peak(knee)) / h).toBeCloseTo(1, 4)
  let last = 0
  for (let v = 0; v < 50; v += .01) {const y = peak(v); expect(y).toBeGreaterThanOrEqual(last); expect(y).toBeLessThan(1); last = y}
  // Hue of the compressed peak channel kept, desaturated toward white.
  const [r, g, b] = shoulderToneMap([4, 1, .2])
  expect(r).toBeGreaterThan(g); expect(g).toBeGreaterThan(b); expect(r).toBeLessThan(1)
  expect(() => shoulderToneMappingGLSL({knee: 1, desaturation: .1})).toThrow(RangeError)
})

test('§2 useShoulderToneMapping writes three\'s CustomToneMapping once and selects it', () => {
  const renderer = {toneMapping: THREE.NoToneMapping} as unknown as THREE.WebGLRenderer
  useShoulderToneMapping(renderer)
  expect(renderer.toneMapping).toBe(THREE.CustomToneMapping)
  expect(THREE.ShaderChunk.tonemapping_pars_fragment).toContain(shoulderToneMappingGLSL())
  expect(() => useShoulderToneMapping(renderer)).not.toThrow()
  expect(() => useShoulderToneMapping(renderer, {knee: .5, desaturation: .15})).toThrow(RangeError)
})

test('§3 logarithmic field scale: decades share the ramp, inverse and ticks agree, shader option in both paths', () => {
  expect(logFieldScale(1)).toBe(1)
  expect(logFieldScale(1e-3)).toBeCloseTo(.4, 12)
  expect(logFieldScale(1e-5)).toBe(0)
  expect(logFieldScale(Number.NaN)).toBe(0)
  expect(logFieldScale(10)).toBe(1)
  for (const v of [1e-5, 3e-4, .02, 1]) expect(logFieldValue(logFieldScale(v))).toBeCloseTo(v, 12)
  expect(logFieldTicks(SHAKE_LOG_SCALE).map(([v]) => v)).toEqual([1e-5, 1e-4, 1e-3, 1e-2, 1e-1, 1])
  expect(forceFieldShader).toContain('uniform vec2 ocFieldShake')
  expect(forceFieldShader).toContain('if (ocFieldShake.y > 0.)')
})

test('§4 point lights: grey-body irradiance, capacity, horizon band and caster shadow', () => {
  const R = 6371e3
  const field = createPointLights(R, [{x: 0, y: 0, z: 3 * R, radius: .1 * R, temperatureK: 3000, emissivity: .9}])!
  expect(field.count).toBe(1)
  const rgb = thermalRadiance(3000)
  // One receiver radius from the centre: ε·B(T)/B☉-at-1-AU·(a/R)².
  for (let c = 0; c < 3; c++) expect(field.colors[c]).toBeCloseTo(.9 * rgb[c] * .01, 3)
  // Sub-source point (distance 2 R, normal toward it): colour / 4.
  const out = [0, 0, 0]
  addPointIrradiance(field, 0, 0, 1, 0, 0, 1, out)
  for (let c = 0; c < 3; c++) expect(out[c]).toBeCloseTo(field.colors[c] / 4, 5)
  // Continuous through the horizon band, zero well below it.
  const at = (nz: number) => {const o = [0, 0, 0]; addPointIrradiance(field, 0, 0, 1, Math.sqrt(1 - nz * nz), 0, nz, o); return o[0]}
  expect(at(-.2)).toBe(0)
  expect(at(.0499)).toBeCloseTo(at(.0501), 2)
  // A caster on the line of sight blocks it.
  const blocked = [0, 0, 0]
  addPointIrradiance(field, 0, 0, 1, 0, 0, 1, blocked, {casters: new Float32Array([0, 0, 2, .3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), count: 1})
  expect(blocked[0]).toBe(0)
  // Five sources keep the four brightest.
  const many = createPointLights(R, Array.from({length: 5}, (_, i) => ({x: 0, y: 0, z: (2 + i) * R, radius: .05 * R, temperatureK: 2500})))!
  expect(many.count).toBe(POINT_LIGHT_CAPACITY); expect(many.omitted).toBe(1)
  expect(many.lights[2]).toBe(2)
  expect(createPointLights(R, [{x: 0, y: 0, z: .01 * R, radius: .1 * R, temperatureK: 3000}])).toBeUndefined()
  expect(naturalFragment(false)).toContain('ocPointIrradiance(view, normal)')
})

test('§4 the globe adds point lights in solar photometry, defaults to none and stays within 16 samplers', () => {
  const surface = createSurfaceMaterial()
  try {
    expect(surface.material.uniforms.ocPointCount.value).toBe(0)
    const field = createPointLights(1, [{x: 0, y: 0, z: 2, radius: .1, temperatureK: 3000}])!
    surface.setPointLights(field)
    expect(surface.material.uniforms.ocPointCount.value).toBe(1)
    expect([...surface.material.uniforms.ocPointLights.value.slice(0, 4)].map((v: number) => +v.toFixed(6))).toEqual([0, 0, 2, .1])
    surface.setPointLights()
    expect(surface.material.uniforms.ocPointCount.value).toBe(0)
    const samplers = new Set<string>()
    for (const [, list] of surface.material.fragmentShader.matchAll(/uniform\s+sampler2D\s+([^;]+);/g)) for (const name of list.split(',')) samplers.add(name.trim())
    expect(samplers.has('ocAirTable')).toBe(true)
    expect(samplers.size).toBeLessThanOrEqual(16)
  } finally {surface.dispose()}
})

test('§5 radiative cooling: closed form when lumped, latent plateau, crust dims first, inverse time', () => {
  const T0 = 1500, a = .05, {densityKgM3: rho, heatCapacity: c, emissivity: eps} = BASALT_COOLING
  const lumped = radiativeCooling({temperatureK: T0, radiusM: a})
  for (const t of [1, 30, 600, 3600, 86400]) {
    const exact = T0 * (1 + 9 * eps * STEFAN_BOLTZMANN * T0 ** 3 * t / (rho * c * a)) ** (-1 / 3)
    expect(Math.abs(lumped.at(t).surfaceK / exact - 1)).toBeLessThan(.002)
  }
  // Fully molten at the solidus: the plateau lasts f·L·ρ·a / (3εσT⁴).
  const Ts = BASALT_COOLING.solidusK, molten = radiativeCooling({temperatureK: Ts, radiusM: 10, meltFraction: 1})
  const plateau = BASALT_COOLING.latentHeat * rho * 10 / (3 * eps * STEFAN_BOLTZMANN * Ts ** 4)
  expect(molten.at(.5 * plateau).bulkK).toBeCloseTo(Ts, 6)
  expect(molten.at(.5 * plateau).melt).toBeCloseTo(.5, 2)
  expect(Math.abs(molten.secondsTo(Ts - 1) / plateau - 1)).toBeLessThan(.01)
  // A crust: the surface falls below the interior within minutes while a 100 km body stays molten for years.
  const big = radiativeCooling({temperatureK: 2000, radiusM: 1e5, meltFraction: 1, surface: 'crust'})
  expect(big.at(3600).surfaceK).toBeLessThan(1000)
  expect(big.at(3.15e7).melt).toBeGreaterThan(.99)
  let last = Infinity
  for (const t of [0, .1, 1, 60, 3600, 86400, 3e7]) {const s = big.at(t).surfaceK; expect(s).toBeLessThanOrEqual(last); last = s}
  const t900 = big.secondsTo(900)
  expect(big.at(t900).surfaceK).toBeCloseTo(900, 0)
  const glow = big.glow(60)
  expect(glow[0]).toBeGreaterThan(glow[2])
  expect(() => radiativeCooling({temperatureK: 1500, radiusM: 0})).toThrow(RangeError)
  expect(() => radiativeCooling({temperatureK: 1500, radiusM: 1, meltFraction: 2})).toThrow(RangeError)
})

test('§6 tidal figure: equilibrium elongation, volume, orthonormal frame, globe intersection along each axis', () => {
  expect(equilibriumElongation(1, 2.455)).toBeCloseTo(3.75 / 2.455 ** 3, 12)
  const {ratios, longOverMean} = prolateTide(.25)
  expect(longOverMean ** 3 * ratios[1] * ratios[2]).toBeCloseTo(1, 1)
  const axis: [number, number, number] = [1, 0, 1]
  const {rows} = tidalFrame({axis, elongation: .25})
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++)
    expect(rows[i][0] * rows[j][0] + rows[i][1] * rows[j][1] + rows[i][2] * rows[j][2]).toBeCloseTo(+(i === j), 12)
  const planet = earth()
  try {
    expect(planet.surface.material.uniforms.ocFigure.value.equals(new THREE.Matrix3())).toBe(true)
    planet.setTide({axis, elongation: .25})
    const hit = (d: THREE.Vector3) => planet.intersectReference(new THREE.Ray(d.clone().multiplyScalar(5), d.clone().negate()))!.length()
    expect(hit(new THREE.Vector3(1, 0, 1).normalize())).toBeCloseTo(1, 9)
    expect(hit(new THREE.Vector3(0, 1, 0))).toBeCloseTo(ratios[2], 9)
    expect(hit(new THREE.Vector3(1, 0, -1).normalize())).toBeCloseTo(ratios[1], 9)
    // Surface positions follow the figure (planetocentric direction kept).
    expect(planet.surfacePosition([45, 0]).length()).toBeCloseTo(1, 9)
    expect(planet.surfacePosition([-45, 0]).length()).toBeCloseTo(ratios[1], 9)
    planet.setTide(null)
    expect(planet.surface.material.uniforms.ocFigure.value.equals(new THREE.Matrix3())).toBe(true)
    expect(hit(new THREE.Vector3(0, 1, 0))).toBeCloseTo(1, 9)
    expect(() => planet.setTide({axis, ratios: [1, .1, .1]})).toThrow(RangeError)
  } finally {planet.dispose()}
})

// CPU port of the GLSL `ocAirScatter` for an observer on a spherical Earth: zenith radiance in display units.
function zenith(air: AtmosphereScattering, sunElevationDeg: number) {
  const R = 6371e3, u = atmosphereUniforms(air, R), [top, kR, kM] = u.shape
  const table = u.layer[0] ? atmosphereTable(air, R) : undefined
  const [W, H] = ATMOSPHERE_TABLE_SIZE
  const lookup = (h: number, mu: number) => {
    const x = (.5 + .5 * Math.sign(mu) * Math.sqrt(Math.abs(mu))) * (W - 1), y = Math.sqrt(Math.min(1, Math.max(0, h / (top - 1)))) * (H - 1)
    const i = Math.min(W - 2, Math.floor(x)), j = Math.min(H - 2, Math.floor(y)), fx = x - i, fy = y - j
    return [0, 1, 2, 3].map(c => {const at = (a: number, b: number) => table!.data[(b * W + a) * 4 + c]; return (at(i, j) * (1 - fx) + at(i + 1, j) * fx) * (1 - fy) + (at(i, j + 1) * (1 - fx) + at(i + 1, j + 1) * fx) * fy})
  }
  const e = sunElevationDeg * Math.PI / 180, sun = [Math.cos(e), Math.sin(e)]
  const r0 = 1 + 10 / R, end = top - r0, steps = 96, ds = end / steps
  const g = u.mie[2], g2 = g * g, mu = sun[1]
  const phaseR = .0596831 * (1 + mu * mu), phaseM = .1193662 * (1 - g2) * (1 + mu * mu) / ((2 + g2) * Math.pow(1 + g2 - 2 * g * mu, 1.5))
  const entry = table ? lookup(r0 - 1, -1)[3] : 0, T = [1, 1, 1], sum = [0, 0, 0]
  for (let i = 0; i < steps; i++) {
    const r = r0 + (i + .5) * ds, h = r - 1
    const sR = chapman(kR, h * kR, sun[1]) / kR, sM = chapman(kM, h * kM, sun[1]) / kM
    const dR = Math.exp(-h * kR), dM = Math.exp(-h * kM), t = table ? lookup(h, sun[1]) : [0, 0, 0, 0]
    const view = table ? Math.max(0, lookup(h, -1)[3] - entry) : 0
    for (let k = 0; k < 3; k++) {
      const step = (u.rayleigh[k] * dR + u.mie[1] * dM) * ds
      const toSun = Math.exp(-(u.rayleigh[k] * sR + u.mie[1] * sM + u.ozone[k] * t[3]))
      sum[k] += T[k] * Math.exp(-u.ozone[k] * view) * Math.exp(-.5 * step) *
        (toSun * (u.rayleigh[k] * dR * phaseR + u.mie[0] * dM * phaseM) + t[k] * u.layer[1] * (u.rayleigh[k] * dR + u.mie[0] * dM)) * ds
      T[k] *= Math.exp(-step)
    }
  }
  return sum.map(v => Math.PI * v)
}

test('§7 ozone and multiple scattering: off by default, a correct ozone column, brighter and bluer twilight', () => {
  expect(atmosphereNeedsTable(EARTH_ATMOSPHERE)).toBe(false)
  expect(atmosphereUniforms(EARTH_ATMOSPHERE, 6371e3).layer[0]).toBe(0)
  expect(atmosphereNeedsTable(EARTH_ATMOSPHERE_FULL)).toBe(true)
  expect(() => checkAtmosphere({...EARTH_ATMOSPHERE, ozone: [-1, 0, 0]}, 6371e3)).toThrow(RangeError)
  const {width, height, data} = atmosphereTable(EARTH_ATMOSPHERE_FULL, 6371e3)
  expect(atmosphereTable(EARTH_ATMOSPHERE_FULL, 6371e3).data).toBe(data)
  expect(data.every(Number.isFinite)).toBe(true)
  // The tent's vertical column is its half width (15 km): from the ground straight up (last column, first row) or
  // straight down through the planet (first column); from the top of the shell straight down it crosses it twice.
  expect(data[(width - 1) * 4 + 3] * 6371).toBeCloseTo(15, 2)
  expect(data[3] * 6371).toBeCloseTo(15, 2)
  expect(data[(height - 1) * width * 4 + 3] * 6371).toBeCloseTo(30, 2)
  // Without multiple scattering the table carries ozone only.
  const ozoneOnly = atmosphereTable({...EARTH_ATMOSPHERE, ozone: EARTH_ATMOSPHERE_FULL.ozone}, 6371e3).data
  expect(ozoneOnly.filter((_, i) => i % 4 !== 3).every(v => v === 0)).toBe(true)
  const single = zenith(EARTH_ATMOSPHERE, -4), multiple = zenith({...EARTH_ATMOSPHERE, multipleScattering: true}, -4)
  const full = zenith(EARTH_ATMOSPHERE_FULL, -4)
  for (let c = 0; c < 3; c++) expect(multiple[c]).toBeGreaterThan(single[c] * 1.15)
  // Ozone's Chappuis band takes green and red: the twilight zenith turns blue (Hulburt 1953).
  expect(full[2] / full[1]).toBeGreaterThan(1.5 * single[2] / single[1])
  // 8° below the horizon no sunlit air is left in the 60 km shell; only the higher orders light the zenith.
  expect(Math.max(...zenith(EARTH_ATMOSPHERE, -8))).toBeLessThan(1e-20)
  expect(Math.min(...zenith(EARTH_ATMOSPHERE_FULL, -8))).toBeGreaterThan(5e-7)
})
