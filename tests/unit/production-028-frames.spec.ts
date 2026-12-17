import {expect, test} from 'bun:test'
import {prepare} from '../../src/production'
import {renderFrames} from '../../src/production/node'

const scene = prepare({width: 96, height: 64, segments: 16})

for (const {threads, heldCount} of [{threads: 0, heldCount: 1}, {threads: 2, heldCount: 4}]) {
  test(`abort stops a frame iterator waiting for a buffer (${threads} threads)`, async () => {
    const controller = new AbortController()
    const frames = renderFrames(scene, heldCount + 1, {
      threads, buffers: 1, depth: 1, manualRelease: true, signal: controller.signal,
    })
    const held = []
    for (let index = 0; index < heldCount; index++) {
      const result = await frames.next()
      if (result.done) throw new Error(`Missing frame ${index}`)
      expect(result.value.index).toBe(index)
      held.push(result.value)
    }
    const pending = frames.next()
    expect(await Promise.race([pending, Promise.resolve('waiting')])).toBe('waiting')
    const reason = new Error('export cancelled')
    controller.abort(reason)
    await expect(pending).rejects.toBe(reason)
    for (const frame of held) {
      expect(frame.pixels.byteLength).toBe(96 * 64 * 4)
      frame.release()
    }
    expect(await frames.next()).toEqual({done: true, value: undefined})
  })
}

test('automatic release reuses one RGBA buffer on the calling thread', async () => {
  const frames = renderFrames(scene, 6, {threads: 0, buffers: 3})
  const buffers = new Set<ArrayBufferLike>()
  for await (const frame of frames) buffers.add(frame.pixels.buffer)
  expect(buffers.size).toBe(1)
})

test('pre-aborted requests reject before creating frame resources', async () => {
  const reason = new Error('already cancelled')
  const frames = renderFrames(scene, 5, {threads: 2, signal: AbortSignal.abort(reason)})
  await expect(frames.next()).rejects.toBe(reason)
})

test('a non-finite pool size cannot leave an iterator waiting for workers or buffers', async () => {
  for (const options of [{threads: NaN}, {threads: 2, depth: NaN}, {buffers: Infinity}, {threads: -1}]) {
    await expect(renderFrames(scene, 4, options).next()).rejects.toThrow(RangeError)
  }
  await expect(renderFrames(scene, NaN).next()).rejects.toThrow(RangeError)
})
