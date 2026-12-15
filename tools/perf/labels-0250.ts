#!/usr/bin/env bun
// Benchmark of lib-labels-0250 (docs/labels-0250.md), in Chromium (CPU slowed `rate` times, as the sites measure):
//
//   bun tools/perf/labels-0250.ts [--rate 4] [--rounds 7]
//
// Each case runs its methods alternately, `rounds` times each after one warm-up; the medians are printed (ms).
// - markers: 1500 place labels over 1500 markers on 1200 × 800 px: `labelMarkers` against a `cost` hook that counts
//   covered markers by looking at every marker (lovecraft's MapPage), and the layout without markers.
// - fill: 8555 dots in 8 colour classes: `fillCloudClasses` (each `batch`) against `paint` with a style, arc and fill per dot.
// - transfer: a galaxy of 3000 rings of 200 pairs through `structuredClone` (what postMessage does), as nested arrays
//   and packed (`packCoordinates` + clone + `unpackCoordinates`; the clone does not transfer, so this is the upper bound).
// - catalogue: 8555 stars with a name and two numbers: `JSON.parse` of the JSON text against `decodePointCatalog`.
// - palette: a 960 × 480 raster of a 720 × 360 grid: `renderElevationPalette` against `renderElevationPaletteSliced`
//   (8 ms slices): the total time and the longest task the page sees.
import {chromium} from '@playwright/test'
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {join, resolve} from 'node:path'

const args = Object.fromEntries(process.argv.slice(2).reduce<[string, string][]>((out, arg, i, all) => (arg.startsWith('--') ? [...out, [arg.slice(2), all[i + 1]]] : out), []))
declare global {
  interface Window {bench(options: {rounds: number}): Promise<{case: string; method: string; medianMs: number; note?: string}[]>}
}
const rate = +(args.rate ?? 4), rounds = +(args.rounds ?? 7)
const src = (path: string) => JSON.stringify(resolve(path))

