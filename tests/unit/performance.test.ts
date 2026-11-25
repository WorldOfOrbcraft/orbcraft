import {expect, it} from 'vitest'
import {mkdirSync, writeFileSync} from 'node:fs'
import {cpus} from 'node:os'
import {generateTerrain, adaptiveTerrainMesh, connectedOcean, renderTerrain} from '../../src/terrain'
import {paintTerrain, encodeProject, decodeProject} from '../../src/editor'
import {diffuseTerrain, rotatePosition} from '../../src/simulation'
import {worldPacks} from '../../src/worlds'
it('records reproducible computation workloads without hardware-specific speed gates', () => {
  const results: {name: string; iterations: number; p50Ms: number; p95Ms: number}[] = []
  function measure<T>(name: string, action: () => T, iterations = 7): T {
    let value = action(); const times: number[] = []
    for (let i = 0; i < iterations; i++) {const start = performance.now(); value = action(); times.push(performance.now() - start)}
    times.sort((a, b) => a - b); results.push({name, iterations, p50Ms: times[Math.floor(times.length * .5)], p95Ms: times[Math.floor(times.length * .95)]}); return value
  }
  const planet = worldPacks[0].create().planet
  const grid = measure('procedural terrain 1025x513', () => generateTerrain({width: 1025, height: 513, seed: 42, amplitudeM: 8000, oceanBiasM: 1000, frequency: 3}))
  const painted = measure('geodesic brush 500km / 525825 nodes', () => paintTerrain(grid, planet, [179, 0], {mode: 'raise', radiusM: 500000, strengthM: 100}))
  expect(painted.values).not.toBe(grid.values)
  measure('diffusion 525825 nodes x 20 steps', () => diffuseTerrain(grid, 20), 3)
  measure('Euler rotation 10000 vertices', () => {for (let i = 0; i < 10000; i++) rotatePosition([i % 360 - 180, i % 170 - 85], {id: 'p', pole: [40, 60], degreesPerMyr: .35}, 50)})
  const tile = new Float32Array(257 * 257)
  for (let i = 0; i < tile.length; i++) tile[i] = 1000 * Math.sin(i % 257 / 25) * Math.cos(Math.floor(i / 257) / 25)
  const mesh = measure('RTIN 257x257 / 10m error', () => adaptiveTerrainMesh(tile, 257, 10))
  expect(mesh.vertices.length / 2).toBeLessThan(tile.length)
  const elevation = new Float32Array(1024 * 512).fill(-100)
  expect(measure('connected ocean 524288 cells', () => connectedOcean(elevation, 1024, 512, 0, [0])).cells).toBe(elevation.length)
  const frame = {id: 1, camera: {longitude: 0, latitude: 0, zoom: 1}, projection: 'equal-earth' as const, viewport: {width: 960, height: 640}, width: 240, height: 160, planet, style: {seaLevelM: 0, exaggeration: 1, hillshade: true}}
  measure('CPU terrain preview 240x160', () => renderTerrain(grid, frame), 5)
  const project = {...worldPacks[0].create(), terrain: grid}
  measure('project JSON roundtrip 525825 elevations', () => decodeProject(encodeProject(project)), 3)
  mkdirSync('artifacts/perf', {recursive: true})
  writeFileSync('artifacts/perf/compute.json', JSON.stringify({timestamp: new Date().toISOString(), node: process.version, platform: process.platform, cpu: cpus()[0].model, results}, null, 2))
})
