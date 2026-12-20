// 0.49 render realism (docs/guides/realism.md): the default sources are the 0.48 text to the byte, the Canvas fallback
// draws the 0.48 pixels without `realism`, and each physical model reproduces its reference values.
import {expect, test} from 'bun:test'
import {createHash} from 'node:crypto'
import {naturalFragment, naturalPreviewFragment} from '../../src/gpu/discs/natural'
import {discFragment, discVertex} from '../../src/gpu/discs/shaders'
import {createSurfaceMaterial} from '../../src/three/material'
import {createScatteringShell} from '../../src/three/atmosphere'
import {createEclipseField, eclipseGLSL, eclipseVisibility} from '../../src/gpu/eclipse'
import {atmosphereScatteringGLSL, chapman} from '../../src/gpu/atmosphereScattering'
import {cloudImageGLSL} from '../../src/gpu/cloudImage'
import {rasterPlanetDisc} from '../../src/gpu/discs/canvas'
import {
  AIR, CITY_LIGHT_RADIANCE, CO2, EARTH_ATMOSPHERE, EARTH_ATMOSPHERE_FULL, EARTH_GAS, MARS_ATMOSPHERE, MARS_GAS, SOLAR_LIMB_DARKENING, addNightEmission, checkRealism,
  cloudAlbedo, cloudOpticalDepth, coxMunkSlopes, cpuAirScatter, cpuAirScatterGround, cpuAirSegment, cpuAirSunTransmittance, createEmissionMask, eclipseLight,
  fresnelDielectric, gasAtmosphere, limbDarkenedOverlap, nightUniforms, oceanGlint, oceanUniforms, prepareCpuAir, rayleighCrossSection,
  rayleighOpticalDepth, scaleHeightM, surfaceRefractivity, whitecapCoverage,
} from '../../src/gpu/realism'
import {discOverlap} from '../../src/gpu/eclipse'
import {lcg} from '../fixtures/random'

// sha256 (first 16 hex digits) of each default source at af893f3 (0.47.0), before any 0.49 code.
const BASELINE: Record<string, string> = {
  natural0: '4a3c000a6d2ab9b1', natural1: '92f533d5eb6cd2d2', natural2: 'bebf08abcdb88ef5', natural3: '5cce9f296c7687e2',
  natural4: 'ca0b72098288098b', natural5: '3d76eca4650c5009', natural6: '4871cbb535950c8a', natural7: 'c988c7122bcae4da',
  natural8: '33bff72ab8a09e9c', natural9: '7eff37d523b624e4', natural10: 'd385b0934b0838b0', natural11: '39e8d0dc505756c4',
  natural12: 'f51918888e8d5ac1', natural13: 'd253469404bbc1fb', natural14: 'f54d69ed9d8efac4', natural15: '262273f935671b1a',
  preview0: '82f5009517150b21', preview1: 'd6658b9811d9edb8', preview2: 'fb3df2229cfa8102', preview3: '9973745e7be484fd',
  disc0: 'c7c8c468f79f5186', disc1: 'b7781b694b74baed', disc2: '8ba5fe559aa0d868', disc3: '0824e6fb60fd4b78', vertex: 'b1a3b67937b80b22',
  threeVertex: 'c95a231e9f6fa7cf', threeFragment: 'd18e9aeea3d09a3f', shellFragment: '9f2431bd1e57f5d6',
  eclipse: 'd434f552425a6af1', air: 'aca7e1d436982815', cloud: '632db2ea7cdf7570',
}
const sha = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 16)

test('default shader sources are the 0.48 text to the byte', () => {
  const now: Record<string, string> = {}
  for (let k = 0; k < 16; k++) now[`natural${k}`] = sha(naturalFragment(!!(k & 1), !!(k & 2), !!(k & 4), !!(k & 8)))
  for (let k = 0; k < 4; k++) now[`preview${k}`] = sha(naturalPreviewFragment(!!(k & 1), !!(k & 2)))
  for (let k = 0; k < 4; k++) now[`disc${k}`] = sha(discFragment(!!(k & 1), !!(k & 2)))
  now.vertex = sha(discVertex)
  const surface = createSurfaceMaterial()
  now.threeVertex = sha(surface.material.vertexShader); now.threeFragment = sha(surface.material.fragmentShader)
  now.shellFragment = sha((createScatteringShell(surface.material.uniforms).material as {fragmentShader: string}).fragmentShader)
  now.eclipse = sha(eclipseGLSL); now.air = sha(atmosphereScatteringGLSL); now.cloud = sha(cloudImageGLSL)
  expect(now).toEqual(BASELINE)
  // Switching an option on and off again returns to the 0.48 source.
  surface.setOcean({}); surface.setCloudLayer({}, 6371e3)
  surface.setNightEmission({mask: createEmissionMask({width: 4, height: 2, data: new Uint8Array(8)})})
  expect(sha(surface.material.fragmentShader)).not.toBe(BASELINE.threeFragment)
  surface.setOcean(null); surface.setCloudLayer(null, 6371e3); surface.setNightEmission(null)
  expect(sha(surface.material.fragmentShader)).toBe(BASELINE.threeFragment)
  surface.dispose()
})

