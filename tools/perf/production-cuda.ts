// CUDA backend against the Rust CPU reference: surface, still, GLB, stage profile
// and 8-second turntables (Rust CPU + libx264 vs CUDA + NVENC, zero-copy and
// pinned FFmpeg), plus concurrent NVENC jobs. Rounds alternate CPU and CUDA;
// every number is the median of the rounds.
//
//   bun tools/perf/production-cuda.ts [--rounds 3] [--quick] [--json out.jsonl]
import {mkdtempSync, rmSync, statSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createRenderer, glb, prepare, type Production} from '../../src/production'
import {builtins} from '../../src/production/encoders'
import {loadCudaAddon} from '../../src/native/cuda'
import {cameraAt, createCudaRenderer, encodeCudaVideo, lightTable, prepareCuda, probeCuda} from '../../src/production/cuda'

const argv = process.argv.slice(2)
const flag = (name: string) => argv.includes(name)
const option = (name: string, fallback: string) => { const i = argv.indexOf(name); return i >= 0 ? argv[i+1] : fallback }
const rounds = Number(option('--rounds', '3'))
const quick = flag('--quick')
const probe = probeCuda()
if (!probe.available) throw Error('CUDA unavailable: ' + probe.reason)
const addon = loadCudaAddon().addon!
const median = (v: number[]) => [...v].sort((a, b) => a-b)[v.length >> 1]
const time = async (f: () => unknown) => { const t = performance.now(); await f(); return performance.now()-t }
const rows: Record<string, unknown>[] = []
const report = (row: Record<string, unknown>) => { rows.push(row); console.log(JSON.stringify(row)) }
const dir = mkdtempSync(join(tmpdir(), 'orbcraft-cuda-perf-'))
let file = 0
const out = (ext: string) => join(dir, `${file++}.${ext}`)

console.log(JSON.stringify({device: probe.device, driver: probe.driverVersion, ptx: probe.ptx, nvenc: probe.nvenc, rounds, cpu: navigator.hardwareConcurrency}))

