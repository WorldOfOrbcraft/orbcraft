// CUDA backend: shared contract (always) and parity with the Rust CPU reference
// (only where probeCuda() reports a usable device). Tolerances:
//   surface (elevations, positions, normals, colours, indices): bit-exact
//   disc pixels (transparent and space backgrounds): bit-exact
//   space background: bit-exact against spacePixel(), the integer-hash star
//     field of gpu.ts. The Rust CPU still draws an LCG star field (audit group
//     10); background pixels are therefore compared to the contract, not to it.
//   NVENC video: lossy; decoded frames must reach 34 dB PSNR against the CPU frame.
import {expect, test} from 'bun:test'
import {execFileSync, spawnSync} from 'node:child_process'
import {existsSync, mkdtempSync, readFileSync, rmSync, statSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createRenderer, prepare} from '../../src/production'
import {visitFaces} from '../../src/production/topology'
import {createProducer} from '../../src/production/node'
import {loadCudaAddon} from '../../src/native/cuda'
import {architectures, check as checkPtx} from '../../native/cuda/build'
import {
  cameraAt, createCudaRenderer, cudaExporters, editTable, encodeCudaVideo, lightTable, prepareCuda, probeCuda,
  productionLight, selectRenderer, spacePixel, surfaceAngles,
} from '../../src/production/cuda'

const probe = probeCuda()
const cuda = probe.available
const hasFfmpeg = spawnSync('ffmpeg', ['-version'], {stdio: 'ignore'}).status === 0
const edits = [
  {longitude: 20, latitude: 10, radiusM: 900000, strengthM: 2500, mode: 'raise' as const},
  {longitude: -40, latitude: -5, radiusM: 600000, strengthM: 1000, mode: 'flatten' as const, targetM: 0},
  {longitude: 170, latitude: 60, radiusM: 400000, strengthM: 800, mode: 'lower' as const},
]

test('light and star contract matches the WebGL2 shader constants', () => {
  // Pinned until src/production/light.ts lands (gpu line); the numbers are the literals of gpu.ts.
  const shader = readFileSync(new URL('../../src/production/gpu.ts', import.meta.url), 'utf8')
  for (const literal of ['-.68,.44,.586', '.13+1.03*sqrt(sun)', '85.,149.,218.', '-.382,.247,.89', '90.*pow', '),60.)',
    'color.r*1.5', '.13+.87*sun', '6500000u', '35.+float(h&127u)', 'vec3(3.,7.,17.)', 'glow*vec3(10.,32.,64.)', '1.+18.*abs'])
    expect(shader.replaceAll(' ', '')).toContain(literal.replaceAll(' ', ''))
  expect([...lightTable()]).toEqual([-.68, .44, .586, .13, 1.03, 85, 149, 218, .13, .87, -.382, .247, .89, 90, 1.5,
    3, 7, 17, 10, 32, 64, 18, 35, 60, 6500000, 127])
  expect(Object.isFrozen(productionLight)).toBe(true)
  // hash(0) = 0 draws the brightest-base star; glow = 1/(1+18*7).
  expect(spacePixel(0, 0, 4, 4, 1, 0)).toEqual([38, 42, 53, 255])
})

test('committed PTX matches its kernel source and covers Turing to Blackwell', () => {
  expect(() => checkPtx()).not.toThrow()
  expect(architectures).toContain('compute_120')
  for (const arch of architectures) {
    const ptx = readFileSync(new URL(`../../native/cuda/ptx/production.${arch}.ptx`, import.meta.url), 'utf8')
    expect(ptx).toContain(`.target sm_${arch.slice(8)}`)
    for (const kernel of ['surface_generate', 'surface_brush', 'surface_paint', 'surface_positions', 'surface_normals', 'sky', 'project',
      'raster_depth', 'raster_resolve', 'rgba_to_nv12']) expect(ptx).toContain(`.entry ${kernel}(`)
  }
})