const fnv = (b: ArrayLike<number>) => {let h = 0x811c9dc5; for (let i = 0; i < b.length; i++) {h ^= b[i]; h = Math.imul(h, 0x01000193) >>> 0} return h.toString(16).padStart(8, '0')}
const light = [.62, .28, .73] as const
const moon = (options?: Parameters<typeof createEclipseField>[3]) => createEclipseField(1, {x: light[0], y: light[1], z: light[2], angularRadius: .00465},
  [{x: light[0] * 40 + .25, y: light[1] * 40 - .1, z: light[2] * 40, radius: .27}], options)!

test('Canvas fallback: discs without realism draw the 0.48 pixels', () => {
  // Hashes from the af893f3 source (`rasterPlanetDisc` of .local/base, same discs).
  const base = {ocean: '3abcb7f3', desert: 'ea16feca', eclipse: 'de31eee1', gas: '0c827773'}
  const discs = {
    ocean: {x: 48, y: 48, radius: 34, light, natural: true, seed: 3, angle: .4, pitch: .12, biome: 'ocean' as const, atmosphere: .48},
    desert: {x: 48, y: 48, radius: 34, light, seed: 5, angle: .2, biome: 'desert' as const, atmosphere: .3},
    eclipse: {x: 48, y: 48, radius: 34, light, natural: true, seed: 7, angle: 1, biome: 'forest' as const, atmosphere: .5, eclipse: moon()},
    gas: {x: 48, y: 48, radius: 34, light, natural: true, seed: 2, angle: 0, biome: 'gas' as const, atmosphere: .6},
  }
  const draw = (d: object) => {
    const px = new Uint8ClampedArray(96 * 96 * 4)
    rasterPlanetDisc(d as never, {left: 0, top: 0, width: 96, height: 96, step: 1}, px)
    return px
  }
  const now = Object.fromEntries(Object.entries(discs).map(([k, d]) => [k, fnv(draw(d))]))
  expect(now).toEqual(base)
  // With realism the picture changes; an emissive disc ignores it.
  expect(fnv(draw({...discs.ocean, realism: {radiusM: 6371e3, air: EARTH_ATMOSPHERE}}))).not.toBe(base.ocean)
  const star = {x: 48, y: 48, radius: 34, light, natural: true, seed: 1, angle: 0, biome: 'magma' as const, emissive: true}
  expect(fnv(draw({...star, realism: {radiusM: 7e8, air: EARTH_ATMOSPHERE}}))).toBe(fnv(draw(star)))
})

test('an eclipse field without the 0.49 options is the 0.48 field', () => {
  const field = moon()
  expect(Object.keys(field).sort()).toEqual(['casters', 'count', 'omitted', 'parallax', 'sun'])
  expect(Object.keys(moon({limbDarkening: .6})).sort()).toEqual(['casters', 'count', 'limb', 'omitted', 'parallax', 'sun'])
  expect(() => moon({limbDarkening: 1.2})).toThrow(RangeError)
  expect(() => checkRealism({radiusM: 0})).toThrow(RangeError)
  expect(() => checkRealism({radiusM: 1, exposure: 0})).toThrow(RangeError)
})

