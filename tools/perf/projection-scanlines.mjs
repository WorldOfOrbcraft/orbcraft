// rtk bun tools/perf/projection-scanlines.mjs artifacts/projection-cf7cec35
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {median} from '../../src/perf/stats.ts'
import {lcg} from '../../src/core/random.ts'

const baselineDir = process.argv[2]
if (!baselineDir) {
  console.error('Usage: rtk bun tools/perf/projection-scanlines.mjs <baseline dist directory>')
  process.exit(1)
}

const rows = 128
const columns = 256
const pointCount = rows * columns
const warmupRounds = 3
const measuredRounds = 9
const scanlines = Array.from({length: pointCount}, (_, i) => [
  -179 + (i % columns) * 358 / (columns - 1),
  -89 + Math.floor(i / columns) * 178 / (rows - 1),
])

// Shuffle the same points deterministically so only traversal order changes.
const order = scanlines.map((_, i) => i)
const random = lcg(0x36ad2ec9)
for (let i = order.length - 1; i > 0; i--) {
  const j = Math.floor(random() * (i + 1))
  const index = order[i]
  order[i] = order[j]
  order[j] = index
}

const [baseline, current] = await Promise.all([baselineDir, 'dist'].map(async directory => {
  const path = resolve(directory, 'projections/by-id/hyperelliptical.js')
  const {definition} = await import(pathToFileURL(path).href)
  return definition.create()
}))
const projected = scanlines.map(point => baseline(point))
const unique = order.map(i => [scanlines[i][0], -89 + i * 178 / pointCount])
const uniqueProjected = unique.map(point => baseline(point))

function verify(name, inputs, reference, candidate) {
  for (let i = 0; i < inputs.length; i++) {
    const expected = reference(inputs[i])
    const actual = candidate(inputs[i])
    assert(expected.every(Number.isFinite), `${name}: non-finite baseline coordinates at point ${i}`)
    assert.deepStrictEqual(actual, expected, `${name}: coordinate mismatch at point ${i}`)
  }
}

function measure(transform, inputs) {
  let checksum = 0
  const start = performance.now()
  for (const input of inputs) {
    const [x, y] = transform(input)
    checksum += x + y
  }
  const elapsed = performance.now() - start
  assert(Number.isFinite(checksum), 'Timed pass produced non-finite coordinates')
  return elapsed
}

const results = {}
for (const [name, inputs, transforms] of [
  ['scanlinesForward', scanlines, [baseline, current]],
  ['scatteredForward', order.map(i => scanlines[i]), [baseline, current]],
  ['uniqueForward', unique, [baseline, current]],
  ['scanlinesInverse', projected, [point => baseline.invert(point), point => current.invert(point)]],
  ['scatteredInverse', order.map(i => projected[i]), [point => baseline.invert(point), point => current.invert(point)]],
  ['uniqueInverse', uniqueProjected, [point => baseline.invert(point), point => current.invert(point)]],
]) {
  verify(name, inputs, ...transforms)
  const times = [[], []]
  for (let round = 0; round < warmupRounds + measuredRounds; round++) {
    // Alternate build order to reduce order effects.
    for (const index of round % 2 === 0 ? [0, 1] : [1, 0]) {
      const elapsed = measure(transforms[index], inputs)
      if (round >= warmupRounds) times[index].push(elapsed)
    }
  }
  const [baselineMedianMs, currentMedianMs] = times.map(values => median(values))
  results[name] = {baselineMedianMs, currentMedianMs, speedup: baselineMedianMs / currentMedianMs}
}

console.log(JSON.stringify({pointCount, rows, columns, warmupRounds, measuredRounds, exactCoordinates: true, results}, null, 2))
