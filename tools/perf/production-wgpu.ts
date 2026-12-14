// Node production frames: Rust/WASM raster vs native wgpu (native/wgpu), 1080p, 384 segments. Frame production alone
// (frames handed to JS) and end to end into FFmpeg libx264 (CPU path: the `mp4` exporter of ./encoders with gpu: 'cpu', frames on worker threads; GPU path: the same exporter with
// gpu: 'auto', i.e. GPU path:
// encodeNative, renderer stdout piped into FFmpeg). Alternating rounds, medians. Usage: bun tools/perf/production-wgpu.ts [rounds]
import {mkdtempSync, rmSync, statSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {prepare, createRenderer, frameCount} from '../../src/production/index'
import {createBuiltins} from '../../src/production/encoders'
import {nativeGpu, renderNative, encodeNative} from '../../src/production/wgpu'

const rounds = Number(process.argv[2] ?? 3)
const info = await nativeGpu()
if (!info) throw Error('Build native/wgpu first: cargo build --release --manifest-path native/wgpu/Cargo.toml')
const scene = prepare({segments: 384, width: 1920, height: 1080, seed: 38, fps: 30, seconds: 8})
const frames = Array.from({length: frameCount(scene.settings)}, (_, i) => i)
const t: Record<string, number[]> = {}
const add = (k: string, v: number) => (t[k] ??= []).push(v)
const dir = mkdtempSync(join(tmpdir(), 'orbcraft-wgpu-'))
const codec = ['-c:v', 'libx264', '-crf', '17', '-pix_fmt', 'yuv420p', '-movflags', '+faststart']
try {
  for (let r = 0; r < rounds; r++) {
    let s = performance.now()
    const renderer = createRenderer(scene)
    const out = new Uint8ClampedArray(1920 * 1080 * 4)
    for (const f of frames.slice(0, 60)) renderer.renderInto(out, f)
    add('cpu.frameMs', (performance.now() - s) / 60)
    s = performance.now()
    let n = 0
    await renderNative(scene, frames, () => {n++})
    if (n !== frames.length) throw Error('lost frames')
    add('wgpu.clipMs (240 frames incl. startup)', performance.now() - s)
    add('wgpu.frameMs', (performance.now() - s) / frames.length)
    s = performance.now()
    await renderNative(scene, [0], () => {})
    add('wgpu.startupMs (1 frame)', performance.now() - s)
    const cpu = createBuiltins({gpu: 'cpu'}).mp4, gpu = createBuiltins().mp4
    const cpuNv = createBuiltins({gpu: 'cpu', video: 'h264_nvenc'}).mp4, gpuNv = createBuiltins({video: 'h264_nvenc'}).mp4
    for (const [name, run] of [
      ['e2e.cpu-threads+nvenc', (path: string) => cpuNv.write({scene, renderer: createRenderer(scene), path})],
      ['e2e.wgpu+nvenc', (path: string) => gpuNv.write({scene, renderer: createRenderer(scene), path})],
      ['e2e.cpu-threads+ffmpeg', (path: string) => cpu.write({scene, renderer: createRenderer(scene), path})],
      ['e2e.wgpu+ffmpeg', (path: string) => gpu.write({scene, renderer: createRenderer(scene), path})],
      ['e2e.wgpu+ffmpeg-direct', (path: string) => encodeNative(scene, path, codec)],
    ] as const) {
      const path = join(dir, name + r + '.mp4')
      s = performance.now()
      await run(path)
      add(name + 'Ms', performance.now() - s)
      add(name + '.bytes', statSync(path).size)
    }
  }
} finally {rmSync(dir, {recursive: true, force: true})}
const median = (v: number[]) => +v.slice().sort((a, b) => a - b)[v.length >> 1].toFixed(2)
console.log(JSON.stringify({adapter: info, resolution: [1920, 1080], segments: 384, frames: frames.length, rounds,
  medians: Object.fromEntries(Object.entries(t).map(([k, v]) => [k, median(v)]))}, null, 1))
