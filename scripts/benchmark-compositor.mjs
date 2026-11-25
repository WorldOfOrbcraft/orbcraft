import assert from 'node:assert/strict'
import {writeFileSync} from 'node:fs'
import {cpus} from 'node:os'
import {generateTerrain, paintSurfaceLayers, renderTerrain} from '../dist/terrain.js'
import {projections} from '../dist/orbcraft.js'

const grid = generateTerrain({seed: 38, width: 1025, height: 513, amplitudeM: 9000, frequency: 3, oceanBiasM: 1400})
for (let i = 8192; i < grid.values.length; i += 503) grid.values[i] = NaN
const scalar = {id: 'elevation', kind: 'scalar', grid, domain: [-9000, 9000], palette: ['#091831', '#ee9988'], opacity: .45}
const image = {id: 'rgba', kind: 'imagery', grid: {bounds: [150,-60,215,70], width: 2, height: 2,
  rgba: Uint8ClampedArray.of(210,50,15,190, 49,89,185,0, 82,170,104,205, 173,106,207,70)}, opacity: .7}
const layers = [scalar, image]
const rows = []
for (const projection of projections) {
  for (const width of [120, 900]) {
    const frame = {id: 1, projection, camera: {longitude: 165, latitude: 23, zoom: 2.4}, viewport: {width: 960,height: 640},
      width, height: width * 2 / 3, planet: {id: 'bench', name: 'Benchmark', radiusM: 6371000, coordinates: 'body-fixed-east-north-degrees'},
      style: {seaLevelM: 0, exaggeration: 2, hillshade: true}}
    const separate = () => paintSurfaceLayers(renderTerrain(grid, frame), layers, frame)
    const fused = () => renderTerrain(grid, frame, layers)
    assert.deepEqual(fused(), separate())
    const sample = [[], []]
    const render = [separate, fused]
    for (let i = 0; i < 7; i++) {
      for (const index of i % 2 ? [1,0] : [0,1]) {
        const start = performance.now()
        render[index]()
        sample[index].push(performance.now() - start)
      }
    }
    const [twoPassMs, onePassMs] = sample.map(values => values.sort((a,b) => a-b)[3])
    rows.push({projection, width, height: frame.height, twoPassMs, onePassMs, speedup: twoPassMs / onePassMs})
  }
}
writeFileSync(new URL('../artifacts/perf/compositor.json', import.meta.url), JSON.stringify({
  node: process.version, cpu: cpus()[0].model, methodology: 'Warmed alternating pairs, 7 samples per method. Median milliseconds. Identical RGBA output asserted before timing. Excludes scheduling and presentation.', rows,
}, null, 2) + '\n')
