import {test,expect} from '@playwright/test'
import {previewServer,collectErrors} from './server'

test('gas demo renders live and baked views with native textures',async({page})=>{
  const host=await previewServer('demo-dist')
  const errors=collectErrors(page)
  try {
    await page.goto(host.url('/gas.html'))
    await expect(page.locator('#status')).toHaveText('Rendering live')
    await page.locator('#animate').uncheck()
    await page.locator('#preset').selectOption('ringed')
    await page.locator('#save').click()
    expect(JSON.parse(await page.locator('#settings').inputValue()).preset).toBe('ringed')
    await page.locator('#bake').click()
    await expect(page.locator('#status')).toContainText('Static snapshot')
    await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
    const visible=await page.locator('canvas').evaluate((canvas:HTMLCanvasElement)=>{
      const copy=document.createElement('canvas')
      copy.width=128
      copy.height=64
      const ctx=copy.getContext('2d')!
      ctx.drawImage(canvas,0,0,128,64)
      return [0,64].map(x=>ctx.getImageData(x,0,64,64).data.some((v,i)=>i%4!==3&&v>60))
    })
    expect(visible).toEqual([true,true])
    expect(errors).toEqual([])
  } finally { await host.close() }
})
