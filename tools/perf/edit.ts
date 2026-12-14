#!/usr/bin/env bun
// Benchmarks of lib-edit-0180 (docs/edit-0180.md):
//
//   bun tools/perf/edit.ts [--base <checkout>] [--no-browser] [--json out.json]
//
// A layer of 10,000 vertices: a 50 × 50 partition of squares (2,500 polygons, 4 vertices each, 2,601 distinct places),
// on a plane (12 px a unit) and on the sphere (1° squares under an orthographic map).
// 1. A drag step of a vertex (`pointerMove` while dragging: the snap and the new features) with this line's editor —
//    alone, and with `sharedTopology` (the four squares round a corner move together) — against the editor of
//    `--base` (a checkout of the previous `next`, whose snap tests every vertex and edge each step).
// 2. The hover of a draw tool (a snap per pointer move) the same way.
// 3. The topology edits once: `sharedVertices` at a press, `moveSharedVertex`, `splitRegion`, `joinRegions`, and a
//    `topologyCheck` of the whole partition (what `check` costs per step of the history).
// 4. Camera steps: `rotatingCameras` against the model it turns, and `zoomGesture` against `zoomTo`.
// 5. In Chromium: pointer event to drawn frame while dragging a vertex of the plane layer (every square drawn each
//    frame): the editor with `sharedTopology` as a gesture of `mountCameraView`; this line's editor alone under
//    `attachVectorEditor` with a frame asked for on each change; and the same with the `--base` editor (60 steps, 5 runs).
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {geoIdentity} from 'd3-geo'
import {createProjection} from '../../src/core/projection.ts'
import {VectorEditor, createSnapIndex, joinRegions, moveSharedVertex, sharedTopology, sharedVertices, splitRegion} from '../../src/editor/index.ts'
import {topologyCheck} from '../../src/editor/check.ts'
import {createCameraController, mapCameras, planeCameras, rotatingCameras} from '../../src/view/interact.ts'

const root = fileURLToPath(new URL('../../', import.meta.url))
const arg = (name: string) => {const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : undefined}
const results: Record<string, number | {frames: number; median: number; p95: number}> = {}
const time = (label: string, n: number, run: (n: number) => void) => {
  run(Math.min(n, 200))
  const t0 = performance.now()
  run(n)
  const us = (performance.now() - t0) * 1000 / n
  results[label] = us
  console.log(`${label.padEnd(70)} ${us.toFixed(2)} µs`)
  return us
}
const viewport = {width: 800, height: 600}
const base = arg('base') && await import(pathToFileURL(join(resolve(arg('base')!), 'src/editor/index.ts')).href)

