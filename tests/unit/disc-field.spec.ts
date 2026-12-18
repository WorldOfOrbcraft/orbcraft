import {describe, expect, test} from 'bun:test'
import {createForceFieldBinding, createForcePack, forceFieldShader, forceTextureSize, updateForcePack} from '../../src/gpu/discs/forceField'
import {createPlanetForces} from '../../src/simulation/planetForces'
import {createAdvectedForces} from '../../src/simulation/surfaceTransport'
import {FORCE_SURFACE, SLOPE_SCALE, foamCoverage, packWaterPlane, waterTilt} from '../../src/gpu/waterResponse'
import {addHotRock, rockAlbedoFactor, thermalRadiance} from '../../src/gpu/physicalSurface'

describe('force field packing', () => {
  test('texture size keeps small grids and reduces wide ones proportionally', () => {
    expect(forceTextureSize(256, 128, 1024)).toEqual({width: 256, height: 128})
    expect(forceTextureSize(4096, 2048, 1024)).toEqual({width: 1024, height: 512})
    expect(forceTextureSize(3000, 1000, 600)).toEqual({width: 600, height: 200})
  })

  test('packs channels in order, repacks only moved revisions and never writes the forces', () => {
    const forces = createPlanetForces({width: 64, height: 32, material:'rock'})
    const pack = createForcePack(forces)
    const first = updateForcePack(pack, forces)
    expect(first).toEqual({a: true, b: true, c: false, uniforms: true})
    expect(pack.c.length).toBe(0) // Rock has no water plane.
    expect(pack.packs).toBe(5)
    expect(updateForcePack(pack, forces)).toEqual({a: false, b: false, c: false, uniforms: false})
    expect(pack.packs).toBe(5)

    forces.apply({kind: 'volcano', lon: 30, lat: 10, radiusDeg: 10, strength: 1})
    forces.step(.2)
    const copies = [forces.heightDelta, forces.wave, forces.heat, forces.shake].map(a => a.slice())
    const change = updateForcePack(pack, forces)
    expect(change.a).toBe(true)
    // The forces arrays are untouched by packing.
    ;[forces.heightDelta, forces.wave, forces.heat, forces.shake].forEach((a, i) => expect(a).toEqual(copies[i]))
    const sample = 10 * 64 + 40
    expect(pack.a[sample * 4]).toBeCloseTo(forces.heightDelta[sample] / 1000, 5)
    expect(pack.a[sample * 4 + 1]).toBeCloseTo(forces.wave[sample], 4)
    expect(pack.a[sample * 4 + 2]).toBeCloseTo(forces.heat[sample], 5)
    expect(pack.a[sample * 4 + 3]).toBeCloseTo(forces.shake[sample], 5)
    expect(pack.b[sample * 2]).toBeCloseTo(forces.windEast[sample], 4)
    expect(pack.peak[2]).toBeGreaterThan(.3)
  })

  test('reduced grids sample source cell centres and keep column 0 at the antimeridian', () => {
    const forces = createPlanetForces({width: 2048, height: 1024})
    const pack = createForcePack(forces, 512)
    expect(pack.width).toBe(512)
    expect(pack.columns[0]).toBe(2)
    expect(pack.columns[511]).toBe(2046)
    expect(pack.rows[0]).toBe(2)
  })

  test('inverse flow repacks even when wind is unchanged and remains after wind subsides', () => {
    const f = createAdvectedForces({width:64, height:32, material:'gas'})
    const p = createForcePack(f, 64, false)
    expect(p.windChannels).toBe(4)
    updateForcePack(p,f)
    f.apply({kind:'storm',lon:0,lat:12,radiusDeg:18,strength:1})
    f.step(.16)
    const change = updateForcePack(p,f)
    expect(change.b).toBe(true)
    expect(p.transported).toBe(true)
    expect(p.stormCount).toBe(0)
    for(let i=0;i<64*32;i++) {
      expect(p.b[4*i+2]).toBe(f.transport.east[i])
      expect(p.b[4*i+3]).toBe(f.transport.north[i])
    }
    // An independent transport publication must invalidate just the wind texture.
    p.transportRevision--
    expect(updateForcePack(p,f)).toEqual({a:false,b:true,c:false,uniforms:true})
    f.reset()
    expect(updateForcePack(p,f).b).toBe(true)
    expect(p.transported).toBe(false)
  })

  test('storms become body-fixed slots, strongest first', () => {
    const forces = createPlanetForces({width: 64, height: 32})
    forces.apply({kind: 'storm', lon: 90, lat: 0, radiusDeg: 8, strength: 1})
    forces.apply({kind: 'storm', lon: -90, lat: 20, radiusDeg: 8, strength: .4, spin: -1})
    forces.step(.05)
    const pack = createForcePack(forces)
    updateForcePack(pack, forces)
    expect(pack.stormCount).toBe(2)
    expect(pack.storm[0]).toBeGreaterThan(.95) // lon 90 -> +x
    expect(pack.stormInfo[1]).toBeGreaterThan(pack.stormInfo[5])
    expect(pack.stormInfo[4]).toBe(-1)
  })
})

