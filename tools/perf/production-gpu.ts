import {chromium} from '@playwright/test'
import {createServer} from 'vite'
import {freePort} from '../../src/site/ports'

// GPU production at 1080p, 8 s turntable (240 frames at 30 fps), 384 segments: upload, draw, readback, encode and end
// to end, for the 0.22 path (float vertices, preserved buffer, sync readPixels, real-time MediaRecorder) and the 0.23
// paths (compact vertices, PBO + fence pipeline, WebCodecs offline encode, WebGPU). Modes alternate for `ROUNDS`
// rounds and each number is the median. Usage: bun tools/perf/production-gpu.ts [rounds] [--skip-recorder]
const ROUNDS = Number(process.argv.find(a => /^\d+$/.test(a)) ?? 5)
const recorder = !process.argv.includes('--skip-recorder')
const server = await createServer({configFile:false,publicDir:false,optimizeDeps:{noDiscovery:true},server:{host:'127.0.0.1',port:await freePort()}})
try {
  await server.listen()
  // Playwright's Windows headless shell ships without dxcompiler.dll, so Dawn falls back to FXC (see docs/gpu-0230.md).
  const browser = await chromium.launch({args:['--enable-gpu',...(process.platform === 'win32' ? ['--use-angle=d3d11','--disable-dawn-features=use_dxc'] : [])]})
  try {
    const page = await browser.newPage()
    const url = new URL('/benchmark',server.resolvedUrls!.local[0]).href
    await page.route(url,route => route.fulfill({contentType:'text/html',body:'<!doctype html><body></body>'}))
    await page.goto(url)
    page.on('console',m => console.error(m.text()))
    const result = await page.evaluate(async ({ROUNDS,recorder}) => {
      const {prepare}: typeof import('../../src/production') = await import(String('/src/production/scene.ts'))
      const {createGpuRenderer}: typeof import('../../src/production/gpu') = await import(String('/src/production/gpu.ts'))
      const wc: typeof import('../../src/production/webcodecs') = await import(String('/src/production/webcodecs.ts'))
      const wg: typeof import('../../src/production/webgpu') = await import(String('/src/production/webgpu.ts'))
      const median = (v: number[]) => +v.slice().sort((a,b) => a-b)[v.length>>1].toFixed(3)
      const W = 1920, H = 1080, FRAMES = 240
      const settings = {segments:384,width:W,height:H,seed:38,fps:30,seconds:8}
      const t = {} as Record<string,number[]>
      const add = (k: string, v: number) => (t[k] ??= []).push(v)
      const info: Record<string,unknown> = {resolution:[W,H],segments:384,frames:FRAMES,rounds:ROUNDS}
      const finish = (gl: WebGL2RenderingContext) => {const p = new Uint8Array(4); gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,p)}
      for (let round = 0; round < ROUNDS; round++) {
        let s = performance.now()
        const scene = prepare(settings)
        add('prepareMs',performance.now()-s)
        for (const vertices of ['float','compact'] as const) {
          const canvas = Object.assign(document.createElement('canvas'),{width:W,height:H})
          s = performance.now()
          const device = createGpuRenderer(canvas,scene,{vertices,preserveDrawingBuffer:vertices === 'float'})!
          const gl = canvas.getContext('webgl2')!
          device.draw(0); finish(gl)
          add(vertices+'.uploadMs',performance.now()-s)
          info[vertices+'.surfaceBytes'] = device.surfaceBytes
          if (!info.renderer) {
            const debug = gl.getExtension('WEBGL_debug_renderer_info')
            info.renderer = String(gl.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : gl.RENDERER))
          }
          s = performance.now()
          for (let i = 0; i < 32; i++) device.draw(i)
          finish(gl)
          add(vertices+'.drawMs',(performance.now()-s)/32)
          const full = new Uint8Array(W*H*4)
          s = performance.now()
          for (let i = 0; i < 32; i++) device.read(i,full)
          add(vertices+'.drawSyncReadMs',(performance.now()-s)/32)
          if (vertices === 'compact') {
            {
              s = performance.now()
              let n = 0
              await device.stream(Array.from({length:64},(_,i) => i),() => {n++})
              if (n !== 64) throw Error('stream lost frames')
              add('compact.streamMs',(performance.now()-s)/64)
            }
            // Offline WebCodecs encode of the whole clip, end to end from the uploaded surface.
            for (const [codec,hardware] of [['avc','prefer-hardware'],['av1','prefer-hardware'],['vp9','no-preference']] as const) {
              s = performance.now()
              const video = await wc.encodeVideo({canvas,draw: f => device.draw(f)},{width:W,height:H,fps:30,frames:FRAMES,codecs:[codec],hardware})
              add('webcodecs.'+codec+'.encodeMs',performance.now()-s)
              info['webcodecs.'+codec] = {config:video.config,bytes:video.bytes,container:video.container}
            }
          }
          device.dispose()
        }
        // WebGPU: compute-generated surface from the recipe, render, mapAsync readback.
        if (wg.hasWebGpu()) {
          s = performance.now()
          const gpu = await wg.createWebGpuRenderer(settings)
          if (gpu) {
            await gpu.read(0)
            add('webgpu.buildMs',performance.now()-s)
            s = performance.now()
            for (let i = 0; i < 32; i++) gpu.draw(i)
            await gpu.finish()
            add('webgpu.drawMs',(performance.now()-s)/32)
            s = performance.now()
            let n = 0
            await gpu.stream(Array.from({length:64},(_,i) => i),() => {n++})
            if (n !== 64) throw Error('webgpu stream lost frames')
            add('webgpu.drawMapReadMs',(performance.now()-s)/64)
            if (gpu.canvas) {
              s = performance.now()
              await wc.encodeVideo({canvas:gpu.canvas,draw: f => gpu.draw(f)},{width:W,height:H,fps:30,frames:FRAMES,codecs:['avc'],hardware:'prefer-hardware'})
              add('webgpu.webcodecs.avc.encodeMs',performance.now()-s)
            }
            info.webgpuAdapter = gpu.adapter
            gpu.dispose()
          }
        }
      }
      if (recorder) {
        // 0.22 Studio path: MediaRecorder over captureStream is real time, one round only.
        const scene = prepare(settings)
        const canvas = Object.assign(document.createElement('canvas'),{width:W,height:H})
        const device = createGpuRenderer(canvas,scene,{vertices:'float',preserveDrawingBuffer:true})!
        const stream = canvas.captureStream(30)
        const rec = new MediaRecorder(stream,{mimeType:'video/webm',videoBitsPerSecond:8_000_000})
        const chunks: Blob[] = []
        rec.ondataavailable = e => {if (e.data.size) chunks.push(e.data)}
        const stopped = new Promise(r => {rec.onstop = r})
        const s = performance.now()
        rec.start()
        let last = -1
        await new Promise<void>(resolve => {
          const tick = () => {
            const f = Math.floor((performance.now()-s)*30/1000)
            if (f >= FRAMES) {rec.stop(); resolve(); return}
            if (f !== last) {device.draw(f); last = f}
            requestAnimationFrame(tick)
          }
          tick()
        })
        await stopped
        add('mediaRecorder.encodeMs',performance.now()-s)
        info.mediaRecorderBytes = chunks.reduce((a,c) => a+c.size,0)
        stream.getTracks().forEach(x => x.stop())
        device.dispose()
      }
      const medians = Object.fromEntries(Object.entries(t).map(([k,v]) => [k,median(v)]))
      const e2e = (encode: string, upload: string) => medians[encode] === undefined ? undefined : +(medians.prepareMs+medians[upload]+medians[encode]).toFixed(1)
      return {...info,medians,endToEndMs:{
        '0.22 MediaRecorder':e2e('mediaRecorder.encodeMs','float.uploadMs'),
        'WebGL2 + WebCodecs H.264':e2e('webcodecs.avc.encodeMs','compact.uploadMs'),
        'WebGL2 + WebCodecs AV1':e2e('webcodecs.av1.encodeMs','compact.uploadMs'),
        'WebGL2 + WebCodecs VP9 (software)':e2e('webcodecs.vp9.encodeMs','compact.uploadMs'),
        'WebGPU (recipe only) + WebCodecs H.264':medians['webgpu.webcodecs.avc.encodeMs'] === undefined ? undefined : +(medians['webgpu.buildMs']+medians['webgpu.webcodecs.avc.encodeMs']).toFixed(1),
      }}
    },{ROUNDS,recorder})
    console.log(JSON.stringify(result,null,1))
  } finally {await browser.close()}
} finally {await server.close()}
