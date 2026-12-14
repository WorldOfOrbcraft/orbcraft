#!/usr/bin/env bun
// Hot paths of the raster line (docs/raster-0230.md), against a built package:
//
//   bun tools/perf/raster-0230.ts [packageRoot] [--json]
//
// Only APIs that exist in 0.22 and 0.23 are timed, so the same script compares two builds;
// 0.23-only paths are timed when present. Each number is the median of the timed rounds.
// --only=<substring> keeps the matching results (all are still run).
import {resolve, join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {median} from '../../src/perf/stats'

const root = resolve(process.argv.slice(2).find(arg => !arg.startsWith('--')) ?? '.')
const load = (entry: string) => import(pathToFileURL(join(root, 'dist', entry)).href)
const terrain = await load('terrain.js'), simulation = await load('simulation.js')

// --rounds=N (default 7) timed rounds after --warmup=N (default 1) untimed ones.
const option = (name: string, fallback: number) => +(process.argv.find(arg => arg.startsWith(`--${name}=`))?.split('=')[1] ?? fallback)
const rounds = option('rounds', 7), warmup = option('warmup', 1), only = process.argv.find(arg => arg.startsWith('--only='))?.slice(7)
function timed(run: () => unknown, repetitions = 1) {
  for (let i = 0; i < warmup; i++) run()
  const times = Array.from({length: rounds}, () => {
    const start = performance.now()
    for (let i = 0; i < repetitions; i++) run()
    return (performance.now() - start) / repetitions
  })
  return +median(times)!.toFixed(3)
}
type Bounds = [number, number, number, number]
const field = (width: number, height: number, bounds: Bounds = [-180, -90, 180, 90]) => ({width, height, bounds, noData: -9999,
  values: Float32Array.from({length: width * height}, (_, i) => 3000 * Math.sin(i % width * .031) * Math.cos(Math.floor(i / width) * .047) + 800 * Math.sin(i * .0007))})

const planet = {id: 'p', name: 'P', coordinates: 'body-fixed-east-north-degrees', radiusM: 6371008.8}
const grid = field(2160, 1080), results: Record<string, number> = {}
// renderTerrain with a fixed camera reuses the cached inverse projection: these time the
// shading. A moving camera adds the d3 inverse of every pixel (outside this line).
for (const [projection, zoom] of [['equirectangular', 1], ['orthographic', 1.4]] as const) for (const hillshade of [true, false]) {
  const frame = {id: 1, width: 1280, height: 640, viewport: {width: 1280, height: 640}, camera: {longitude: 12, latitude: 8, zoom}, projection, planet, style: {seaLevelM: 0, exaggeration: 1, hillshade}}
  results[`renderTerrain ${projection} 1280×640 2160×1080 grid hillshade=${hillshade} ms`] = timed(() => terrain.renderTerrain(grid, frame, [], undefined, true))
}
// Points in rows (1250 × 800), as projected pixels arrive.
const points = new Float64Array(2 * 1_000_000)
for (let i = 0; i < 1_000_000; i++) {points[2 * i] = (i % 1250 + .5) / 1250 * 360 - 180; points[2 * i + 1] = 90 - (Math.floor(i / 1250) + .5) / 800 * 180}
let sink = 0
results['sampleElevation 1M row-ordered points 2160×1080 ms'] = timed(() => {for (let i = 0; i < 1_000_000; i++) sink += terrain.sampleElevation(grid, points[2 * i], points[2 * i + 1]) ?? 0})
if (terrain.shadeTerrainPoints) for (const backend of ['wasm', 'ts']) {
  results[`shadeTerrainPoints 1M row-ordered points hillshade ${backend} ms`] = timed(() => terrain.shadeTerrainPoints(grid, points, {radiusM: planet.radiusM}, backend))
}
const small = field(1024, 512)
results['diffuseTerrain 1024×512 ×20 iterations ms'] = timed(() => simulation.diffuseTerrain(small, 20, .2))
const plates = Array.from({length: 12}, (_, i) => ({id: 'p' + i, center: [i * 30 - 165, (i % 5) * 30 - 60], pole: [i * 47 % 360 - 180, (i * 23 % 120) - 60], degreesPerMyr: .3 + i * .05}))
results['reconstructPlateDrift 720×360 12 plates ms'] = timed(() => simulation.reconstructPlateDrift(field(720, 360), [], plates, 50))
const width = 2048, height = 1024, elevations = field(width, height).values
const ice = Float32Array.from({length: width * height}, (_, i) => i % 997 < 30 ? 1200 : 0)
const boundary = Uint8Array.from({length: width * height}, (_, i) => i < width || i % width === 0 ? 1 : 0)
results['detailPixels 2048×1024 ms'] = timed(() => terrain.detailPixels(elevations, ice, width, height, [-180, -90, 180, 90], boundary))
results['generateTerrain 1024×512 ms'] = timed(() => terrain.generateTerrain({seed: 3, width: 1024, height: 512, amplitudeM: 3000, oceanBiasM: 400, frequency: 2}))
if (sink === 1) console.log()
for (const name of Object.keys(results)) if (only && !name.includes(only)) delete results[name]
if (process.argv.includes('--json')) console.log(JSON.stringify(results))
else for (const [name, value] of Object.entries(results)) console.log(value.toFixed(3).padStart(10), name)
