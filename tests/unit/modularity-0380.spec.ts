import {afterAll, beforeAll, expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {geoIdentity, type GeoProjection} from 'd3-geo'
import {mulberry32} from '../fixtures/random'
import {installPath2D, recordingContext, testContext} from '../fixtures/canvas'
import {batch} from '../../src/native/compute'
import regionsBinary from '../../src/native/regionsBinary'
import {arcSignificance} from '../../src/content/significance'
import {rankTopologyWith} from '../../src/content/detailRank'
import {rankRegionTopology} from '../../src/content/simplify'
import {buildRegionTopology} from '../../src/content/topology'
import {createRegionPainter} from '../../src/overlays/regions'
import {reach, readGraph} from '../../tools/audit/module-graph'
import type {RegionLayer} from '../../src/content/types'

// 0.38 (docs/releases.md 0.38.0): the region painter and the region raster server rank levels of detail given as
// tolerances with the TypeScript port of the regions kernel's significance, so they no longer load the kernel. The
// port must give the kernel's values bit for bit, hence the same ranks and the same first frame.
// 0.41: the library no longer runs the regions kernel (rankRegionTopology uses this significance), so the reference is the crate.
const regionRun = batch(regionsBinary)
const arcKernel = (arcs: readonly Float64Array[]) => regionRun(0, 2 + arcs.reduce((n, a) => n + a.length, 0) + arcs.length, data => {
  let at = 2
  for (const arc of arcs) {data[at++] = arc.length >> 1; data.set(arc, at); at += arc.length}
})

let restore = () => {}
beforeAll(() => {restore = installPath2D()})
afterAll(() => restore())

function arcs(seed: number): Float64Array[] {
  const random = mulberry32(seed), out: Float64Array[] = []
  for (let a = 0; a < 120; a++) {
    const n = [0, 1, 2, 3, 4, 7, 30, 200][a % 8], xy = new Float64Array(2 * n)
    const grid = a % 3 === 0, scale = a % 5 === 0 ? 1e7 : 10
    for (let k = 0; k < n; k++) {
      // Grid points give ties and collinear runs; repeats give zero-length chords.
      const x = grid ? Math.round(random() * 6) : random() * scale, y = grid ? Math.round(random() * 6) : random() * scale
      if (k && random() < 0.1) {xy[2 * k] = xy[2 * k - 2]; xy[2 * k + 1] = xy[2 * k - 1]} else {xy[2 * k] = a % 7 === 0 ? -x : x; xy[2 * k + 1] = y}
    }
    // Close every other arc (first point repeated), some with -0 against 0.
    if (n > 2 && a % 2) {xy[2 * n - 2] = xy[0]; xy[2 * n - 1] = xy[1]; if (xy[0] === 0) xy[2 * n - 2] = -0}
    out.push(xy)
  }
  return out
}

function mesh(n: number, seed: number): RegionLayer {
  const random = mulberry32(seed), pts: [number, number][][] = []
  for (let i = 0; i <= n; i++) {
    pts.push([])
    for (let j = 0; j <= n; j++) {
      const edge = i === 0 || j === 0 || i === n || j === n
      // Edges get extra points along them so the outer arcs have something to thin.
      pts[i].push([i * 10 + (edge ? 0 : (random() - 0.5) * 6), j * 10 + (edge ? 0 : (random() - 0.5) * 6)])
    }
  }
  const regions = []
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const ring: [number, number][] = [pts[i][j]]
    for (let t = 1; t < 6; t++) ring.push([pts[i][j][0] + (pts[i + 1][j][0] - pts[i][j][0]) * t / 6, pts[i][j][1] + (pts[i + 1][j][1] - pts[i][j][1]) * t / 6 + (random() - 0.5) * 0.4])
    ring.push(pts[i + 1][j], pts[i + 1][j + 1], pts[i][j + 1], pts[i][j])
    regions.push({id: `c${i}_${j}`, name: {en: `C${i}${j}`}, geometry: {type: 'Polygon' as const, coordinates: [ring]}})
  }
  return {id: 'mesh', title: {en: 'Mesh'}, frame: 'plane', claims: [], regions} as unknown as RegionLayer
}

