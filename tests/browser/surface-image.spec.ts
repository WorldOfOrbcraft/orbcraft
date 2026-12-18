// Measured whole-globe image on the Three surface (docs/surface-image.md): orientation from three source kinds,
// the antimeridian seam and poles against a plain texture2D control, one upload for many frames, replacement,
// clearing, disposal and a lost and restored context. Each case turns the planet so that a point faces the camera.
import {test, expect} from '@playwright/test'
import {openFixture} from './server'
import '../fixtures/surface-image-types'

const maxDifference = (a: number[], b: number[]) => Math.max(...[0, 1, 2].map(c => Math.abs(a[c] - b[c])))
const linear = (byte: number) => {const c = byte / 255; return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4}

test('a measured image keeps its orientation, seam, poles and single upload through replace, clear and context loss', async ({page}) => {
  test.setTimeout(120000)
  const server = await openFixture(page, {script: '/tests/fixtures/surface-image.ts', deps: []})
  try {
    await expect(page.locator('#host')).toHaveText('ready', {timeout: 60000})
    // Texel centres of the 256 × 128 gradient: west and east edges, both hemispheres, near both poles.
    const texel = (x: number, y: number): [number, number] => [-180 + (x + .5) * 360 / 256, 90 - (y + .5) * 180 / 128]
    const points = [texel(0, 64), texel(255, 63), texel(128, 64), texel(64, 32), texel(192, 96), texel(37, 5), texel(201, 122), texel(127, 1)]
    for (const kind of ['canvas', 'element', 'bitmap'] as const) {
      const results = await page.evaluate(([k, p]) => window.surfaceImage.probe(k, p), [kind, points] as const)
      const edge = (r: {lon: number}) => Math.abs(r.lon) > 179
      const worst = Math.max(...results.filter(r => !edge(r)).map(r => maxDifference(r.gpu, r.expected)))
      const worstLinear = Math.max(...results.map(r => maxDifference(r.gpu.map(linear), r.expected.map(linear))))
      console.log(`surface image ${kind}:`, JSON.stringify({worst, worstLinear, edges: results.filter(edge).map(r => [r.gpu.slice(0, 3), r.expected.slice(0, 3)])}))
      for (const r of results) expect(r.gpu[3]).toBe(255)
      // sRGB bytes decoded by the GPU and encoded again at the output: within one step at texel centres.
      expect(worst).toBeLessThanOrEqual(1)
      // Beside the antimeridian the wrapped neighbour is 255 bytes away; bilinear weights carry 8 fractional bits
      // in hardware, so up to 1/256 of it leaks in linear light (13 sRGB steps near black). Never more.
      expect(worstLinear).toBeLessThanOrEqual(1.5 / 255)
    }

    // The antimeridian: the library keeps the red band; the plain control picks the smallest mip in the seam quads.
    const seam = await page.evaluate(() => window.surfaceImage.block('seam', 180, 0, 8))
    const naiveSeam = await page.evaluate(() => window.surfaceImage.block('seam', 180, 0, 8, true))
    const blueOf = (pixels: number[][]) => Math.max(...pixels.map(p => p[2]))
    console.log('antimeridian worst blue:', JSON.stringify({library: blueOf(seam), naive: blueOf(naiveSeam)}))
    expect(blueOf(seam)).toBeLessThanOrEqual(2)
    expect(Math.min(...seam.map(p => p[0]))).toBeGreaterThanOrEqual(253)
    expect(blueOf(naiveSeam)).toBeGreaterThan(64)

    // Poles: the band within 22.5° of each pole stays its colour around the pole itself.
    for (const [lat, colour] of [[90, [0, 255, 0]], [-90, [255, 0, 255]]] as const) {
      const block = await page.evaluate(l => window.surfaceImage.block('pole', 0, l, 4), lat)
      const worst = Math.max(...block.map(p => maxDifference(p, [...colour])))
      console.log(`pole ${lat}: worst channel difference ${worst}`)
      expect(worst).toBeLessThanOrEqual(8)
    }

    const photo=await page.evaluate(()=>window.surfaceImage.photometry())
    console.log('linear solar illumination',photo)
    expect(photo.full).toBeGreaterThanOrEqual(254)
    expect(linear(photo.half)).toBeCloseTo(.501,2)
    expect(photo.night).toBeLessThan(10)
    expect(photo.unlit).toBe(255)
    expect(linear(photo.mapNight)).toBeCloseTo(.55,2)
    expect(photo.scan[0]).toBeLessThan(10)
    expect(photo.scan[64]).toBeGreaterThan(95)
    // A sphere with a smooth terminator must not be illuminated in steps at the mesh boundaries.
    expect(new Set(photo.scan.slice(33)).size).toBeGreaterThan(25)
    for(let i=1;i<photo.scan.length;i++)expect(photo.scan[i]).toBeGreaterThanOrEqual(photo.scan[i-1]-1)
    expect(photo.uphill).toBeLessThan(12)
    expect(photo.reverse).toBeGreaterThan(75)

    // One upload, then none for many frames at many orientations.
    const first = await page.evaluate(() => window.surfaceImage.uploads(1))
    const later = await page.evaluate(() => window.surfaceImage.uploads(30))
    console.log('uploads:', JSON.stringify({first, later}))
    expect(later.texImage + later.texSubImage + later.texStorage + later.mipmaps).toBe(0)
    expect(later.textures).toBe(first.textures)

    const life = await page.evaluate(() => window.surfaceImage.lifecycle())
    console.log('lifecycle textures:', JSON.stringify(life))
    expect(life).toMatchObject({set: 1, replaced: 1, cleared: 0, reset: 1})
    // The throwaway planet's image, its empty terrain placeholder and its layer palette atlas.
    expect(life.disposed).toBe(3)

    const lost = await page.evaluate(([lon, lat]) => window.surfaceImage.contextLoss(lon, lat), texel(64, 32))
    console.log('context loss:', JSON.stringify(lost))
    expect(lost.after).toEqual(lost.before)
    expect(lost.uploads.texImage + lost.uploads.texStorage).toBeGreaterThanOrEqual(1)
    expect(server.errors.filter(e => !/context lost|CONTEXT_LOST/i.test(e))).toEqual([])
  } finally {
    await server.close()
  }
})
