import {test,expect} from '@playwright/test'
import {createServer} from 'vite'

test('eclipse changes with site and time, including keyboard reversal', async ({page})=>{
  const server = await createServer({configFile:'vite.demo.config.ts',publicDir:false,server:{host:'127.0.0.1',port:0}})
  try {
    await server.listen()
    await page.goto(server.resolvedUrls.local[0]+'orbits.html')
    await page.locator('#zero').click()
    await expect(page.locator('#phase')).toHaveText('全食')
    await expect(page.locator('#flux')).toHaveText('0.0 W/m²')
    await page.locator('#latitude').fill('15')
    await expect(page.locator('#phase')).toHaveText('偏食')
    await page.locator('#time').fill('43200')
    await expect(page.locator('#phase')).toHaveText('恒星在地平线下')
    await page.locator('#zero').click()
    await page.keyboard.press('j')
    await expect(page.locator('#clock')).toHaveText(/^−/)
    await page.locator('#pause').click()
    await page.setViewportSize({width:360,height:740})
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
  } finally {await server.close()}
})
