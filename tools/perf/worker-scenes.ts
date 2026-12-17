// rtk bun tools/perf/worker-scenes.ts
import {WorkerSceneDecoder, WorkerSceneEncoder} from '../../src/render/sceneCache'

type Shape = {geometry: {id: number}; fill: string; stroke: number}
const base: Shape[] = Array.from({length: 6000}, (_, id) => ({geometry: {id}, fill: '#005577', stroke: 1}))
const frames: Shape[][] = [base]
for (let i = 0; i < 28; i++) {
  const shape = i * 193, next = frames[i].slice()
  if (i) next[shape - 193] = base[shape - 193]
  next[shape] = {...base[shape], fill: '#ffa500', stroke: 3}
  frames.push(next)
}
for (const delta of [false, true]) {
  const sender = new WorkerSceneEncoder<Shape>(), receiver = new WorkerSceneDecoder<Shape>()
  if (delta && typeof sender.encodeDelta !== 'function') continue
  const samples: number[] = []
  let count = 0, sum = 0
  for (const [i, frame] of frames.entries()) {
    const t = performance.now()
    const update = delta ? sender.encodeDelta(frame) : sender.encode(frame)
    const decoded = receiver.decode(structuredClone(update))
    if (i < 7) continue
    samples.push(performance.now() - t)
    count += update ? ('changes' in update ? update.changes.length : update.shapes.length) : 0
    for (const {geometry, stroke} of decoded) sum += geometry.id * stroke
  }
  console.log({delta, medianMs: +samples.sort((a, b) => a - b)[samples.length >> 1].toFixed(4),
    stylesPerFrame: count / samples.length, sum})
}