test('host tables follow kernel.ts and scene.ts conventions', () => {
  const angles = surfaceAngles(8)
  expect(angles.length).toBe(26)
  expect(angles[0]).toBeCloseTo(0) // sin(-180°)
  expect(angles[1]).toBe(-1)
  expect(angles[2*8]).toBe(1) // sin(90°): north pole first
  expect(angles[2*12]).toBeCloseTo(-1)
  const table = editTable(prepare({segments: 12, edits}).settings)
  expect(table.length).toBe(24)
  expect([table[7], table[15], table[23]]).toEqual([0, 2, 1])
  expect(table[6+8]).toBe(0)
  const scene = prepare({segments: 12, width: 64, height: 40})
  const camera = cameraAt(scene, 0, 64, 40)
  expect(camera[4]).toBeCloseTo(40*scene.settings.fill/2)
  expect(camera[5]).toBeCloseTo(camera[4]/scene.extentM)
})

test('probe is honest and never throws', () => {
  expect(typeof probe.available).toBe('boolean')
  if (!probe.available) {
    expect(probe.reason).toBeTruthy()
    expect(probe.nvenc).toEqual([])
  } else {
    expect(probe.device).toBeTruthy()
    expect(probe.ptx).toMatch(/^compute_\d+$/)
    expect(probe.addon && existsSync(probe.addon)).toBe(true)
  }
})

test('disabled or missing CUDA falls back to the Rust CPU path and says why', () => {
  const script = `import {prepareCuda,selectRenderer,probeCuda} from './src/production/cuda'
    const s = prepareCuda({segments:24,width:48,height:32}); const r = selectRenderer(s)
    console.log(JSON.stringify({p: probeCuda(), backend: s.backend, renderer: r.backend, reason: r.reason, frame: r.render(0).length}))`
  const out = execFileSync(process.execPath, ['-e', script], {env: {...process.env, ORBCRAFT_CUDA: '0'}, encoding: 'utf8'})
  const result = JSON.parse(out.trim().split('\n').at(-1)!)
  expect(result.p.available).toBe(false)
  expect(result.p.reason).toContain('ORBCRAFT_CUDA=0')
  expect([result.backend, result.renderer]).toEqual(['cpu', 'cpu'])
  expect(result.reason).toContain('ORBCRAFT_CUDA=0')
  expect(result.frame).toBe(48*32*4)
  expect(() => selectRenderer(prepare({segments: 12, width: 32, height: 32}), {backend: 'cpu'}).render()).not.toThrow()
})

test.skipIf(!cuda)('device surface is bit-exact with prepare() for generated, brushed, sampled and painted terrain', () => {
  const cases: [Parameters<typeof prepare>[0], Parameters<typeof prepare>[2]?][] = [
    [{segments: 96, seed: 7}],
    [{segments: 384, seed: 38, edits}],
    [{segments: 64, seed: 3, edits}, {sample: (lon, lat) => lat > 80 ? null : 3000*Math.sin(lon*Math.PI/90)*Math.cos(lat*Math.PI/180)}],
    [{segments: 48, seed: 1, palette: 'ice'} as never, {color: h => h > 0 ? 0x335522 : 0x112266}],
  ]
  for (const [input, options] of cases) {
    const cpu = prepare(input, undefined, options), gpu = prepareCuda(input, undefined, options)
    try {
      expect(gpu.backend).toBe('cuda')
      expect(gpu.extentM).toBe(cpu.extentM)
      expect(gpu.missing).toBe(cpu.missing)
      expect(gpu.source).toBe(cpu.source)
      for (const key of ['positions', 'normals', 'colors', 'indices'] as const) expect(gpu.mesh[key]).toEqual(cpu.mesh[key])
      expect(Array.from(gpu.elevations!, v => Number.isNaN(v) ? null : v)).toEqual(Array.from(cpu.elevations!, v => Number.isNaN(v) ? null : v))
    } finally { gpu.dispose() }
  }
})

