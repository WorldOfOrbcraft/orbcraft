#!/usr/bin/env bun
// Main-thread blocking time of a map page drawn on the page's thread and drawn in a Worker (`./raster`, #90), under
// Lighthouse's mobile throttling (orbcraft-phone-perf, `./perf`). The data are a site's own files, read and copied
// into a temporary folder (the site is not changed): by default lovecraft-atlas's world.bin and context.bin
// (orbcraft.records/v1) and newengland.bin (orbcraft.regions/v1 with levels of detail), gzipped as the site ships them.
//
//   bun tools/perf/raster-tbt.ts [--data D:/repo/lovecraft-atlas/src/generated] [--runs 5] [--json out.json]
//
// Both pages do what the site's map does on its first screen and in a drag: a heading paints first; after it
// (`afterFirstPaint`) the three files are fetched and decoded, the region painters of the topology are made, and the
// map is drawn (land, neighbouring states, lakes and rivers, states and counties of New England, orthographic at
// lovecraft's home camera, zoom 5.4, and zoomed in to 6.6) and marked `map-drawn`; then eight frames follow at 120 ms
// as a drag would ask for them, and `done` is marked. "main" does all of it on the page's thread; "worker" sends the
// URLs and the cameras to a Worker that runs `serveMapRaster` and only puts the frames it gets on the canvas.
import {copyFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {measurePages, serveStatic} from '../../scripts/phone-perf.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const arg = (name: string, fallback?: string) => {const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : fallback}
const data = resolve(arg('data', 'D:/repo/lovecraft-atlas/src/generated')!), runs = Number(arg('runs', '5')), out = arg('json')
const src = (p: string) => JSON.stringify(join(root, 'src', p).replaceAll('\\', '/'))

// Inside node_modules/.cache, where the pages' own import of d3-geo resolves as the library's does.
mkdirSync(join(root, 'node_modules', '.cache'), {recursive: true})
const dir = mkdtempSync(join(root, 'node_modules', '.cache', 'orbcraft-raster-')), build = join(dir, 'build')
for (const file of ['world.bin', 'context.bin', 'newengland.bin']) copyFileSync(join(data, file), join(dir, file))

// What both pages draw, and how the data are decoded: the same code on either thread.
writeFileSync(join(dir, 'map.js'), `
import {geoPath} from 'd3-geo'
import {decodeRecords, decodeRegionTopology} from ${src('content/index.ts')}
import {createRegionPainter} from ${src('overlays/index.ts')}
import {readMaybeGzip} from ${src('data/stream.ts')}
export async function decode(name, bytes) {
  const raw = new Uint8Array(await readMaybeGzip(new Response(bytes).body, {maximumEncodedBytes: 8 << 20, maximumBytes: 32 << 20}))
  if (name !== 'newengland') return decodeRecords(raw)
  const {topology, detail} = decodeRegionTopology(raw)
  return {states: createRegionPainter(topology, {layer: 2, detail}), counties: createRegionPainter(topology, {layer: 1, detail})}
}
export function draw(ctx, projection, data, zoom, width, height) {
  const path = geoPath(projection, ctx)
  ctx.fillStyle = '#16232e'; ctx.fillRect(0, 0, width, height)
  ctx.beginPath(); path({type: 'Sphere'}); ctx.fillStyle = '#1d3344'; ctx.fill()
  const world = data.get('world'), context = data.get('context'), ne = data.get('newengland')
  if (world) {ctx.beginPath(); for (const r of world) path(r.geometry); ctx.fillStyle = '#3c4a3a'; ctx.fill()}
  if (context) {
    ctx.beginPath(); for (const r of context) if (r.kind === 'neighbour') path(r.geometry)
    ctx.fillStyle = '#46553f'; ctx.fill(); ctx.strokeStyle = '#2a3428'; ctx.lineWidth = 0.6; ctx.stroke()
  }
  if (ne) {
    ne.states.draw(ctx, projection, {fill: () => '#5a6b4c', stroke: '#c9b98a', strokeWidth: 1})
    if (zoom >= 6.2) ne.counties.draw(ctx, projection, {fill: () => null, stroke: '#8a8466', strokeWidth: 0.8})
  }
  if (context) {
    ctx.beginPath(); for (const r of context) if (r.kind === 'lake') path(r.geometry)
    ctx.fillStyle = '#2b4c66'; ctx.fill()
    ctx.beginPath(); for (const r of context) if (r.kind === 'river' && (zoom >= 5 || (r.rank ?? 9) <= 6)) path(r.geometry)
    ctx.strokeStyle = '#3d6d8f'; ctx.lineWidth = 0.9; ctx.stroke()
  }
}
`)
const page = (script: string) => `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width"><title>raster</title>
<style>body{margin:0;font:16px system-ui;background:#111;color:#eee}canvas{display:block;width:100vw;height:600px}</style>
<h1>An atlas of a writer's places</h1><p>The map below is drawn after the first paint.</p><canvas id=map></canvas><script type=module src="${script}"></script>`
const cameras = `const width = innerWidth, height = 600, ratio = devicePixelRatio
const home = {longitude: -71.5, latitude: 42.6, zoom: 5.4}
const drag = Array.from({length: 8}, (_, i) => ({longitude: -71.5 + 0.08 * (i + 1), latitude: 42.6 - 0.04 * (i + 1), zoom: i < 4 ? 5.4 : 6.6}))
const canvas = document.getElementById('map')
canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio)
const ctx = canvas.getContext('2d'); ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
const files = ['world', 'context', 'newengland']
const pause = ms => new Promise(r => setTimeout(r, ms))`
writeFileSync(join(dir, 'main-entry.js'), `
import {createProjection} from ${src('index.ts')}
import {afterFirstPaint} from ${src('render/afterPaint.ts')}
import {decode, draw} from './map.js'
${cameras}
afterFirstPaint().then(async () => {
  const data = new Map()
  await Promise.all(files.map(async name => {
    const bytes = await (await fetch(name + '.bin')).arrayBuffer()
    data.set(name, await decode(name, bytes))
  }))
  const frame = camera => draw(ctx, createProjection('orthographic', camera, {width, height}), data, camera.zoom, width, height)
  frame(home); performance.mark('map-drawn')
  for (const camera of drag) {await pause(120); frame(camera)}
  performance.mark('done')
})`)
writeFileSync(join(dir, 'worker-entry.js'), `
import {createMapRaster} from ${src('raster/index.ts')}
import {afterFirstPaint} from ${src('render/afterPaint.ts')}
${cameras}
const raster = createMapRaster(new Worker('./raster.worker.js', {type: 'module'}))
afterFirstPaint().then(async () => {
  if (!await raster.supported) throw new Error('no OffscreenCanvas')
  await Promise.all(files.map(name => raster.load(name, new URL(name + '.bin', location.href))))
  const frame = async camera => {
    const drawn = await raster.render({projection: {kind: 'map', id: 'orthographic', camera}, viewport: {width, height}, pixelRatio: ratio, params: camera.zoom})
    if (drawn) {ctx.clearRect(0, 0, width, height); raster.paint(ctx); (window.__raster ??= []).push([Math.round(drawn.ms), Math.round(drawn.decodeMs)])}
  }
  await frame(home); performance.mark('map-drawn')
  for (const camera of drag) {await pause(120); await frame(camera)}
  performance.mark('done')
})`)
writeFileSync(join(dir, 'raster.worker-entry.js'), `
import {serveMapRaster} from ${src('raster/worker.ts')}
import {decode, draw} from './map.js'
serveMapRaster({decode, draw: (ctx, frame) => draw(ctx, frame.projection, frame.data, frame.params, frame.viewport.width, frame.viewport.height)})`)

try {
  const result = await Bun.build({entrypoints: ['main-entry.js', 'worker-entry.js', 'raster.worker-entry.js'].map(f => join(dir, f)), outdir: build, minify: true, target: 'browser',
    format: 'esm', splitting: false, naming: '[name].js', define: {'process.env.NODE_ENV': '"production"'}, throw: false})
  if (!result.success) throw new Error(result.logs.map(l => l.message).join('\n'))
  for (const file of ['world.bin', 'context.bin', 'newengland.bin']) copyFileSync(join(dir, file), join(build, file))
  renameSync(join(build, 'raster.worker-entry.js'), join(build, 'raster.worker.js'))
  writeFileSync(join(build, 'main.html'), page('main-entry.js'))
  writeFileSync(join(build, 'worker.html'), page('worker-entry.js'))
  const server = await serveStatic(build)
  try {
    const rows = await measurePages({origin: server.origin, pages: ['/main.html', '/worker.html'], runs, mark: 'map-drawn', preset: 'mobile', settleMs: 3000, timeoutMs: 90000})
    for (const {samples, ...row} of rows) console.log(JSON.stringify({...row, tbtRuns: samples.map(s => Math.round(s.tbt))}))
    if (out) writeFileSync(out, JSON.stringify(rows, null, 2) + '\n')
  } finally {await server.close()}
} finally {if (!process.argv.includes('--keep')) rmSync(dir, {recursive: true, force: true}); else console.log('kept', build)}