test('Rayleigh scattering of air from its refractivity (Bodhaine et al. 1999)', () => {
  // Bodhaine et al. 1999 Table 3: σ(550 nm) = 4.51 × 10⁻²⁷ cm², τ(550 nm) = 0.0973 at 1013.25 hPa.
  expect(rayleighCrossSection(AIR, 550) / 4.513e-31).toBeCloseTo(1, 1)
  expect(Math.abs(rayleighCrossSection(AIR, 550) / 4.513e-31 - 1)).toBeLessThan(.02)
  expect(Math.abs(rayleighOpticalDepth(EARTH_GAS, 550) / .0973 - 1)).toBeLessThan(.03)
  // λ⁻⁴ and a little more (dispersion): blue scatters 5–6 times more than red.
  const ratio = rayleighCrossSection(AIR, 440) / rayleighCrossSection(AIR, 680)
  expect(ratio).toBeGreaterThan((680 / 440) ** 4)
  expect(ratio).toBeLessThan(1.1 * (680 / 440) ** 4)
  // Scale heights H = RT/(Mg): Earth 8.43 km at 288 K, Mars 10.7 km at 210 K.
  expect(scaleHeightM(EARTH_GAS) / 1000).toBeCloseTo(8.43, 1)
  expect(scaleHeightM(MARS_GAS) / 1000).toBeCloseTo(10.66, 1)
  // CO₂ scatters about 2.4 times as much as air per molecule (Sneep & Ubachs 2005).
  const co2 = rayleighCrossSection(CO2, 532) / rayleighCrossSection(AIR, 532)
  expect(co2).toBeGreaterThan(2.2); expect(co2).toBeLessThan(2.7)
  // n − 1 of air at 550 nm and 15 °C: 2.77 × 10⁻⁴ (Ciddor 1996).
  expect(surfaceRefractivity(EARTH_GAS) * 1e4).toBeCloseTo(2.77, 1)
  // Mars: thin CO₂ and dust; the generated parameters stay in the model's ranges.
  expect(MARS_ATMOSPHERE.rayleighHeightM).toBeCloseTo(scaleHeightM(MARS_GAS), 0)
  expect(gasAtmosphere(EARTH_GAS).rayleigh[2]).toBeGreaterThan(gasAtmosphere(EARTH_GAS).rayleigh[0])
})

