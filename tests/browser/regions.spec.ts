import {test, expect} from '@playwright/test'
import {createServer} from 'vite'

async function open(page: import('@playwright/test').Page) {
  const server = await createServer({configFile: false, publicDir: false,
    optimizeDeps: {noDiscovery: true, include: ['d3-geo']}, server: {host: '127.0.0.1', port: 0}})
  await server.listen()
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => message.type() === 'error' && errors.push(message.text()))
  const url = new URL('/region-painter', server.resolvedUrls!.local[0]).href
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
    // From close by, a plain draw no longer projects what the canvas does not show.
    expect(out.timing.culledPanNear).toBeLessThan(out.timing.referencePanNear)
    // A border and an outline just outside the canvas: the half of the pen that reaches in is drawn.
    const edge = await page.evaluate(() => window.regionPainter.painterEdge())
    console.log('painter at the edge of the canvas:', JSON.stringify(edge))
    expect(edge.border.lit).toBeGreaterThan(300)
    expect(edge.border.differing).toBe(0)
    expect(edge.outline.lit).toBeGreaterThan(300)
    expect(edge.outline.differing).toBe(0)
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

test('paths prepared in slices: no long task, then the picture of a plain draw', async ({page}) => {
  test.setTimeout(180000)
  const {server, errors} = await open(page)
  try {
    const session = await page.context().newCDPSession(page)
    await session.send('Emulation.setCPUThrottlingRate', {rate: 4})
    const out = await page.evaluate(() => window.regionPainter.warm())
    console.log('prepared paths:', JSON.stringify(out))
    expect(out.cells).toBe(576)
    expect(out.vertices).toBeGreaterThan(50000)
    // Drawn at once, the projection work is one long task and nothing else gets a turn.
    expect(out.whole.ms).toBeGreaterThan(100)
    expect(out.whole.longTasks).toBeGreaterThanOrEqual(1)
    expect(out.whole.longest).toBeGreaterThanOrEqual(out.whole.ms * 0.9)
    expect(out.whole.frames).toBeLessThanOrEqual(1)
    // Prepared in slices: frames and timers keep running, and no task comes near the whole draw.
    expect(out.prepared.result).toBe(true)
    expect(out.prepared.frames).toBeGreaterThanOrEqual(out.prepared.ms / 16.7 * 0.2)
    expect(out.prepared.timers).toBeGreaterThanOrEqual(3)
    expect(out.prepared.ms).toBeLessThan(out.whole.ms * 3)
    expect(out.prepared.longest).toBeLessThan(out.whole.longest / 2)
    expect(out.prepared.blocking).toBeLessThanOrEqual(out.whole.blocking * 0.25)
    // The draw that follows only fills, strokes and letters, and the picture is the one of a plain draw.
    expect(out.draw.ms).toBeLessThan(out.whole.ms / 2)
    expect(out.identical).toBe(true)
    expect(out.again.result).toBe(true)
    expect(out.again.ms).toBeLessThan(out.prepared.ms / 4)
    expect(out.outer).toBe(true)
    expect(out.partIdentical).toBe(true)
    // A draw under another view, or a projection moved in place, discards what was being prepared;
    // a draw under the same view shares it.
    expect(out.staleResult).toBe(false)
    expect(out.sharedResult).toBe(true)
    expect(out.sharedIdentical).toBe(true)
    expect(out.movedResult).toBe(false)
    expect(out.movedIdentical).toBe(true)
    expect(out.abortedName).toBe('AbortError')
    expect(out.refused).toBe('AbortError')
    expect(out.flatReady).toBe(true)
    expect(out.flatIdentical).toBe(true)
    expect(out.empty).toBe(true)
    expect(errors).toEqual([])
  } finally {
    await server.close()
  }
})

