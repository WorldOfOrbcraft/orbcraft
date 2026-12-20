// Export times, sizes and determinism of the production pipeline (0.49).
// rtk proxy bun tools/perf/production-0490.ts [--segments 256] [--size 640x360] [--fps 24] [--font name=path] [--keep dir]
// Runs one orbcraft-run/1 recipe twice into fresh folders and requires equal output hashes, then edits the second rig
// segment and runs again with reuse to measure incremental work. MP4 and FFmpeg sequences run only when FFmpeg is on PATH.
import {spawnSync} from 'node:child_process'
import {mkdtempSync, rmSync} from 'node:fs'
import {availableParallelism, cpus, tmpdir} from 'node:os'
import {join} from 'node:path'
import {createRunCache, runProduction, type RunManifest} from '../../src/production/run'
import {prepare} from '../../src/production/scene'
import {writePoster} from '../../src/production/poster'

const args = process.argv.slice(2)
const option = (name: string) => { const i = args.indexOf('--' + name); return i < 0 ? undefined : args[i + 1] }
const segments = Number(option('segments') ?? 256)
const [width, height] = (option('size') ?? '640x360').split('x').map(Number)
const fps = Number(option('fps') ?? 24)
const font = option('font')
const keep = option('keep')
const ffmpeg = spawnSync('ffmpeg', ['-version'], {encoding: 'utf8'})
const hasFfmpeg = ffmpeg.status === 0
const threads = Math.max(2, Math.min(8, availableParallelism()))
const fonts = font ? {[font.slice(0, font.indexOf('='))]: font.slice(font.indexOf('=') + 1)} : undefined

console.log(JSON.stringify({cpu: cpus()[0]?.model, threads, runtime: 'bun ' + Bun.version, ffmpeg: hasFfmpeg ? ffmpeg.stdout.split('\n')[0] : false,
  segments, width, height, fps}))

const rig = (longitude: number) => ({start: {longitude: 0, latitude: 10, fill: .7}, segments: [
  {kind: 'orbit', seconds: 2, degrees: 60, easing: 'ease-in-out'}, {kind: 'fly-to', seconds: 2, longitude, latitude: -20, fill: .85}]})
const recipe = (name: string, longitude: number) => ({format: 'orbcraft-run/1', name,
  scene: {seed: 31, segments, width, height, fps, camera: 'rig', rig: rig(longitude)},
  variants: [{id: 'ice', patch: {palette: 'ice'}}, {id: 'basalt', patch: {palette: 'basalt'}}],
  map: {title: 'Atlas 北港', points: [{id: 'a', at: [20, 10], label: 'Port Alder'}, {id: 'b', at: [-60, -20], label: '北港 Nordhavn'}],
    lines: [{id: 'r', points: [[20, 10], [-60, -20]]}]},
  snapshot: {timeS: 0, frame: 'barycentric', data: 'illustrative', bodies: [{id: 'star', positionM: [0, 0, 0], radiusM: 7e8, color: '#ffcc33'},
    {id: 'planet', positionM: [1.5e11, 0, 0], radiusM: 6.4e6, color: '#3366cc'}],
    trails: [{id: 'planet', pointsM: Array.from({length: 65}, (_, i) => [1.5e11*Math.cos(i/32*Math.PI), 1.5e11*Math.sin(i/32*Math.PI), 0])}]},
  outputs: [
    {format: 'png'},
    {format: 'frames', ffmpeg: hasFfmpeg ? 'auto' : 'never', threads},
    ...hasFfmpeg ? [{format: 'mp4', threads}] : [],
    {format: 'poster', paper: 'a3', dpi: 300},
    {format: 'tiles', paper: 'a3', dpi: 300, tile: 2048, overlap: 16},
    {format: 'map-svg', paper: 'a4'},
    {format: 'map-pdf', paper: 'a4', colour: 'print-safe', ...fonts && {font: Object.keys(fonts)[0]}},
    {format: 'gltf', mode: 'texture'},
    {format: 'glb'},
    {format: 'snapshot', unitM: 1e9, origin: 'star'},
  ]})

const root = keep ?? mkdtempSync(join(tmpdir(), 'orbcraft-production-'))
function table(m: RunManifest) {
  for (const output of m.variants[0].outputs) {
    const bytes = output.files.reduce((s, f) => s + f.bytes, 0)
    console.log(JSON.stringify({run: m.name, variant: m.variants[0].id, output: output.id, ms: output.ms, files: output.files.length, bytes,
      reused: output.reused, ...output.units && {units: output.units}}))
  }
}
try {
  const cache = createRunCache()
  const a = await runProduction(recipe('a', 120), {directory: root, fonts, threads, cache})
  table(a)
  const b = await runProduction(recipe('b', 120), {directory: root, fonts, threads})
  console.log(JSON.stringify({run: 'a', ms: a.totals.ms, files: a.totals.files, bytes: a.totals.bytes, outputHash: a.outputHash}))
  console.log(JSON.stringify({run: 'b', ms: b.totals.ms, files: b.totals.files, bytes: b.totals.bytes, outputHash: b.outputHash, sameHash: a.outputHash === b.outputHash}))
  if (a.outputHash !== b.outputHash) throw Error('Two runs of one recipe differ')
  const c = await runProduction(recipe('c', 150), {directory: root, fonts, threads, cache, reuse: 'a'})
  table(c)
  console.log(JSON.stringify({run: 'c (fly-to edited, reuse a)', ms: c.totals.ms, rendered: c.totals.rendered, reused: c.totals.reused}))
  const d = await runProduction(recipe('d', 150), {directory: root, fonts, threads})
  console.log(JSON.stringify({run: 'd (fresh edited)', ms: d.totals.ms, sameAsIncremental: d.outputHash === c.outputHash}))
  if (d.outputHash !== c.outputHash) throw Error('Incremental and fresh runs differ')

  const scene = prepare({seed: 31, segments, palette: 'basalt'})
  for (const [paper, dpi] of [['a4', 150], ['a3', 300], ['a2', 300], ['a1', 300]] as const) {
    const path = join(root, `poster-${paper}-${dpi}.png`), before = process.memoryUsage().rss, t0 = performance.now()
    const p = await writePoster(scene, path, {paper, dpi, landscape: true})
    console.log(JSON.stringify({poster: paper, dpi, width: p.width, height: p.height, ms: Math.round(performance.now() - t0), bytes: p.bytes,
      rssGrowthMB: Math.round((process.memoryUsage().rss - before)/1048576)}))
  }
} finally { if (!keep) rmSync(root, {recursive: true, force: true}) }