test('CPU air: Chapman sun columns against direct integration, the scatter converges with its steps', () => {
  const R = 6371e3, a = prepareCpuAir(EARTH_ATMOSPHERE, R), T = new Float64Array(3)
  for (const elevationDeg of [90, 30, 10, 3, 0]) {
    const e = elevationDeg * Math.PI / 180, s = [Math.cos(e), Math.sin(e), 0]
    cpuAirSunTransmittance(a, 0, 1, 0, s[0], s[1], s[2], T)
    // Direct midpoint integration of the Rayleigh and Mie columns along the ray to the top of the shell.
    let dR = 0, dM = 0
    const seg = cpuAirSegment(a, 0, 1, 0, s[0], s[1], s[2], 1e9)!, n = 20000, ds = (seg[1] - seg[0]) / n
    for (let i = 0; i < n; i++) {
      const t = seg[0] + (i + .5) * ds, x = s[0] * t, y = 1 + s[1] * t, h = Math.hypot(x, y) - 1
      dR += Math.exp(-h * a.kR) * ds; dM += Math.exp(-h * a.kM) * ds
    }
    for (let c = 0; c < 3; c++) {
      const reference = Math.exp(-(a.rayleigh[c] * dR + a.mieE * dM))
      expect(Math.abs(Math.log(T[c] / reference))).toBeLessThan(.02)
    }
  }
  // Reddening toward the horizon: at 3° the blue is cut far more than the red.
  cpuAirSunTransmittance(a, 0, 1, 0, Math.cos(.0524), Math.sin(.0524), 0, T)
  expect(T[0] / T[2]).toBeGreaterThan(4)
  // Stated errors of the integration against 4096 steps (docs/guides/realism.md §1): the limb's 16 uniform steps
  // within 3 % for tangent heights of 2–30 km; a ray ending on the ground (aerial perspective, the sky in the sea),
  // split at 0.7 scale heights with 4 + 4 steps, within 6.5 %; the 8 uniform steps it replaces err by up to 40 %.
  const sunAt = (deg: number) => [Math.cos(deg * Math.PI / 180), Math.sin(deg * Math.PI / 180), 0]
  const error = (c: ArrayLike<number>, f: ArrayLike<number>) => Math.max(...[0, 1, 2].map(k => Math.abs(c[k] / f[k] - 1)), ...[3, 4, 5].map(k => Math.abs(c[k] - f[k])))
  for (const air of [EARTH_ATMOSPHERE, EARTH_ATMOSPHERE_FULL]) {
    const b = prepareCpuAir(air, R), scatter = (o: number[], d: number[], t0: number, t1: number, steps: number, s: number[]) =>
      cpuAirScatter(b, o[0], o[1], o[2], d[0], d[1], d[2], t0, t1, steps, s[0], s[1], s[2], new Float64Array(6)).slice()
    for (const h of [2e3, 10e3, 30e3]) {
      const o = [-3, 1 + h / R, 0], seg = cpuAirSegment(b, o[0], o[1], 0, 1, 0, 0, 1e9)!
      expect(error(scatter(o, [1, 0, 0], seg[0], seg[1], 16, [0, 0, 1]), scatter(o, [1, 0, 0], seg[0], seg[1], 4096, [0, 0, 1]))).toBeLessThan(.03)
    }
    let worstUniform = 0
    for (const sun of [60, 5]) {
      const s = sunAt(sun)
      for (const elevation of [5, 30, 60]) {
        const m = sunAt(elevation), seg = cpuAirSegment(b, 0, 1, 0, m[0], m[1], 0, 1e9)!
        const split = cpuAirScatterGround(b, 0, 1, 0, m[0], m[1], 0, seg[0], seg[1], true, s[0], s[1], s[2], new Float64Array(6))
        expect(error(split, scatter([0, 1, 0], m, seg[0], seg[1], 4096, s))).toBeLessThan(.065)
      }
      for (const view of [0, 60, 80]) {
        const d = [Math.sin(view * Math.PI / 180), -Math.cos(view * Math.PI / 180), 0], o = [-d[0] * 3, 1 - d[1] * 3, 0]
        const q = o[0] * d[0] + o[1] * d[1], ground = -q - Math.sqrt(q * q - (o[0] ** 2 + o[1] ** 2) + 1)
        const seg = cpuAirSegment(b, o[0], o[1], 0, d[0], d[1], 0, ground)!
        const reference = scatter(o, d, seg[0], seg[1], 4096, s)
        expect(error(cpuAirScatterGround(b, o[0], o[1], 0, d[0], d[1], 0, seg[0], seg[1], false, s[0], s[1], s[2], new Float64Array(6)), reference)).toBeLessThan(.065)
        worstUniform = Math.max(worstUniform, error(scatter(o, d, seg[0], seg[1], 8, s), reference))
      }
    }
    expect(worstUniform).toBeGreaterThan(.2)
  }
  // The clear sky from the ground is blue.
  const o = [0, 1 + 1e-6, 0], up = cpuAirSegment(a, o[0], o[1], o[2], 0, 1, 0, 1e9)!
  const fine = cpuAirScatter(a, o[0], o[1], o[2], 0, 1, 0, up[0], up[1], 1024, Math.SQRT1_2, Math.SQRT1_2, 0, new Float64Array(6))
  expect(fine[2]).toBeGreaterThan(1.5 * fine[0])
  // A vertical column is one scale height (less ~0.1 % for the curvature of the shell).
  expect(Math.abs(chapman(a.kR, 0, 1) - 1)).toBeLessThan(.005)
})

