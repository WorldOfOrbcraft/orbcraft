import {createHash} from 'node:crypto'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'

const api: typeof import('../../src/production') = await import(pathToFileURL(resolve(process.argv[2] ?? 'dist/production.js')).href)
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
  const frame = typeof api.createRenderer === 'function' ? api.createRenderer(scene).render : (i: number) => api.render(scene,i)
  const hash = createHash('sha256')
  for (const i of [0,17,103]) hash.update(frame(i))
  let i = 0
  console.log(JSON.stringify({segments,width,height,hash:hash.digest('hex'),
    prepareMs:median(() => api.prepare(settings),2),inspectMs:median(() => api.inspect(scene),2),
    frameMs:median(() => frame(i++),6),glbMs:median(() => api.glb(scene),3)}))
}
