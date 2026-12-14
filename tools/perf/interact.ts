#!/usr/bin/env bun
// Benchmarks of lib-interact-0170 (docs/interact-0170.md):
//
//   bun tools/perf/interact.ts [--no-browser] [--json out.json]
//
// 1. A drag step of the camera controller against calling the model's pan directly (the controller's own cost), and
//    against the linear degrees-per-pixel pan westeros-atlas's MapPage.tsx writes by hand (cheaper, not exact).
// 2. pickLine over westeros-sized line sets against the site's own nearest-line search (MapPage.tsx: map every line to
//    its distance, filter, sort), on the same lines and pixels.
// 3. A region painter's draw with border classes against without, on a 40 × 40 grid partition (half of it water).
// 4. In Chromium: pointer event to drawn frame, for `mountCameraView`, `mountMapView` and a hand-written handler that
//    pans in the event and asks for a frame (westeros, lovecraft before 0.16), during a 60-step drag.
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {geoOrthographic} from 'd3-geo'
import {panCamera} from '../../src/index.ts'
import {createCameraController, mapCameras, planeCameras} from '../../src/view/interact.ts'
import {panPlaneCamera} from '../../src/view/index.ts'
import {pickLine} from '../../src/overlays/pick.ts'
import {borderClasses, borderKinds, createRegionPainter} from '../../src/overlays/index.ts'

const root = fileURLToPath(new URL('../../', import.meta.url))
const arg = (name: string) => {const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : undefined}
const results: Record<string, number | {frames: number; median: number; p95: number}> = {}
const time = (label: string, n: number, run: (n: number) => void) => {
  run(Math.min(n, 1000))
  const t0 = performance.now()
  run(n)
  const us = (performance.now() - t0) * 1000 / n
  results[label] = us
  console.log(`${label.padEnd(64)} ${us.toFixed(3)} µs`)
  return us
}
const viewport = {width: 800, height: 600}
const frames = {request: () => 0, cancel() {}, now: () => 0}

// 1. Drag steps.
{
  const sheet = {extent: [0, 0, 1000, 500] as [number, number, number, number]}
  const plane = planeCameras(sheet), controller = createCameraController({model: plane, camera: {longitude: 500, latitude: 250, zoom: 2}, viewport: () => viewport, frames, inertia: false})
  time('drag step, plane: controller.drag', 200000, (n: number) => {for (let i = 0; i < n; i++) controller.drag(i & 1 ? 3 : -3, 1, i)})
  let c = {longitude: 500, latitude: 250, zoom: 2}
  time('drag step, plane: panPlaneCamera directly', 200000, (n: number) => {for (let i = 0; i < n; i++) c = panPlaneCamera(c, sheet, viewport, i & 1 ? 3 : -3, 1)})
  const sphere = createCameraController({model: mapCameras('orthographic'), camera: {longitude: 10, latitude: 40, zoom: 3}, viewport: () => viewport, frames, inertia: false})
  time('drag step, orthographic: controller.drag', 20000, (n: number) => {for (let i = 0; i < n; i++) sphere.drag(i & 1 ? 6 : -6, 2, i)})
  let s = {longitude: 10, latitude: 40, zoom: 3}
  time('drag step, orthographic: panCamera directly', 20000, (n: number) => {for (let i = 0; i < n; i++) s = panCamera(s, 'orthographic', viewport, i & 1 ? 6 : -6, 2)})
  // westeros-atlas: degrees per pixel from the scale, linear (not exact away from the middle; no projection made).
  const DEG = 180 / Math.PI, projection = geoOrthographic().scale(256 * 8 / (2 * Math.PI))
  let w = {longitude: 10, latitude: 40, zoom: 3}
  time('drag step, orthographic: westeros by hand (linear)', 200000, (n: number) => {
    for (let i = 0; i < n; i++) {
      const per = DEG / projection.scale(), dx = i & 1 ? 6 : -6, dy = 2
      w = {...w, longitude: ((w.longitude - dx * per + 540) % 360) - 180, latitude: Math.max(-90, Math.min(90, w.latitude + dy * per))}
    }
  })
}

