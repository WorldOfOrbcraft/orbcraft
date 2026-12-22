import {strictEqual} from 'node:assert'
import {cpus} from 'node:os'
import {createGasFrameRenderer, gasFrame} from '../../src/agent/gasFrame'
import {requireMedian} from '../../src/perf/stats'
import {resolveGasSettings} from '../../src/procedural/gasSettings'
import {renderGasSurface} from '../../src/procedural/gasSurface'

const lat = 30
const longitudes = Array.from({length: 24}, (_, i) => 180 + 360 * i / 24)
const passes = 5
const {params, time} = resolveGasSettings({preset: 'ringed', params: {seed: 42}})

console.log({cpu: cpus()[0]?.model, runtime: process.versions.bun, platform: process.platform, passes})
for (const [profile, width, height, textureWidth] of [
  ['realtime', 512, 512, 512],
  ['offline', 1024, 1024, 2048],
  ['1080p', 1920, 1080, 2048],
] as const) {
  // Both paths use the same baked texture and reuse a single RGBA output buffer.
  const texture = renderGasSurface(params, time, textureWidth, textureWidth / 2)
  const reference = (lon: number, out: Uint8Array) => gasFrame(params, texture, textureWidth, width, height, lon, lat, out)
  const turntable = () => createGasFrameRenderer(params, texture, textureWidth, width, height, lat)
  const expected = new Uint8Array(width * height * 4)
  const actual = new Uint8Array(expected.length)
  function verify() {
    const render = turntable()
    for (const lon of longitudes) {
      strictEqual(Buffer.compare(render(lon, actual), reference(lon, expected)), 0, `RGBA differs at ${profile} ${lon}°`)
    }
  }
  verify()

  function measure(reuse: boolean) {
    const start = performance.now()
    const render = reuse ? turntable() : reference
    render(longitudes[0]!, actual)
    const first = performance.now()
    for (let i = 1; i < longitudes.length; i++) render(longitudes[i]!, actual)
    const end = performance.now()
    return {first: first - start, steady: (end - first) / (longitudes.length - 1), total: end - start}
  }

  const samples = [[], []] as [ReturnType<typeof measure>[], ReturnType<typeof measure>[]]
  for (let pass = 0; pass < passes; pass++) {
    const first = pass % 2
    samples[first]!.push(measure(first === 1))
    samples[1 - first]!.push(measure(first === 0))
  }
  function summarize(results: ReturnType<typeof measure>[]) {
    return {
      first: requireMedian(results.map(row => row.first)),
      steady: requireMedian(results.map(row => row.steady)),
      total: requireMedian(results.map(row => row.total)),
    }
  }
  const uncached = summarize(samples[0]), cached = summarize(samples[1])
  console.log({
    profile, width, height, textureWidth, frames: longitudes.length, rgbaEqual: true,
    uncachedMs: uncached, cachedMs: cached, totalSpeedup: uncached.total / cached.total,
  })
}
