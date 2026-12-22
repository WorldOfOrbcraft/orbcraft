// bun tools/perf/projection-migration.mjs <copy of dist from 4c40d730 under artifacts/>
import {readdirSync, readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {compressedSize} from '../../src/bundler/size.ts'
import {median} from '../../src/perf/stats.ts'
import assert from 'node:assert/strict'

const directory = root => resolve(root, 'projections/by-id')
const before = directory(process.argv[2]), after = directory('dist')
const files = readdirSync(before).filter(name => name.endsWith('.js') &&
  readFileSync(resolve(before, name), 'utf8').includes('from "d3-geo-projection"'))
assert.equal(files.length, 42)
const points = Array.from({length: 2048}, (_, i) => [(i * 137.508 % 359.9) - 179.95, (i * 29.61 % 179) - 89.5])
let checksum = 0
function timeMedian(fn) {
  const times = []
  for (let i = 0; i < 8; i++) {
    const start = performance.now()
    checksum += fn()
    if (i) times.push(performance.now() - start)
  }
  return median(times)
}
async function size(path) {
  const build = await Bun.build({entrypoints: [path], external: ['d3-geo'], minify: true, target: 'browser'})
  assert.equal(build.outputs.length, 1)
  return compressedSize(new Uint8Array(await build.outputs[0].arrayBuffer()), {encoding: 'gzip'})
}
function difference(a, b) {
  if (a == null || b == null) {
    assert.equal(a, b)
    return 0
  }
  return Math.max(...a.map((v, i) => Object.is(v, b[i]) ? 0 : Math.abs(v - b[i])))
}
const totals = [0, 1].map(() => ({forwardMs: 0, inverseMs: 0, standaloneGzipSum: 0, hyperCreate512Ms: 0}))
let maxPx = 0, maxDegrees = 0
for (const file of files) {
  const paths = [before, after].map(dir => resolve(dir, file))
  const factories = await Promise.all(paths.map(async path => (await import(pathToFileURL(path).href)).definition.create))
  const projections = factories.map(create => create())
  const [a, b] = projections
  const screen = points.map(p => a(p))
  for (const [i, xy] of screen.entries()) {
    maxPx = Math.max(maxPx, difference(xy, b(points[i])))
    if (xy) maxDegrees = Math.max(maxDegrees, difference(a.invert(xy), b.invert(xy)))
    assert(maxPx < 1e-7 && maxDegrees < 1e-7, [file, i, maxPx, maxDegrees].join(' '))
  }
  const run = (fn, data) => {
    let sum = 0
    for (const p of data) sum += fn(p)?.[0] || 0
    return sum
  }
  for (const [i, p] of projections.entries()) {
    totals[i].forwardMs += timeMedian(() => run(p, points))
    totals[i].inverseMs += timeMedian(() => run(p.invert, screen))
    totals[i].standaloneGzipSum += await size(paths[i])
    if (file === 'hyperelliptical.js') totals[i].hyperCreate512Ms = timeMedian(() => {
      let sum = 0
      for (let j = 0; j < 512; j++) sum += factories[i]()(points[j])[0]
      return sum
    })
  }
}
console.log({samples: files.length * points.length, maxPx, maxDegrees, before: totals[0], after: totals[1], checksum})
