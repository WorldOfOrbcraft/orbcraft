import {packAvailable} from './packAvailable'
const hasPack = packAvailable('solar/surfaces/manifest.json')
import {afterEach, beforeEach, expect, test} from 'bun:test'
import {sha256Hex} from '../../src/data/sha256'
import type {SurfaceImageSource} from '../../src/gpu/surfaceImage'
import {createSolarSurfaces, type SolarSurface, type SolarSurfaceOptions} from '../../src/solar/surface'

// Trust boundary of `level.opaque` (docs/disc-opaque.md): only a boolean `true` on a colour level of the
// manifest, for the exact level this reader decoded with its own stock decoder, may reach
// `isOpaque`. Everything else must read as "unknown", which draws the full material.

const base = 'https://pack.test/'
const PAD = 100
// The stock decoder needs a browser. The stub resolves a blob URL to the width its payload encodes.
const widths = new Map<string, number>()
const original = {Image: (globalThis as {Image?: unknown}).Image, create: URL.createObjectURL, revoke: URL.revokeObjectURL}
let urls = 0
let decodes = 0

class StubImage {
  decoding = ''
  naturalWidth = 0
  naturalHeight = 0
  #src = ''
  set src(value: string) {
    this.#src = value
    this.naturalWidth = widths.get(value) ?? 0
    this.naturalHeight = this.naturalWidth / 2
  }
  get src() {return this.#src}
  async decode() {decodes++; if (!this.naturalWidth) throw Error('stub decode failed')}
}

beforeEach(() => {
  decodes = 0
  ;(globalThis as {Image?: unknown}).Image = StubImage
  URL.createObjectURL = ((blob: Blob) => {
    const url = `blob:stub/${++urls}`
    widths.set(url, blob.size - PAD)
    return url
  }) as typeof URL.createObjectURL
  URL.revokeObjectURL = (() => {}) as typeof URL.revokeObjectURL
})
afterEach(() => {
  ;(globalThis as {Image?: unknown}).Image = original.Image
  URL.createObjectURL = original.create
  URL.revokeObjectURL = original.revoke
})

type Flag = boolean | undefined | unknown
interface Built {file: string; width: number; flag: Flag}
const payloads = new Map<string, Uint8Array>()

/** A level whose bytes are unique (so is its sha256) and whose size encodes its width for the stub decoder. */
async function makeLevel({file, width, flag}: Built, sameBytesAs?: string) {
  const payload = new Uint8Array(PAD + width)
  const seed = sameBytesAs ?? file
  for (let i = 0; i < payload.length; i++) payload[i] = (seed.charCodeAt(i % seed.length) * 31 + i) & 255
  payloads.set(file, payload)
  return {file, width, height: width / 2, bytes: payload.length, sha256: await sha256Hex(payload), ...(flag === undefined ? {} : {opaque: flag})}
}

async function body(id: string, naif: number, colour: Built[], extra: {clouds?: Built[]; elevation?: boolean} = {}) {
  const layer = async (levels: Built[]) => ({
    description: 'test', credit: 'test', sourceUrl: 'https://pack.test/s', licenseUrl: 'https://pack.test/l',
    downloadUrl: 'https://pack.test/d', sha256: 'f'.repeat(64), levels: await Promise.all(levels.map(level => makeLevel(level))),
  })
  return {id, name: id, naif, color: await layer(colour), ...(extra.clouds ? {clouds: await layer(extra.clouds)} : {})} as unknown as SolarSurface
}

const serve = (async (input: RequestInfo | URL) => {
  const file = String(input).slice(base.length)
  const bytes = payloads.get(file)
  return bytes ? new Response(bytes.slice().buffer as ArrayBuffer, {status: 200}) : new Response('missing', {status: 404})
}) as typeof fetch

const reader = (bodies: SolarSurface[], options: Partial<SolarSurfaceOptions> = {}) =>
  createSolarSurfaces({version: 1, bodies}, {baseUrl: base, fetch: serve, ...options})

test('opaque:true is trusted per decoded level; absent and false stay unknown', async () => {
  const surfaces = reader([await body('a', 1, [
    {file: 'a/16.webp', width: 16, flag: true},
    {file: 'a/32.webp', width: 32, flag: undefined},
    {file: 'a/64.webp', width: 64, flag: false},
  ])])
  const trusted = await surfaces.image(1, 16)
  const unknown = await surfaces.image(1, 32)
  const denied = await surfaces.image(1, 64)
  expect(trusted).toBeDefined()
  expect(surfaces.isOpaque(trusted!)).toBe(true)
  expect(surfaces.isOpaque(unknown!)).toBe(false)
  expect(surfaces.isOpaque(denied!)).toBe(false)
  // The finer levels did not change what the coarse one is allowed to claim, nor the reverse.
  expect(surfaces.isOpaque((await surfaces.image(1, 16))!)).toBe(true)
  expect(surfaces.isOpaque((await surfaces.image(1, 64))!)).toBe(false)
  // Every colour image above came from the stock decoder, which is the only source of trust.
  expect(decodes).toBe(3)
})

test('a coarse opaque level does not vouch for a finer level with gaps (rhea: 512 opaque, 2048 not)', async () => {
  const surfaces = reader([await body('rhea', 605, [
    {file: 'rhea/16.webp', width: 16, flag: true},
    {file: 'rhea/128.webp', width: 128, flag: false},
  ])])
  const coarse = (await surfaces.image('rhea', 16))!
  const fine = (await surfaces.image('rhea', 128))!
  expect(coarse).not.toBe(fine)
  expect([surfaces.isOpaque(coarse), surfaces.isOpaque(fine)]).toEqual([true, false])
})

test('unknown or non-boolean markers are rejected when the manifest is read', async () => {  for (const flag of ['true', 'false', 'opaque', 1, 0, null, {}, [], [true]]) {
    const manifestBody = await body('bad', 7, [{file: 'bad/16.webp', width: 16, flag}])
    expect(() => reader([manifestBody])).toThrow(RangeError)
    expect(() => reader([manifestBody])).toThrow('Invalid image coverage flag')
  }
  // undefined is "unknown", not an error.
  const unknown = await body('ok', 8, [{file: 'ok/16.webp', width: 16, flag: undefined}])
  expect(() => reader([unknown])).not.toThrow()
})

test('a marker edited after validation is read strictly: only boolean true counts', async () => {
  // The reader keeps the manifest object. One reader per value: a decoded sha256 is shared inside a reader.
  for (const mutated of ['true', 1, {}, null, 'yes']) {
    const manifestBody = await body('edit', 9, [{file: 'edit/16.webp', width: 16, flag: false}])
    const surfaces = reader([manifestBody])
    ;(manifestBody.color.levels[0] as unknown as {opaque?: unknown}).opaque = mutated
    expect(surfaces.isOpaque((await surfaces.image(9, 16))!)).toBe(false)
  }
})

test('opaque on cloud or elevation levels is never read as a colour attestation', async () => {
  const surfaces = reader([await body('earthlike', 3, [{file: 'e/16.webp', width: 16, flag: false}],
    {clouds: [{file: 'e/clouds-32.webp', width: 32, flag: true}]})])
  const cloud = (await surfaces.cloudImage(3, 32))!
  const colour = (await surfaces.image(3, 16))!
  expect(surfaces.isOpaque(cloud)).toBe(false)
  expect(surfaces.isOpaque(colour)).toBe(false)
})

test('a custom decoder never inherits the stock decoder guarantee', async () => {
  const flagged = await body('c', 4, [{file: 'c/16.webp', width: 16, flag: true}])
  const stock = reader([flagged])
  const stockImage = (await stock.image(4, 16))!
  expect(stock.isOpaque(stockImage)).toBe(true)

  // It may repaint or re-encode alpha: even returning an image the stock reader trusts proves nothing.
  const custom = reader([flagged], {decode: async () => stockImage as SurfaceImageSource})
  const returned = (await custom.image(4, 16))!
  expect(returned).toBe(stockImage)
  expect(custom.isOpaque(returned)).toBe(false)
  expect(stock.isOpaque(returned)).toBe(true)

  const own = {width: 16, height: 8} as unknown as SurfaceImageSource
  const altering = reader([flagged], {decode: async () => own})
  expect(altering.isOpaque((await altering.image(4, 16))!)).toBe(false)
  expect(decodes).toBe(1)
})

test('trust is per reader and per object: foreign, closed-over and non-object values are unknown', async () => {
  const flagged = await body('d', 5, [{file: 'd/16.webp', width: 16, flag: true}])
  const one = reader([flagged]), two = reader([flagged])
  const image = (await one.image(5, 16))!
  expect(one.isOpaque(image)).toBe(true)
  expect(two.isOpaque(image)).toBe(false)
  expect(one.isOpaque(new StubImage() as unknown as SurfaceImageSource)).toBe(false)
  expect(one.isOpaque({} as SurfaceImageSource)).toBe(false)
  for (const value of [undefined, null, 0, 'true', true]) expect(one.isOpaque(value as unknown as SurfaceImageSource)).toBe(false)
})

test('eviction and reload keep the guarantee on the exact decoded level and retire nothing early', async () => {
  const surfaces = reader([await body('e', 6, [
    {file: 'e2/16.webp', width: 16, flag: true},
    {file: 'e2/32.webp', width: 32, flag: false},
  ])], {imageBytes: 16 * 8 * 4 + 32 * 16 * 4 - 1})
  const first = (await surfaces.image(6, 16))!
  await surfaces.image(6, 32)
  const again = (await surfaces.image(6, 16))!
  // The budget cannot hold both, so the first level was evicted and decoded anew.
  expect(surfaces.stats.images.evictions).toBeGreaterThan(0)
  expect(again).not.toBe(first)
  expect(surfaces.isOpaque(first)).toBe(true) // the evicted object is still an immutable decoded opaque image
  expect(surfaces.isOpaque(again)).toBe(true)
})

test('concurrent requests share one decode and both observe the guarantee', async () => {
  const surfaces = reader([await body('f', 10, [{file: 'f/16.webp', width: 16, flag: true}])])
  const [a, b] = await Promise.all([surfaces.image(10, 16), surfaces.image('f', 16)])
  expect(a).toBe(b)
  expect(decodes).toBe(1)
  expect(surfaces.isOpaque(a!)).toBe(true)
})

test('a decoded size that disagrees with the manifest is rejected and never trusted', async () => {
  const lying = (async () => ({width: 32, height: 16}) as unknown as SurfaceImageSource) as SolarSurfaceOptions['decode']
  const flagged = await body('g', 11, [{file: 'g/16.webp', width: 16, flag: true}])
  const surfaces = reader([flagged], {decode: lying})
  await expect(surfaces.image(11, 16)).rejects.toThrow('Image dimensions do not match surface manifest')
  const stock = reader([flagged])
  expect(stock.isOpaque((await stock.image(11, 16))!)).toBe(true)
})

test('after dispose no new image, hence no new trust, is produced', async () => {
  const surfaces = reader([await body('h', 12, [{file: 'h/16.webp', width: 16, flag: true}])])
  const image = (await surfaces.image(12, 16))!
  surfaces.dispose()
  await expect(surfaces.image(12, 16)).rejects.toThrow('Surface reader disposed')
  expect(surfaces.isOpaque(image)).toBe(true)
})

test('identical bytes with conflicting attestations are never trusted, in either request order', async () => {
  // The decoded image cache is keyed by sha256 alone, so two manifest entries over the same bytes share one
  // object. If they disagree about its alpha, the safe reading is "unknown" (or a manifest error), never
  // whichever entry happened to be requested first.
  for (const order of [[0, 1], [1, 0]]) {
    const first = await body('x', 20, [{file: 'same/16.webp', width: 16, flag: true}])
    const second = await body('y', 21, [{file: 'same/16-copy.webp', width: 16, flag: false}])
    // Same payload, so same sha256 and size.
    const level = second.color.levels[0] as {file: string; sha256: string}
    level.sha256 = first.color.levels[0].sha256
    payloads.set('same/16-copy.webp', payloads.get('same/16.webp')!)
    let surfaces: ReturnType<typeof reader>
    try {
      surfaces = reader([first, second])
    } catch (error) {
      expect(error).toBeInstanceOf(RangeError)
      continue
    }
    const seen: boolean[] = []
    for (const index of order) {
      const naif = [20, 21][index]
      seen.push(surfaces.isOpaque((await surfaces.image(naif, 16))!))
    }
    expect(seen).toEqual([false, false])
  }
})

test.skipIf(!hasPack)('the shipped surfaces manifest passes the reader and its attestations are booleans on colour levels only', async () => {
  const manifest = JSON.parse(await Bun.file('public/packs/solar/surfaces/manifest.json').text()) as {version: 1; bodies: SolarSurface[]}
  expect(() => createSolarSurfaces(manifest, {baseUrl: base, fetch: serve})).not.toThrow()
  let trusted = 0
  for (const surface of manifest.bodies) {
    for (const level of surface.color.levels) if (level.opaque === true) trusted++
    for (const layer of [surface.clouds, surface.elevation]) for (const level of layer?.levels ?? []) {
      expect('opaque' in level).toBe(false)
    }
  }
  expect(trusted).toBeGreaterThan(0)
})
