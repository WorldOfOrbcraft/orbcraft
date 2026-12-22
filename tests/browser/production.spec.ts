import {test, expect} from '@playwright/test'
import {demoServer, devServer} from './server'
import {readFileSync} from 'node:fs'

// Hardware GPU where there is one. Playwright's Windows headless shell lacks dxcompiler.dll, so Dawn uses FXC.
test.use({launchOptions:{args:['--enable-gpu',...(process.platform === 'win32' ? ['--use-angle=d3d11','--disable-dawn-features=use_dxc'] : [])]}})

async function blank(page: import('@playwright/test').Page) {
  const served = await devServer([])
  const url = served.url('/blank')
  await page.route(url,route => route.fulfill({contentType:'text/html',body:'<!doctype html><body></body>'}))
  await page.goto(url)
  return served
}

// One contract, three backends: the Rust raster, WebGL2 and WebGPU share vertex and face order, extent and the light
// table of src/production/light.ts. Without multisampling every planet pixel and every backdrop pixel (stars from the
// integer hash of light.ts) agrees within 2/255, but for a few pixels along shared triangle edges.
async function compareFrames(page: import('@playwright/test').Page, requireWebGL = false) {
  test.setTimeout(90000)
  const server = await blank(page)
  try {
    const result = await page.evaluate(async () => {
      const core: typeof import('../../src/production') = await import(String('/src/production/index.ts'))
      const gl: typeof import('../../src/production/gpu') = await import(String('/src/production/gpu.ts'))
      const wg: typeof import('../../src/production/webgpu') = await import(String('/src/production/webgpu.ts'))
      const W = 256, H = 192
      const edits = [{longitude:30,latitude:10,radiusM:600000,strengthM:2000,mode:'raise' as const},
        {longitude:-40,latitude:-20,radiusM:500000,strengthM:900,mode:'flatten' as const,targetM:100}]
      const compare = (a: ArrayLike<number>, b: ArrayLike<number>, mask: (p: number) => boolean) => {
        let pixels = 0, over = 0, max = 0
        for (let p = 0; p < W*H; p++) {
          if (!mask(p)) continue
          pixels++
          let d = 0
          for (let c = 0; c < 3; c++) d = Math.max(d,Math.abs(a[4*p+c]-b[4*p+c]))
          if (d > 2) over++
          max = Math.max(max,d)
        }
        return {pixels,overFraction:over/pixels,max}
      }
      const out: Record<string,unknown> = {}
      for (const frame of [0,43]) {
        const input = {width:W,height:H,segments:96,seed:7,edits,background:'transparent' as const}
        const scene = core.prepare(input)
        const cpu = core.render(scene,frame)
        const planet = (p: number) => cpu[4*p+3] === 255
        for (const vertices of ['float','compact'] as const) {
          const device = gl.createGpuRenderer(Object.assign(document.createElement('canvas'),{width:W,height:H}),scene,{antialias:false,vertices})
          if (!device) return null
          out[`webgl2.${vertices}.${frame}`] = compare(device.read(frame),cpu,planet)
          device.dispose()
        }
        const gpu = await wg.createWebGpuRenderer(input,{samples:1,canvas:null})
        if (gpu) {
          out['webgpu.'+frame] = compare(await gpu.read(frame),cpu,planet)
          gpu.dispose()
        }
      }
      // Whole frames over the backdrop: the Rust raster, WebGL2 and WebGPU evaluate the same table and star hash.
      const input = {width:W,height:H,segments:96,seed:11}
      const device = gl.createGpuRenderer(Object.assign(document.createElement('canvas'),{width:W,height:H}),core.prepare(input),{antialias:false})!
      out.spaceCpu = compare(device.read(5),core.render(core.prepare(input),5),() => true)
      const gpu = await wg.createWebGpuRenderer(input,{samples:1,canvas:null})
      if (gpu) {
        out.space = compare(device.read(5),await gpu.read(5),() => true)
        // The generated surface matches prepare(): heights, positions, normals, colours and indices.
        const scene = core.prepare({...input,edits})
        const g = await wg.createWebGpuRenderer({...input,edits},{canvas:null})
        const m = await g!.mesh()
        const maxDiff = (a: ArrayLike<number>, b: ArrayLike<number>) => {let d = 0; for (let i = 0; i < a.length; i++) d = Math.max(d,Math.abs(a[i]-b[i])); return d}
        out.mesh = {elevationsM:maxDiff(m.elevations,scene.elevations!),positionsM:maxDiff(m.positions,scene.mesh.positions),
          normals:maxDiff(m.normals,scene.mesh.normals),colors:maxDiff(m.colors,scene.mesh.colors),
          indices:m.indices.length === scene.mesh.indices.length && m.indices.every((v,i) => v === scene.mesh.indices[i]),
          extent:Math.abs(m.extentM-scene.extentM)/scene.extentM}
        g!.dispose()
        gpu.dispose()
      }
      device.dispose()
      return out
    })
    console.log('Production backends',JSON.stringify(result))
    if (requireWebGL) expect(result, 'SwiftShader must provide WebGL2').not.toBeNull()
    if (!result) return
    for (const [key,value] of Object.entries(result)) {
      if (key === 'mesh') continue
      const v = value as {pixels: number, overFraction: number, max: number}
      expect(v.pixels,key).toBeGreaterThan(5000)
      // Rasterisation rules may differ on a few pixels along shared triangle edges.
      expect(v.overFraction,key).toBeLessThanOrEqual(0.001)
    }
    if (result.mesh) expect(result.mesh).toMatchObject({indices:true})
    if (result.mesh) {
      const m = result.mesh as Record<string,number>
      expect(m.elevationsM).toBeLessThan(0.5)
      expect(m.positionsM).toBeLessThan(4)
      expect(m.normals).toBeLessThan(1e-4)
      expect(m.colors).toBeLessThanOrEqual(1)
      expect(m.extent).toBeLessThan(1e-6)
    }
  } finally {await server.close()}
}

