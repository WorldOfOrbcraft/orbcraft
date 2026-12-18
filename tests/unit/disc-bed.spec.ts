import {describe, expect, test} from 'bun:test'
import {buildDiscBed, createDiscBed, discBedLevel, discBedMetres, discNoiseSeed, sampleDiscBed, DISC_BED_RELIEF, type DiscBedOptions} from '../../src/gpu/discs/generatedBed'
import {fbm, gpuHash, gpuNoise, lattice, noise} from '../../src/gpu/discs/terrainNoise'
import {createPlanetForces} from '../../src/simulation/planetForces'

// Bun (JavaScriptCore). Other engines' Math.sin may differ in the last bit and flip a float32 rounding.
const DIGESTS = {ocean: '9991b651', forest: 'efa40731', canvas: 'f5ad0583', scaled: 'ef6defad'}
const base: DiscBedOptions = {seed: 41, biome: 'ocean', width: 256, height: 128}

// FNV-1a over the float32 bits: any change to hash, noise, seed mix or vertical scale shows up here.
function digest(values: Float32Array) {
  const bytes = new Uint8Array(values.buffer, values.byteOffset, values.byteLength)
  let h = 0x811c9dc5
  for (const b of bytes) h = Math.imul(h ^ b, 0x01000193)
  return (h >>> 0).toString(16)
}

describe('disc bed noise has no drift', () => {
  test('Canvas lattice, value noise and fbm keep their values', () => {
    expect([lattice(0, 0, 0), lattice(1, -2, 3), lattice(123456, -7, 99)]).toEqual([0, 0.9632057598792017, 0.15874435962177813])
    expect([noise(.5, .25, .125), noise(-13.7, 41.2, 260.9)]).toEqual([0.259188847430039, 0.6201950587096986])
    expect([fbm(1.1, 2.2, 3.3, 4), fbm(-50.5, 7.25, 120.75, 6)]).toEqual([0.35189041244136116, 0.3850697586513742])
  })

  test('GLSL hash in float32 and the renderers seed mix keep their values', () => {
    expect([gpuHash(0, 0, 0), gpuHash(1, -2, 3), gpuHash(250, 117, -64), gpuHash(-1000, 5000, 33)])
      .toEqual([0, 0.28369140625, 0.005126953125, 0.72412109375])
    expect([gpuNoise(.5, .25, .125), gpuNoise(-13.7, 41.2, 260.9)]).toEqual([0.50364435010124, 0.25702803550000614])
    expect([discNoiseSeed(0), discNoiseSeed(41), discNoiseSeed(0xdeadbeef), discNoiseSeed(-1)]).toEqual([0, 5727.8125, 23.022075653076172, 3096.625])
    // The uniform is float32: the seed is exactly representable there.
    for (const seed of [1, 7, 41, 1e6, 2 ** 31]) expect(Math.fround(discNoiseSeed(seed))).toBe(discNoiseSeed(seed))
  })

  test('the hash cache only memoises: corners far apart and repeated give the uncached value', () => {
    for (let i = 0; i < 2000; i++) {
      const x = (i * 7919) % 4001 - 2000 + .37, y = (i * 104729) % 3001 - 1500 + .61, z = (i * 1299709) % 5003 - 2500 + .13
      const a = gpuNoise(x, y, z)
      const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z)
      const s = (t: number) => t * t * (3 - 2 * t), u = s(x - ix), v = s(y - iy), w = s(z - iz)
      const m = (p: number, q: number, t: number) => p + (q - p) * t
      const ref = m(m(m(gpuHash(ix, iy, iz), gpuHash(ix + 1, iy, iz), u), m(gpuHash(ix, iy + 1, iz), gpuHash(ix + 1, iy + 1, iz), u), v),
        m(m(gpuHash(ix, iy, iz + 1), gpuHash(ix + 1, iy, iz + 1), u), m(gpuHash(ix, iy + 1, iz + 1), gpuHash(ix + 1, iy + 1, iz + 1), u), v), w)
      expect(a).toBe(ref)
      expect(gpuNoise(x, y, z)).toBe(a)
    }
  })

  test('beds are deterministic and keep their digests', () => {
    const a = createDiscBed(base)
    expect(digest(a)).toBe(digest(createDiscBed(base)))
    expect({
      ocean: digest(a),
      forest: digest(createDiscBed({...base, biome: 'forest'})),
      canvas: digest(createDiscBed({...base, lattice: 'canvas'})),
      scaled: digest(createDiscBed({...base, textureScale: 2.5, width: 64, height: 32})),
    }).toEqual(DIGESTS)
  })
})

