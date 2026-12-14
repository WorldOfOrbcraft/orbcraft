import {test,expect} from '@playwright/test'
import {previewServer} from './server'

test('the portable Stellaris pack renders all installed classes without the game library',async ({page})=>{
  const server=await previewServer('demo-dist')
  try {
    const errors: string[] = []
    page.on('pageerror',error=>errors.push(error.message))
    await page.goto(server.url()+'stellaris.html?pack=stellaris&body=pc_warden_guardian')
    const canvas=page.locator('canvas'), body=page.locator('#body')
    await expect(canvas).toHaveAttribute('data-rendered','pc_warden_guardian')
    const ids=await body.locator('option').evaluateAll(options=>options.map(o=>(o as HTMLOptionElement).value))
    expect(new Set(ids).size).toBe(69)
    for(const id of ids) {
      await body.selectOption(id)
      await expect(canvas).toHaveAttribute('data-rendered',id)
    }
    expect(errors).toEqual([])
  } finally {await server.close()}
})