const N = 50
function grid(step: number, x0: number, y0: number) {
  const out = []
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const x = x0 + i * step, y = y0 + j * step
    out.push({id: `${i}/${j}`, geometry: {type: 'Polygon' as const, coordinates: [[[x, y], [x, y + step], [x + step, y + step], [x + step, y], [x, y]]]}})
  }
  return out
}
declare global { interface Window {corner: [number, number]; latencies: number[]} }
const surfaces = [
  ['plane', grid(1, 0, 0), geoIdentity().reflectY(true).scale(12).translate([100, 600 - 0]), [25, 25]],
  ['sphere', grid(1, -25, -25), createProjection('orthographic', {longitude: 0, latitude: 0, zoom: 4.2}, viewport), [0, 0]],
] as const
for (const [surface, features, projection, corner] of surfaces) {
  const vertices = features.reduce((n: number, f) => n + f.geometry.coordinates[0].length - 1, 0)
  console.log(`\n${surface}: ${features.length} polygons, ${vertices} vertices`)
  const from = projection([...corner])!, path: [number, number][] = Array.from({length: 64}, (_, k) => [from[0] + 6 * Math.sin(k / 5) + k * 0.7, from[1] + 6 * Math.cos(k / 7)])
  // 1. Drag steps.
  const drag = (Editor: typeof VectorEditor, options: Partial<ConstructorParameters<typeof VectorEditor>[0]>,  label: string) => time(label, 400, (n: number) => {
    const editor = new Editor({features, surface, snap: {tolerancePx: 8}, ...options})
    const r = editor.pointerDown(from, projection)
    if (r && r.action !== 'drag-vertex') throw Error('no vertex grabbed')
    for (let k = 0; k < n; k++) editor.pointerMove(path[k % 64], projection)
    editor.pointerUp(path[(n - 1) % 64], projection)
  })
  if (base) drag(base.VectorEditor, {}, `${surface}: drag step, base editor (snap tests all)`)
  drag(VectorEditor, {}, `${surface}: drag step, this line (snap index)`)
  drag(VectorEditor, {topology: sharedTopology}, `${surface}: drag step, sharedTopology (4 regions follow)`)
  // 2. Hover of a draw tool.
  const hover = (Editor: typeof VectorEditor, label: string) => time(label, 400, (n: number) => {
    const editor = new Editor({features, surface, snap: {tolerancePx: 8}, tool: 'line'})
    for (let k = 0; k < n; k++) editor.pointerMove(path[k % 64], projection)
  })
  time(`${surface}: createSnapIndex (once per features and projection)`, 20, (n: number) => {for (let k = 0; k < n; k++) createSnapIndex(features, projection, surface)})
  if (base) hover(base.VectorEditor, `${surface}: hover snap, base editor`)
  hover(VectorEditor, `${surface}: hover snap, this line`)
  // 3. Topology edits.
  let found: import('../../src/editor/topology').FeatureVertex[]
  time(`${surface}: sharedVertices (a press)`, 200, (n: number) => {for (let k = 0; k < n; k++) found = sharedVertices(features, [...corner])})
  time(`${surface}: moveSharedVertex (command of a drag step, 4 regions)`, 2000, (n: number) => {for (let k = 0; k < n; k++) moveSharedVertex(features, found, [corner[0] + 0.1, corner[1]])})
  const id = '20/20', [cx, cy] = features.find(f => f.id === id)!.geometry.coordinates[0][0]
  time(`${surface}: splitRegion (cut across one square, ends shared)`, 200, (n: number) => {for (let k = 0; k < n; k++) splitRegion(features, id, [[cx, cy + 0.5], [cx + 0.5, cy + 0.4], [cx + 1, cy + 0.5]], 'new', {surface})})
  time(`${surface}: joinRegions (two squares)`, 2000, (n: number) => {for (let k = 0; k < n; k++) joinRegions(features, '20/20', '21/20', surface)})
  const check = topologyCheck()
  time(`${surface}: topologyCheck, whole partition (per step of history)`, 5, (n: number) => {for (let k = 0; k < n; k++) check(features, ['20/20'])})
}

// 4. Camera steps.
{
  const frames = {request: () => 0, cancel() {}, now: () => 0}
  console.log('')
  for (const [label, model, camera] of [
    ['plane, mapCameras', planeCameras({extent: [0, 0, 1000, 500] as [number, number, number, number]}), {longitude: 500, latitude: 250, zoom: 2}],
    ['plane, rotatingCameras bearing 30', rotatingCameras(planeCameras({extent: [0, 0, 1000, 500] as [number, number, number, number]})), {longitude: 500, latitude: 250, zoom: 2, bearing: 30}],
    ['orthographic, mapCameras', mapCameras('orthographic'), {longitude: 10, latitude: 20, zoom: 2}],
    ['orthographic, rotatingCameras bearing 30', rotatingCameras(mapCameras('orthographic')), {longitude: 10, latitude: 20, zoom: 2, bearing: 30}],
  ] as const) {
    const controller = createCameraController({model, camera, viewport: () => viewport, frames, inertia: {}})
    controller.beginGesture()
    time(`drag step, ${label}`, 5000, (n: number) => {for (let k = 0; k < n; k++) controller.drag(k % 2 ? 3 : -3, 1, k)})
    controller.endGesture(false)
    time(`project, ${label}`, 5000, (n: number) => {for (let k = 0; k < n; k++) model.project(camera, viewport)})
  }
  const controller = createCameraController({model: planeCameras({extent: [0, 0, 1000, 500] as [number, number, number, number]}), camera: {longitude: 500, latitude: 250, zoom: 2}, viewport: () => viewport, frames})
  time('pinch step: zoomTo', 5000, (n: number) => {for (let k = 0; k < n; k++) controller.zoomTo(2 + (k % 2) * 0.01, [100, 100], 'gesture')})
  time('pinch step: zoomGesture (records the speed)', 5000, (n: number) => {for (let k = 0; k < n; k++) controller.zoomGesture(2 + (k % 2) * 0.01, [100, 100], k)})
}

