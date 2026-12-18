// Spill-level solver benchmark: bun tools/perf/spill.ts [width]
// Synthetic value-noise relief with closed basins, a global (wrapping, pole-crossing) grid.
// Reports the Int16 bucket queue, the Float heap and one plain flood fill per level for scale,
// and checks the masks of three levels against floodFill.
import {floodFill} from '../../src/terrain/coastEstimate'
import {seaMaskAtLevel, spillLevels, spillLevelsI16} from '../../src/terrain/spill'
import {lcg} from '../../tests/fixtures/random'

const width = Number(process.argv[2] ?? 4320), height = width / 2, n = width * height
const random = lcg(2022), octaves = [[64, 3000], [16, 900], [4, 250], [1, 60]] as const
const heights = new Int16Array(n)
for (const [cell, amp] of octaves) {
  const gw = Math.ceil(width / cell) + 1, gh = Math.ceil(height / cell) + 1, g = Float32Array.from({length: gw * gh}, () => random() * 2 - 1)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const fx = x / cell, fy = y / cell, x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0
    const x1 = (x0 + 1) % (gw - 1)
    const v = (g[y0 * gw + x0] * (1 - tx) + g[y0 * gw + x1] * tx) * (1 - ty) + (g[(y0 + 1) * gw + x0] * (1 - tx) + g[(y0 + 1) * gw + x1] * tx) * ty
    heights[y * width + x] += Math.round(amp * v)
  }
}
let seed = 0
for (let i = 0; i < n; i++) if (heights[i] < heights[seed]) seed = i

function time<T>(label: string, runs: number, f: () => T) {
  let result = f()
  const times: number[] = []
  for (let r = 0; r < runs; r++) { const t = performance.now(); result = f(); times.push(performance.now() - t) }
  times.sort((a, b) => a - b)
  console.log(`${label}: ${times[runs >> 1].toFixed(1)} ms median of ${runs} (${(n / times[runs >> 1] / 1e3).toFixed(1)} Mcells/s)`)
  return result
}

const i16 = time(`spillLevelsI16 ${width}x${height}`, 5, () => spillLevelsI16(heights, width, height, {seeds: [seed], crossPoles: true}))
const f64 = time(`spillLevels (heap) ${width}x${height}`, 3, () => spillLevels(heights, width, height, {seeds: [seed], crossPoles: true}))
let checksum = 2166136261, diff = 0
for (let i = 0; i < n; i++) { checksum = Math.imul(checksum ^ (i16.spill[i] & 0xffff), 16777619); if (f64.spill[i] !== i16.spill[i]) diff++ }
console.log(`checksum ${checksum >>> 0}; heap vs bucket differences ${diff}; max level ${i16.maxLevel} m`)
// floodFill has no pole crossing, so compare the wrap-only solve against it.
const plain = spillLevelsI16(heights, width, height, {seeds: [seed]})
for (const level of [-500, 0, 800]) {
  const {filled, cells} = time(`floodFill at ${level} m`, 3, () => floodFill(width, height, i => heights[i] <= level, [seed], {wrapX: true}))
  const mask = seaMaskAtLevel(plain.spill, level)
  let mismatch = 0
  for (let i = 0; i < n; i++) if (mask[i] !== filled[i]) mismatch++
  console.log(`  level ${level} m: ${cells} cells, ${mismatch} mismatches`)
  if (mismatch) process.exitCode = 1
}
if (diff) process.exitCode = 1
