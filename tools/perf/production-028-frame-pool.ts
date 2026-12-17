import {prepare} from '../../src/production'
import {renderFrames} from '../../src/production/node'

const width = 1024, height = 1024, frameBytes = width * height * 4
const scene = prepare({width, height, segments: 16})
const Pixels = globalThis.Uint8ClampedArray
let allocated = 0
globalThis.Uint8ClampedArray = new Proxy(Pixels, {
  construct(target, args, newTarget) {
    if (args[0] === frameBytes) allocated++
    return Reflect.construct(target, args, newTarget)
  },
})
try {
  for await (const _ of renderFrames(scene, 6, {threads: 0})) { /* release each frame automatically */ }
} finally {
  globalThis.Uint8ClampedArray = Pixels
}
console.log(JSON.stringify({width, height, frames: 6, bufferAllocations: allocated, rgbaPoolBytes: allocated * frameBytes}))
