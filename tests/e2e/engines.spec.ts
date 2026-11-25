import {expect, test} from '@playwright/test'
for (const engine of ['maplibre', 'cesium', 'openglobus', 'itowns', 'itowns-planar', 'three-globe', 'procedural']) {
  test(`optional engine ${engine} mounts and accepts camera updates`, async ({page}) => {
    test.setTimeout(60000)
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => {if (message.type() === 'error') errors.push(message.text())})
    await page.goto(`/engines.html?engine=${engine}`)
    const host = page.locator('#engine-host')
    await expect(host).toHaveAttribute('data-ready', 'true', {timeout: 45000})
    await expect(host.locator('canvas').first()).toBeVisible()
    await page.getByRole('button', {name: '改变相机'}).click()
    await expect(page.getByRole('status')).toHaveText('相机已更新')
    if (engine !== 'procedural') {await page.getByRole('button', {name: '切换示例图层'}).click(); await expect(page.getByRole('status')).toHaveText('图层已更新')}
    await page.getByLabel('可选引擎').selectOption(engine === 'maplibre' ? 'three-globe' : 'maplibre')
    await expect(host).toHaveAttribute('data-backend', engine === 'maplibre' ? 'three-globe' : 'maplibre', {timeout: 30000})
    expect(errors).toEqual([])
  })
}