test.skipIf(!cuda)('device mesh topology equals visitFaces', () => {
  const gpu = prepareCuda({segments: 32})
  try {
    const expected: number[] = []
    visitFaces(32, (a, b, c) => expected.push(a, b, c))
    expect(Array.from(gpu.mesh.indices)).toEqual(expected)
  } finally { gpu.dispose() }
})

test.skipIf(!cuda)('GPU palette table matches the host linear blend', () => {
  const palette = {colors: [0x0a1e50, 0x2266aa, 0xd8c890, 0x3a7a3a, 0xffffff], stops: [-6000, 0, 50, 1500, 5000]}
  const gpu = prepareCuda({segments: 96, seed: 11}, undefined, {palette})
  try {
    const host = prepare({segments: 96, seed: 11}, undefined, {color(h) {
      const {colors, stops} = palette
      let k = 1
      while (k < stops.length-1 && h > stops[k]) k++
      const t = Math.max(0, Math.min(1, (h-stops[k-1])/(stops[k]-stops[k-1])))
      let rgb = 0
      for (const shift of [16, 8, 0]) rgb |= Math.trunc(((colors[k-1] >> shift) & 255)*(1-t) + ((colors[k] >> shift) & 255)*t) << shift
      return rgb
    }})
    expect(gpu.mesh.colors).toEqual(host.mesh.colors)
    expect(() => prepareCuda({segments: 12}, undefined, {palette: {colors: [1], stops: [0]}})).toThrow(RangeError)
  } finally { gpu.dispose() }
})

test.skipIf(!cuda)('frames match the Rust CPU renderer: disc bit-exact, background bit-exact with spacePixel', () => {
  for (const settings of [
    {segments: 96, width: 320, height: 200, seed: 7},
    {segments: 192, width: 642, height: 358, seed: 5, path: [{at: 0, longitude: 150, latitude: 20, fill: .7}, {at: 1, longitude: 210, latitude: -60, fill: 1}], fps: 4, seconds: 1},
  ]) {
    const space = prepare({...settings, background: 'space'}), clear = {...space, settings: {...space.settings, background: 'transparent' as const}}
    const {width, height} = space.settings
    for (const frame of [0, 3]) {
      const cpuSpace = createRenderer(space).render(frame), cpuClear = createRenderer(clear).render(frame)
      const gs = createCudaRenderer(space), gc = createCudaRenderer(clear)
      const gpuSpace = gs.render(frame), gpuClear = gc.render(frame)
      gs.dispose(); gc.dispose()
      expect(gpuClear).toEqual(cpuClear)
      const radius = cameraAt(space, frame, width, height)[4]
      let disc = 0, background = 0
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const i = 4*(y*width+x)
        const want = gpuClear[i+3] ? cpuSpace.subarray(i, i+4) : spacePixel(x, y, width, height, radius, space.settings.seed)
        if (gpuClear[i+3]) disc++; else background++
        if (gpuSpace[i] !== want[0] || gpuSpace[i+1] !== want[1] || gpuSpace[i+2] !== want[2] || gpuSpace[i+3] !== want[3])
          throw Error(`pixel ${x},${y}: ${[...gpuSpace.subarray(i, i+4)]} != ${[...want]}`)
      }
      expect(disc).toBeGreaterThan(1000)
      expect(background).toBeGreaterThan(1000)
    }
  }
})

test.skipIf(!cuda)('renderer validates inputs and selectRenderer prefers CUDA', () => {
  const scene = prepare({segments: 24, width: 64, height: 48})
  expect(() => createCudaRenderer(scene, 0, 10)).toThrow(RangeError)
  const r = selectRenderer(scene)
  try {
    expect(r.backend).toBe('cuda')
    expect(() => r.renderInto(new Uint8ClampedArray(3))).toThrow(RangeError)
    const out = new Uint8ClampedArray(64*48*4)
    expect(r.renderInto(out, 0)).toBe(out)
  } finally { r.dispose() }
  expect(selectRenderer(scene, {backend: 'cpu'}).backend).toBe('cpu')
})