test('arcSignificance gives the values of the regions kernel, bit for bit', () => {
  for (const seed of [1, 2, 3]) {
    const input = arcs(seed), ts = arcSignificance(input), wasm = arcKernel(input)
    expect(ts.length).toBe(wasm.length)
    for (let k = 0; k < ts.length; k++) if (!Object.is(ts[k], wasm[k])) throw Error(`seed ${seed}, value ${k}: ${ts[k]} != ${wasm[k]}`)
  }
  const topology = buildRegionTopology(mesh(9, 4))
  expect([...arcSignificance(topology.arcs)]).toEqual([...arcKernel(topology.arcs)])
})

test('ranks from the TypeScript significance equal rankRegionTopology', () => {
  for (const [n, seed] of [[6, 1], [12, 2]]) {
    const topology = buildRegionTopology(mesh(n, seed))
    for (const tolerances of [[0.5], [0.2, 1, 3], [0.05, 0.4, 2, 8, 30]]) {
      const a = rankTopologyWith(topology, tolerances, arcSignificance), b = rankRegionTopology(topology, tolerances)
      expect(a.tolerances).toEqual(b.tolerances)
      expect(a.stats).toEqual(b.stats)
      expect(a.ranks.map(r => [...r])).toEqual(b.ranks.map(r => [...r]))
    }
  }
  expect(() => rankTopologyWith(buildRegionTopology(mesh(2, 1)), [2, 1], arcSignificance)).toThrow(RangeError)
})

test('a painter given tolerances draws the first frame of one given the kernel ranks', () => {
  const topology = buildRegionTopology(mesh(10, 7)), tolerances = [0.3, 1.5, 6]
  const record = (painter: ReturnType<typeof createRegionPainter>, k: number) => {
    const ctx = recordingContext({width: 400, height: 300})
    const projection = geoIdentity().reflectY(true).scale(k).translate([20, 280]) as unknown as GeoProjection
    const result = painter.draw(testContext(ctx), projection, {strokeWidth: 1})
    return JSON.stringify([result, ctx.filled.map(p => p.calls), ctx.stroked.map(p => p.calls)])
  }
  const levels: number[] = []
  for (const k of [0.2, 0.6, 2.5]) {
    // Fresh painters each time, so each draw is the painter's first frame.
    const lazy = createRegionPainter(topology, {detail: tolerances}), ranked = createRegionPainter(topology, {detail: rankRegionTopology(topology, tolerances)})
    const a = record(lazy, k), b = record(ranked, k)
    expect(a).toBe(b)
    levels.push(JSON.parse(a)[0].level)
  }
  // Coarse, middle and source levels were drawn.
  expect(levels).toEqual([2, 1, 0])
})

test('the painter and the raster server no longer reach the regions kernel', async () => {
  const graph = readGraph(), seen = reach(graph, 'src/overlays/regions.ts').seen
  expect(seen.has('src/native/regionsBinary.ts')).toBe(false)
  expect(seen.has('src/content/detailRank.ts')).toBe(true)
  // The raster server imports the decoder from content/encode, whose module also holds the encoder and its kernel;
  // bundling keeps only what it uses.
  const binary = readFileSync(join(import.meta.dir, '../../src/native/regionsBinary.ts'), 'utf8'), marker = binary.slice(binary.indexOf("'") + 2000, binary.indexOf("'") + 2060)
  const root = join(import.meta.dir, '../..'), dir = mkdtempSync(join(tmpdir(), 'orbcraft-0380-'))
  for (const [file, name] of [['src/overlays/regions.ts', 'createRegionPainter'], ['src/raster/regions.ts', 'serveRegionRaster'], ['src/content/simplify.ts', 'rankRegionTopology']] as const) {
    const entry = join(dir, `${name}.ts`)
    await Bun.write(entry, `export {${name}} from '${join(root, file).replace(/\\/g, '/')}'\n`)
    const out = await Bun.build({entrypoints: [entry], minify: true, target: 'browser', external: ['d3-geo', 'd3-geo-projection'], define: {'process.env.NODE_ENV': '"production"'}})
    const code = await out.outputs[0].text()
    // Since 0.41 the ranking does not keep it either (it ranks with arcSignificance).
    expect(code.includes(marker)).toBe(false)
  }
  // The probe of the marker is sound: a bundle of the kernel module holds it.
  const entry = join(dir, 'binary.ts')
  await Bun.write(entry, `export {default} from '${join(root, 'src/native/regionsBinary.ts').replace(/\\/g, '/')}'\n`)
  const out = await Bun.build({entrypoints: [entry], minify: true, target: 'browser'})
  expect((await out.outputs[0].text()).includes(marker)).toBe(true)
  rmSync(dir, {recursive: true, force: true})
})
