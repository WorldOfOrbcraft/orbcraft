import {expect, test} from 'bun:test'
import {chromium} from 'playwright'
import {systemAudio} from '../../src/agent/systemAudio'
import {systemHtml} from '../../src/agent/systemHtml'
import type {SystemScene} from '../../src/agent/systemTypes'

const body = {name: 'Planet', x: 0, y: 0, z: 0, radius: 1, color: '#ff0000', vx: 0, vy: 0, vz: 0}
const scene: SystemScene = {
  bodies: [{...body, startS: .05, endS: .1}], duration: .15, width: 200, height: 200,
  fps: 30, span: 8, segments: 16, background: '#000000',
}

test('audio observes inclusive start and exclusive end at sample precision', () => {
  const audio = systemAudio(scene)
  const legacy = systemAudio({...scene, bodies: [body]})
  const actual = new DataView(audio.buffer)
  const reference = new DataView(legacy.buffer)
  for (let frame = 0; frame < .15 * 24_000; frame++) {
    for (let channel = 0; channel < 2; channel++) {
      const offset = 44 + frame * 4 + channel * 2
      expect(actual.getInt16(offset, true)).toBe(frame >= 1200 && frame < 2400 ? reference.getInt16(offset, true) : 0)
    }
  }
  expect(audio.slice(44 + 1200 * 4, 44 + 2400 * 4).some(value => value !== 0)).toBe(true)
})

test('HTML hides inactive bodies and their labels at lifecycle boundaries', async () => {
  const browser = await chromium.launch({headless: true})
  try {
    const page = await browser.newPage()
    await page.setContent(systemHtml(scene))
    const setTime = async (time: number) => {
      await page.locator('#time').evaluate((element: HTMLInputElement, value) => {
        element.value = String(value)
        element.dispatchEvent(new Event('input'))
      }, time)
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
    }
    const entry = page.locator('#bodies li')
    const center = () => page.locator('canvas').evaluate((canvas: HTMLCanvasElement) =>
      [...canvas.getContext('2d')!.getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1).data])
    await setTime(.049)
    expect(await entry.isVisible()).toBe(false)
    expect((await center())[0]).toBe(0)
    await setTime(.05)
    expect(await entry.isVisible()).toBe(true)
    expect((await center())[0]).toBeGreaterThan(0)
    await setTime(.1)
    expect(await entry.isVisible()).toBe(false)
    expect((await center())[0]).toBe(0)
  } finally {
    await browser.close()
  }
}, 30_000)