test('regions out of view are not projected: the picture of projecting them all', async ({page}) => {
  test.setTimeout(240000)
  const {server, errors} = await open(page)
  try {
    // Forty views of each of nine projections; ORBCRAFT_CULL_VIEWS asks for more and ORBCRAFT_CULL_SEED for other ones.
    const each = Number(process.env.ORBCRAFT_CULL_VIEWS) || 40, seed = Number(process.env.ORBCRAFT_CULL_SEED) || undefined
    const out = await page.evaluate(([count, from]) => window.regionPainter.culled(count!, from), [each, seed])
    console.log('regions out of view:', JSON.stringify(out))
    expect(out.failures).toEqual([])
    expect(out.views).toBe(each * 9)
    // Most views leave regions out, and some nearly all of them.
    expect(out.told).toBeGreaterThan(out.views * 0.5)
    expect(out.most).toBeGreaterThan(out.regions * 0.75)
    // The painter leaves out regions and borders by the same rule.
    const painted = await page.evaluate(([count, from]) => window.regionPainter.painterCulled(count!, from), [Math.ceil(each / 4), seed])
    console.log('painter, regions out of view:', JSON.stringify(painted))
    expect(painted.failures).toEqual([])
    expect(painted.told).toBeGreaterThan(painted.views * 0.5)
    expect(painted.fewest).toBeLessThan(60)
    expect(painted.levels.length).toBeGreaterThan(1)
    // Half the globe is behind it: no fills and no labels there.
    expect(painted.front.regions).toBeLessThan(225 * 0.7)
    expect(painted.front.labels).toBeLessThanOrEqual(painted.front.regions)
    // Cells of two hundred points each: of a region that shows, d3 is given the points in and near the view, and at the
    // cut of the map nothing of a region that it would close out of view. The picture, the labels and the picks stay.
    const fine = await page.evaluate(([count, from]) => window.regionPainter.culled(count!, from, true), [Math.ceil(each / 2), seed])
    console.log('regions of many points out of view:', JSON.stringify(fine))
    expect(fine.failures).toEqual([])
    expect(fine.pointsEach).toBeGreaterThan(150)
    expect(fine.told).toBeGreaterThan(fine.views * 0.5)
    const finePainted = await page.evaluate(([count, from]) => window.regionPainter.painterCulled(count!, from, true), [Math.ceil(each / 8), seed])
    console.log('painter, regions of many points out of view:', JSON.stringify(finePainted))
    expect(finePainted.failures).toEqual([])
    const given = await page.evaluate(() => window.regionPainter.givenPoints())
    console.log('points given to d3:', JSON.stringify(given))
    for (const run of given) expect(run.identical).toBe(true)
    // With the whole layer in view d3 is given every point of it; from close by, fewer and fewer of the regions that show.
    expect(given[0].given).toBe(given[0].shown)
    expect(given[2].given).toBeLessThan(given[2].shown * 0.9)
    expect(given[3].given).toBeLessThan(given[3].shown * 0.7)
    expect(given[4].given).toBeLessThan(given[4].shown * 0.6)
    const cost = await page.evaluate(() => window.regionPainter.culledCost())
    console.log('cost of a frame:', JSON.stringify(cost))
    for (const run of cost) expect(run.identical).toBe(true)
    // The whole layer in view: nothing to leave out, and no slower for asking.
    expect(cost[0].seen).toBe(cost[0].of)
    expect(cost[0].culledMs).toBeLessThan(cost[0].allMs * 1.5 + 5)
    // From close by, a frame costs what the regions in view cost.
    expect(cost[1].seen).toBeLessThan(cost[1].of * 0.7)
    expect(cost[2].seen).toBeLessThan(cost[2].of * 0.15)
    expect(cost[2].culledMs).toBeLessThan(cost[2].allMs * 0.4)
    expect(cost[3].seen).toBeLessThan(cost[3].of * 0.05)
    expect(cost[3].culledMs).toBeLessThan(cost[3].allMs * 0.25)
    expect(errors).toEqual([])
  } finally {
    await server.close()
  }
})

test('plane frames: regions that cannot reach the canvas are not projected, and the picture is that of projecting them all', async ({page}) => {
  test.setTimeout(240000)
  const {server, errors} = await open(page)
  try {
    // ORBCRAFT_CULL_VIEWS asks for more views and ORBCRAFT_CULL_SEED for other ones.
    const views = (Number(process.env.ORBCRAFT_CULL_VIEWS) || 40) * 9, seed = Number(process.env.ORBCRAFT_CULL_SEED) || undefined
    const out = await page.evaluate(([count, from]) => window.regionPainter.planeCulled(count!, from), [views, seed])
    console.log('plane frames, regions out of view:', JSON.stringify(out))
    expect(out.failures).toEqual([])
    expect(out.views).toBe(views)
    expect(out.told).toBeGreaterThan(out.views * 0.6)
    expect(out.most).toBeGreaterThan(out.regions * 0.9)
    // Labels that land away from their regions were drawn although the regions were left out.
    expect(out.labelsIn).toBeGreaterThan(out.views * 0.02)
    // One layer object on canvases of several sizes, with other labels, prepared ahead, with a shadow and with odd compositing.
    for (const step of out.steps) expect(step.same, step.name).toBe(true)
    expect(out.steps.length).toBe(9)
    expect(out.steps[0].out).toBeGreaterThan(100)
    expect(out.steps[1].out).toBeLessThan(out.steps[0].out)
    expect(out.steps[4].out).toBe(0)
    expect(out.steps[7].out).toBe(0)
    expect(out.steps[8].out).toBe(0)
    const cost = await page.evaluate(() => window.regionPainter.planeCost())
    console.log('plane frames, cost of a frame:', JSON.stringify(cost))
    for (const run of cost) expect(run.identical).toBe(true)
    expect(cost[0].seen).toBeGreaterThan(cost[0].of * 0.9)
    expect(cost[0].culledMs).toBeLessThan(cost[0].allMs * 1.5 + 5)
    expect(cost[2].seen).toBeLessThan(cost[2].of * 0.15)
    expect(cost[2].culledMs).toBeLessThan(cost[2].allMs * 0.6)
    expect(cost[3].seen).toBeLessThan(cost[3].of * 0.05)
    expect(cost[3].culledMs).toBeLessThan(cost[3].allMs * 0.5)
    // With a label on every region, the label points of those left out are told without projecting them.
    const labelled = await page.evaluate(() => window.regionPainter.planeCost(true))
    console.log('plane frames, cost of a frame with labels:', JSON.stringify(labelled))
    for (const run of labelled) expect(run.identical).toBe(true)
    expect(labelled[2].culledMs).toBeLessThan(labelled[2].allMs * 0.6)
    expect(labelled[3].culledMs).toBeLessThan(labelled[3].allMs * 0.5)
    expect(errors).toEqual([])
  } finally {
    await server.close()
  }
})