describe('force field shader text', () => {
  test('defines both entry points and keeps every global name prefixed', () => {
    expect(forceFieldShader).toContain('vec3 ocFieldWarp(vec3 n)')
    expect(forceFieldShader).toContain('void ocFieldLight(vec3 n, vec3 view, float water, inout vec3 lit)')
    expect(forceFieldShader).not.toContain('#version')
    expect(forceFieldShader).not.toContain('void main')
    const globals = [...forceFieldShader.matchAll(/^(?:uniform\s+(?:highp\s+)?\w+|float|vec[234]|void|bool|int)\s+(\w+)/gm)].map(m => m[1])
    expect(globals.length).toBeGreaterThan(10)
    for (const name of globals) expect(name).toMatch(/^oc(F|AdvectedRay$|HotRock$|RockAlbedoFactor$|CubicGrid$|WaterTilt$|LogField$)/)
    expect(forceFieldShader).toContain('void ocFieldSurface(')
    expect(forceFieldShader).not.toMatch(/uTime|ocFNoise|ocStorm|ocFieldStorm|fract\(/)
  })
})

/** A recording stand-in for the WebGL2 calls the binding makes. */
function fakeGL() {
  let active = 0x84C0
  const params = new Map<number, unknown>([[0x0CF5, 4], [0x0CF2, 0], [0x0CF4, 0], [0x0CF3, 0], [0x9240, false], [0x88EF, null]])
  const live = new Set<object>()
  const calls: string[] = []
  const bound = new Map<number, object | null>()
  const gl = {
    TEXTURE0: 0x84C0, TEXTURE_2D: 0x0DE1, ACTIVE_TEXTURE: 0x84E0, MAX_COMBINED_TEXTURE_IMAGE_UNITS: 0x8B4D, MAX_TEXTURE_SIZE: 0x0D33,
    RGBA16F: 0x881A, RG16F: 0x822F, RGBA: 0x1908, RG: 0x8227, FLOAT: 0x1406, LINEAR: 0x2601, REPEAT: 0x2901, CLAMP_TO_EDGE: 0x812F,
    TEXTURE_MIN_FILTER: 0x2801, TEXTURE_MAG_FILTER: 0x2800, TEXTURE_WRAP_S: 0x2802, TEXTURE_WRAP_T: 0x2803,
    UNPACK_ALIGNMENT: 0x0CF5, UNPACK_ROW_LENGTH: 0x0CF2, UNPACK_SKIP_PIXELS: 0x0CF4, UNPACK_SKIP_ROWS: 0x0CF3, UNPACK_FLIP_Y_WEBGL: 0x9240,
    PIXEL_UNPACK_BUFFER_BINDING: 0x88EF, PIXEL_UNPACK_BUFFER: 0x88EC,
    getParameter(key: number) {
      if (key === 0x84E0) return active
      if (key === 0x8B4D) return 16
      if (key === 0x0D33) return 4096
      return params.get(key)
    },
    pixelStorei(key: number, value: unknown) {params.set(key, value); calls.push('pixelStorei')},
    bindBuffer() {calls.push('bindBuffer')},
    isContextLost: () => false,
    activeTexture(unit: number) {active = unit},
    createTexture() {const t = {}; live.add(t); return t},
    deleteTexture(t: object) {live.delete(t)},
    bindTexture(_: number, t: object | null) {bound.set(active, t)},
    texStorage2D() {}, texParameteri() {},
    texSubImage2D() {calls.push('upload')},
    getUniformLocation(_: object, name: string) {return {name}},
    uniform1i() {calls.push('uniform')}, uniform4f() {calls.push('uniform')}, uniform4fv() {calls.push('uniform')},
  }
  return {gl: gl as unknown as WebGL2RenderingContext, live, calls, bound, params, get active() {return active}}
}

describe('force field binding lifecycle', () => {
  test('uploads on change only, restores state and caches uniforms', () => {
    const fake = fakeGL()
    fake.gl.activeTexture(0x84C0 + 1)
    fake.params.set(0x0CF5, 1)
    const binding = createForceFieldBinding(fake.gl)
    const program = {} as WebGLProgram
    const forces = createPlanetForces({width: 32, height: 16})
    forces.apply({kind: 'impact', lon: 179, lat: 0, radiusDeg: 8, strength: 1})
    binding.bind(program, forces, 'rock', 1)
    // The default material is ocean, so its water plane uploads with the two field textures.
    expect(fake.calls.filter(c => c === 'upload').length).toBe(3)
    expect(fake.bound.get(0x84C0 + 9)).toBeDefined()
    expect(fake.active).toBe(0x84C0 + 1)
    expect(fake.params.get(0x0CF5)).toBe(1)
    expect(fake.bound.get(0x84C0 + 3)).toBeDefined()
    expect(fake.bound.get(0x84C0 + 1)).toBeUndefined()
    fake.calls.length = 0
    binding.bind(program, forces, 'rock', 1)
    expect(fake.calls).toEqual([])
    binding.bind(program, forces, 'rock', 2)
    expect(fake.calls).toEqual([]) // Changing only a presentation clock never animates the material.
    forces.step(.1)
    fake.calls.length = 0
    binding.bind(program, forces, 'rock', 2)
    expect(fake.calls.filter(c => c === 'upload').length).toBeGreaterThan(0)
    binding.dispose()
    expect(fake.live.size).toBe(0)
    expect(binding.stats.textures).toBe(0)
  })

  test('releases planets beyond the entry cap and after the idle bind count', () => {
    const fake = fakeGL()
    const binding = createForceFieldBinding(fake.gl, {maxEntries: 2, releaseAfter: 3})
    const program = {} as WebGLProgram
    const planets = Array.from({length: 4}, () => createPlanetForces({width: 16, height: 8}))
    for (const forces of planets) binding.bind(program, forces, 'gas', 0)
    expect(binding.stats.entries).toBe(2)
    expect(fake.live.size).toBe(6) // Two ocean planets: field pair plus water plane each.
    for (let i = 0; i < 5; i++) binding.bind(program, planets[3], 'gas', i)
    expect(binding.stats.entries).toBe(1)
    expect(fake.live.size).toBe(3)
    binding.release(planets[3])
    expect(fake.live.size).toBe(0)
  })
})

describe('water plane and physical surface response', () => {
  const grid = (W: number, H: number, depth = 4000) => ({width: W, height: H, radiusM: 6_371_008.8,
    wave: new Float32Array(W * H), water: new Float32Array(W * H).fill(depth)})
  const ids = (n: number) => Int32Array.from({length: n}, (_, i) => i)

  test('slope follows the free surface, eastward rise positive, and ignores the shoreline', () => {
    const g = grid(32, 16)
    const row = 8 * 32
    for (let x = 0; x < 32; x++) g.wave[row + x] = x < 20 ? x * .5 : 0
    for (let x = 20; x < 32; x++) g.water[row + x] = 0 // dry land east of x = 19
    const out = new Float32Array(32 * 16 * 4)
    packWaterPlane(out, ids(32), ids(16), g)
    const lat = Math.PI / 2 - 8.5 * Math.PI / 16, run = g.radiusM * Math.cos(lat) * 2 * Math.PI / 32
    expect(out[(row + 10) * 4 + 2] / SLOPE_SCALE).toBeCloseTo(.5 / run, 9)
    // At the last wet cell only the wet neighbour counts: same slope, not a cliff down to the dry cell.
    expect(out[(row + 19) * 4 + 2] / SLOPE_SCALE).toBeCloseTo(.5 / run, 9)
    expect(out[(row + 19) * 4 + 1]).toBe(1)
    expect(out[(row + 20) * 4 + 1]).toBe(0)
    expect(out[(row + 20) * 4 + 2]).toBe(0)
    // Northward rise is positive north.
    const h = grid(8, 16)
    for (let y = 0; y < 16; y++) for (let x = 0; x < 8; x++) h.wave[y * 8 + x] = (16 - y) * .25
    const north = new Float32Array(8 * 16 * 4)
    packWaterPlane(north, ids(8), ids(16), h)
    expect(north[(8 * 8 + 3) * 4 + 3]).toBeGreaterThan(0)
  })

  test('foam needs breaking water, not a coherent tsunami, and varies continuously', () => {
    expect(foamCoverage(1, 4000, 1e-5)).toBe(0)
    expect(foamCoverage(1000, 4000, .01)).toBe(0)
    expect(foamCoverage(4000, 4000, 0)).toBe(1)
    expect(foamCoverage(3, 1, 0)).toBe(1) // A bore over flooded ground.
    expect(foamCoverage(0, 4000, .5)).toBe(1)
    let last = 0, jump = 0
    for (let r = 0; r <= 1.2; r += .001) {const f = foamCoverage(r * 100, 100, 0); jump = Math.max(jump, f - last); expect(f).toBeGreaterThanOrEqual(last); last = f}
    expect(jump).toBeLessThan(.01)
    expect(foamCoverage(-500, 100, 0)).toBe(0) // A trough does not break.
  })

  test('water tilt is monotonic, bounded and does not plateau over the resolved range', () => {
    expect(waterTilt(0)).toBe(0)
    expect(waterTilt(6e-6)).toBeGreaterThan(.05) // A 1 m tsunami over a 160 km cell remains visible.
    const steps = [1e-5, 1e-4, 1e-3, 1e-2, 8e-2].map(waterTilt)
    for (let i = 1; i < steps.length; i++) expect(steps[i] - steps[i - 1]).toBeGreaterThan(.03)
    expect(waterTilt(10)).toBe(FORCE_SURFACE.tilt)
  })

  test('heating and excavation retain texture contrast, masked by water coverage', () => {
    expect(rockAlbedoFactor(0, 0)).toBe(1)
    expect(rockAlbedoFactor(5, -.5)).toBe(1)
    expect(rockAlbedoFactor(1000, 0)).toBeCloseTo(.73, 12)
    expect(rockAlbedoFactor(0, 1)).toBeCloseTo(.61, 12)
    expect(rockAlbedoFactor(-3000, 2)).toBeCloseTo(.34, 12)
    expect(rockAlbedoFactor(-3000, 2, .5)).toBeCloseTo(.67, 12)
    expect(rockAlbedoFactor(-3000, 2, 1)).toBe(1)
  })

  test('thermal emission is blackbody excess: none below glow, red first, bounded relative to sunlight', () => {
    const out = new Float64Array(3)
    addHotRock(out, 0)
    expect([...out]).toEqual([0, 0, 0])
    addHotRock(out, .2) // 528 K: below the visible glow onset.
    expect(Math.max(...out)).toBeLessThan(1e-4)
    out.fill(0)
    addHotRock(out, 1) // 1488 K fresh melt.
    expect(out[0]).toBeGreaterThan(out[1])
    expect(out[1]).toBeGreaterThan(out[2])
    expect(out[0]).toBeGreaterThan(.05)
    expect(out[0]).toBeLessThan(1)
    // Excess over a hot magma surface, not its whole radiance.
    const magma = new Float64Array(3)
    addHotRock(magma, 0, 1, 1000, 600)
    expect(magma[0]).toBe(0)
    // A surface at the Sun's temperature outshines sunlit white by the photosphere's dilution, (1 AU / R_sun)^2.
    for (const c of thermalRadiance(5772)) expect(c * (6.957e8 / 1.495978707e11) ** 2).toBeCloseTo(1, 6)
  })

  test('the water plane repacks only with the wave revision and freezes with the field', () => {
    const forces = createPlanetForces({width: 64, height: 32})
    forces.apply({kind: 'impact', lon: 0, lat: 0, radiusDeg: 8, strength: 1})
    forces.step(.1)
    const pack = createForcePack(forces)
    expect(updateForcePack(pack, forces).c).toBe(true)
    const frozen = pack.c.slice()
    expect(updateForcePack(pack, forces).c).toBe(false)
    expect(pack.c).toEqual(frozen)
    let tilted = 0
    for (let i = 0; i < pack.c.length; i += 4) if (pack.c[i + 2] || pack.c[i + 3]) tilted++
    expect(tilted).toBeGreaterThan(10)
    forces.step(.1)
    expect(updateForcePack(pack, forces).c).toBe(true)
  })
})
