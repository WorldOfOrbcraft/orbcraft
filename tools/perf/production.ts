// Production CPU benchmarks: scene preparation, mesh inspection, software frames, GLB packing, PNG
// encoding and (with --pipeline) end-to-end MP4 and PNG-sequence jobs through FFmpeg.
// Usage: node tools/perf/production.ts [dist/production.js] [--pipeline]
// Pass an older build's production.js to compare; its production-node.js is loaded beside it.
import {createHash} from 'node:crypto'
import {mkdtempSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {pathToFileURL} from 'node:url'

const args = process.argv.slice(2), file = resolve(args.find(a => !a.startsWith('--')) ?? 'dist/production.js')
const api: typeof import('../../src/production') = await import(pathToFileURL(file).href)
const node: typeof import('../../src/production/node') = await import(pathToFileURL(file.replace(/production\.js$/,'production-node.js')).href)
function median(run: () => unknown, repetitions: number) {
  run()
  const times = Array.from({length: 7}, () => {
    const start = performance.now()
    for (let i = 0; i < repetitions; i++) run()
    return (performance.now()-start)/repetitions
  })
  return +times.sort((a,b) => a-b)[3].toFixed(3)
}
for (const [segments,width,height] of [[256,1280,720],[384,1920,1080]]) {
  const settings = {segments,width,height,seed:38}
  const scene = api.prepare(settings)
  const renderer = api.createRenderer(scene)
  const hash = createHash('sha256')
  for (const i of [0,17,103]) hash.update(renderer.render(i))
  const target = new Uint8ClampedArray(width*height*4)
  let i = 0
  const still = renderer.render(0)
  console.log(JSON.stringify({segments,width,height,hash:hash.digest('hex'),
    prepareMs:median(() => api.prepare(settings),2),inspectMs:median(() => api.inspect(scene),2),
    frameMs:median(() => renderer.renderInto(target,i++ % 240),6),glbMs:median(() => api.glb(scene),3),
    pngMs:median(() => node.png(width,height,still),2)}))
}
if (args.includes('--pipeline')) {
  const settings = {width: 1920, height: 1080, segments: 384, fps: 30, seconds: 4, seed: 38}
  for (const format of ['mp4','frames'] as const) {
    if (format === 'frames' && !('renderFrames' in node)) continue
    const times = []
    for (let k = 0; k < 3; k++) {
      const dir = mkdtempSync(join(tmpdir(),'orbcraft-pipeline-'))
      const start = performance.now()
      try { await node.produce([{name: 'clip', settings, formats: [format]}],dir) }
      finally { rmSync(dir,{recursive: true, force: true}) }
      times.push(performance.now()-start)
    }
    const ms = times.sort((a,b) => a-b)[1]
    console.log(JSON.stringify({pipeline: format, frames: 120, width: 1920, height: 1080, seconds: +(ms/1000).toFixed(2), fps: +(120000/ms).toFixed(1)}))
  }
}
