import {describe, expect, test} from 'bun:test'
import {prepare, render} from '../../src/production/index.ts'
import {nativeGpu, nativeRequest, renderNative} from '../../src/production/wgpu.ts'

describe('native wgpu production renderer', () => {
  test('request header and camera blocks', () => {
    const scene = prepare({segments: 24, width: 64, height: 48, seconds: 1, fps: 4})
    const req = nativeRequest(scene, [0, 1, 2, 3], 1)
    const v = new DataView(req.buffer)
    expect(String.fromCharCode(...req.subarray(0, 4))).toBe('OCWG')
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9].map(i => v.getUint32(4 * i, true))).toEqual([1, 64, 48, 1, 2 + 24 * 11, 2 * 24 * 11, 12 * 24, 0, 4])
    // Four camera blocks of 96 bytes and a sky flag at the end.
    expect(v.getUint32(req.length - 4, true)).toBe(1)
  })
  test('frames agree with the Rust raster on the planet', async () => {
    if (!await nativeGpu()) return console.log('native/wgpu not built or no hardware adapter: skipped')
    const scene = prepare({segments: 96, width: 256, height: 192, seed: 7, background: 'transparent',
      edits: [{longitude: 30, latitude: 10, radiusM: 600000, strengthM: 2000, mode: 'raise'}]})
    const frames: Uint8Array[] = []
    await renderNative(scene, [0, 43], p => {frames.push(p.slice())})
    expect(frames.length).toBe(2)
    for (const [k, frame] of [0, 43].entries()) {
      const cpu = render(scene, frame)
      let pixels = 0, over = 0
      for (let p = 0; p < 256 * 192; p++) {
        if (cpu[4 * p + 3] !== 255) continue
        pixels++
        let d = 0
        for (let c = 0; c < 3; c++) d = Math.max(d, Math.abs(cpu[4 * p + c] - frames[k][4 * p + c]))
        if (d > 2) over++
      }
      expect(pixels).toBeGreaterThan(15000)
      expect(over / pixels).toBeLessThanOrEqual(0.001)
    }
  })
  test('GPU yuv420p equals BT.601 limited range of the RGBA frame', async () => {
    if (!await nativeGpu()) return
    const scene = prepare({segments: 96, width: 256, height: 144, seed: 3})
    let rgba: Uint8Array | undefined, yuv: Uint8Array | undefined
    await renderNative(scene, [10], p => {rgba = p.slice()})
    await renderNative(scene, [10], p => {yuv = p.slice()}, {format: 'yuv420p'})
    const W = 256, H = 144
    expect(yuv!.length).toBe(W * H * 1.5)
    let worst = 0
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = 4 * (y * W + x), [r, g, b] = [rgba![i] / 255, rgba![i + 1] / 255, rgba![i + 2] / 255]
      worst = Math.max(worst, Math.abs(yuv![y * W + x] - Math.round(16 + 65.481 * r + 128.553 * g + 24.966 * b)))
    }
    for (let y = 0; y < H / 2; y++) for (let x = 0; x < W / 2; x++) {
      const c = [0, 1, 2].map(k => [0, 1, W, W + 1].reduce((s, o) => s + rgba![4 * (2 * y * W + 2 * x + o) + k], 0) / 4 / 255)
      const cb = Math.round(128 - 37.797 * c[0] - 74.203 * c[1] + 112 * c[2]), cr = Math.round(128 + 112 * c[0] - 93.786 * c[1] - 18.214 * c[2])
      worst = Math.max(worst, Math.abs(yuv![W * H + y * W / 2 + x] - cb), Math.abs(yuv![W * H * 1.25 + y * W / 2 + x] - cr))
    }
    expect(worst).toBeLessThanOrEqual(1)
  })
})