test('a map kept as a bitmap shows nothing it does not hold when the projection clips at the edge of the canvas', async ({page}) => {
  const {server, errors} = await open(page)
  try {
    const out = await page.evaluate(() => window.regionPainter.rasterClip())
    console.log('bitmap under a clip at the canvas:', JSON.stringify(out))
    const pixels = {flat: 420 * 300, dense: 840 * 600}
    for (const name of ['flat', 'dense'] as const) {
      const steps = out[name], all = pixels[name as keyof typeof pixels]
      // A still view is the picture of a fresh drawing.
      expect(steps.still).toMatchObject({result: 'painted', widened: false})
      expect(steps.still.differing).toBeLessThan(all * 0.0001)
      // Dragged: the bitmap of the still view holds nothing beyond the canvas, so the view is painted, with room around
      // it: the map as it is without the cut at the canvas.
      expect(steps.dragged).toMatchObject({result: 'painted', blank: 0, stray: 0, widened: true})
      expect(steps.dragged.inside).toBeLessThan(all * 0.0001)
      expect(steps.dragged.uncut).toBeLessThan(all * 0.0001)
      // On by as much as there is room: the edge of the bitmap lies on the edge of the canvas, and the line of the pen
      // that closes what the widened rectangle cuts stays out of sight.
      expect(steps.draggedEdge).toMatchObject({result: 'reused', blank: 0, stray: 0})
      expect(steps.draggedEdge.uncut).toBeLessThan(all * 0.0002)
      // The next view is that bitmap moved, and the strips that came into view are filled. Away from the edge of
      // the canvas it is the fresh drawing; along the edge the fresh drawing has the line of the pen that closes
      // what the clip rectangle cuts, which a picture painted with room has out of sight.
      expect(steps.draggedOn).toMatchObject({result: 'reused', blank: 0, stray: 0})
      expect(steps.draggedOn.inside).toBeLessThan(all * 0.002)
      expect(steps.draggedOn.differing).toBeGreaterThan(500)
      // Reduced with the centre 60 pixels on: more than the room around the canvas, so it is painted, with room again.
      expect(steps.reduced).toMatchObject({result: 'painted', blank: 0, stray: 0, widened: true})
      expect(steps.reduced.inside).toBeLessThan(all * 0.0001)
      // Reduced further: that room covers the canvas. Further still, and it is painted again.
      expect(steps.reducedOn).toMatchObject({result: 'reused', blank: 0, stray: 0})
      expect(steps.reducedOn.inside).toBeLessThan(all * 0.25)
      expect(steps.reducedFar).toMatchObject({result: 'painted', blank: 0, stray: 0, widened: true})
      expect(steps.reducedFar.inside).toBeLessThan(all * 0.0001)
      // A view that has come to rest is drawn under the clip the projection was given, the edge of the canvas included.
      expect(steps.settled).toMatchObject({result: 'painted', widened: false})
      expect(steps.settled.differing).toBeLessThan(all * 0.0001)
      expect(steps.again).toMatchObject({result: 'reused'})
      expect(steps.again.differing).toBe(steps.settled.differing)
      expect(steps.enlarged).toMatchObject({result: 'reused', blank: 0, stray: 0})
      for (const step of Object.values(steps)) expect(step.restored).toBe(true)
    }
    // Under a rotation no bitmap follows, and nothing is painted around the canvas for views that cannot use it.
    expect(out.round.still).toMatchObject({result: 'painted', differing: 0, widened: false})
    expect(out.round.turned).toMatchObject({result: 'painted', differing: 0, widened: false})
    expect(out.round.turnedOn).toMatchObject({result: 'painted', differing: 0, widened: false})
    expect(out.round.enlarged).toMatchObject({result: 'reused', blank: 0, stray: 0})
    // Reduced: the bitmap holds the canvas and no more, so the view is painted with room; the next one uses it.
    expect(out.round.reduced).toMatchObject({result: 'painted', blank: 0, stray: 0, inside: 0, widened: true})
    expect(out.round.reducedOn).toMatchObject({result: 'reused', blank: 0, stray: 0})
    expect(out.round.settled).toMatchObject({result: 'painted', differing: 0, widened: false})
    for (const step of Object.values(out.round)) expect(step.restored).toBe(true)
    expect(out.thrown).toEqual({message: 'paint failed', restored: true})
    // A drag of thirty views: three are painted, the others move the bitmap, and no view has an empty pixel.
    expect(out.drag.blank).toBe(0)
    expect(out.drag.painted).toBeGreaterThan(0)
    expect(out.drag.painted).toBeLessThanOrEqual(4)
    // Zooming out to half the size in twenty views: two are painted, and the band around the reduced picture is never empty.
    expect(out.zoomOut.blank).toBe(0)
    expect(out.zoomOut.painted).toBeGreaterThan(0)
    expect(out.zoomOut.painted).toBeLessThanOrEqual(3)
    // A clip rectangle inside the canvas is not moved out: a drag is painted. Enlarged, the bitmap holds more
    // than the rectangle shows; it is shown within the rectangle only, and can follow a drag as far as it reaches.
    expect(out.framed.still).toMatchObject({result: 'painted', differing: 0, widened: false})
    expect(out.framed.dragged).toMatchObject({result: 'painted', differing: 0, widened: false})
    expect(out.framed.enlarged).toMatchObject({result: 'reused', blank: 0, stray: 0})
    expect(out.framed.draggedOn).toMatchObject({result: 'reused', blank: 0, stray: 0})
    expect(out.framed.draggedFar).toMatchObject({result: 'painted', differing: 0, widened: false})
    expect(errors).toEqual([])
  } finally {
    await server.close()
  }
})

