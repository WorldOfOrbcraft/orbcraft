import {expect, test} from '@playwright/test'

test('Studio replaces pending high-resolution drift and restores both reference layers', async ({page}, testInfo) => {
  await page.goto('/studio.html')
  await page.getByText('保存与加载', {exact: true}).click()
  const width = 1025, height = 513
  const values = Array.from({length: width * height}, (_, i) => Math.round(4000 * Math.sin(i % width / 30) * Math.cos(Math.floor(i / width) / 20)))
  const project = {
    version: 1, name: 'Imported test world', notes: '', referenceUrls: [],
    planet: {id: 'stellaris-custom', name: 'Imported test world', radiusM: 4_200_000, coordinates: 'body-fixed-east-north-degrees'},
    camera: {longitude: 0, latitude: 0, zoom: 1},
    layers: [{id: 'places', visible: true, features: [{id: 'marker', label: 'Marker', geometry: {type: 'Point', coordinates: [5, 10]}}]}],
    terrain: {width, height, values, bounds: [-180, -90, 180, 90]},
    settings: {backend: 'canvas', projection: 'equal-earth', lod: 'sphere', seaLevelM: 0, exaggeration: 1, seed: 42, scalar: false, classes: false, timeMyr: 0, drift: false},
  }
  await page.getByLabel('项目文件').setInputFiles({name: 'drift.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project))})
  await expect(page.getByRole('status')).toContainText('项目已加载')
  const map = page.getByRole('region')
  const terrain = map.locator('canvas').first(), vectors = map.locator('canvas').nth(1)
  const pixels = () => map.locator('canvas').evaluateAll(canvases => canvases.map(canvas => (canvas as HTMLCanvasElement).toDataURL()))
  await expect(terrain).toHaveAttribute('data-frame', /\d+/)
  const baselineFrame = Number(await terrain.getAttribute('data-frame'))
  const baseline = await pixels()

  await page.getByText('大陆漂移与计算', {exact: true}).click()
  await page.getByRole('checkbox', {name: '欧拉极运动学演示'}).check()
  const timeline = page.getByLabel('模拟时间')
  const firstWorker = page.waitForEvent('worker', {predicate: worker => worker.url().includes('compute.worker')})
  await timeline.fill('100')
  await firstWorker
  const started = Date.now()
  await timeline.fill('-80')
  await expect(page.getByText('已显示 -80 Myr', {exact: true})).toBeVisible()
  await expect.poll(async () => Number(await terrain.getAttribute('data-frame'))).toBeGreaterThan(baselineFrame)
  await expect(vectors).toHaveAttribute('data-projection', 'equal-earth')
  const elapsed = Date.now() - started
  testInfo.annotations.push({type: 'high-resolution drift render', description: `${elapsed} ms for ${width} × ${height} grid`})
  const drifted = await pixels()
  expect(drifted[0] !== baseline[0]).toBe(true)
  expect(drifted[1] !== baseline[1]).toBe(true)
  await timeline.fill('0')
  await expect.poll(async () => JSON.stringify(await pixels()) === JSON.stringify(baseline)).toBe(true)
})