test.skipIf(!cuda)('device memory returns to baseline after many surfaces and renderers', () => {
  const addon = loadCudaAddon().addon!
  const cycle = () => {
    const s = prepareCuda({segments: 256, seed: 2, width: 1280, height: 720})
    const r = createCudaRenderer(s)
    r.render(0)
    r.dispose()
    s.dispose()
    s.dispose() // idempotent
  }
  cycle()
  Bun.gc(true)
  const [before] = addon.memory()
  for (let i = 0; i < 40; i++) cycle()
  Bun.gc(true)
  const [after] = addon.memory()
  // Other processes share the GPU; 40 leaked cycles would hold >300 MB.
  expect(before - after).toBeLessThan(48*2**20)
})

function decode(path: string, width: number, height: number) {
  return new Uint8Array(execFileSync('ffmpeg', ['-v', 'error', '-i', path, '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'], {maxBuffer: 1 << 28}))
    .subarray(0, width*height*4)
}
function psnr(a: ArrayLike<number>, b: ArrayLike<number>) {
  let sum = 0, n = 0
  for (let i = 0; i < a.length; i++) if (i % 4 !== 3) { const d = a[i]-b[i]; sum += d*d; n++ }
  return 10*Math.log10(255*255/(sum/n || 1e-9))
}
function frames(path: string) {
  return Number(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames',
    '-of', 'csv=p=0', path], {encoding: 'utf8'}).trim())
}

test.skipIf(!cuda || !hasFfmpeg || !probe.nvenc.includes('h264'))('NVENC zero-copy and FFmpeg paths encode every frame faithfully', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'orbcraft-cuda-'))
  try {
    const scene = prepare({segments: 128, width: 320, height: 192, fps: 10, seconds: 1, seed: 9, background: 'space'})
    const native = createCudaRenderer(scene), reference = native.render(0)
    native.dispose()
    for (const [codec, mode, file] of [['h264', 'nvenc', 'a.mp4'], ['h264', 'ffmpeg', 'b.mp4'], ['h264', 'nvenc', 'c.h264'],
      ['hevc', 'nvenc', 'd.mkv'], ['av1', 'nvenc', 'e.mp4']] as const) {
      if (!probe.nvenc.includes(codec)) continue
      const path = join(dir, file)
      const stats = await encodeCudaVideo(scene, path, {codec, mode})
      expect(stats.frames).toBe(10)
      expect(stats.backend).toBe('cuda')
      expect(statSync(path).size).toBeGreaterThan(1000)
      expect(frames(path)).toBe(10)
      expect(psnr(decode(path, 320, 192), reference)).toBeGreaterThan(34)
      expect(existsSync(path + '.h264.part')).toBe(false)
    }
    await expect(encodeCudaVideo(scene, join(dir, 'a.mp4'))).rejects.toThrow()
    await expect(encodeCudaVideo(scene, join(dir, 'x.mp4'), {quality: 99})).rejects.toThrow(RangeError)
  } finally { rmSync(dir, {recursive: true, force: true}) }
})

test.skipIf(!cuda || !hasFfmpeg)('cudaExporters plug into createProducer and report their backend', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'orbcraft-cuda-produce-'))
  try {
    const produce = createProducer(cudaExporters)
    await produce([{name: 'demo', settings: {segments: 48, width: 160, height: 96, fps: 6, seconds: 1}, formats: ['nvenc', 'cuda-png']}], dir)
    const manifest = JSON.parse(readFileSync(join(dir, 'demo', 'manifest.json'), 'utf8'))
    expect(manifest.metadata['planet-cuda.png'].backend).toBe('cuda')
    expect(manifest.metadata['planet-nvenc.mp4'].backend).toBe(probe.nvenc.includes('h264') ? 'cuda' : 'cpu')
    expect(frames(join(dir, 'demo', 'planet-nvenc.mp4'))).toBe(6)
  } finally { rmSync(dir, {recursive: true, force: true}) }
})
