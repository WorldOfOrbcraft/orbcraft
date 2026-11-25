import {expect, test} from '@playwright/test'
import {createGasPlanet, gasPresets, parseGasSettings, serializeGasSettings} from '../../src/procedural'

test('gas settings preserve an explicit host radius and shader time', () => {
  const settings = parseGasSettings(serializeGasSettings({preset: 'ringed', params: {radius: 2.75, seed: 42}, time: 3.5}))
  const planet = createGasPlanet(settings, 'performance')
  try {
    expect(planet.surfaceRadius).toBe(2.75)
    expect(planet.params.seed).toBe(42)
    expect(planet.time).toBe(3.5)
  } finally {
    planet.dispose()
  }
})

test('renders gas presets, restores settings and bakes in the same scene', async ({page}) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  await page.goto('/gas.html')
  const canvas = page.locator('canvas')
  const preset = page.getByLabel('Preset')
  const pixels = (from = 0, to = 1) => canvas.evaluate((source: HTMLCanvasElement, [start, end]) => {
    const sample = document.createElement('canvas')
    sample.width = sample.height = 64
    const context = sample.getContext('2d')!
    context.drawImage(source, 0, 0, 64, 64)
    const data = context.getImageData(0, 0, 64, 64).data
    const colors = new Set<number>()
    for (let y = 16; y < 48; y++) {
      for (let x = Math.floor(start * 64); x < Math.floor(end * 64); x++) {
        const offset = (y * 64 + x) * 4
        colors.add((data[offset] << 16) | (data[offset + 1] << 8) | data[offset + 2])
      }
    }
    return colors.size
  }, [from, to] as const)

  await page.getByLabel('Animate').uncheck()
  await page.getByLabel('Quality').selectOption('performance')
  for (const value of gasPresets) {
    await preset.selectOption(value)
    await expect(canvas).toHaveAttribute('data-live', '1', {timeout: 20_000})
    await expect.poll(() => pixels(), {timeout: 20_000}).toBeGreaterThan(20)
  }

  await preset.selectOption('ringed')
  await page.getByLabel('Seed').fill('42')
  await page.getByLabel('Seed').press('Tab')
  await page.getByLabel('Band count').press('End')
  await page.getByLabel('Storms', {exact: true}).uncheck()
  await page.getByLabel('Rings', {exact: true}).uncheck()
  await page.getByRole('button', {name: 'Save settings'}).click()
  const settings = await page.getByLabel('Settings JSON').inputValue()
  expect(JSON.parse(settings)).toMatchObject({
    version: 1, preset: 'ringed', params: {seed: 42, gasBandCount: 32, gasStormsEnabled: false, gasRingsEnabled: false},
  })
  await preset.selectOption('iceGiant')
  await page.getByRole('button', {name: 'Load settings'}).click()
  await expect(preset).toHaveValue('ringed')
  await expect(page.getByLabel('Seed')).toHaveValue('42')
  await expect(page.getByLabel('Band count')).toHaveValue('32')
  await expect(page.getByLabel('Storms', {exact: true})).not.toBeChecked()
  await expect(page.getByLabel('Rings', {exact: true})).not.toBeChecked()

  for (const tier of ['quality', 'balanced', 'performance']) {
    await page.getByLabel('Quality').selectOption(tier)
    await expect(canvas).toHaveAttribute('data-live', '1')
    await expect.poll(() => pixels()).toBeGreaterThan(20)
  }

  await page.getByRole('button', {name: 'Bake static snapshot'}).click()
  await expect(page.getByRole('status')).toHaveText('Live on left · Static snapshot on right', {timeout: 45_000})
  await expect.poll(() => pixels(0.58, 1), {timeout: 15_000}).toBeGreaterThan(20)
  expect(errors).toEqual([])
})
