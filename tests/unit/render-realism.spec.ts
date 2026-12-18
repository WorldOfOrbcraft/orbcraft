import {expect, test} from 'bun:test'
import * as THREE from 'three'
import {EARTH_ATMOSPHERE, atmosphereUniforms, chapman, checkAtmosphere} from '../../src/gpu/atmosphereScattering.ts'
import {GLINT_ALPHA2, coxMunkAlpha} from '../../src/gpu/glint.ts'
import {naturalFragment} from '../../src/gpu/discs/natural.ts'
import {createSurfaceMaterial} from '../../src/three/material.ts'
import {PlanetObject} from '../../src/three/PlanetObject.ts'

// docs/render-realism-0280.md

/** Column density by midpoint integration, units of sea-level density × scale height. */
function column(X: number, h: number, cosZ: number) {
  const r0 = X + h, side = r0 * Math.sqrt(1 - cosZ * cosZ), along = r0 * cosZ
  let sum = 0
  const ds = .002
  for (let t = ds / 2; t < 400; t += ds) sum += Math.exp(-(Math.hypot(side, along + t) - X)) * ds
  return sum
}

test('the Chapman approximation stays within 1 % (Earth) and 3 % (R/H = 50) of numerical integration', () => {
  // R/H = 796 is Earth's Rayleigh layer, 5309 its Mie layer; 50 is a thick, tenuous atmosphere.
  for (const [X, bound] of [[50, .03], [796.4, .01], [5309, .01]]) {
    let worst = 0
    for (const h of [0, 1, 3]) for (const c of [1, .7, .4, .2, .1, .03, 0, -.03, -.08]) {
      const exact = column(X, h, c)
      if (exact > 60) continue // transmittance below e^-60 at any β·H ≥ 1: both are black
      worst = Math.max(worst, Math.abs(chapman(X, h, c) / exact - 1))
    }
    expect(worst).toBeLessThan(bound)
  }
  // Earth's Rayleigh layer (R/H = 796) at the horizon: √(πX/2) to 0.1 %.
  expect(chapman(796.4, 0, 0) / Math.sqrt(Math.PI * 796.4 / 2)).toBeCloseTo(1, 3)
})

test('sunlight crossing Earth\'s air at the horizon is reddened, overhead it is nearly white', () => {
  const {rayleigh, rayleighHeightM, mie, mieExtinction, mieHeightM} = EARTH_ATMOSPHERE
  const transmittance = (cosZ: number) => rayleigh.map(b => Math.exp(-b * rayleighHeightM * chapman(6371e3 / rayleighHeightM, 0, cosZ)
    - mie * mieExtinction * mieHeightM * chapman(6371e3 / mieHeightM, 0, cosZ)))
  const [r, g, b] = transmittance(1)
  expect(b).toBeGreaterThan(.6)
  expect(r).toBeGreaterThan(.9)
  const [rh, gh, bh] = transmittance(0)
  expect(rh / bh).toBeGreaterThan(1000)
  expect(rh).toBeGreaterThan(gh)
})

test('Cox–Munk glint width and parameter checks', () => {
  expect(coxMunkAlpha(7)).toBeCloseTo(.197, 3)
  expect(coxMunkAlpha(0)).toBeCloseTo(Math.sqrt(.003), 6)
  expect(GLINT_ALPHA2).toBeCloseTo(.003 + .00512 * 7, 9)
  expect(() => coxMunkAlpha(-1)).toThrow(RangeError)
  expect(() => coxMunkAlpha(Number.NaN)).toThrow(RangeError)
  const u = atmosphereUniforms(EARTH_ATMOSPHERE, 6371e3)
  expect(u.shape[0]).toBeCloseTo(1 + 60 / 6371, 9)
  expect(u.shape[1]).toBeCloseTo(6371 / 8, 6)
  expect(u.rayleigh[2]).toBeCloseTo(33.1e-6 * 6371e3, 6)
  expect(u.mie[2]).toBe(.76)
  expect(() => checkAtmosphere({...EARTH_ATMOSPHERE, mieG: 1}, 6371e3)).toThrow(RangeError)
  expect(() => checkAtmosphere({...EARTH_ATMOSPHERE, topM: 7e6}, 6371e3)).toThrow(RangeError)
  expect(() => checkAtmosphere(EARTH_ATMOSPHERE, 0)).toThrow(RangeError)
})

test('the globe program fits the 16 texture units WebGL 2 guarantees and follows the host tone mapping', () => {
  const surface = createSurfaceMaterial()
  try {
    const fragment = surface.material.fragmentShader
    const samplers = new Set<string>()
    for (const [, list] of fragment.matchAll(/uniform\s+sampler2D\s+([^;]+);/g)) for (const name of list.split(',')) samplers.add(name.trim())
    expect(samplers.has('waterMask')).toBe(true)
    expect(samplers.size).toBeLessThanOrEqual(16)
    expect(fragment).toContain('#include <tonemapping_fragment>')
  } finally {surface.dispose()}
  // The natural disc's open-water lobe uses the Cox–Munk width.
  expect(naturalFragment(false)).toContain(`max(${GLINT_ALPHA2.toFixed(6)}`)
})

test('atmosphere and water mask: one owned shell, radius-scaled, source data kept, released on null and dispose', () => {
  const planet = new PlanetObject({id: 'e', name: 'E', radiusM: 6371e3, coordinates: 'body-fixed-east-north-degrees'})
  const shells = () => planet.children.filter(c => c.name === 'scattering-atmosphere') as THREE.Mesh[]
  const u = planet.surface.material.uniforms
  planet.setAtmosphere()
  planet.setAtmosphere()
  expect(shells().length).toBe(1)
  expect(shells()[0].scale.x).toBeCloseTo(1 + 60 / 6371, 9)
  expect(u.ocAir.value.x).toBe(1)
  expect(u.ocAirSun).toBe(u.lightDirection)
  // A new radius rescales the shell and the coefficients.
  planet.planet = {...planet.planet, radiusM: 3389.5e3}
  expect(shells()[0].scale.x).toBeCloseTo(1 + 60 / 3389.5, 9)
  expect(u.ocAirRayleigh.value.z).toBeCloseTo(33.1e-6 * 3389.5e3, 6)

  const data = new Uint8Array(8 * 4).fill(255)
  planet.setWaterMask({width: 8, height: 4, data}, 12)
  expect(u.hasWaterMask.value).toBe(1)
  expect(u.waterMask.value.image.data).toBe(data)
  expect(u.ocWaterAlpha.value).toBeCloseTo(coxMunkAlpha(12), 9)
  expect(() => planet.setWaterMask({width: 8, height: 8, data: new Uint8Array(64)})).toThrow(RangeError)
  expect([...data].every(v => v === 255)).toBe(true)
  planet.setWaterMask(null)
  expect(u.hasWaterMask.value).toBe(0)

  planet.setAtmosphere(null)
  expect(shells().length).toBe(0)
  expect(u.ocAir.value.x).toBe(0)
  planet.setAtmosphere(EARTH_ATMOSPHERE)
  planet.dispose()
  expect(shells().length).toBe(0)
})