test('under a projection that does not resample nothing is left out for what its clip rectangle shows', async ({page}) => {
  const {server, errors} = await open(page)
  try {
    const [fine, straight] = await page.evaluate(() => window.regionPainter.straight())
    console.log('a projection that does not resample:', JSON.stringify({fine, straight}))
    // Resampled, the ring round the pole shows nothing in this view and is not projected; the small region next to the
    // middle of the view is drawn.
    expect(fine.red).toBe(0)
    expect(fine.green).toBeGreaterThan(1000)
    expect(fine.paths).toBe(2)
    expect(fine.painter.regions).toEqual([1, 2])
    // Drawn straight, its long edge passes on the other side of the view: d3 fills the view with it, and so does the
    // library, by all three ways of drawing.
    expect(straight.red).toBeGreaterThan(straight.of * 0.9)
    // All of it but the pixels where the two colours meet.
    expect(straight.red + straight.green).toBeGreaterThan(straight.of - 1000)
    expect(straight.painter.regions).toEqual([2, 2])
    for (const run of [fine, straight]) {
      expect(run.identical).toBe(true)
      expect(run.warm).toBe(true)
      expect(run.painter.identical).toBe(true)
      expect(run.painter.red).toBe(run.red)
      expect(run.painter.green).toBe(run.green)
    }
    expect(errors).toEqual([])
  } finally {
    await server.close()
  }
})

test('drawRegions leaves a region unfilled when its fill is null and draws no outline with a pen of no width', async ({page}) => {
  const {server, errors} = await open(page)
  try {
    const out = await page.evaluate(() => window.regionPainter.plainStyles())
    console.log('fills and outlines left out:', JSON.stringify(out))
    // Two squares of 80 by 80, filled, with outlines of 3 that cover two pixels of each edge.
    expect(out.both.green).toBe(2 * 76 * 76)
    expect(out.both.white).toBeGreaterThan(2 * 4 * 76 * 2)
    expect(out.both.red).toBe(0)
    // No outline: the squares are filled to their edges and nothing else is drawn, with the pen the canvas came with neither.
    expect(out.noPen).toEqual({green: 2 * 80 * 80, white: 0, land: 0, water: 0, red: 0, lit: 2 * 80 * 80})
    // Null leaves the left square unfilled, undefined gives the right one the colour of water; both are outlined.
    expect(out.unfilled.green).toBe(0)
    expect(out.unfilled.land).toBe(0)
    expect(out.unfilled.water).toBe(76 * 76)
    expect(out.unfilled.white).toBeGreaterThan(2 * 4 * 76 * 2)
    expect(out.neither.lit).toBe(0)
    expect(out.kinds).toEqual({green: 0, white: 0, land: 80 * 80, water: 80 * 80, red: 0, lit: 2 * 80 * 80})
    expect(errors).toEqual([])
  } finally {
    await server.close()
  }
})