mkdirSync('.local', {recursive: true})
const work = mkdtempSync(join(resolve('.local'), 'labels-0250-bench-'))
const entry = join(work, 'bench.mjs')
writeFileSync(entry, `
import {lcg} from ${src('src/core/random.ts')}
import {layoutLabels, labelMarkers, pointLabelCandidates} from ${src('src/labels/index.ts')}
import {createPointCloud, fillCloudClasses, encodePointCatalog, decodePointCatalog} from ${src('src/overlays/cloud.ts')}
import {packCoordinates, unpackCoordinates} from ${src('src/render/frameScheduler.ts')}
import {createProjection} from ${src('src/core/projection.ts')}
import {renderElevationPalette, renderElevationPaletteSliced} from ${src('src/terrain/index.ts')}
const median = xs => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]
// Methods alternate within each round; the first round warms up.
async function alternate(rounds, methods) {
  const times = Object.fromEntries(Object.keys(methods).map(k => [k, []]))
  for (let round = 0; round <= rounds; round++) for (const [name, run] of Object.entries(methods)) {
    const t = performance.now()
    await run()
    if (round) times[name].push(performance.now() - t)
  }
  return Object.fromEntries(Object.entries(times).map(([k, xs]) => [k, +median(xs).toFixed(2)]))
}
window.bench = async ({rounds}) => {
  const rows = [], random = lcg(7), W = 1200, H = 800
  // markers
  const places = Array.from({length: 1500}, () => [random() * W, random() * H])
  const discs = places.flatMap(([x, y]) => [x, y, 3])
  const requests = places.map(([x, y], i) => ({kind: 'point', width: 56, height: 14, candidates: pointLabelCandidates(x, y, 56, 14)}))
  const naive = (x, y, cost, r) => {
    const l = x - r.width / 2, t = y - r.height / 2, rr = x + r.width / 2, b = y + r.height / 2
    let n = 0
    for (let k = 0; k < discs.length; k += 3) {
      const cx = discs[k], cy = discs[k + 1], dx = Math.max(l - cx, 0, cx - rr), dy = Math.max(t - cy, 0, cy - b)
      if (dx * dx + dy * dy < 9) n++
    }
    return cost + n
  }
  let placed = {}
  const m = await alternate(rounds, {
    'no markers': () => {placed.none = layoutLabels(requests, {width: W, height: H}).length},
    'cost hook over every marker': () => {placed.naive = layoutLabels(requests, {width: W, height: H, cost: naive}).length},
    'labelMarkers (cost 1)': () => {placed.markers = layoutLabels(requests, {width: W, height: H, markers: labelMarkers(discs, {cost: 1})}).length},
  })
  for (const [k, v] of Object.entries(m)) rows.push({case: 'markers', method: k, medianMs: v})
  rows.push({case: 'markers', method: 'labels placed', medianMs: NaN, note: JSON.stringify(placed)})
  // fill
  const canvas = document.querySelector('canvas'), ctx = canvas.getContext('2d')
  const stars = Array.from({length: 8555}, () => ({x: random() * W, y: random() * H, bv: random() * 2 - 0.3}))
  const colour = s => 'hsl(' + Math.round(220 - Math.min(1, Math.max(0, (s.bv + 0.3) / 2)) * 7) * 25 + ' 80% 70%)'
  const binned = s => Math.max(0, Math.min(7, Math.floor((s.bv + 0.3) / 2 * 8)))
  const palette = Array.from({length: 8}, (_, k) => 'hsl(' + (220 - k * 25) + ' 80% 70%)')
  const cloud = createPointCloud()
  const f = await alternate(rounds, {
    'paint: arc and fill per dot': () => {ctx.clearRect(0, 0, W, H); cloud.update(stars, {width: W, height: H, project: s => [s.x, s.y], paint: (s, x, y) => {ctx.beginPath(); ctx.arc(x, y, 1.5, 0, 6.283185307179586); ctx.fillStyle = palette[binned(s)]; ctx.fill()}}); ctx.getImageData(0, 0, 1, 1)},
    'fillCloudClasses, dots': () => {ctx.clearRect(0, 0, W, H); cloud.update(stars, {width: W, height: H, project: s => [s.x, s.y]}); fillCloudClasses(ctx, cloud, 1.5, {by: binned, style: k => palette[k]}); ctx.getImageData(0, 0, 1, 1)},
    'fillCloudClasses, path': () => {ctx.clearRect(0, 0, W, H); cloud.update(stars, {width: W, height: H, project: s => [s.x, s.y]}); fillCloudClasses(ctx, cloud, 1.5, {by: binned, style: k => palette[k], batch: 'path'}); ctx.getImageData(0, 0, 1, 1)},
    'fillCloudClasses, square': () => {ctx.clearRect(0, 0, W, H); cloud.update(stars, {width: W, height: H, project: s => [s.x, s.y]}); fillCloudClasses(ctx, cloud, 1.5, {by: binned, style: k => palette[k], batch: 'square'}); ctx.getImageData(0, 0, 1, 1)},
  })
  for (const [k, v] of Object.entries(f)) rows.push({case: 'fill 8555 dots', method: k, medianMs: v})
  // transfer
  const galaxy = {systems: Array.from({length: 3000}, (_, i) => ({id: 's' + i, ring: Array.from({length: 200}, () => [random() * 1000, random() * 1000])}))}
  const packed0 = packCoordinates(galaxy).packed
  const t = await alternate(rounds, {
    'structuredClone of nested pairs': () => {structuredClone(galaxy)},
    'packCoordinates + clone + unpack': () => {const {packed} = packCoordinates(galaxy); unpackCoordinates(structuredClone(packed))},
    'packCoordinates (worker side)': () => {packCoordinates(galaxy)},
    'packCoordinates, shared: false': () => {packCoordinates(galaxy, {shared: false})},
    'clone + unpack (page side)': () => {unpackCoordinates(structuredClone(packed0))},
  })
  for (const [k, v] of Object.entries(t)) rows.push({case: 'transfer 600k pairs', method: k, medianMs: v})
  // catalogue
  const catalogue = Array.from({length: 8555}, (_, i) => ({name: 'HIP ' + (10000 + i), x: random() * 2000 - 1000, y: random() * 2000 - 1000, z: random() * 200 - 100, mag: random() * 12, bv: random() * 2}))
  const json = JSON.stringify(catalogue), bytes = encodePointCatalog(catalogue, {dimensions: 3, coordinates: s => [s.x, s.y, s.z], attributes: {mag: s => s.mag, bv: s => s.bv}, name: s => s.name})
  const c = await alternate(rounds, {'JSON.parse': () => {JSON.parse(json)}, 'decodePointCatalog': () => {decodePointCatalog(bytes)}})
  for (const [k, v] of Object.entries(c)) rows.push({case: 'catalogue 8555 stars', method: k, medianMs: v})
  rows.push({case: 'catalogue 8555 stars', method: 'bytes', medianMs: NaN, note: 'JSON ' + json.length + ' B, binary ' + bytes.length + ' B'})
  // palette
  const grid = {width: 720, height: 360, values: Float32Array.from({length: 720 * 360}, (_, i) => Math.sin(i / 97) * 3000 + Math.cos(i / 5000) * 2000), bounds: [-180, -90, 180, 90]}
  const viewport = {width: 960, height: 480}
  const request = {projection: createProjection('equal-earth', {longitude: 20, latitude: 10, zoom: 0.3}, viewport), projectionId: 'equal-earth', viewport, width: 960, height: 480}
  let longest = 0
  const observer = new PerformanceObserver(list => {for (const e of list.getEntries()) longest = Math.max(longest, e.duration)})
  observer.observe({type: 'longtask'})
  const longestOf = async run => {longest = 0; await run(); await new Promise(r => setTimeout(r, 50)); return longest}
  const longs = {whole: [], sliced: []}
  const p = await alternate(rounds, {
    'renderElevationPalette': async () => {longs.whole.push(await longestOf(async () => renderElevationPalette(grid, request, 'relief')))},
    'renderElevationPaletteSliced': async () => {longs.sliced.push(await longestOf(() => renderElevationPaletteSliced(grid, request, 'relief')))},
  })
  observer.disconnect()
  rows.push({case: 'palette 960×480', method: 'renderElevationPalette', medianMs: p.renderElevationPalette, note: 'longest task ' + median(longs.whole).toFixed(0) + ' ms'})
  rows.push({case: 'palette 960×480', method: 'renderElevationPaletteSliced', medianMs: p.renderElevationPaletteSliced, note: 'longest task ' + median(longs.sliced).toFixed(0) + ' ms (0: none over 50 ms); total includes the 50 ms wait of both'})
  return rows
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
    const rows = await page.evaluate(options => window.bench(options), {rounds})
    console.log(`Chromium ${browser.version()}, CPU ÷${rate}, ${rounds} rounds each, alternating`)
    console.table(rows)
  } finally {await browser.close()}
} finally {rmSync(work, {recursive: true, force: true})}
