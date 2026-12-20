import {test,expect} from '@playwright/test'
import {openFixture} from './server'

test('impact field produces replayable pixels and mix bus renders bounded audio',async({page})=>{
  const server=await openFixture(page,{script:'/tests/fixtures/impact-runtime.ts',deps:[]})
  try{
    await expect(page.locator('body')).toHaveAttribute('data-ready','true',{timeout:15000})
    const result=JSON.parse(await page.locator('body').innerText())
    console.log('Impact runtime',result)
    expect(result).toMatchObject({lit:true,moves:true,repeat:true})
    expect(result.peak).toBeGreaterThan(.1)
    expect(result.peak).toBeLessThan(1)
    expect(server.errors).toEqual([])
  }finally{await server.close()}
})