describe('disc bed grid', () => {
  const bed = createDiscBed(base)
  const {width: W, height: H} = base

  test('cell centres: row 0 north, column 0 at -180, east positive', () => {
    expect(bed.length).toBe(W * H)
    for (const [x, y] of [[0, 0], [W - 1, H - 1], [17, 90], [128, 64], [200, 3]]) {
      const lon = -180 + (x + .5) * 360 / W, lat = 90 - (y + .5) * 180 / H
      expect(bed[y * W + x]).toBe(Math.fround(sampleDiscBed(base, lon, lat)))
    }
  })

  test('positive land, negative sea, finite and bounded by the authored relief', () => {
    let land = 0, sea = 0
    for (let i = 0; i < bed.length; i++) {
      const v = bed[i]
      expect(Number.isFinite(v)).toBe(true)
      expect(Math.abs(v)).toBeGreaterThanOrEqual(DISC_BED_RELIEF.minM)
      expect(v).toBeGreaterThanOrEqual(-DISC_BED_RELIEF.deepM)
      expect(v).toBeLessThanOrEqual(DISC_BED_RELIEF.highM)
      if (v > 0) land++; else sea++
    }
    // A mixed world: neither an aqua-planet nor a desert.
    expect(land / bed.length).toBeGreaterThan(.1)
    expect(sea / bed.length).toBeGreaterThan(.3)
    const forest = createDiscBed({...base, biome: 'forest'})
    expect(forest.filter(v => v > 0).length).toBeGreaterThan(land)
  })

  test('the sign is the sign of the terrain level, at every scale', () => {
    for (const level of [-.3, -.05, -1e-6, -1e-12, 1e-12, 1e-6, .02, .3]) expect(Math.sign(discBedMetres(level))).toBe(Math.sign(level))
    expect(discBedMetres(-1)).toBe(-DISC_BED_RELIEF.deepM)
    expect(discBedMetres(1)).toBe(DISC_BED_RELIEF.highM)
    // Monotonic on each side.
    let last = -Infinity
    for (let e = -.3; e <= .3; e += .001) { const m = discBedMetres(e); expect(m).toBeGreaterThanOrEqual(last); last = m }
  })

  test('the antimeridian is not a seam', () => {
    let seam = 0, interior = 0
    for (let y = 0; y < H; y++) {
      seam = Math.max(seam, Math.abs(bed[y * W] - bed[y * W + W - 1]))
      for (let x = 1; x < W; x++) interior = Math.max(interior, Math.abs(bed[y * W + x] - bed[y * W + x - 1]))
    }
    expect(seam).toBeLessThanOrEqual(interior)
    for (const lat of [-80, -33.3, 0, 12.5, 61]) expect(Math.abs(discBedLevel(base, 180, lat) - discBedLevel(base, -180, lat))).toBeLessThan(1e-9)
  })

  test('the poles are single points and the polar rows agree', () => {
    for (const lat of [90, -90]) {
      const at0 = discBedLevel(base, 0, lat)
      for (const lon of [-170, -45, 33, 120, 179.9]) expect(Math.abs(discBedLevel(base, lon, lat) - at0)).toBeLessThan(1e-9)
    }
    // The cells around each pole lie on a small circle: their spread stays within one step of the interior.
    let polar = 0, interior = 0
    for (const y of [0, H - 1]) {
      const row = bed.subarray(y * W, y * W + W)
      polar = Math.max(polar, Math.max(...row) - Math.min(...row))
    }
    for (let y = 1; y < H; y++) for (let x = 0; x < W; x++) interior = Math.max(interior, Math.abs(bed[y * W + x] - bed[(y - 1) * W + x]))
    expect(polar).toBeLessThanOrEqual(interior)
  })

  test('different seeds give different worlds; seeds hash as the renderer does', () => {
    const other = createDiscBed({...base, seed: 42})
    let differ = 0
    for (let i = 0; i < bed.length; i++) if (Math.sign(other[i]) !== Math.sign(bed[i])) differ++
    expect(differ / bed.length).toBeGreaterThan(.2)
    // seed >>> 0: 41.9 and 41 + 2^32 are the same disc for the renderer and for the bed.
    expect(digest(createDiscBed({...base, seed: 41.9}))).toBe(digest(bed))
    expect(digest(createDiscBed({...base, seed: 41 + 2 ** 32}))).toBe(digest(bed))
  })

  test('the Canvas and WebGL lattices are different worlds for one seed (documented)', () => {
    const canvas = createDiscBed({...base, lattice: 'canvas'})
    let agree = 0
    for (let i = 0; i < bed.length; i++) if (Math.sign(canvas[i]) === Math.sign(bed[i])) agree++
    // About what two independent fields of these land fractions agree on, not a shared coastline.
    expect(agree / bed.length).toBeLessThan(.8)
  })

  test('textureScale clamps like the renderer and changes feature size', () => {
    expect(digest(createDiscBed({...base, textureScale: 100}))).toBe(digest(createDiscBed({...base, textureScale: 8})))
    expect(digest(createDiscBed({...base, textureScale: Number.NaN}))).toBe(digest(bed))
    const coarse = createDiscBed({...base, textureScale: .5}), fine = createDiscBed({...base, textureScale: 3})
    const crossings = (b: Float32Array) => { let n = 0; for (let i = 1; i < b.length; i++) if (i % W && Math.sign(b[i]) !== Math.sign(b[i - 1])) n++; return n }
    expect(crossings(fine)).toBeGreaterThan(crossings(coarse))
  })

  test('rejects bad input', () => {
    expect(() => createDiscBed({...base, width: 3})).toThrow(RangeError)
    expect(() => createDiscBed({...base, height: 1.5})).toThrow(RangeError)
    expect(() => createDiscBed({...base, seed: Number.NaN})).toThrow(RangeError)
    expect(() => createDiscBed({...base, biome: 'gas' as never})).toThrow(RangeError)
    expect(() => createDiscBed({...base, lattice: 'cpu' as never})).toThrow(RangeError)
  })
})

