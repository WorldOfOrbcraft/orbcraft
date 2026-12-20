import {afterEach, expect, test} from 'bun:test'
import {createHash} from 'node:crypto'
import {prepare} from '../../src/production'
import {createRenderer} from '../../src/production/render'
import {encodeRecipeVideo} from '../../src/production/recipeVideo'

// A stand-in for the browser: a 2D canvas that keeps its pixels, and a VP9 "encoder" whose chunks are the SHA-256 of
// each drawn frame. It proves the browser path feeds the encoder exactly the frames the headless renderer makes.
const saved = {VideoEncoder: globalThis.VideoEncoder, VideoFrame: globalThis.VideoFrame}
afterEach(() => Object.assign(globalThis, saved))

function fakeCanvas(width: number, height: number) {
  let pixels = new Uint8ClampedArray(width*height*4)
  const context = {
    createImageData: (w: number, h: number) => ({width: w, height: h, data: new Uint8ClampedArray(w*h*4)}),
    putImageData: (image: {data: Uint8ClampedArray}) => { pixels = image.data.slice() },
  }
  return {width, height, getContext: () => context, get pixels() { return pixels }}
}
function fakeWebCodecs(configs: unknown[]) {
  class Frame {
    data: Uint8ClampedArray
    constructor(canvas: {pixels: Uint8ClampedArray}, readonly init: {timestamp: number}) { this.data = canvas.pixels.slice() }
    close() {}
  }
  class Encoder {
    state = 'unconfigured'
    encodeQueueSize = 0
    constructor(private readonly init: {output: (chunk: unknown, meta?: unknown) => void}) {}
    static async isConfigSupported(config: {codec: string}) { configs.push(config); return {supported: config.codec.startsWith('vp09')} }
    configure() { this.state = 'configured' }
    encode(frame: Frame, options: {keyFrame: boolean}) {
      const digest = createHash('sha256').update(frame.data).digest()
      this.init.output({byteLength: digest.length, timestamp: frame.init.timestamp, type: options.keyFrame ? 'key' : 'delta',
        copyTo: (out: Uint8Array) => out.set(digest)})
    }
    async flush() {}
    close() { this.state = 'closed' }
    addEventListener() {}
  }
  Object.assign(globalThis, {VideoEncoder: Encoder, VideoFrame: Frame})
}

test('the WebCodecs path encodes the same deterministic frames the headless renderer draws', async () => {
  const scene = prepare({segments: 32, width: 64, height: 48, fps: 4, camera: 'rig',
    rig: {start: {longitude: 0, latitude: 0, fill: .7}, segments: [{kind: 'orbit', seconds: 1, degrees: 45}, {kind: 'fly-to', seconds: .5, longitude: 80, latitude: 30}]}})
  const configs: unknown[] = []
  fakeWebCodecs(configs)
  const canvas = fakeCanvas(64, 48)
  const steps: number[] = []
  const video = await encodeRecipeVideo(scene, {canvas: canvas as never, codecs: ['vp9'], keyInterval: 3, progress: p => steps.push(p)})
  expect(video).toMatchObject({codec: 'vp9', container: 'webm', frames: 6})
  expect(steps.at(-1)).toBe(1)
  const bytes = new Uint8Array(await video.blob.arrayBuffer())
  expect([...bytes.subarray(0, 4)]).toEqual([0x1a, 0x45, 0xdf, 0xa3])
  // Each muxed frame is the digest of the renderer's frame i.
  const renderer = createRenderer(scene)
  for (let i = 0; i < 6; i++) {
    const digest = createHash('sha256').update(renderer.render(i)).digest()
    expect(Buffer.from(bytes).indexOf(digest)).toBeGreaterThan(0)
  }
  const again = await encodeRecipeVideo(scene, {canvas: fakeCanvas(64, 48) as never, codecs: ['vp9'], keyInterval: 3})
  expect(Buffer.from(await again.blob.arrayBuffer()).equals(Buffer.from(bytes))).toBe(true)
  await expect(encodeRecipeVideo(scene, {canvas: fakeCanvas(32, 32) as never})).rejects.toThrow('Canvas size')
  await expect(encodeRecipeVideo(scene, {canvas: fakeCanvas(64, 48) as never, codecs: ['avc']})).rejects.toThrow('No supported')
})
