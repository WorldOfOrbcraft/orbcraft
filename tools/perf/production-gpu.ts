import {chromium} from '@playwright/test'
import {createServer} from 'vite'

// Read one pixel per batch to include GPU completion, without measuring whole-frame downloads.
const server = await createServer({configFile:false,publicDir:false,optimizeDeps:{noDiscovery:true},server:{host:'127.0.0.1',port:0}})
try {
  await server.listen()
  const browser = await chromium.launch({args:['--enable-gpu',...(process.platform === 'win32' ? ['--use-angle=d3d11'] : [])]})
  try {
    const page = await browser.newPage()
    const url = new URL('/benchmark',server.resolvedUrls!.local[0]).href
    await page.route(url,route => route.fulfill({contentType:'text/html',body:'<!doctype html><body></body>'}))
    await page.goto(url)
    console.log(await page.evaluate(async () => {
      const {prepare}: typeof import('../../src/production') = await import(String('/src/production/scene.ts'))
      const {createGpuRenderer}: typeof import('../../src/production/gpu') = await import(String('/src/production/gpu.ts'))
      const canvas = Object.assign(document.createElement('canvas'),{width:1920,height:1080})
      const scene = prepare({segments:384,width:1920,height:1080,seed:38})
      const device = createGpuRenderer(canvas,scene)
      if (!device) throw Error('No WebGL2 context')
      try {
        const gl = canvas.getContext('webgl2')!
        const debug = gl.getExtension('WEBGL_debug_renderer_info')
        const renderer = String(gl.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : gl.RENDERER))
        const pixel = new Uint8Array(4)
        const batch = (start:number) => {
          const t = performance.now()
          for (let i = 0; i < 8; i++) device.draw(start+i)
          gl.readPixels(960,540,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel)
          if (gl.getError() || !pixel[3]) throw Error('Frame readback failed')
          return (performance.now()-t)/8
        }
        batch(0)
        const ms = Array.from({length:7},(_,i) => batch(i*8)).sort((a,b) => a-b)
        return {renderer,frameMs:ms[3],resolution:[canvas.width,canvas.height],segments:scene.settings.segments}
      } finally {device.dispose()}
    }))
  } finally {await browser.close()}
} finally {await server.close()}