test('ocean: exact Fresnel, Cox–Munk slopes, whitecaps and an energy-consistent glint', () => {
  // Normal incidence: ((n − 1)/(n + 1))²; against Snell and the two polarisations at 60°.
  expect(fresnelDielectric(1, 1.34)).toBeCloseTo((.34 / 2.34) ** 2, 10)
  const ci = Math.cos(Math.PI / 3), st = Math.sin(Math.PI / 3) / 1.34, ct = Math.sqrt(1 - st * st)
  const rs = ((ci - 1.34 * ct) / (ci + 1.34 * ct)) ** 2, rp = ((ct - 1.34 * ci) / (ct + 1.34 * ci)) ** 2
  expect(fresnelDielectric(ci, 1.34)).toBeCloseTo((rs + rp) / 2, 10)
  expect(fresnelDielectric(0, 1.34)).toBeCloseTo(1, 6)
  expect(coxMunkSlopes(10).upwind).toBeCloseTo(.0316, 12); expect(coxMunkSlopes(10).crosswind).toBeCloseTo(.0222, 12)
  expect(whitecapCoverage(10)).toBeCloseTo(2.95e-6 * 10 ** 3.52, 12)
  expect(whitecapCoverage(10)).toBeGreaterThan(.009); expect(whitecapCoverage(10)).toBeLessThan(.011)
  // Directional albedo of the glint under a sun 30° from the zenith: ∫ L μv dΩ / (π μ₀) close to the mean Fresnel
  // reflectance of the facets (about 0.02), less a little for shadowing; isotropic and wind-aligned agree.
  for (const ocean of [{windMs: 7}, {windMs: 7, windAzimuthDeg: 40}, {windMs: 2}]) {
    const u = oceanUniforms(ocean), N = [0, 0, 1] as const, mu0 = Math.cos(Math.PI / 6), L = [Math.sin(Math.PI / 6), 0, mu0] as const
    let flux = 0
    const nt = 600, np = 600
    for (let i = 0; i < nt; i++) for (let j = 0; j < np; j++) {
      const th = (i + .5) / nt * Math.PI / 2, ph = (j + .5) / np * 2 * Math.PI
      const V = [Math.sin(th) * Math.cos(ph), Math.sin(th) * Math.sin(ph), Math.cos(th)] as const
      flux += oceanGlint(u, N, V, L, [1, 0, 0], [0, 1, 0]) * Math.cos(th) * Math.sin(th) * (Math.PI / 2 / nt) * (2 * Math.PI / np)
    }
    const albedo = flux / (Math.PI * mu0)
    expect(albedo).toBeGreaterThan(.017); expect(albedo).toBeLessThan(.03)
  }
  // A calmer sea concentrates the glint: higher peak radiance at the mirror direction.
  const N = [0, 0, 1] as const, L = [Math.sin(.4), 0, Math.cos(.4)] as const, V = [-Math.sin(.4), 0, Math.cos(.4)] as const
  expect(oceanGlint(oceanUniforms({windMs: 2}), N, V, L, [1, 0, 0], [0, 1, 0])).toBeGreaterThan(3 * oceanGlint(oceanUniforms({windMs: 12}), N, V, L, [1, 0, 0], [0, 1, 0]))
})

test('cloud deck: delta-Eddington against Monte Carlo, an exact inversion of the map brightness', () => {
  // Photons in a conservative plane-parallel slab with a Henyey–Greenstein phase function (g = 0.85).
  const rand = lcg(12345)
  function monteCarlo(tau: number, mu0: number, g = .85, photons = 40000) {
    let reflected = 0
    for (let p = 0; p < photons; p++) {
      let z = 0, mu = mu0 // optical depth from the top, direction cosine downward
      for (;;) {
        z += -Math.log(1 - rand()) * mu
        if (z < 0) {reflected++; break}
        if (z > tau) break
        const s = (1 - g * g) / (1 - g + 2 * g * rand()), cosT = (1 + g * g - s * s) / (2 * g)
        const sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT)), phi = 2 * Math.PI * rand()
        mu = mu * cosT + Math.sqrt(Math.max(0, 1 - mu * mu)) * sinT * Math.cos(phi)
      }
    }
    return reflected / photons
  }
  for (const [tau, mu0] of [[2, 1], [8, 1], [8, .5], [32, .7]] as const) {
    const mc = monteCarlo(tau, mu0), de = cloudAlbedo(tau, mu0)
    expect(Math.abs(de - mc)).toBeLessThan(.05)
  }
  expect(cloudAlbedo(0, .5)).toBe(0)
  expect(cloudAlbedo(1e4, .5)).toBeGreaterThan(.99)
  for (let t = .5; t < 60; t *= 1.5) expect(cloudAlbedo(t * 1.5, .6)).toBeGreaterThan(cloudAlbedo(t, .6))
  for (const R of [.001, .02, .1, .3, .6, .9]) expect(cloudAlbedo(cloudOpticalDepth(R), 1)).toBeCloseTo(R, 8)
  expect(cloudOpticalDepth(.999)).toBeLessThanOrEqual(256)
})

