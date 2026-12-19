// rtk proxy bun tools/perf/native-ports-0420.ts [--rounds N] [--only name,name]
// 0.42: the TypeScript kernel ports against the WebAssembly kernels they replaced. "0.40" runs the 0.40.0 sources (the
// crates through WebAssembly), "0.41" the 0.41.0 sources (the first ports) and "now" this checkout. Prepare the old
// trees once with
//   git archive 8f76008 src | tar -x -C .local/src-0400
//   git archive 50b7928 src | tar -x -C .local/src-0410
// Every timed result is compared with the 0.40 one (Object.is per value, or the JSON of a region layer). Warm medians
// in ms over the rounds; each round alternates the versions so that they share the machine's state.
import {mulberry32} from '../../src/core/random'
import {median} from '../../src/perf/stats'
import type {RegionLayer} from '../../src/content/types'
import {geometryKernel} from '../../src/native/geometry'
import {batch} from '../../src/native/compute'
import geometryBinary from '../../src/native/geometryBinary'
import {checkRegionTopology, snapRegionLayer} from '../../src/content/regions'
import {fillDepressions} from '../../src/simulation/hydrology'
import {valueNoiseHeight, valueNoiseTerrain} from '../../src/terrain/valueNoise'
import {illustrativeClimate} from '../../src/simulation/climate'

const now = {checkRegionTopology, snapRegionLayer, fillDepressions, valueNoiseHeight, valueNoiseTerrain, illustrativeClimate}

const args = process.argv.slice(2)
const rounds = Number(args.includes('--rounds') ? args[args.indexOf('--rounds') + 1] : 0) || 7
const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : undefined
const old = async (version: string, path: string) => import(`../../.local/src-${version}/src/${path}`)

/** The jittered quad mesh of tools/perf/regions-0380.ts: n×n regions, 24 points per cell edge, shared edges. */
function mesh(n: number, seed: number): RegionLayer {
  const random = mulberry32(seed), pts: [number, number][][] = []
  for (let i = 0; i <= n; i++) {
    pts.push([])
    for (let j = 0; j <= n; j++) {
      const edge = i === 0 || j === 0 || i === n || j === n
      pts[i].push([i * 10 + (edge ? 0 : (random() - 0.5) * 6), j * 10 + (edge ? 0 : (random() - 0.5) * 6)])
    }
  }
  const edge = (a: [number, number], b: [number, number]) => {
    const out: [number, number][] = [], r = mulberry32(Math.round(a[0] * 7 + a[1] * 13 + b[0] * 17 + b[1] * 19))
    for (let t = 1; t < 24; t++) out.push([a[0] + (b[0] - a[0]) * t / 24 + (r() - 0.5) * 0.3, a[1] + (b[1] - a[1]) * t / 24 + (r() - 0.5) * 0.3])
    return out
  }
  const side = (a: [number, number], b: [number, number]) => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]) ? edge(a, b) : edge(b, a).reverse()
  const regions = []
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const c = [pts[i][j], pts[i + 1][j], pts[i + 1][j + 1], pts[i][j + 1]], ring: [number, number][] = []
    for (let k = 0; k < 4; k++) ring.push(c[k], ...side(c[k], c[(k + 1) % 4]))
    ring.push(c[0])
    regions.push({id: `c${i}_${j}`, name: {en: `C${i}.${j}`}, geometry: {type: 'Polygon' as const, coordinates: [ring]}})
  }
  return {id: 'mesh', title: {en: 'Mesh'}, frame: 'plane', claims: [], regions} as unknown as RegionLayer
}

const same = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false
  return true
}
type Case = {name: string; size: string; runs: Record<string, () => unknown>; equal: (a: any, b: any) => boolean}
const cases: Case[] = []

// Snapping alone: the vertices of a 33×33 mesh (≈100k points, each shared vertex two or more times) and 100k random
// points at a tolerance that merges about a third of them.
{
  const points: number[] = []
  for (const r of mesh(33, 7).regions) for (const ring of (r.geometry as {coordinates: number[][][]}).coordinates) for (const p of ring.slice(0, -1)) points.push(p[0], p[1])
  const meshInput = Float64Array.from([0.05, ...points.slice(0, 200000)])
  const random = mulberry32(11), randomInput = new Float64Array(200001)
  randomInput[0] = 0.4
  for (let i = 1; i < randomInput.length; i++) randomInput[i] = random() * 300
  const wasm = batch(geometryBinary), port0410 = (await old('0410', 'native/geometry.ts')).geometryKernel as typeof geometryKernel
  for (const [label, input] of [['mesh vertices', meshInput], ['random points', randomInput]] as const) {
    const fill = (d: Float64Array) => d.set(input)
    cases.push({name: 'snap', size: `${(input.length - 1) / 2} ${label}`, equal: same, runs: {
      '0.40': () => wasm(0, input.length, fill), '0.41': () => port0410(0, input.length, fill), now: () => geometryKernel(0, input.length, fill)}})
  }
}

