// 0.50: shadeElevationGrid (./terrain/shade) on the page against shadeElevationGridAsync, same pixels.
//   rtk proxy bun tests/perf/shade-async-0500.ts [--width 2048 --height 1024 --runs 5]
import {shadeElevationGrid} from '../../src/terrain/shade'
import {releaseShadeWorkers, shadeElevationGridReport} from '../../src/terrain/shadeAsync'

const arg = (name: string, fallback: number) => { const i = process.argv.indexOf(name); return i >= 0 ? Number(process.argv[i + 1]) : fallback }
const width = arg('--width', 2048), height = arg('--height', 1024), runs = arg('--runs', 5)
const values = new Float32Array(width * height)
for (let y = 0; y < height; y++) for (let x = 0; x < width; x++)
  values[y * width + x] = 3000 * Math.sin(x / 37) * Math.cos(y / 23) + 1500 * Math.sin((x + 2 * y) / 211) - 400
values[12345] = NaN
const grid = {width, height, values, bounds: [-180, -90, 180, 90] as [number, number, number, number]}
const options = {radiusM: 6371008.8, registration: 'cell' as const}
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1]
const sync: number[] = [], page: number[] = [], pageTask: number[] = [], workers: number[] = [], workerTask: number[] = []
let reference: Uint8ClampedArray | undefined
let identical = true
for (let r = 0; r < runs; r++) {
  let t = performance.now()
  reference = shadeElevationGrid(grid, options)
  sync.push(performance.now() - t)
  t = performance.now()
  const a = await shadeElevationGridReport(grid, options, {workers: false})
  page.push(performance.now() - t); pageTask.push(a.report.longestPageTaskMs)
  t = performance.now()
  const b = await shadeElevationGridReport(grid, options)
  workers.push(performance.now() - t); workerTask.push(b.report.longestPageTaskMs)
  if (b.report.mode !== 'workers') console.log('workers fell back to the page')
  for (const pixels of [a.pixels, b.pixels]) for (let i = 0; i < reference.length; i++) if (pixels[i] !== reference[i]) { identical = false; break }
}
releaseShadeWorkers()
const f = (x: number) => x.toFixed(1)
console.log(JSON.stringify({width, height, runs, identical,
  syncMs: f(median(sync)),
  pageAsync: {totalMs: f(median(page)), longestTaskMs: f(median(pageTask))},
  workers: {totalMs: f(median(workers)), longestPageTaskMs: f(median(workerTask)), firstRunMs: f(workers[0])}}))
