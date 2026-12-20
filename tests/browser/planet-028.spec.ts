// 0.28 three (docs/planet-028-surface.md): the WebGL depth buffer of a real PlanetObject is the ground truth for
// createSurfaceProjector, and the drawn colours for shadeSea.
import {test, expect} from '@playwright/test'
import {openFixture, REACT_DEPS} from './server'
import '../fixtures/planet-028-types'
import type {} from '../fixtures/planet-028-canvas'

test('surface points: pixels and occlusion match what WebGL draws', async ({page}) => {
  test.setTimeout(120000)
  const server = await openFixture(page, {script: '/tests/fixtures/planet-028.ts', deps: []})
  try {
    await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', {timeout: 60000})
    const results = await page.evaluate(() => window.planet028Points())
    const tally: Record<string, {drawn: number; hidden: number}> = {}
    let worstOffset = 0
    for (const r of results) {
      const t = tally[r.occlusion] ??= {drawn: 0, hidden: 0}
      if (r.drawn) {t.drawn++; worstOffset = Math.max(worstOffset, r.offset)} else t.hidden++
    }
    console.log('planet-028 projector vs WebGL depth:', JSON.stringify({tally, worstOffset, points: results.length}))
    // Proofs are never contradicted; the model decides the rest almost always as the GPU does.
    expect(tally.clear?.hidden ?? 0).toBe(0)
    expect(tally.hidden?.drawn ?? 0).toBe(0)
    // Sphere LOD: the sight line is intersected with the mesh's own triangles (on the CPU). What remains is the
    // raster and the GPU: a clear point under half a pixel from a silhouette whose pixel centre sees the surface
    // first (`covered`), and at grazing incidence the GPU's float texture filtering moving the surface by more
    // than the lift. These cameras graze on purpose (relief ×2 of 50 km on a 1,000 km body).
    const likely = results.filter(r => r.occlusion.startsWith('likely'))
    const wrong = likely.filter(r => (r.occlusion === 'likely-clear') !== r.drawn)
    const uncovered = wrong.filter(r => !(r.occlusion === 'likely-clear' && r.covered))
    console.log('planet-028 likely:', JSON.stringify({likely: likely.length, wrong: wrong.length, notPixelCentre: uncovered.length}))
    expect(likely.length).toBeGreaterThan(40)
    // Never a point drawn that the projector calls hidden; misses are all "clear but not drawn" at an edge.
    expect(wrong.filter(r => r.occlusion === 'likely-hidden')).toEqual([])
    expect(wrong.length).toBeLessThanOrEqual(Math.ceil(.15 * likely.length))
    expect(uncovered.length).toBeLessThanOrEqual(Math.ceil(.06 * likely.length))
    // The projected position falls in the pixel WebGL lights for it (centre within a pixel diagonal).
    expect(worstOffset).toBeLessThanOrEqual(Math.SQRT2)
    expect(server.errors).toEqual([])
  } finally {await server.close()}
})

test('shadeSea: hillshade below sea level only when asked; the default is unchanged', async ({page}) => {
  test.setTimeout(120000)
  const server = await openFixture(page, {script: '/tests/fixtures/planet-028.ts', deps: []})
  try {
    await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', {timeout: 60000})
    const {land, sea} = await page.evaluate(() => window.planet028Sea())
    const distinct = (pixels: number[][]) => new Set(pixels.map(p => p.join())).size
    const changed = sea.on.filter((p, i) => p.join() !== sea.off[i].join()).length
    console.log('planet-028 shadeSea:', JSON.stringify({land: distinct(land), off: distinct(sea.off), on: distinct(sea.on), changed, of: sea.on.length}))
    // Below sea level the palette is one colour: off, it stays flat; on, the hillshade modulates it.
    expect(distinct(sea.off)).toBe(1)
    expect(distinct(sea.on)).toBeGreaterThan(3)
    expect(changed).toBeGreaterThanOrEqual(sea.on.length / 2)
    expect(sea.default).toEqual(sea.off)
    expect(distinct(land)).toBeGreaterThan(3)
    expect(server.errors).toEqual([])
  } finally {await server.close()}
})

test('ThreeCanvas places its labels with the projector: relief hides and reveals them', async ({page}) => {
  test.setTimeout(120000)
  const server = await openFixture(page, {script: '/tests/fixtures/planet-028-canvas.tsx', deps: REACT_DEPS})
  try {
    // Camera over (0, 0) at zoom 1; a 300 km ridge at 60-64 E, a plateau at 78-90 E. A unit-sphere limb test
    // shows 70 E (behind the ridge) and hides 79 E (on the plateau, beyond the sphere's horizon at 78.5°).
    const canvas = page.locator('canvas[data-backend="three"]')
    await expect(canvas).toHaveAttribute('data-ready', 'true', {timeout: 60000})
    const counts: Record<string, string | null> = {}
    for (const lon of [40, 70, 79, -150]) {
      const before = Number(await canvas.getAttribute('data-render-count'))
      await page.evaluate(lon => window.planet028Label(lon, 0), lon)
      await expect.poll(async () => Number(await canvas.getAttribute('data-render-count'))).toBeGreaterThan(before)
      // A pending texture upload can advance render-count before the new label is painted.
      await expect(canvas).toHaveAttribute('data-label-count',lon===40||lon===79?'1':'0')
      counts[lon] = await canvas.getAttribute('data-label-count')
    }
    console.log('planet-028 ThreeCanvas labels:', JSON.stringify(counts))
    expect(counts).toEqual({40: '1', 70: '0', 79: '1', '-150': '0'})
    expect(server.errors).toEqual([])
  } finally {await server.close()}
})
