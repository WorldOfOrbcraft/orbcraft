import {expect, test} from 'bun:test'
import {mkdtemp, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {chromium} from 'playwright'
import {systemHtml} from '../../src/agent/systemHtml'
import type {SystemScene} from '../../src/agent/systemTypes'

const name = '月 🌕 </script><img src="https://example.invalid" onerror="alert(1)">'
const still = {x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0}
const scene: SystemScene = {
  width: 640, height: 480, span: 8, fps: 24, duration: 2, segments: 24, background: '#060c19',
  bodies: [
    {...still, name: 'Background sphere', radius: 1, color: '#0000ff'},
    {...still, name, radius: .8, z: 1, track:[[0,0,0,1],[.75,-2,0,1],[2,4,0,1]], color: '#ff0000'},
    {...still, name: 'North sphere', radius: .55, y: 2, color: '#00ff00'},
  ],
}

test('embeds the exact UTF-8 scene without exposing user text as markup', () => {
  const html = systemHtml(scene)
  const payload = html.match(/<script id="scene" type="application\/octet-stream">([A-Za-z0-9+/=]+)<\/script>/)?.[1]
  expect(payload).toBeDefined()
  expect(JSON.parse(Buffer.from(payload!, 'base64').toString('utf8'))).toEqual(scene)
  expect(html).not.toContain(name)
})

test('renders and operates from a local file in offline Chromium', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'orbcraft-system-html-'))
  try {
    const path = join(directory, 'system.html')
    await writeFile(path, systemHtml(scene))
    const browser = await chromium.launch({headless: true})
    try {
      const page = await browser.newPage({offline: true, viewport: {width: 900, height: 740}})
      const errors: string[] = []
      const remoteRequests: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      page.on('request', request => {
        if (/^https?:/.test(request.url())) remoteRequests.push(request.url())
      })
      await page.goto(pathToFileURL(path).href)
      expect(await page.locator('#bodies li').allTextContents()).toContain(name)
      expect(await page.locator('img').count()).toBe(0)
      const canvas = page.locator('canvas')
      const clock = page.locator('#clock')
      const settle = () => page.evaluate(() => new Promise<void>(resolve => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      }))
      const picture = () => canvas.evaluate((target: HTMLCanvasElement) => target.toDataURL())
      const pixel = (offset: number) => canvas.evaluate((target: HTMLCanvasElement, fraction) => {
        const ctx = target.getContext('2d')!
        const scale = Math.min(target.height, target.width / (640 / 480))
        const rgba = ctx.getImageData(Math.floor(target.width / 2), Math.floor(target.height / 2 + scale * fraction), 1, 1)
        return Array.from(rgba.data)
      }, offset)
      await settle()
      const [red, , blue] = await pixel(0)
      expect(red).toBeGreaterThan(100)
      expect(blue).toBe(0)
      expect((await pixel(-.25))[1]).toBeGreaterThan(100)
      expect((await pixel(.25))[1]).toBeLessThan(30)

      const labeled = await picture()
      await page.getByLabel('Labels').uncheck()
      await settle()
      const home = await picture()
      expect(home).not.toBe(labeled)
      const slider = page.getByRole('slider', {name: 'Scene time'})
      await slider.press('End')
      await settle()
      expect(await clock.textContent()).toBe('2.00 / 2.00 s')
      expect((await pixel(0))[2]).toBeGreaterThan(100)

      const homeButton = page.getByRole('button', {name: 'Home'})
      await homeButton.click()
      await settle()
      expect(await picture()).toBe(home)
      const bounds = (await canvas.boundingBox())!
      await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
      await page.mouse.down()
      await page.mouse.move(bounds.x + bounds.width / 2 + 100, bounds.y + bounds.height / 2 + 50, {steps: 4})
      await page.mouse.up()
      await settle()
      const rotated = await picture()
      expect(rotated).not.toBe(home)
      await page.getByRole('button', {name: 'Zoom in'}).click()
      await settle()
      expect(await picture()).not.toBe(rotated)

      await homeButton.click()
      await page.getByRole('button', {name: 'Play', exact: true}).click()
      await page.waitForFunction(() => Number(document.querySelector<HTMLInputElement>('#time')?.value) >= .12)
      await page.getByRole('button', {name: 'Pause', exact: true}).click()
      await settle()
      const paused = await clock.textContent()
      await settle()
      expect(await clock.textContent()).toBe(paused)

      await page.setViewportSize({width: 320, height: 680})
      await settle()
      expect((await canvas.boundingBox())!.width).toBeLessThan(320)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
      expect(errors).toEqual([])
      expect(remoteRequests).toEqual([])
    } finally {
      await browser.close()
    }
  } finally {
    await rm(directory, {recursive: true, force: true})
  }
}, 30_000)
