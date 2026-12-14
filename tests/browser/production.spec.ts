import {test, expect} from '@playwright/test'
import {createServer} from 'vite'
import {readFileSync} from 'node:fs'

test('Studio exports the visible terrain as pictures, model and turntable',async ({page}) => {
  test.setTimeout(90000)
  const server = await createServer({configFile:'vite.demo.config.ts',server:{host:'127.0.0.1',port:0}})
  await server.listen()
  try {
    await page.goto(new URL('/studio.html',server.resolvedUrls!.local[0]).href)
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
