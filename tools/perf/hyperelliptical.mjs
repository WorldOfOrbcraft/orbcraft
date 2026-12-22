// bun tools/perf/hyperelliptical.mjs artifacts/projection-9cac59c8
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {median} from '../../src/perf/stats.ts'

const baselineDir = process.argv[2]
if (!baselineDir) {
  console.error('Usage: bun tools/perf/hyperelliptical.mjs <baseline dist directory>')
  process.exit(1)
}

const operations = 32
const warmupRounds = 2
const measuredRounds = 7
const points = [[0, 0], [-123.25, 48.75], [179.5, -88.5]]
const gammas = [0.95, 1.35]
const presets = [[0.15, 2], [0.35, 3.25]]

function workloads(create) {
  const existing = create()
  return {
    changeGamma(i) {return existing.gamma(gammas[i % gammas.length])},
    createWithPreset(i) {
      const [alpha, k] = presets[i % presets.length]
      return create().alpha(alpha).k(k)
    },
  }
}

function sample(project) {
  const coordinates = []
  for (let i = 0; i < operations; i++) {
    const projection = project(i)
    for (const point of points) {
      const xy = projection(point)
      coordinates.push(...xy, ...projection.invert(xy))
    }
  }
  return coordinates
}

const variants = await Promise.all([baselineDir, 'dist'].map(async directory => {
  const path = resolve(directory, 'projections/by-id/hyperelliptical.js')
  const {definition} = await import(pathToFileURL(path).href)
  return workloads(definition.create)
}))

const results = {}
for (const name of Object.keys(variants[0])) {
  const expected = sample(variants[0][name])
  assert(expected.every(Number.isFinite), `${name}: baseline produced non-finite coordinates`)
  const times = [[], []]
  for (let round = 0; round < warmupRounds + measuredRounds; round++) {
    // Alternate which build runs first to reduce order effects.
    for (const index of round % 2 === 0 ? [0, 1] : [1, 0]) {
      const start = performance.now()
      const coordinates = sample(variants[index][name])
      const elapsed = performance.now() - start
      assert.deepStrictEqual(coordinates, expected, `${name}: coordinate mismatch in build ${index}`)
      if (round >= warmupRounds) times[index].push(elapsed)
    }
  }
  const [baselineMedianMs, currentMedianMs] = times.map(values => median(values))
  results[name] = {baselineMedianMs, currentMedianMs, speedup: baselineMedianMs / currentMedianMs}
}

console.log(JSON.stringify({operations, warmupRounds, measuredRounds, exactCoordinates: true, results}, null, 2))
