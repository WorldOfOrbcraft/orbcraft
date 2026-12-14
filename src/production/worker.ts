// Frame worker for `renderFrames`. Each worker owns one WASM renderer instance for one clip.
import {parentPort, workerData} from 'node:worker_threads'
import {createRenderer} from './render'
import {png} from './png'
import type {Production} from './scene'

const port = parentPort
if (port) {
  const {scene, width, height, encode} = workerData as {scene: Production, width: number, height: number, encode?: 'png'}
  const renderer = createRenderer(scene,width,height)
  port.on('message', ({frame, buffer}: {frame: number, buffer: ArrayBuffer}) => {
    const pixels = new Uint8ClampedArray(buffer)
    renderer.renderInto(pixels,frame)
    if (encode !== 'png') return port.postMessage({frame, buffer},[buffer])
    // Encode beside the render so deflate also runs in parallel; copy into a transferable buffer.
    const bytes = new Uint8Array(png(width,height,pixels))
    port.postMessage({frame, buffer, bytes},[buffer, bytes.buffer])
  })
}
