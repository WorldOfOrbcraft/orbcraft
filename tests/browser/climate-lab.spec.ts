import {test,expect} from '@playwright/test'
import {openFixture} from './server'

test('climate lab opens, renders each world, advances time and returns control',async({page})=>{
  const bundle=process.env.ORB_CLIMATE_BUNDLE
  const server=await openFixture(page,{script:bundle||'/tools/climate-lab.js',deps:[]})
  try{
    await page.waitForFunction(()=>typeof Reflect.get(window,'openOrbClimateLab')==='function')
    await page.evaluate(()=>{void Reflect.get(window,'openOrbClimateLab')({scenario:'earth',host:'Test'})})
    const d=page.locator('dialog[open]')
    await expect(d).toBeVisible()
    for(const name of ['earth','titan','airless','cryogenian','huronian','lava','gas','ice','star']){
      await d.locator('#body').selectOption(name)
      await expect(d.locator('#err')).toBeEmpty()
      const pixels=await d.locator('canvas').evaluate((c:HTMLCanvasElement)=>{
        const data=c.getContext('2d')!.getImageData(0,0,c.width,c.height).data
        return new Set(new Uint32Array(data.buffer)).size
      })
      expect(pixels).toBeGreaterThan(10)
      const stats=await d.locator('#stats').textContent()
      await d.locator('#step').click()
      await expect(d.locator('#err')).toBeEmpty()
      expect(await d.locator('#stats').textContent()).not.toBe(stats)
    }
    await d.locator('#mode').selectOption('field')
    await expect(d.locator('#legend')).toContainText('W/m')
    await page.keyboard.press('Escape')
    await expect(d).toHaveCount(0)
    expect(server.errors).toEqual([])
  }finally{await server.close()}
})
