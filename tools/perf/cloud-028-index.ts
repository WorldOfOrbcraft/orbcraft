import assert from 'node:assert/strict'
import {lcg} from '../../src/core/random'
import {createPointCloud} from '../../src/overlays/cloud'
import {createCloudIndex} from '../../src/overlays/cloudIndex'

const random = lcg(28), count = 50000, width = 1200, height = 800
const points: [number, number][] = Array.from({length: count}, () => [random() * width, random() * height])
points[0] = [500, 500]; points[count - 1] = [500, 500]
const cloud = createPointCloud<[number, number]>()
cloud.update(points, {width, height, project: p => p})
const queries: {pixel: [number, number]; tolerance: number}[] = Array.from({length: 254}, () => ({pixel: [random() * width, random() * height], tolerance: 8}))
queries.push({pixel: [500, 500], tolerance: 0}, {pixel: [-1000, -1000], tolerance: 8})
const index = createCloudIndex(cloud)
for (const q of queries) assert.deepEqual(index.pick(q.pixel, q.tolerance), cloud.pick(q.pixel, q.tolerance))
assert.equal(index.pick([500, 500], 0)?.index, count - 1)
assert.equal(index.pick([-1000, -1000], 8), null)

const median = (samples: number[]) => [...samples].sort((a, b) => a - b)[Math.floor(samples.length / 2)]
const build: number[] = [], indexed: number[] = [], linear: number[] = []
let checksum = 0
for (let round = 0; round < 12; round++) {
  let start = performance.now()
  const snapshot = createCloudIndex(cloud)
  const built = performance.now() - start
  const measure = (pick: (pixel: [number, number], tolerance: number) => {index: number} | null) => {
    const begin = performance.now()
    for (const q of queries) checksum += pick(q.pixel, q.tolerance)?.index ?? -1
    return performance.now() - begin
  }
  // Alternate execution order to reduce systematic warmup and scheduling bias.
  const a = round % 2 ? measure(cloud.pick) : measure(snapshot.pick)
  const b = round % 2 ? measure(snapshot.pick) : measure(cloud.pick)
  if (round >= 3) {build.push(built); indexed.push(round % 2 ? b : a); linear.push(round % 2 ? a : b)}
}
console.log(JSON.stringify({points: count, queries: queries.length, tolerance: '254 at 8px, tie at 0px, offscreen at 8px', samples: build.length,
  medianMs: {build: median(build), indexed256: median(indexed), linear256: median(linear)}, checksum}, null, 2))