test('CPU, WebGL2 and WebGPU production frames agree pixel for pixel',async ({page}) => {
  await compareFrames(page)
})

// Exercise the low-subpixel path even on Windows hosts that default to D3D11.
if (process.platform === 'win32') test('SwiftShader matches the same CPU frame budget',async ({playwright}) => {
  const browser = await playwright.chromium.launch({args:['--enable-gpu','--use-angle=swiftshader']})
  try {
    await compareFrames(await browser.newPage(),true)
  } finally {await browser.close()}
})

test('WebCodecs encodes every frame of a turntable into a playable file',async ({page}) => {
  test.setTimeout(90000)
  const server = await blank(page)
  try {
    const result = await page.evaluate(async () => {
      const core: typeof import('../../src/production') = await import(String('/src/production/index.ts'))
      const gl: typeof import('../../src/production/gpu') = await import(String('/src/production/gpu.ts'))
      const wc: typeof import('../../src/production/webcodecs') = await import(String('/src/production/webcodecs.ts'))
      if (!wc.hasWebCodecs()) return null
      const W = 320, H = 180, fps = 30
      const scene = core.prepare({width:W,height:H,segments:64,fps,seconds:2})
      const canvas = Object.assign(document.createElement('canvas'),{width:W,height:H})
      const device = gl.createGpuRenderer(canvas,scene)!
      const out: Record<string,unknown> = {}
      for (const codec of ['avc','vp9','av1'] as const) {
        if (!await wc.videoCodecSupport(W,H,fps,[codec])) continue
        const video = await wc.encodeVideo({canvas,draw: f => device.draw(f)},{width:W,height:H,fps,frames:60,codecs:[codec]})
        const element = document.createElement('video')
        element.muted = true
        element.src = URL.createObjectURL(video.blob)
        const playable = await new Promise<boolean>(resolve => {element.onloadeddata = () => resolve(true); element.onerror = () => resolve(false)})
        let lit = 0
        if (playable) {
          element.currentTime = 1
          await new Promise(resolve => {element.onseeked = resolve})
          const c = Object.assign(document.createElement('canvas'),{width:W,height:H}), x = c.getContext('2d')!
          x.drawImage(element,0,0)
          const pixels = x.getImageData(0,0,W,H).data
          for (let i = 0; i < pixels.length; i += 4) if (pixels[i]+pixels[i+1]+pixels[i+2] > 120) lit++
        }
        out[codec] = {container:video.container,frames:video.frames,bytes:video.bytes,playable,duration:element.duration,litFraction:lit/(W*H)}
        URL.revokeObjectURL(element.src)
      }
      device.dispose()
      return out
    })
    console.log('WebCodecs',JSON.stringify(result))
    if (!result) return
    for (const [codec,v] of Object.entries(result) as [string,{frames: number, playable: boolean, duration: number, litFraction: number}][]) {
      expect(v.frames,codec).toBe(60)
      // Chromium builds without proprietary codecs encode H.264 but cannot play it back.
      if (codec === 'avc' && !v.playable) continue
      expect(v.playable,codec).toBe(true)
      expect(Math.abs(v.duration-2),codec).toBeLessThan(0.1)
      expect(v.litFraction,codec).toBeGreaterThan(0.1)
    }
  } finally {await server.close()}
})

