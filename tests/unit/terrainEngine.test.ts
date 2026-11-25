import {afterEach, expect, it, vi} from 'vitest'
import {TerrainEngine} from '../../src/render/terrainEngine'
import type {TerrainFrame} from '../../src/terrain/render'
class FakeWorker {
  static instance: FakeWorker
  sent: unknown[] = []
  onmessage!: (event: {data: unknown}) => void
  onerror!: (event: {message: string}) => void
  terminated = false
  constructor() {FakeWorker.instance = this}
  postMessage(message: unknown) {this.sent.push(message)}
  terminate() {this.terminated = true}
}
afterEach(() => vi.unstubAllGlobals())
it('drops stale worker frames, coalesces pending cameras and releases its worker', () => {
  vi.stubGlobal('Worker', FakeWorker)
  const paint = vi.fn(), fail = vi.fn()
  const engine = new TerrainEngine({width: 2, height: 2, values: new Float32Array(4), bounds: [-180, -90, 180, 90]}, paint, fail)
  const frame = (id: number) => ({id} as TerrainFrame)
  engine.request(frame(1)); engine.request(frame(2)); engine.request(frame(3))
  const worker = FakeWorker.instance
  expect(worker.sent).toHaveLength(2)
  worker.onmessage({data: {type: 'frame', id: 1}})
  expect(paint).not.toHaveBeenCalled()
  expect(worker.sent.at(-1)).toEqual({type: 'render', frame: frame(3)})
  worker.onmessage({data: {type: 'frame', id: 3}})
  expect(paint).toHaveBeenCalledOnce()
  expect(fail).not.toHaveBeenCalled()
  engine.dispose(); expect(worker.terminated).toBe(true)
})
