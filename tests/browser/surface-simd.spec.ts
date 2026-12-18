import {test, expect} from '@playwright/test'
import {openFixture} from './server'

test('the SIMD surface compositor gives the bytes of the TypeScript painter in the browser (0.30)', async ({page}) => {
  const server = await openFixture(page, {script: '/tests/fixtures/surface-simd.ts', path: '/surface-simd', body: '', bodyStyle: 'margin:0'})
  try {
    await expect(page.locator('body[data-ready]')).toHaveCount(1)
    const out = await page.evaluate(() => window.surfaceSimdFixture.compare())
    console.log('surface SIMD in the browser:', JSON.stringify(out))
    expect(out.simd128).toBe(true)
    expect(out.pixels).toBeGreaterThan(20000)
    expect(out.different).toBe(0)
    expect(server.errors).toEqual([])
  } finally {await server.close()}
})