test('Studio exports the visible terrain as pictures, model and turntable',async ({page}) => {
  test.setTimeout(90000)
  const server = await demoServer()
    try {
    await page.goto(new URL('/studio.html',server.url()).href)
    await page.getByText('资产输出 · 图片 / 视频 / 3D').click()
    await page.getByLabel('画幅').selectOption('640')
    await page.getByLabel('转台时长').press('Home')
    await expect(page.getByLabel('资产预览')).toHaveAttribute('width','512')
    const result = await page.evaluate(async () => {
      const core: typeof import('../../src/production') = await import(String('/src/production/index.ts'))
      const gpu: typeof import('../../src/production/gpu') = await import(String('/src/production/gpu.ts'))
      const canvas = Object.assign(document.createElement('canvas'),{width:256,height:192})
      const scene = core.prepare({width:256,height:192,segments:96,background:'transparent'})
      const device = gpu.createGpuRenderer(canvas,scene)
      if (!device) return null
      const gl = canvas.getContext('webgl2')!
      const ext = gl.getExtension('WEBGL_debug_renderer_info')
      const renderer = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER))
      let total = 0, pixels = 0
      for (const frame of [0,43]) {
        device.draw(frame)
        const expected = core.render(scene,frame)
        const actual = new Uint8Array(expected.length)
        gl.readPixels(0,0,256,192,gl.RGBA,gl.UNSIGNED_BYTE,actual)
        for (let y = 0; y < 192; y++) for (let x = 0; x < 256; x++) {
          const a = (y*256+x)*4, b = ((191-y)*256+x)*4
          if (!expected[a+3]) continue
          for (let c = 0; c < 4; c++) total += Math.abs(actual[b+c]-expected[a+c])
          pixels++
        }
      }
      device.dispose()
      device.dispose()
      let closed = false
      try {device.draw()} catch {closed = true}
      return {renderer,closed,error:gl.getError(),difference:total/(4*pixels)}
    })
    if (result) {
      console.log('Production renderer',result)
      expect(result.closed).toBe(true)
      expect(result.error).toBe(0)
      expect(result.difference).toBeLessThan(3)
      await expect(page.getByText(/强制软件渲染 · WebGL2/)).toBeVisible()
    }
    const preview = page.getByLabel('资产预览')
    const first = await preview.evaluate(canvas => (canvas as HTMLCanvasElement).toDataURL())
    await page.getByLabel('镜头方向').selectOption('-1')
    await page.getByLabel('静帧位置').press('End')
    await expect.poll(() => preview.evaluate(canvas => (canvas as HTMLCanvasElement).toDataURL())).not.toBe(first)
    await page.getByLabel('网格细分').selectOption('128')
    for (const [button, suffix, magic] of [
      ['图片 PNG','.png','89504e47'],['四视图 PNG','-quad.png','89504e47'],
      ['模型 GLB','.glb','676c5446'],['转台 WebM','.webm','1a45dfa3'],
      ['图片 WebP','.webp','52494646'],['底色贴图','-albedo.png','89504e47'],
      ['网格 OBJ','.obj','23204f72'],['实体 STL','.stl','00000000'],
      ...(await page.evaluate(async () => {
        const wc: typeof import('../../src/production/webcodecs') = await import(String('/src/production/webcodecs.ts'))
        return !!await wc.videoCodecSupport(640,360,30,['avc'])
      }) ? [['转台 MP4','.mp4','00000020']] : []),
    ]) {
      const [file] = await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:button,exact:true}).click()])
      expect(file.suggestedFilename().endsWith(suffix)).toBe(true)
      expect(readFileSync(await file.path()).subarray(0,4).toString('hex')).toBe(magic)
    }
    await page.getByLabel('强制软件渲染').check()
    await expect(page.getByText(/强制软件渲染 · Rust\/WASM/)).toBeVisible()
    expect(await preview.evaluate(canvas => !!(canvas as HTMLCanvasElement).getContext('2d'))).toBe(true)
  } finally {await server.close()}
})
