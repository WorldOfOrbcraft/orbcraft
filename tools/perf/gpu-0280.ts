import {mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'

// The GPU raster layers of src/gpu/layers.ts (docs/gpu-0280.md), each saving against what it replaces, in a real
// browser: batching (one pass for up to 8 layers against one pass per layer), local update (the changed rectangle
// against the whole raster), idle frames (skipped against redrawn) and repeated setLayers (the texture kept against
// uploaded again). Every pair alternates for ROUNDS rounds and each number is a median. The result says which
// renderer ran: a software rasteriser (SwiftShader) is a simulation of a GPU and its times say little about one.
// Usage: bun tools/perf/gpu-0280.ts [rounds] [--software]   (default: the machine's GPU through ANGLE)
const root = fileURLToPath(new URL('../../', import.meta.url)).replaceAll('\\', '/')

/**
 * The layers module and the inverses it is asked for, bundled as one browser script that sets `window.orbcraftGpu`
 * (`createGpuMapLayers` and `inverses`). Shared with tests/unit/gpu-0280-browser.spec.ts.
 */
export async function bundleLayers(ids: readonly string[] = ['equirectangular', 'equal-earth', 'mercator']) {
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-gpu0280-'))
  try {
    const file = join(work, 'entry.ts')
    writeFileSync(file, [
      `import {createGpuMapLayers} from '${root}src/gpu/layers.ts'`,
      ...ids.map((id, i) => `import {inverse as i${i}} from '${root}src/gpu/by-id/${id}.ts'`),
      `;(window as any).orbcraftGpu = {createGpuMapLayers, inverses: {${ids.map((id, i) => `'${id}': i${i}`).join(',')}}}`,
    ].join('\n'))
    const result = await Bun.build({entrypoints: [file], target: 'browser', format: 'iife', minify: false})
    if (!result.success) throw Error(result.logs.join('\n'))
    return await result.outputs[0].text()
  } finally {rmSync(work, {recursive: true, force: true})}
}
/** The arguments that start Chromium on the machine's GPU, or on SwiftShader (a software simulation). */
export const chromiumArgs = (software: boolean) => software
  ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
  : ['--enable-gpu', ...(process.platform === 'win32' ? ['--use-angle=d3d11'] : [])]

async function main() {
  const rounds = Number(process.argv.find(a => /^\d+$/.test(a)) ?? 5), software = process.argv.includes('--software')
  const script = await bundleLayers()
  const browser = await chromium.launch({args: chromiumArgs(software)})
  try {
    const page = await browser.newPage()
    page.on('console', m => console.error(m.text()))
    await page.setContent('<!doctype html><body></body>')
    await page.addScriptTag({content: script})
    const result = await page.evaluate(async ({rounds, software}) => {
      const {createGpuMapLayers, inverses} = (window as any).orbcraftGpu
      const median = (v: number[]) => +v.slice().sort((a, b) => a - b)[v.length >> 1].toFixed(4)
      const note: Record<string, unknown> = {rounds}
      const sync = (gl: WebGL2RenderingContext) => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4))
      function open(width: number, height: number, options: object = {}) {
        const canvas = Object.assign(document.createElement('canvas'), {width, height})
        const layers = createGpuMapLayers(canvas, inverses['equal-earth'], options)
        const gl = canvas.getContext('webgl2') as WebGL2RenderingContext
        if (!note.renderer) {
          const debug = gl.getExtension('WEBGL_debug_renderer_info')
          note.renderer = String(gl.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : gl.RENDERER))
        }
        return {layers, gl, canvas, viewport: {width, height}}
      }
      const noise = (w: number, h: number, seed: number) => {
        const data = new Uint8Array(w * h * 4)
        for (let i = 0; i < data.length; i++) data[i] = ((i * 2654435761 + seed * 40503) >>> 24) & 255
        for (let i = 3; i < data.length; i += 4) data[i] = 200
        return {width: w, height: h, data}
      }
      const timed = (gl: WebGL2RenderingContext, frames: number, step: (i: number) => void) => {
        step(-1); sync(gl)
        const start = performance.now()
        for (let i = 0; i < frames; i++) step(i)
        sync(gl)
        return (performance.now() - start) / frames
      }
      const [W, H] = software ? [640, 360] : [3840, 2160], frames = software ? 4 : 60
      // The world fills the canvas width (256 · 2^zoom pixels), so that the inverse runs for nearly every pixel.
      const zoom = Math.log2(W / 256) - .02
      note.canvas = [W, H]; note.zoom = +zoom.toFixed(2)

      // A. Batching: K full-world rasters, the camera moving every frame so that nothing is skipped.
      const batching: Record<string, {perFramePassMs: Record<string, number[]>; draws: Record<string, number>; binds: Record<string, number>}> = {}
      for (const K of [2, 4, 8]) {
        const rasters = Array.from({length: K}, (_, i) => noise(1024, 512, i))
        const row = batching[K] = {perFramePassMs: {single: [], batched: []} as Record<string, number[]>, draws: {} as Record<string, number>, binds: {} as Record<string, number>}
        for (let r = 0; r < rounds; r++) for (const mode of r % 2 ? ['batched', 'single'] : ['single', 'batched']) {
          const {layers, gl, viewport} = open(W, H, {batchSize: mode === 'single' ? 1 : 8})
          layers.setLayers(rasters.map((raster: unknown, i: number) => ({id: 'l' + i, raster, bounds: [-180, -90, 180, 90], opacity: .5})))
          layers.render({longitude: 0, latitude: 20, zoom}, viewport)
          layers.resetStats()
          row.perFramePassMs[mode].push(timed(gl, frames, i => layers.render({longitude: i * .37, latitude: 20, zoom}, viewport)))
          row.draws[mode] = layers.stats.draws / (layers.stats.frames || 1)
          row.binds[mode] = layers.stats.textureBinds / (layers.stats.frames || 1)
          layers.dispose(); gl.getExtension('WEBGL_lose_context')?.loseContext()
        }
      }
      note.batching = Object.fromEntries(Object.entries(batching).map(([K, v]) => [K, {
        singleMs: median(v.perFramePassMs.single), batchedMs: median(v.perFramePassMs.batched),
        speedup: +(median(v.perFramePassMs.single) / median(v.perFramePassMs.batched)).toFixed(2), drawsPerFrame: v.draws, textureBindsPerFrame: v.binds,
      }]))

      // B. A 64 × 64 edit of one big raster per frame: the rectangle against the whole raster.
      {
        const [w, h] = software ? [2048, 1024] : [4096, 2048], raster = noise(w, h, 7)
        const times: Record<string, number[]> = {rect: [], whole: []}, bytes: Record<string, number> = {}
        for (let r = 0; r < rounds; r++) for (const mode of r % 2 ? ['rect', 'whole'] : ['whole', 'rect']) {
          const {layers, gl, viewport} = open(W, H)
          layers.setLayers([{id: 'big', raster, bounds: [-180, -90, 180, 90]}])
          layers.render({longitude: 0, latitude: 0, zoom}, viewport)
          layers.resetStats()
          times[mode].push(timed(gl, frames * 2, i => {
            const x = (Math.max(i, 0) * 97) % (w - 64), y = (Math.max(i, 0) * 53) % (h - 64)
            for (let row = 0; row < 64; row++) raster.data.fill((i * 31) & 255, ((y + row) * w + x) * 4, ((y + row) * w + x + 64) * 4)
            layers.invalidate('big', mode === 'rect' ? {x, y, width: 64, height: 64} : undefined)
            layers.render({longitude: 0, latitude: 0, zoom}, viewport, {force: true})
          }))
          bytes[mode] = layers.stats.uploadedBytes / layers.stats.frames
          layers.dispose(); gl.getExtension('WEBGL_lose_context')?.loseContext()
        }
        note.localEdit = {raster: [w, h], editPixels: [64, 64], rectMs: median(times.rect), wholeMs: median(times.whole),
          speedup: +(median(times.whole) / median(times.rect)).toFixed(2), uploadedBytesPerFrame: bytes}
      }

      // C. Idle frames: 8 layers, nothing changes. `force` draws as a buffer that is not kept would have to.
      {
        const rasters = Array.from({length: 8}, (_, i) => noise(512, 256, i)), n = 200
        const times: Record<string, number[]> = {skipped: [], redrawn: []}
        for (let r = 0; r < rounds; r++) for (const mode of r % 2 ? ['skipped', 'redrawn'] : ['redrawn', 'skipped']) {
          const {layers, gl, viewport} = open(W, H)
          layers.setLayers(rasters.map((raster: unknown, i: number) => ({id: 'l' + i, raster, bounds: [-180, -90, 180, 90], opacity: .5})))
          const camera = {longitude: 10, latitude: 20, zoom}
          layers.render(camera, viewport)
          times[mode].push(timed(gl, n, () => layers.render(camera, viewport, {force: mode === 'redrawn'})))
          layers.dispose(); gl.getExtension('WEBGL_lose_context')?.loseContext()
        }
        note.idle = {layers: 8, skippedMs: median(times.skipped), redrawnMs: median(times.redrawn), speedup: +(median(times.redrawn) / median(times.skipped)).toFixed(1)}
      }

      // D. A page that calls setLayers on every render with new layer objects on rasters that did not change.
      {
        const rasters = Array.from({length: 8}, (_, i) => noise(1024, 512, i)), uploads: Record<string, number> = {}
        const times: Record<string, number[]> = {kept: [], reuploaded: []}
        for (let r = 0; r < rounds; r++) for (const mode of r % 2 ? ['kept', 'reuploaded'] : ['reuploaded', 'kept']) {
          const {layers, gl, viewport} = open(W, H)
          let revision = 0
          const set = () => layers.setLayers(rasters.map((raster: unknown, i: number) => ({id: 'l' + i, raster, bounds: [-180, -90, 180, 90], opacity: .5, revision: mode === 'kept' ? 0 : ++revision})))
          set(); layers.render({longitude: 0, latitude: 20, zoom}, viewport)
          layers.resetStats()
          times[mode].push(timed(gl, frames, i => {set(); layers.render({longitude: i * .37, latitude: 20, zoom}, viewport)}))
          uploads[mode] = layers.stats.uploadedBytes / layers.stats.frames
          layers.dispose(); gl.getExtension('WEBGL_lose_context')?.loseContext()
        }
        note.setLayersEveryFrame = {layers: 8, raster: [1024, 512], keptMs: median(times.kept), reuploadedMs: median(times.reuploaded),
          speedup: +(median(times.reuploaded) / median(times.kept)).toFixed(2), uploadedBytesPerFrame: uploads}
      }
      return note
    }, {rounds, software})
    const hardware = !/swiftshader|llvmpipe|software|basic render/i.test(String(result.renderer))
    console.log(JSON.stringify({...result, hardware, simulated: !hardware, chromium: browser.version(), platform: process.platform}, null, 2))
  } finally {await browser.close()}
}
if (import.meta.main) await main()