// 2. Line picking.
{
  let seed = 7
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (const [count, points] of [[300, 40], [3000, 40]]) {
    const lines = Array.from({length: count}, (_, id) => {
      let x = random() * 800, y = random() * 600
      const xy = []
      for (let k = 0; k < points; k++) {xy.push([x, y]); x += (random() - 0.5) * 30; y += (random() - 0.5) * 30}
      return {id, points: xy, lines: [Float64Array.from(xy.flat())]}
    })
    const pixels = Array.from({length: 1000}, () => [random() * 800, random() * 600])
    const distance = (p: number[], line: number[][]) => {
      let best = Infinity
      for (let i = 0; i < line.length - 1; i++) {
        const [ax, ay] = line[i], [bx, by] = line[i + 1], dx = bx - ax, dy = by - ay
        const t = Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / (dx * dx + dy * dy || 1)))
        best = Math.min(best, Math.hypot(p[0] - ax - t * dx, p[1] - ay - t * dy))
      }
      return best
    }
    let same = 0
    for (const p of pixels) {
      const site = lines.map(l => ({id: l.id, d: distance(p, l.points)})).filter(l => l.d < 6).sort((a, b) => a.d - b.d)[0]
      const ours = pickLine(lines, p as [number, number], 6)
      if ((site?.id ?? null) === (ours?.item.id ?? null)) same++
    }
    console.log(`  ${count} lines × ${points} points: the same line found at ${same} of ${pixels.length} pixels`)
    time(`pickLine, ${count} lines × ${points} points`, 2000, (n: number) => {for (let i = 0; i < n; i++) pickLine(lines, pixels[i % 1000] as [number, number], 6)})
    time(`westeros nearest line, ${count} lines × ${points} points`, count > 1000 ? 200 : 2000, (n: number) => {
      for (let i = 0; i < n; i++) {const p = pixels[i % 1000]; lines.map(l => ({id: l.id, d: distance(p, l.points)})).filter(l => l.d < 6).sort((a, b) => a.d - b.d)}
    })
  }
}

// 3. Border classes.
{
  class Quiet {moveTo() {} lineTo() {} closePath() {} addPath() {}}
  if (!globalThis.Path2D) Object.assign(globalThis, {Path2D: Quiet})
  const regions = []
  for (let i = 0; i < 40; i++) for (let j = 0; j < 40; j++) regions.push({id: `${i}/${j}`, name: {en: ''}, kind: (i + j) % 2 && i > 20 ? 'water' : i > 25 ? 'water' : 'land',
    geometry: {type: 'Polygon' as const, coordinates: [[[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1], [i, j]]]}})
  const painter = createRegionPainter({id: 'bench', title: {en: 'Bench'}, frame: 'bench', claims: [], regions})
  const ctx = new Proxy({canvas: {width: 800, height: 800}, getTransform: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0})}, {get: (t, k) => k in t ? Reflect.get(t, k) : () => {}, set: () => true})
  const plane = (await import('../../src/overlays/index.ts')).planeFrameProjection({extent: [0, 0, 40, 40] as [number, number, number, number]}, [800, 800], 0)
  const globe = geoOrthographic().rotate([-20, -20]).scale(2000).translate([400, 400])
  const seas = borderClasses(borderKinds, {'water|water': {stroke: '#345', strokeWidth: 0.4}})
  for (const [name, projection] of [['plane', plane], ['orthographic', globe]] as const) {
    time(`painter.draw ${name}, 1600 regions`, 2000, (n: number) => {for (let i = 0; i < n; i++) painter.draw(ctx as CanvasRenderingContext2D, projection, {})})
    time(`painter.draw ${name}, 1600 regions, borderClasses`, 2000, (n: number) => {for (let i = 0; i < n; i++) painter.draw(ctx as CanvasRenderingContext2D, projection, {borderClasses: seas})})
  }
  const fresh = createRegionPainter({id: 'bench', title: {en: 'Bench'}, frame: 'bench', claims: [], regions})
  time('borderClasses first draw (classifying 3,280 edges), plane', 1, (n: number) => {for (let i = 0; i < n; i++) fresh.draw(ctx as CanvasRenderingContext2D, plane, {borderClasses: borderClasses(borderKinds)})})
}

