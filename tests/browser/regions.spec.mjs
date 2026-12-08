import {test, expect} from '@playwright/test'
import {createServer} from 'vite'

async function open(page) {
  const server = await createServer({configFile: false, publicDir: false,
    optimizeDeps: {noDiscovery: true, include: ['d3-geo']}, server: {host: '127.0.0.1', port: 0}})
  await server.listen()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => message.type() === 'error' && errors.push(message.text()))
  const url = new URL('/region-painter', server.resolvedUrls.local[0]).href
  await page.route(url, route => route.fulfill({contentType: 'text/html', body:
    '<!doctype html><body><script type="module" src="/tests/fixtures/region-painter.ts"></script></body>'}))
  await page.goto(url)
  await expect(page.locator('body[data-ready]')).toHaveCount(1)
  return {server, errors}
}

test('region painter on a plane frame: cached paths, culling, levels of detail, picking, emphasis and labels', async ({page}) => {
  test.setTimeout(120000)
  const {server, errors} = await open(page)
  try {
    const out = await page.evaluate(() => window.regionPainter.plane())
    console.log('region painter, plane:', JSON.stringify({vertices: out.vertices, whole: out.whole, close: out.close, dense: out.dense, wholeDifference: out.wholeDifference, closeDifference: out.closeDifference, outline: out.outline, raster: out.raster, timing: out.timing}))
    expect(out.cells).toBe(900)
    // The whole map: every cell drawn through the canvas transform at a coarse level, and coloured as drawRegions colours it.
    expect(out.whole.transformed).toBe(true)
    expect(out.whole.regions).toBe(900)
    expect(out.whole.level).toBeGreaterThan(1)
    expect(out.wholeReference.checked).toBe(900)
    expect(out.wholeReference.matches).toBeGreaterThan(890)
    expect(out.wholePainted.matches).toBeGreaterThanOrEqual(out.wholeReference.matches - 5)
    expect(out.wholeDifference).toBeLessThan(0.06)
    // Zoomed in: only the cells in view, at a finer level, the same picture.
    expect(out.close.transformed).toBe(true)
    expect(out.close.regions).toBeLessThan(60)
    expect(out.close.regions).toBeGreaterThan(4)
    expect(out.close.level).toBeLessThan(out.whole.level)
    expect(out.closePainted.checked).toBeGreaterThan(2)
    expect(out.closePainted.matches).toBe(out.closePainted.checked)
    expect(out.closeDifference).toBeLessThan(0.03)
    expect(out.picks.found).toBe(out.picks.picks)
    expect(out.picks.agree).toBeGreaterThan(out.picks.picks * 0.98)
    expect(out.pickDeepest).toMatch(/^c\d+_\d+$/)
    expect(out.pickTop).toMatch(/^b\d+_\d+$/)
    expect(out.pickOutside).toBeNull()
    // Twice the pixels: the same cells, detail no coarser.
    expect(out.dense.regions).toBe(900)
    expect(out.dense.level).toBeLessThanOrEqual(out.whole.level)
    expect(out.densePainted.matches).toBeGreaterThan(890)
    // The selected outline is drawn in its colour; labels are thinned to those that fit.
    expect(out.red).toBeGreaterThan(200)
    expect(out.marked.labels).toBeGreaterThan(2)
    expect(out.labelsWhole).toBe(0)
    expect(out.labelsAll).toBeGreaterThan(50)
    expect(out.labelsAll).toBeLessThan(900)
    expect(out.unfilled).toBe(100)
    // An outline alone touches nothing else.
    expect(out.outline.green).toBeGreaterThan(200)
    expect(out.outline.stray).toBe(0)
    // A bitmap of the map: copied for the same view, moved while dragging or pinching, painted afresh when settled or out of reach.
    expect(out.raster.first).toEqual(['painted', 0])
    expect(out.raster.again).toEqual(['reused', 0])
    expect(out.raster.dragged[0]).toBe('reused')
    expect(out.raster.dragged[1]).toBeLessThan(0.002)
    expect(out.raster.settled).toEqual(['painted', 0])
    expect(out.raster.pinched[0]).toBe('reused')
    expect(out.raster.pinched[1]).toBeLessThan(0.12)
    expect(out.raster.far).toEqual(['painted'])
    expect(out.raster.restyled).toEqual(['painted'])
    expect(out.raster.shrunk).toEqual(['painted'])
    // Panning costs no projection work, and less still with a bitmap. The margins are wide because machines differ.
    expect(out.timing.painterPan).toBeLessThan(out.timing.referencePan)
    expect(out.timing.painterPanNear).toBeLessThan(out.timing.referencePanNear / 2)
    expect(out.timing.rasterPan).toBeLessThan(out.timing.painterPan / 2)
    expect(out.timing.rasterStill).toBeLessThan(out.timing.painterStill / 2)
    // A topology with levels computed beforehand draws and picks the same.
    expect(out.topology.transformed).toBe(true)
    expect(out.topology.level).toBeGreaterThan(0)
    expect(out.topologyPainted.matches).toBeGreaterThan(885)
    expect(out.topologyPick).toBe(out.pickDeepest)
    expect(out.refused).toBe(true)
    expect(out.afterClear).toBe(900)
    expect(errors).toEqual([])
  } finally {
    await server.close()
  }
})

test('region painter on geographic projections: projected once per view, straight edges on request', async ({page}) => {
  test.setTimeout(120000)
  const {server, errors} = await open(page)
  try {
    const out = await page.evaluate(() => window.regionPainter.globe())
    console.log('region painter, globe:', JSON.stringify(out))
    expect(out.orthographic.transformed).toBe(false)
    expect(out.orthographic.regions).toBe(144)
    expect(out.orthographicPainted.checked).toBeGreaterThan(100)
    expect(out.orthographicPainted.matches).toBe(out.orthographicPainted.checked)
    expect(out.orthographicReference.matches).toBe(out.orthographicReference.checked)
    expect(out.orthographicDifference).toBeLessThan(0.03)
    expect(out.turnedPainted.checked).toBeGreaterThan(100)
    expect(out.turnedPainted.matches).toBe(out.turnedPainted.checked)
    expect(out.pick[0]).toBe(out.pick[1])
    expect(out.timing.again).toBeLessThan(out.timing.first)
    expect(out.plate.transformed).toBe(false)
    expect(out.platePainted.matches).toBe(out.platePainted.checked)
    expect(out.straight.transformed).toBe(true)
    expect(out.straightPainted.matches).toBe(out.straightPainted.checked)
    expect(out.straightDifference).toBeLessThan(0.03)
    expect(errors).toEqual([])
  } finally {
    await server.close()
  }
})
