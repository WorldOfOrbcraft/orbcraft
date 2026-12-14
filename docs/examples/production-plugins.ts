// One example plugin of each kind, registered without changing the library.
// Run after `bun run build:lib` from a project that depends on @dajiaohuang/orbcraft.
import {writeFileSync} from 'node:fs'
import {createRegistry, prepare, inspect} from '@dajiaohuang/orbcraft/production'
import {createProducer} from '@dajiaohuang/orbcraft/production/node'

const plugins = createRegistry([
  // Terrain source: an illustrative banded world. `data` keeps scientific, authored and illustrative apart.
  {kind: 'source', id: 'bands', data: 'illustrative',
    sampler: () => (_lon, lat) => 2400*Math.cos(lat*Math.PI/30)-600},
  // Material: sRGB 0xRRGGBB from metres relative to sea level; roughness feeds the ORM bake.
  {kind: 'material', id: 'desert', color: h => h < 0 ? 0x1d4a6b : h < 900 ? 0xd8b26a : 0x9a6b3f,
    roughness: h => h < 0 ? 0.1 : 0.95},
  // Camera: a slow pull-in that stays on the start longitude.
  {kind: 'camera', id: 'push-in', shot: (r, frame, count) => ({longitude: r.longitude, latitude: r.latitude,
    fill: Math.min(1, r.fill*(1+0.2*frame/Math.max(1, count-1)))})},
  // Check rule: refuse relief taller than 2 % of the radius.
  {kind: 'check', id: 'relief-limit', check: scene =>
    scene.extentM > scene.settings.radiusM*1.02 ? ['relief exceeds 2 % of the radius'] : []},
  // Preset: named defaults merged under a job's own settings.
  {kind: 'preset', id: 'square-teaser', settings: {width: 1080, height: 1080, seconds: 6, fps: 30}},
  // Exporter: writes one file and returns manifest metadata.
  {kind: 'exporter', id: 'extent', filename: 'extent.txt', write({scene, path}) {
    writeFileSync(path, String(scene.extentM))
    return {units: 'm'}
  }},
])

const scene = prepare({source: 'bands', palette: 'desert', camera: 'push-in'}, undefined, {plugins})
console.log(inspect(scene).issues)

const run = createProducer(undefined, {plugins, resume: true})
await run([{name: 'dune', preset: 'square-teaser', settings: {source: 'bands', palette: 'desert', camera: 'push-in'},
  formats: ['png', 'pbr', 'extent']}], '.local/plugins')