test('eclipse light: limb-darkened overlap and the refracted light of a total lunar eclipse', () => {
  // Covered share of a limb-darkened disc by brute force on a fine grid.
  function brute(a: number, b: number, d: number, u: number) {
    let total = 0, covered = 0
    const n = 600
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const x = ((i + .5) / n * 2 - 1) * a, y = ((j + .5) / n * 2 - 1) * a, r2 = (x * x + y * y) / (a * a)
      if (r2 > 1) continue
      const I = 1 - u + u * Math.sqrt(1 - r2)
      total += I
      if ((x - d) ** 2 + y * y < b * b) covered += I
    }
    return covered / total
  }
  for (const [b, d] of [[.5, .9], [1.1, .3], [.3, .2], [.8, 1.5]] as const) {
    expect(Math.abs(limbDarkenedOverlap(1, b, d, .6) - brute(1, b, d, .6))).toBeLessThan(.01)
    expect(limbDarkenedOverlap(1, b, d, 0)).toBeCloseTo(discOverlap(1, b, d), 10)
  }
  // A small occluder over the centre hides more light than its area share.
  expect(limbDarkenedOverlap(1, .3, 0, .6)).toBeGreaterThan(.09 * 1.2)
  // Without the options the light equals the 0.48 visibility.
  const field = moon(), out = new Float64Array(3)
  for (const q of [[.1, .2, .97], [.5, .1, .86], [-.3, .4, .87]] as const) {
    eclipseLight(field, q[0], q[1], q[2], out)
    expect(out[0]).toBeCloseTo(eclipseVisibility(field, q[0], q[1], q[2]), 5)
  }
  // Total lunar eclipse: the Moon (radius 1) 221 radii behind Earth. The centre of the umbra receives ~10⁻⁴ of the
  // open sun (the Danjon L2–L3 range, Link 1956), much redder than sunlight; without air, nothing.
  const sun = [0, 0, 1], lunar = (air: boolean) => createEclipseField(1, {x: 0, y: 0, z: 1e5, radius: 465},
    [{x: 0, y: 0, z: 221.3, radius: 6371 / 1737.4,
      atmosphere: air ? {scattering: EARTH_ATMOSPHERE, radiusM: 6371e3, refractivity: surfaceRefractivity(EARTH_GAS)} : undefined}],
    {limbDarkening: SOLAR_LIMB_DARKENING})!
  const centre = eclipseLight(lunar(true), 0, 0, sun[2] * 0, new Float64Array(3)), dark = eclipseLight(lunar(false), 0, 0, 0, new Float64Array(3))
  expect(dark[0]).toBeCloseTo(0, 12)
  expect(centre[0]).toBeGreaterThan(1e-5); expect(centre[0]).toBeLessThan(3e-3)
  expect(centre[0] / centre[2]).toBeGreaterThan(5)
  // Toward the umbra's edge the refracted light grows.
  const edge = eclipseLight(lunar(true), 0, .9, 0, new Float64Array(3))
  expect(edge[0]).toBeGreaterThan(centre[0])
})

test('night emission: city lights through twilight, thermal glow as Planck radiance', () => {
  const lum = (c: readonly number[]) => .2126 * c[0] + .7152 * c[1] + .0722 * c[2]
  expect(lum(CITY_LIGHT_RADIANCE)).toBeCloseTo(1e-3 / (1361 / Math.PI), 12)
  expect(CITY_LIGHT_RADIANCE[0]).toBeGreaterThan(CITY_LIGHT_RADIANCE[2])
  const mask = createEmissionMask({width: 4, height: 2, data: new Uint8Array(8)})
  const u = nightUniforms({mask}), at = (deg: number) => addNightEmission(u, 1, Math.sin(deg * Math.PI / 180), [0, 0, 0])[1]
  expect(at(10)).toBe(0); expect(at(3)).toBe(0)
  expect(at(-1.5)).toBeGreaterThan(0); expect(at(-1.5)).toBeLessThan(at(-6))
  expect(at(-30)).toBeCloseTo(CITY_LIGHT_RADIANCE[1], 15)
  const thermal = nightUniforms({mask, kind: 'thermal'})
  const cool = addNightEmission(thermal, .1, 1, [0, 0, 0]), hot = addNightEmission(thermal, 1, 1, [0, 0, 0])
  expect(hot[0]).toBeGreaterThan(10 * cool[0])
  expect(hot[0]).toBeGreaterThan(hot[2])
  // Visible at the display scale: 1450 K basalt is a few hundredths of a white surface at noon, in red.
  expect(hot[0]).toBeGreaterThan(.01); expect(hot[0]).toBeLessThan(1)
  expect(() => createEmissionMask({width: 3, height: 2, data: new Uint8Array(6)})).toThrow(RangeError)
})