// Region topology at 150×150 regions (22,500 regions, 2.2 million ring points).
{
  const layer = mesh(150, 150)
  const [r0400, r0410] = [await old('0400', 'content/regions.ts'), await old('0410', 'content/regions.ts')]
  const json = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
  cases.push({name: 'snapRegionLayer', size: '22,500 regions', equal: json, runs: {
    '0.40': () => r0400.snapRegionLayer(layer, 0.05), '0.41': () => r0410.snapRegionLayer(layer, 0.05), now: () => now.snapRegionLayer(layer, 0.05)}})
  cases.push({name: 'checkRegionTopology', size: '22,500 regions', equal: json, runs: {
    '0.40': () => r0400.checkRegionTopology(layer), '0.41': () => r0410.checkRegionTopology(layer), now: () => now.checkRegionTopology(layer)}})
}

// Depression filling on a 1441×721 global grid of the production surface's value noise (sea below 0 m).
{
  const width = 1441, height = 721, values = new Float32Array(width * height)
  for (let y = 0; y < height; y++) {
    const lat = (90 - y / 4) * Math.PI / 180
    for (let x = 0; x < width; x++) {
      const lon = (x / 4 - 180) * Math.PI / 180
      values[y * width + x] = now.valueNoiseHeight(Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon), 42)
    }
  }
  const grid = {width, height, values, bounds: [-180, -90, 180, 90] as [number, number, number, number]}
  const options = {radiusM: 6371008.8}
  const [h0400, h0410] = [await old('0400', 'simulation/hydrology.ts'), await old('0410', 'simulation/hydrology.ts')]
  const filled = (a: any, b: any) => same(a.routing, b.routing) && same(a.waterLevel.values, b.waterLevel.values) && same(a.lakeDepthM, b.lakeDepthM) && same(a.outlet, b.outlet)
  cases.push({name: 'fillDepressions', size: '1441×721', equal: filled, runs: {
    '0.40': () => h0400.fillDepressions(grid, options), '0.41': () => h0410.fillDepressions(grid, options), now: () => now.fillDepressions(grid, options)}})
}

// Value noise: the global grid at the largest size.
{
  const [v0400, v0410] = [await old('0400', 'terrain/valueNoise.ts'), await old('0410', 'terrain/valueNoise.ts')]
  cases.push({name: 'valueNoiseTerrain', size: '768 segments', equal: (a, b) => same(a.values, b.values), runs: {
    '0.40': () => v0400.valueNoiseTerrain({seed: 7, segments: 768}), '0.41': () => v0410.valueNoiseTerrain({seed: 7, segments: 768}),
    now: () => now.valueNoiseTerrain({seed: 7, segments: 768})}})
}

// The illustrative climate (0.42: TypeScript, climate.rs before) on a 721×361 global grid of the same value noise, 12
// periods.
{
  const width = 721, height = 361, values = new Float32Array(width * height)
  for (let y = 0; y < height; y++) {
    const lat = (90 - y / 2) * Math.PI / 180
    for (let x = 0; x < width; x++) {
      const lon = (x / 2 - 180) * Math.PI / 180
      values[y * width + x] = now.valueNoiseHeight(Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon), 42)
    }
  }
  const grid = {width, height, values, bounds: [-180, -90, 180, 90] as [number, number, number, number]}
  const options = {radiusM: 6371008.8, orbit: {solarConstantWm2: 1361, obliquityDeg: 23.44, eccentricity: .0167, perihelionLongitudeDeg: 283}}
  const [c0400, c0410] = [await old('0400', 'simulation/climate.ts'), await old('0410', 'simulation/climate.ts')]
  const climate = (a: any, b: any) => same(a.temperatureC, b.temperatureC) && same(a.precipitationMm, b.precipitationMm) && same(a.meanTemperatureC, b.meanTemperatureC) &&
    same(a.annualPrecipitationMm, b.annualPrecipitationMm) && same(a.coastDistanceKm, b.coastDistanceKm) && same(a.land, b.land)
  cases.push({name: 'illustrativeClimate', size: '721×361, 12 periods', equal: climate, runs: {
    '0.40': () => c0400.illustrativeClimate(grid, options), '0.41': () => c0410.illustrativeClimate(grid, options), now: () => now.illustrativeClimate(grid, options)}})
}

for (const c of cases) {
  if (only && !only.includes(c.name)) continue
  const names = Object.keys(c.runs), reference = c.runs['0.40']()
  for (const name of names) if (!c.equal(c.runs[name](), reference)) throw Error(`${c.name} ${c.size}: ${name} differs from 0.40`)
  const times: Record<string, number[]> = Object.fromEntries(names.map(n => [n, []]))
  for (let round = 0; round < rounds; round++) for (const name of round % 2 ? [...names].reverse() : names) {
    const t = performance.now()
    c.runs[name]()
    times[name].push(performance.now() - t)
  }
  console.log(JSON.stringify({case: c.name, size: c.size, ...Object.fromEntries(names.map(n => [n, +median(times[n])!.toFixed(2)])), identical: true}))
}
