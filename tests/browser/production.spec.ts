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
    for (const [button, suffix, magic] of [
      ['图片 PNG','.png','89504e47'],['四视图 PNG','-quad.png','89504e47'],
      ['模型 GLB','.glb','676c5446'],['转台 WebM','.webm','1a45dfa3'],
    ]) {
      const [file] = await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:button,exact:true}).click()])
      expect(file.suggestedFilename().endsWith(suffix)).toBe(true)
      expect(readFileSync(await file.path()).subarray(0,4).toString('hex')).toBe(magic)
    }
  } finally {await server.close()}
})