// 5. Input to frame in Chromium.
if (!process.argv.includes('--no-browser')) {
  const {launchBrowser, serveStatic} = await import('../../scripts/phone-perf.mjs')
  mkdirSync(join(root, 'node_modules', '.cache'), {recursive: true})
  const dir = mkdtempSync(join(root, 'node_modules', '.cache', 'orbcraft-edit-'))
  const src = (p: string) => JSON.stringify(join(root, 'src', p).replaceAll('\\', '/'))
  writeFileSync(join(dir, 'entry.js'), `
import {geoPath} from 'd3-geo'
import {VectorEditor, attachVectorEditor, editorGesture, sharedTopology} from ${src('editor/index.ts')}
import {mountCameraView, planeCameras, defaultGestures} from ${src('view/interact.ts')}
${base ? `import * as before from ${JSON.stringify(join(resolve(arg('base')!), 'src/editor/index.ts').replaceAll('\\', '/'))}` : 'const before = null'}
const kind = new URLSearchParams(location.search).get('kind'), host = document.getElementById('map'), canvas = document.querySelector('canvas')
const ctx = canvas.getContext('2d'), latencies = []
let pending = null
addEventListener('pointermove', () => {if (pending === null) pending = performance.now()}, {capture: true})
const features = []
for (let i = 0; i < 50; i++) for (let j = 0; j < 50; j++) features.push({id: i + '/' + j, geometry: {type: 'Polygon', coordinates: [[[i, j], [i, j + 1], [i + 1, j + 1], [i + 1, j], [i, j]]]}})
const editor = kind === 'base' ? new before.VectorEditor({features, surface: 'plane', snap: {tolerancePx: 8}}) : new VectorEditor({features, surface: 'plane', topology: kind === 'gesture' ? sharedTopology : undefined, snap: {tolerancePx: 8}})
function draw(projection) {
  ctx.clearRect(0, 0, 800, 600); ctx.beginPath()
  const path = geoPath(projection, ctx)
  for (const f of editor.state.features) path(f.geometry)
  ctx.stroke()
  if (pending !== null) {latencies.push(performance.now() - pending); pending = null}
}
const sheet = {extent: [0, 0, 50, 50], unitWidth: 50}, camera = {longitude: 25, latitude: 25, zoom: 1.2}
if (kind === 'gesture') {
  const view = mountCameraView(host, {model: planeCameras(sheet), camera, inertia: false, gestures: [editorGesture(editor), ...defaultGestures()], render: f => draw(f.projection)})
  editor.subscribe(() => view.invalidate())
} else {
  const projection = planeCameras(sheet).project(camera, {width: 800, height: 600})
  let frame = 0
  const render = () => {frame = 0; draw(projection)}
  ;(kind === 'base' ? before.attachVectorEditor : attachVectorEditor)(host, editor, () => projection)
  editor.subscribe(() => {frame ||= requestAnimationFrame(render)})
  render()
}
window.latencies = latencies
window.corner = planeCameras(sheet).project(camera, {width: 800, height: 600})([25, 25])`)
  const html = '<!doctype html><body style="margin:0"><div id="map" style="width:800px;height:600px;touch-action:none"><canvas width="800" height="600"></canvas></div><script type="module" src="entry.js"></script>'
  const build = await Bun.build({entrypoints: [join(dir, 'entry.js')], outdir: join(dir, 'out'), minify: true, target: 'browser'})
  if (!build.success) throw new AggregateError(build.logs)
  writeFileSync(join(dir, 'out', 'index.html'), html)
  const server = await serveStatic(join(dir, 'out')), browser = await launchBrowser()
  try {
    for (const kind of ['gesture', 'attach', ...(base ? ['base'] : [])]) {
      const all: number[] = []
      for (let run = 0; run < 5; run++) {
        const page = await browser.newPage({viewport: {width: 800, height: 600}})
        await page.goto(`${server.origin}/index.html?kind=${kind}`)
        await page.waitForTimeout(300)
        const [x, y] = await page.evaluate(() => window.corner)
        await page.mouse.move(x, y); await page.mouse.down()
        await page.evaluate(() => {window.latencies.length = 0})
        for (let i = 1; i <= 60; i++) {await page.mouse.move(x + i * 0.5, y + Math.sin(i / 6) * 6); await page.waitForTimeout(16)}
        await page.mouse.up(); await page.waitForTimeout(100)
        all.push(...await page.evaluate(() => window.latencies))
        await page.close()
      }
      all.sort((a, b) => a - b)
      const q = (p: number) => all[Math.min(all.length - 1, Math.floor(p * all.length))]
      results[`latency ${kind}`] = {frames: all.length, median: q(0.5), p95: q(0.95)}
      console.log(`input to frame, vertex drag, ${kind.padEnd(8)} frames ${all.length}, median ${q(0.5).toFixed(1)} ms, p95 ${q(0.95).toFixed(1)} ms`)
    }
  } finally {
    await browser.close(); await server.close()
    rmSync(dir, {recursive: true, force: true})
  }
}
if (arg('json')) writeFileSync(arg('json')!, JSON.stringify(results, null, 2))
