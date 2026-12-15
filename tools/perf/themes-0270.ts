// 0.27.0 lib-themes: what the thin-ring winding costs against the planar-only reading of 0.26, the moving average of a
// curved name's run, and what a theme costs to make and read. Methods alternate over rounds; medians are printed.
// Run: `bun tools/perf/themes-0270.ts` (no limits: the numbers are only printed).
import {mkdtempSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {geoOrthographic} from 'd3-geo'
import {windPolygonForD3} from '../../src/geodesy/sphereWinding.ts'
import {smoothRun} from '../../src/labels/curved.ts'
import {graticule} from '../../src/guides/index.ts'
import {graticuleLabelRequests} from '../../src/labels/index.ts'
import {themeFor, themeFromCss, themeCssVariables, mergeTheme} from '../../src/overlays/theme.ts'
import {mulberry32} from '../../tests/fixtures/random.ts'

const median = (xs: number[]) => xs.slice().sort((a, b) => a - b)[Math.floor(xs.length / 2)]
const time = (fn: () => void) => {const t = performance.now(); fn(); return performance.now() - t}
const rounds = 11
const next = mulberry32(270)

// 0.26's module, as it was at the tag the line started from, for the comparison.
type Ring = number[][]
const before = Bun.spawnSync(['git', 'show', '08dca3b:src/geodesy/sphereWinding.ts'], {cwd: new URL('../../', import.meta.url).pathname.replace(/^\/(\w:)/, '$1')}).stdout.toString()
const oldFile = join(mkdtempSync(join(tmpdir(), 'orbcraft-winding-')), 'sphereWindingOld.ts')
writeFileSync(oldFile, before)
const {windPolygonForD3: windPlanar} = await import(oldFile) as {windPolygonForD3: (polygon: Ring[]) => Ring[]}

// The map of one age of evo: 2,500 polygons, most of them large (continents, islands of 30 to 300 points), a few hundred thin ones.
const polygons: Ring[][] = Array.from({length: 2547}, (_, i) => {
  const thin = i % 8 === 0, lon = (next() - 0.5) * 340, lat = (next() - 0.5) * 160, size = thin ? 0.4 + next() * 3 : 1 + next() * 25, n = thin ? 4 : 30 + Math.floor(next() * 270)
  const ring: Ring = Array.from({length: n}, (_, k) => {const a = 2 * Math.PI * k / n, r = size * (0.8 + 0.4 * next()); return [lon + (thin ? 3 : 1) * r * Math.cos(a), lat + (thin ? 0.15 : 1) * r * Math.sin(a)]})
  ring.push(ring[0])
  return [ring]
})
const wound: number[] = [], planar: number[] = []
let sink = 0
for (let round = 0; round < rounds; round++) {
  planar.push(time(() => {for (const polygon of polygons) sink += windPlanar(polygon).length}))
  wound.push(time(() => {for (const polygon of polygons) sink += windPolygonForD3(polygon).length}))
}
console.log(`winding of ${polygons.length} polygons (${polygons.reduce((n, p) => n + p[0].length, 0)} points), ${rounds} rounds, ms (median): 0.26's windPolygonForD3 ${median(planar).toFixed(2)}; now ${median(wound).toFixed(2)}`)

// A run of 5,000 canvas points, smoothed over 12 pixels.
const run = Float64Array.from({length: 10000}, (_, i) => i % 2 ? 300 + 20 * Math.sin(i / 400) + (next() - 0.5) * 6 : i / 2)
const smooth: number[] = []
for (let round = 0; round < rounds; round++) smooth.push(time(() => {sink += smoothRun(run, 12).length}))
console.log(`smoothRun of 5000 points over 12 px: ${median(smooth).toFixed(2)} ms (median of ${rounds})`)

// The disc option on a globe's graticule labels (200 calls).
const lines = graticule({step: [15, 15]}), globe = geoOrthographic().rotate([-20, -30]).translate([300, 300]).scale(280).clipAngle(90)
const measure = (t: string) => [t.length * 6, 12] as const
const plain: number[] = [], disc: number[] = []
for (let round = 0; round < rounds; round++) {
  plain.push(time(() => {for (let k = 0; k < 200; k++) sink += graticuleLabelRequests(lines, globe, {measure, extent: [[0, 0], [600, 600]]}).length}))
  disc.push(time(() => {for (let k = 0; k < 200; k++) sink += graticuleLabelRequests(lines, globe, {measure, extent: [[0, 0], [600, 600]], disc: 0.88}).length}))
}
console.log(`graticule labels of a globe, 200 calls (ms): default ${median(plain).toFixed(1)}; disc 0.88 ${median(disc).toFixed(1)}`)

// Making and reading themes.
const make: number[] = [], read: number[] = [], merge: number[] = []
const vars = themeCssVariables(themeFor('parchment', 'dark')), reader = {getPropertyValue: (name: string) => vars[name] ?? ''}
for (let round = 0; round < rounds; round++) {
  make.push(time(() => {for (let k = 0; k < 2000; k++) sink += themeFor('print', k % 2 ? 'dark' : 'light').region.tints.length}))
  read.push(time(() => {for (let k = 0; k < 2000; k++) sink += themeFromCss(reader).region.tints.length}))
  merge.push(time(() => {const base = themeFor('print', 'light'); for (let k = 0; k < 2000; k++) sink += mergeTheme(base, {region: {land: '#123456'}}).region.tints.length}))
}
console.log(`2000 calls (ms): themeFor ${median(make).toFixed(1)}; themeFromCss ${median(read).toFixed(1)}; mergeTheme ${median(merge).toFixed(1)}`)
if (sink < 0) console.log(sink)