try {
  // Surface: prepare() (Rust/WASM kernels) vs prepareCuda() (device build + download).
  for (const segments of [256, 768]) {
    const input = {segments, seed: 38, edits: [{longitude: 20, latitude: 10, radiusM: 900000, strengthM: 2500, mode: 'raise' as const}]}
    prepareCuda(input).dispose()
    const cpu: number[] = [], gpu: number[] = [], glbCpu: number[] = [], glbGpu: number[] = []
    for (let i = 0; i < rounds*2; i++) {
      let scene: Production | undefined
      cpu.push(await time(() => { scene = prepare(input) }))
      glbCpu.push(await time(() => glb(scene!)) + cpu.at(-1)!)
      let device: ReturnType<typeof prepareCuda> | undefined
      gpu.push(await time(() => { device = prepareCuda(input) }))
      glbGpu.push(await time(() => glb(device!)) + gpu.at(-1)!)
      device!.dispose()
    }
    report({case: 'surface', segments, vertices: 2+segments*(segments/2-1), cpuMs: median(cpu), cudaMs: median(gpu), speedup: median(cpu)/median(gpu)})
    report({case: 'glb', segments, cpuMs: median(glbCpu), cudaMs: median(glbGpu), speedup: median(glbCpu)/median(glbGpu)})
  }

  const sizes = quick ? [[1920, 1080]] : [[1920, 1080], [3840, 2160]]
  for (const [width, height] of sizes) {
    const scene = prepare({segments: 384, seed: 38, width, height, fps: 30, seconds: 8, background: 'space'})
    // Still frame: owned RGBA on the host, same as render().
    const cpuRenderer = createRenderer(scene), cudaRenderer = createCudaRenderer(scene)
    const frame = new Uint8ClampedArray(width*height*4)
    cpuRenderer.renderInto(frame, 0); cudaRenderer.renderInto(frame, 0)
    const cpu: number[] = [], gpu: number[] = []
    for (let i = 0; i < rounds*4; i++) {
      cpu.push(await time(() => cpuRenderer.renderInto(frame, i)))
      gpu.push(await time(() => cudaRenderer.renderInto(frame, i)))
    }
    cudaRenderer.dispose()
    report({case: 'still', width, height, segments: 384, cpuMs: median(cpu), cudaMs: median(gpu), speedup: median(cpu)/median(gpu)})
    const surface = addon.CudaSurface.upload(scene.mesh.positions, scene.mesh.normals, scene.mesh.colors, scene.mesh.indices, scene.extentM)
    report({case: 'stages', width, height, ...addon.profile(surface, width, height, cameraAt(scene, 0, width, height), lightTable(), 38, 1, 21)})
    surface.dispose()

    // 8 s turntable at 30 fps = 240 frames, end to end into an MP4.
    const frames = 240
    const runs: Record<string, number[]> = {cpu: [], nvenc: [], ffmpeg: [], hevc: []}
    const bytes: Record<string, number> = {}
    for (let i = 0; i < rounds; i++) {
      let path = out('mp4')
      if (!quick || width === 1920) {
        runs.cpu.push(await time(() => builtins.mp4.write({scene, path, renderer: createRenderer(scene)})))
        bytes.cpu = statSync(path).size
      }
      path = out('mp4')
      runs.nvenc.push(await time(() => encodeCudaVideo(scene, path, {codec: 'h264'})))
      bytes.nvenc = statSync(path).size
      path = out('mp4')
      runs.ffmpeg.push(await time(() => encodeCudaVideo(scene, path, {codec: 'h264', mode: 'ffmpeg'})))
      bytes.ffmpeg = statSync(path).size
      if (probe.nvenc.includes('hevc')) {
        path = out('mp4')
        runs.hevc.push(await time(() => encodeCudaVideo(scene, path, {codec: 'hevc'})))
        bytes.hevc = statSync(path).size
      }
    }
    const cpuMs = runs.cpu.length ? median(runs.cpu) : NaN
    for (const [name, list] of Object.entries(runs)) if (list.length) report({case: 'turntable', encoder: name === 'cpu' ? 'rust+libx264' :
      name === 'nvenc' ? 'cuda+nvenc h264 (VRAM)' : name === 'ffmpeg' ? 'cuda+pinned+ffmpeg h264_nvenc' : 'cuda+nvenc hevc (VRAM)',
      width, height, frames, ms: median(list), fps: frames/median(list)*1000, bytes: bytes[name], speedup: cpuMs/median(list)})

    // Batch: concurrent NVENC jobs (one stream and one encoder session each).
    if (width === 1920) for (const jobs of [1, 2, 4]) {
      const list: number[] = []
      for (let i = 0; i < rounds; i++) list.push(await time(() => Promise.all(Array.from({length: jobs}, () => encodeCudaVideo(scene, out('mp4'))))))
      report({case: 'batch', width, height, jobs, ms: median(list), framesPerSecond: jobs*frames/median(list)*1000})
    }
  }

  // Long batch: device memory must not grow.
  const [free0] = addon.memory()
  for (let i = 0; i < (quick ? 20 : 100); i++) {
    const s = prepareCuda({segments: 384, width: 1280, height: 720})
    const r = createCudaRenderer(s)
    r.render(0); r.dispose(); s.dispose()
  }
  Bun.gc(true)
  const [free1] = addon.memory()
  report({case: 'leak', cycles: quick ? 20 : 100, freeBeforeMiB: free0/2**20, freeAfterMiB: free1/2**20, deltaMiB: (free0-free1)/2**20})
} finally { rmSync(dir, {recursive: true, force: true}) }

const json = option('--json', '')
if (json) writeFileSync(json, rows.map(r => JSON.stringify(r)).join('\n') + '\n')
