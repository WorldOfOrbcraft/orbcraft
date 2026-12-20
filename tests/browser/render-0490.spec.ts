// 0.49 render realism (docs/guides/realism.md), drawn by Chromium's SwiftShader: the default output of the disc
// program, the Canvas fallback and the Three globe equals the 0.48 output to the bit, and each opt-in feature changes
// the picture in the direction its model says, on all three paths.
import {test, expect} from '@playwright/test'
import {openFixture} from './server'
import '../fixtures/render-0490-types'

// FNV-1a of the pixels drawn by the 0.47/0.48 source (af893f3) under SwiftShader, before any 0.49 code existed.
const GOLDEN = {discNatural: 'bbf56a95', discEclipse: 'cbdd89d6', discBasic: '55177642', canvasNatural: '7775c8b6',
  canvasEclipse: '951d6440', three: '6e1513af', threeEclipse: '88006c91'}

test('0.49 defaults: pixels equal the 0.48 output', async ({page}) => {
  test.setTimeout(180000)
  const server = await openFixture(page, {script: '/tests/fixtures/render-0490.ts', deps: ['three']})
  try {
    await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', {timeout: 60000})
    const hashes = await page.evaluate(() => window.render0490Defaults())
    expect(hashes).toEqual(GOLDEN)
    expect(server.errors).toEqual([])
  } finally {await server.close()}
})

type RGB = [number, number, number]
const luma = ([r, g, b]: RGB) => .2126 * r + .7152 * g + .0722 * b
const redness = ([r, , b]: RGB) => r / Math.max(b, 1e-3)

test('0.49 realism: each feature on the disc program, the Canvas fallback and the Three globe', async ({page}) => {
  test.setTimeout(600000)
  const server = await openFixture(page, {script: '/tests/fixtures/render-0490.ts', deps: ['three']})
  try {
    await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', {timeout: 60000})
    const result = await page.evaluate(() => window.render0490Realism()) as any
    console.log('render-0490 realism:', JSON.stringify(result))
    for (const path of ['disc', 'canvas'] as const) {
      const m = result[path]
      // 1. Air: a blue limb only with air, redder over the terminator than under the sun, a twilight band past the
      //    terminator, the table terms (ozone, multiple scattering) change the picture.
      expect(m.limbPhysical.lit, path).toBe(0)
      expect(m.limbThick.lit, path).toBeGreaterThan(50)
      expect(m.limbThick.rgb[2], path).toBeGreaterThan(m.limbThick.rgb[0])
      expect(redness(m.limbTerminator), path).toBeGreaterThan(1.05 * redness(m.limbNoon))
      expect(luma(m.twilightAir), path).toBeGreaterThan(luma(m.twilightPhysical) + 3)
      expect(m.tableChanged, path).toBeGreaterThan(0)
      // Physical photometry: the night side is dark (no fill light), unlike the illustrative material.
      expect(luma(m.nightPhysical), path).toBeLessThan(4)
      expect(luma(m.nightNatural), path).toBeGreaterThan(8)
      // 2. Ocean: a calm sea's glint is brighter at its peak than a windy sea's.
      expect(m.oceanChanged, path).toBeGreaterThan(0)
      expect(m.glintCalm, path).toBeGreaterThan(m.glintWindy + 10)
      // 3. Night: warm city lights and incandescent ground on the night side.
      expect(luma(m.nightLights), path).toBeGreaterThan(luma(m.nightPhysical) + 10)
      expect(m.nightLights[0], path).toBeGreaterThan(m.nightLights[2])
      expect(m.nightThermal[0], path).toBeGreaterThan(m.nightPhysical[0])
      // 4. Cloud deck: changes the picture; nothing lights it on the night side.
      expect(m.clouds.changed, path).toBeGreaterThan(0)
      expect(luma(m.cloudsNight), path).toBeLessThan(2)
      // 5. Eclipses: limb darkening reshapes only the penumbra; the refracted umbral light is red.
      expect(m.eclipseLimbChanged, path).toBeGreaterThan(0)
      expect(m.eclipseLimbChanged, path).toBeLessThan(.02 * 192 * 192)
      expect(m.lunarOn[0], path).toBeGreaterThan(m.lunarOff[0])
      expect(m.lunarOn[0], path).toBeGreaterThanOrEqual(m.lunarOn[2])
      expect(m.allChanged, path).toBeGreaterThan(0)
    }
    const t = result.three
    expect(t.defaultHash).toBe(GOLDEN.three)
    expect(t.resetHash).toBe(GOLDEN.three)
    expect(t.oceanChanged).toBeGreaterThan(0)
    expect(t.glintCalm).toBeGreaterThan(t.glintWindy + 10)
    expect(luma(t.nightLights)).toBeGreaterThan(luma(t.nightAir) + 3)
    expect(t.nightLights[0]).toBeGreaterThan(t.nightLights[2])
    expect(t.nightThermal[0]).toBeGreaterThanOrEqual(t.nightAir[0])
    expect(t.clouds.changed).toBeGreaterThan(0)
    expect(t.eclipseLimbChanged).toBeGreaterThan(0)
    expect(t.lunarOn[0] - t.lunarOff[0]).toBeGreaterThan(5)
    expect(t.lunarOn[0] - t.lunarOff[0]).toBeGreaterThan(2 * (t.lunarOn[2] - t.lunarOff[2]))
    // The Canvas fallback draws the same model: close to the GPU over the body (its display curve differs slightly).
    for (const [name, difference] of Object.entries(result.agree as Record<string, number>)) expect(difference, name).toBeLessThan(12)
    expect(server.errors).toEqual([])
  } finally {await server.close()}
})
