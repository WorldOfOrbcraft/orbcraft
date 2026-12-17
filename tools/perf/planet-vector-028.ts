import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {chromium, type Browser, type Page} from '@playwright/test'
import {collectErrors} from '../../tests/browser/server'
import type {PlanetVectorFixture} from '../../tests/fixtures/planet-vector-028'
import {spread} from '../../src/perf/stats'

type Frame = ReturnType<PlanetVectorFixture['current']>
const countArg = process.argv.indexOf('--runs')
const runs = countArg === -1 ? 5 : Number(process.argv[countArg + 1])
if (!Number.isInteger(runs) || runs < 1 || runs > 30) throw Error('Expected --runs between 1 and 30')
const source = fileURLToPath(new URL('../../tests/fixtures/planet-vector-028.tsx', import.meta.url))
const build = await Bun.build({entrypoints: [source], target: 'browser', format: 'esm', minify: true,
  define: {'process.env.NODE_ENV': '"production"'}})
if (!build.success || build.outputs.length !== 1) throw new AggregateError(build.logs, 'Expected one in-memory browser bundle')
const script = await build.outputs[0].text()
const origin = 'http://planet-vector.test'
const html = '<!doctype html><meta charset="utf-8"><body style="margin:0"><div id="host"></div><script type="module" src="/fixture.js"></script>'
const modes = ['plain', 'view'] as const

function twoFrames(page: Page) {
  return page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
}

async function sample(browser: Browser, mode: typeof modes[number]) {
  const page = await browser.newPage({viewport: {width: 900, height: 600}, deviceScaleFactor: 1})
  const errors = collectErrors(page)
  try {
    await page.route(`${origin}/**`, route => route.request().url().endsWith('/fixture.js')
      ? route.fulfill({contentType: 'text/javascript', body: script})
      : route.fulfill({contentType: 'text/html', body: html}))
    await page.goto(`${origin}/?mode=${mode}`)
    await page.waitForFunction(() => {
      const canvas = document.querySelectorAll('canvas')[1]
      return canvas?.width === 900 && canvas.height === 600 && Number(canvas.dataset.renderCount) >= 2
    })
    const first = await page.evaluate(() => window.planetVector.draw(true))
    const firstPng = await page.evaluate(() => window.planetVector.png())
    const warm: Frame[] = []
    for (let i = 0; i < 9; i++) warm.push(await page.evaluate(() => window.planetVector.draw(false)))
    const verify = async () => {
      const targets = await page.evaluate(() => window.planetVector.points())
      for (const [x, y] of targets) await page.mouse.click(x, y)
      const hits = await page.evaluate(() => window.planetVector.hits())
      assert.deepEqual(hits.selections.map(hit => hit?.featureId ?? null), ['equator', 'parcel', 'station', null])
      return {frame: await page.evaluate(() => window.planetVector.current()), hits: hits.selections, pickMs: hits.pickMs,
        png: await page.evaluate(() => window.planetVector.png())}
    }
    const warmView = await verify()
    assert.ok(firstPng === warmView.png, `${mode}: first and reused view pixels differ`)

    await page.mouse.move(450, 300)
    const beforeWheel = await page.evaluate(() => {window.planetVector.frames(); return window.planetVector.current().number})
    await page.mouse.wheel(0, -200)
    await page.waitForFunction(() => window.planetVector.current().camera.zoom > 7.4)
    // Let the public wheel gesture finish its 95 ms refinement interval before sampling pixels and picks.
    await page.waitForTimeout(140)
    await page.waitForFunction(number => window.planetVector.current().number >= number + 2, beforeWheel)
    const zoomView = await verify()
    const wheel = await page.evaluate(() => window.planetVector.frames())
    assert.ok(wheel.length >= 2, `${mode}: expected both wheel preview and refinement frames`)

    await page.mouse.move(450, 300)
    await page.mouse.down()
    for (let i = 1; i <= 8; i++) {
      await page.mouse.move(450 + i * 10, 300 + i * 4)
      await twoFrames(page)
    }
    const drag = await page.evaluate(() => window.planetVector.frames())
    assert.ok(drag.length >= 8, `${mode}: expected eight measured drag frames`)
    const dragView = await page.evaluate(() => ({frame: window.planetVector.current(), png: window.planetVector.png()}))
    await page.mouse.up()
    await page.waitForFunction(number => window.planetVector.current().number > number, dragView.frame.number)
    const panView = await verify()
    assert.ok(Math.abs(panView.frame.camera.longitude - zoomView.frame.camera.longitude) > .2, `${mode}: drag did not pan`)
    assert.deepEqual(errors, [])
    return {first, warm, wheel, drag, warmView, zoomView, dragView, panView, culling: await page.evaluate(() => window.planetVector.culling())}
  } finally {await page.close()}
}

const browser = await chromium.launch(process.argv.includes('--chrome') ? {channel: 'chrome'} : {})
try {
  const rows: Record<typeof modes[number], Awaited<ReturnType<typeof sample>>[]> = {plain: [], view: []}
  for (let trial = 0; trial < runs; trial++) {
    for (const mode of trial % 2 === 0 ? modes : [...modes].reverse()) rows[mode].push(await sample(browser, mode))
    const before = rows.plain[trial], after = rows.view[trial]
    for (const stage of ['warmView', 'zoomView', 'panView'] as const) {
      assert.deepEqual(after[stage].frame.camera, before[stage].frame.camera, `${stage}: camera mismatch`)
      assert.deepEqual(after[stage].hits, before[stage].hits, `${stage}: hit mismatch`)
      assert.ok(after[stage].png === before[stage].png, `${stage}: plain and view pixels differ`)
    }
    assert.deepEqual(after.dragView.frame.camera, before.dragView.frame.camera, 'drag preview: camera mismatch')
    assert.ok(after.dragView.png === before.dragView.png, 'drag preview: plain and view pixels differ')
    assert.ok(after.culling.stretches > 0, 'Expected geometry culling on the measured path')
  }
  console.log(JSON.stringify({browser: browser.version(), runs, pixelParity: true, clickParity: true,
    modes: Object.fromEntries(modes.map(mode => {
      const data = rows[mode]
      const time = (key: 'warm' | 'drag') => spread(data.flatMap(row => row[key].map(frame => frame.cpuMs)))
      const picks = data.flatMap(row => [row.warmView.pickMs, row.zoomView.pickMs, row.panView.pickMs])
      return [mode, {first: spread(data.map(row => row.first.cpuMs)), reuse: time('warm'),
        firstWheel: spread(data.map(row => row.wheel[0].cpuMs)), settledAfterWheel: spread(data.map(row => row.zoomView.frame.cpuMs)), drag: time('drag'),
        settledAfterDrag: spread(data.map(row => row.panView.frame.cpuMs)), wheelFrames: data.map(row => row.wheel.length),
        dragFrames: data.map(row => row.drag.length), pick: Object.fromEntries(['line', 'polygon', 'point', 'miss'].map((kind, index) =>
          [kind, spread(picks.map(times => times[index]))])), culling: data[0].culling}]
    }))}, null, 2))
} finally {await browser.close()}
