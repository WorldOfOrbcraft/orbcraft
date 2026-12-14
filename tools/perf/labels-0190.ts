#!/usr/bin/env bun
// Benchmark of lib-labels-0190 (docs/labels-0190.md): label work per frame of a drag in Chromium with the processor
// slowed four times (as the sites measure, #122, #148), the way sites wrote it on 0.17.0 against the cache of 0.19.0.
//
//   bun tools/perf/labels-0190.ts [--places 1500] [--rate 4] [--rounds 5]
//
// One page, one canvas of 1200 × 800 CSS pixels: a pan of 60 frames over an equirectangular plane map (translate
// changes, as a plane camera's drag), each frame building point label requests from the places and graticule label
// requests through the d3 projection, laying them out and drawing the text. Methods run alternately, `rounds` times
// each; the medians and 95th percentiles of the frames' times are printed (ms, main thread, label work and text only).
import {chromium} from '@playwright/test'
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {join, resolve} from 'node:path'

const args = Object.fromEntries(process.argv.slice(2).reduce<[string, string][]>((out, arg, i, all) => (arg.startsWith('--') ? [...out, [arg.slice(2), all[i + 1]]] : out), []))
declare global {
  interface Window {
    bench(options: {places: number; rounds: number}): {method: string; medianMs: number; p95Ms: number; frames: number}[]
  }
}
const places = +(args.places ?? 1500), rate = +(args.rate ?? 4), rounds = +(args.rounds ?? 5)

// In .local so that the probe resolves this checkout's node_modules.
mkdirSync('.local', {recursive: true})
const work = mkdtempSync(join(resolve('.local'), 'labels-bench-'))
const entry = join(work, 'bench.mjs')
writeFileSync(entry, `
import {geoEquirectangular} from 'd3-geo'
import {graticule} from ${JSON.stringify(resolve('src/guides/index.ts'))}
import {createLabelLayoutCache, graticuleLabelRequests, graticuleProjectionCache, layoutLabels, pointLabelCandidates, POINTS_FIRST} from ${JSON.stringify(resolve('src/labels/index.ts'))}
window.bench = ({places, rounds}) => {
  const W = 1200, H = 800, canvas = document.querySelector('canvas'), ctx = canvas.getContext('2d')
  let seed = 3
  const random = () => {seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296}
  const items = Array.from({length: places}, (_, i) => ({id: 'p' + i, lon: random() * 360 - 180, lat: random() * 160 - 80, text: 'Place ' + i.toString(36), rank: i % 5}))
  const lines = graticule({step: [10, 10]})
  ctx.font = '11px system-ui, sans-serif'
  const widths = new Map(items.map(p => [p.id, ctx.measureText(p.text).width + 4]))
  const projection = f => geoEquirectangular().scale(520).translate([W / 2 - 4 * f, H / 2 - 1.5 * f])
  const measure = text => [ctx.measureText(text).width + 4, 12]
  let tGen = 0, tLayout = 0, tDraw = 0
  const requestsOf = (p, withGraticule, cache) => {
    const t = performance.now(), requests = []
    for (const place of items) {
      const at = p([place.lon, place.lat])
      if (!at) continue
      const w = widths.get(place.id)
      requests.push({kind: 'point', priority: -place.rank, width: w, height: 14, candidates: pointLabelCandidates(at[0], at[1], w, 14), data: place.text})
    }
    if (withGraticule) for (const r of graticuleLabelRequests(lines, p, {measure, extent: [[0, 0], [W, H]], cache})) requests.push({...r, data: r.data.text})
    tGen += performance.now() - t
    tLayout -= performance.now()
    return requests
  }
  const draw = placed => {
    const t = performance.now()
    tLayout += t
    ctx.clearRect(0, 0, W, H)
    for (const label of placed) ctx.fillText(label.request.data, label.box[0] + 2, label.y + 4)
    tDraw += performance.now() - t
  }
  const methods = {
    'layoutLabels every frame (0.17 sites)': () => f => draw(layoutLabels(requestsOf(projection(f), true), {width: W, height: H, order: POINTS_FIRST})),
    'cache, incremental': () => {
      const cache = createLabelLayoutCache({key: r => r.data})
      return f => draw(cache.layout(requestsOf(projection(f), true), {width: W, height: H, order: POINTS_FIRST, interacting: f > 0}))
    },
    'cache, incremental, graticule projection kept': () => {
      const cache = createLabelLayoutCache({key: r => r.data}), lineCache = graticuleProjectionCache()
      return f => draw(cache.layout(requestsOf(projection(f), true, lineCache), {width: W, height: H, order: POINTS_FIRST, interacting: f > 0}))
    },
    'cache, incremental, graticule skipped': () => {
      const cache = createLabelLayoutCache({key: r => r.data, interaction: {skip: ['graticule']}})
      return f => draw(cache.layout(requestsOf(projection(f), !cache.skips('graticule', f > 0)), {width: W, height: H, order: POINTS_FIRST, interacting: f > 0}))
    },
    'cache, sticky every 4, graticule skipped': () => {
      const cache = createLabelLayoutCache({key: r => r.data, interaction: {mode: 'sticky', every: 4, skip: ['graticule']}})
      return f => draw(cache.layout(requestsOf(projection(f), !cache.skips('graticule', f > 0)), {width: W, height: H, order: POINTS_FIRST, interacting: f > 0}))
    },
  }
  const times = Object.fromEntries(Object.keys(methods).map(name => [name, {all: [], gen: [], layout: [], draw: []}]))
  for (let round = 0; round <= rounds; round++) for (const [name, make] of Object.entries(methods)) {
    const frame = make()
    frame(0)
    for (let f = 1; f <= 60; f++) {
      tGen = tLayout = tDraw = 0
      const t = performance.now()
      frame(f)
      if (!round) continue
      const into = times[name]
      into.all.push(performance.now() - t); into.gen.push(tGen); into.layout.push(tLayout); into.draw.push(tDraw)
    }
  }
  const stat = (xs, q) => +[...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * q))].toFixed(2)
  return Object.entries(times).map(([name, t]) => ({method: name, medianMs: stat(t.all, 0.5), p95Ms: stat(t.all, 0.95),
    requestsMs: stat(t.gen, 0.5), layoutMs: stat(t.layout, 0.5), drawMs: stat(t.draw, 0.5), frames: t.all.length}))
}
`)
try {
  const built = await Bun.build({entrypoints: [entry], target: 'browser', format: 'esm', minify: true})
  if (!built.success) throw new Error(built.logs.join('\n'))
  const code = await built.outputs[0].text()
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({viewport: {width: 1200, height: 800}})
    await page.setContent('<!doctype html><canvas width="1200" height="800"></canvas>')
    await page.addScriptTag({content: code, type: 'module'})
    await page.waitForFunction(() => typeof window.bench === 'function')
    const cdp = await page.context().newCDPSession(page)
    if (rate > 1) await cdp.send('Emulation.setCPUThrottlingRate', {rate})
    const rows = await page.evaluate(options => window.bench(options), {places, rounds})
    console.log(`Chromium ${browser.version()}, CPU ÷${rate}, ${places} places, 60-frame pan × ${rounds} rounds`)
    console.table(rows)
  } finally {await browser.close()}
} finally {rmSync(work, {recursive: true, force: true})}
