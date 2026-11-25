import assert from 'node:assert/strict'
import {realpathSync} from 'node:fs'
import {readFile} from 'node:fs/promises'
import {isAbsolute, join, relative, sep} from 'node:path'
import {fileURLToPath} from 'node:url'
import {Worker} from 'node:worker_threads'
import {createProjection} from '@dajiaohuang/orbcraft'
import {fromLegacyView} from '@dajiaohuang/orbcraft/adapters'
import {createGasPlanet, parseGasSettings, serializeGasSettings} from '@dajiaohuang/orbcraft/procedural'
import {runSimulation} from '@dajiaohuang/orbcraft/simulation'
import {sampleElevation} from '@dajiaohuang/orbcraft/terrain'

import {createStellarisWorld} from '@dajiaohuang/orbcraft/worlds'
import {createStellarObject} from '@dajiaohuang/orbcraft/three'

const pulsar = createStellarisWorld('pc_pulsar')
assert.equal(pulsar.kind, 'stellar')
const star = createStellarObject(pulsar.stellar, pulsar.seed, {preset: 'performance'})
assert.ok(star.children.length > 0)
star.dispose()
assert.equal(star.children.length, 0)

const installed = realpathSync('node_modules/@dajiaohuang/orbcraft')
const manifest = JSON.parse(await readFile(join(installed, 'package.json'), 'utf8'))

function assertInstalledFile(url) {
  const path = relative(installed, realpathSync(fileURLToPath(url)))
  assert.ok(path && !isAbsolute(path) && path.split(sep)[0] !== '..', String(url))
}

for (const [entry, target] of Object.entries(manifest.exports)) {
  if (!target.import) continue
  const name = manifest.name + entry.slice(1)
  assertInstalledFile(import.meta.resolve(name))
  assert.ok(Object.keys(await import(name)).length > 0, name)
}

globalThis.Worker = class BrowserWorker {
  constructor(url, options) {
    assert.equal(options.type, 'module')
    assertInstalledFile(url)
    this.thread = new Worker(new URL('./worker-bridge.mjs', import.meta.url), {
      workerData: url.href,
    })
    this.thread.on('message', data => this.onmessage({data}))
    this.thread.on('error', error => this.onerror({message: error.message}))
  }
  postMessage(data) { this.thread.postMessage(data) }
  terminate() { void this.thread.terminate() }
}
const grid = {width: 2, height: 2, bounds: [-1, -1, 1, 1], values: new Float32Array([1, 2, 3, 4])}
const camera = fromLegacyView({center: [15, 30], zoom: 2})
const [x, y] = createProjection('mercator', camera, {width: 100, height: 60})([30, 15])
assert.ok(Math.hypot(x - 50, y - 30) < 1e-9)
assert.equal(sampleElevation(grid, 0, 0), 2.5)
const gas = {preset: 'ringed', params: {radius: 2}, time: 1}
assert.deepEqual(parseGasSettings(serializeGasSettings(gas)), gas)
const body = createGasPlanet(gas)
try {
  assert.equal(body.isObject3D, true)
  assert.equal(body.surfaceRadius, 2)
  assert.equal(body.time, 1)
} finally {
  body.dispose()
}
const result = await runSimulation({kind: 'diffusion', grid, iterations: 1, rate: 0.125}, AbortSignal.timeout(10_000))
assert.deepEqual(result, {...grid, values: new Float32Array([1.375, 2.125, 2.875, 3.625])})
const driftGrid = {width: 5, height: 5, bounds: [-2, -2, 2, 2], values: Float32Array.from({length: 25}, (_, i) => i)}
const drift = await runSimulation({
  kind: 'plate-drift', grid: driftGrid, timeMyr: 1,
  model: [{id: 'plate', center: [0, 0], pole: [0, 90], degreesPerMyr: 1}],
  layers: [{id: 'features', visible: true, features: [{id: 'peak', geometry: {type: 'Point', coordinates: [0, 0]}}]}],
}, AbortSignal.timeout(10_000))
assert.equal(sampleElevation(drift.terrain, 1, 0), 12)
assert.ok(Math.abs(drift.layers[0].features[0].geometry.coordinates[0] - 1) < 1e-9)
assert.equal(driftGrid.values.length, 25)
console.log('Installed public imports, API smoke checks and simulation worker passed')