describe('building off the gesture path', () => {
  test('buildDiscBed yields between slices and equals createDiscBed', async () => {
    let yields = 0
    const sync = createDiscBed(base)
    const built = await buildDiscBed(base, {sliceMs: .25, yieldTo: async () => { yields++ }})
    expect(digest(built)).toBe(digest(sync))
    expect(yields).toBeGreaterThan(3)
  })

  test('no slice runs much longer than asked', async () => {
    const slices: number[] = []
    let last = performance.now()
    await buildDiscBed({...base, width: 512, height: 256}, {sliceMs: 4, yieldTo: async () => { const now = performance.now(); slices.push(now - last); last = now }})
    slices.sort((a, b) => a - b)
    // Median slice near the budget; the worst includes one row and any GC pause.
    expect(slices[slices.length >> 1]).toBeLessThan(8)
  })

  test('aborts', async () => {
    const controller = new AbortController()
    const pending = buildDiscBed(base, {sliceMs: .1, signal: controller.signal})
    controller.abort()
    await expect(pending).rejects.toBeDefined()
  })
})

describe('generated bed under createPlanetForces', () => {
  test('wet cells are exactly the sea cells, and land heats without an ocean under it', () => {
    const W = 128, H = 64
    const bed = createDiscBed({...base, width: W, height: H})
    const forces = createPlanetForces({width: W, height: H, elevation: bed, material: 'ocean'})
    const aqua = createPlanetForces({width: W, height: H, material: 'ocean'})
    let mismatch = 0, landCell = -1
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const lon = -180 + (x + .5) * 360 / W, lat = 90 - (y + .5) * 180 / H
      const s = forces.sample(lon, lat)!
      if (s.ocean !== bed[y * W + x] < 0) mismatch++
      // The middle of a broad land mass: land in a 5 x 5 neighbourhood.
      if (landCell < 0 && Math.abs(lat) < 50) {
        let all = true
        for (let dy = -2; dy <= 2 && all; dy++) for (let dx = -2; dx <= 2; dx++) if (!(bed[(y + dy) * W + (x + dx + W) % W] > 0)) { all = false; break }
        if (all) landCell = y * W + x
      }
    }
    expect(mismatch).toBe(0)
    expect(landCell).toBeGreaterThanOrEqual(0)
    const x = landCell % W, y = (landCell / W) | 0
    const lon = -180 + (x + .5) * 360 / W, lat = 90 - (y + .5) * 180 / H
    const event = {kind: 'heat' as const, lon, lat, radiusDeg: 4, strength: 1}
    forces.apply(event); aqua.apply(event)
    for (let i = 0; i < 20; i++) { forces.step(1 / 30); aqua.step(1 / 30) }
    const onLand = forces.sample(lon, lat)!, onSea = aqua.sample(lon, lat)!
    expect(onLand.ocean).toBe(false)
    expect(onSea.ocean).toBe(true)
    expect(onLand.heat).toBeGreaterThan(onSea.heat)
  })
})