// 4. Input to frame in Chromium.
if (!process.argv.includes('--no-browser')) {
  const {launchBrowser, serveStatic} = await import('../../scripts/phone-perf.mjs')
  mkdirSync(join(root, 'node_modules', '.cache'), {recursive: true})
  const dir = mkdtempSync(join(root, 'node_modules', '.cache', 'orbcraft-interact-'))
  const src = (p: string) => JSON.stringify(join(root, 'src', p).replaceAll('\\', '/'))
  writeFileSync(join(dir, 'entry.js'), `
import {geoGraticule10, geoPath} from 'd3-geo'
import {createProjection} from ${src('index.ts')}
import {mountMapView} from ${src('view/index.ts')}
import {mountCameraView, mapCameras} from ${src('view/interact.ts')}
const kind = new URLSearchParams(location.search).get('kind'), host = document.getElementById('map'), canvas = document.querySelector('canvas')
const ctx = canvas.getContext('2d'), grid = geoGraticule10(), latencies = [], events = []
let pending = null
addEventListener('pointermove', e => {if (pending === null) pending = performance.now()}, {capture: true})
function draw(projection) {
  ctx.clearRect(0, 0, 800, 600); ctx.beginPath(); geoPath(projection, ctx)(grid); ctx.stroke()
  if (pending !== null) {latencies.push(performance.now() - pending); pending = null}
}
const camera = {longitude: 10, latitude: 40, zoom: 2}
if (kind === 'camera') mountCameraView(host, {model: mapCameras('orthographic'), camera, inertia: false, render: f => draw(f.projection)})
else if (kind === 'mapview') mountMapView(host, {getState: () => ({camera, projection: 'orthographic'}), onCameraChange: c => Object.assign(camera, c), render: f => draw(f.projection)})
else {
  // By hand, as westeros-atlas: pan in the event by degrees per pixel, draw in the next frame.
  let down = null, frame = 0
  const render = () => {frame = 0; draw(createProjection('orthographic', camera, {width: 800, height: 600}))}
  host.addEventListener('pointerdown', e => {down = [e.clientX, e.clientY]; host.setPointerCapture(e.pointerId)})
  host.addEventListener('pointermove', e => {
    if (!down) return
    const per = 180 / Math.PI / createProjection('orthographic', camera, {width: 800, height: 600}).scale()
    camera.longitude -= (e.clientX - down[0]) * per; camera.latitude += (e.clientY - down[1]) * per; down = [e.clientX, e.clientY]
    frame ||= requestAnimationFrame(render)
  })
  host.addEventListener('pointerup', () => {down = null})
  render()
}
window.latencies = latencies`)
  writeFileSync(join(dir, 'index.html'), '<!doctype html><body style="margin:0"><div id="map" style="width:800px;height:600px;touch-action:none"><canvas width="800" height="600"></canvas></div><script type="module" src="entry.js"></script>')
  const build = await Bun.build({entrypoints: [join(dir, 'entry.js')], outdir: join(dir, 'out'), minify: true, target: 'browser'})
  if (!build.success) throw new AggregateError(build.logs)
  writeFileSync(join(dir, 'out', 'index.html'), '<!doctype html><body style="margin:0"><div id="map" style="width:800px;height:600px;touch-action:none"><canvas width="800" height="600"></canvas></div><script type="module" src="entry.js"></script>')
  const server = await serveStatic(join(dir, 'out')), browser = await launchBrowser()
  try {
    for (const kind of ['camera', 'mapview', 'hand']) {
      const all: number[] = []
      for (let run = 0; run < 5; run++) {
        const page = await browser.newPage({viewport: {width: 800, height: 600}})
        await page.goto(`${server.origin}/index.html?kind=${kind}`)
        await page.waitForTimeout(300)
        await page.mouse.move(400, 300); await page.mouse.down()
        for (let i = 1; i <= 60; i++) {await page.mouse.move(400 + i * 3, 300 + Math.sin(i / 6) * 20); await page.waitForTimeout(16)}
        await page.mouse.up(); await page.waitForTimeout(100)
        all.push(...await page.evaluate(() => window.latencies))
        await page.close()
      }
      all.sort((a, b) => a - b)
      const q = (p: number) => all[Math.min(all.length - 1, Math.floor(p * all.length))]
      results[`latency ${kind}`] = {frames: all.length, median: q(0.5), p95: q(0.95)}
      console.log(`input to frame, ${kind.padEnd(8)} frames ${all.length}, median ${q(0.5).toFixed(1)} ms, p95 ${q(0.95).toFixed(1)} ms`)
    }
  } finally {
    await browser.close(); await server.close()
    rmSync(dir, {recursive: true, force: true})
  }
}
if (arg('json')) writeFileSync(arg('json')!, JSON.stringify(results, null, 2))
