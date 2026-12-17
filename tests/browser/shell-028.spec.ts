import {test, expect, type Page} from '@playwright/test'
import {REACT_MAP_DEPS, openFixture} from './server'

const open = (page: Page, card = 'static') => openFixture(page, {script: '/tests/fixtures/ui-0270.tsx',
  path: '/ui-028', search: '?page=async&card=' + card, deps: REACT_MAP_DEPS, body: '<div id="host-root"></div>'})

test('async results reset the active option while reserved navigation and accessible controls become available', async ({page}) => {
  const served = await open(page)
  try {
    const nav = page.locator('.oc-shell-nav')
    await expect(nav).toHaveAttribute('aria-hidden', 'true')
    const height = (await nav.boundingBox())!.height
    expect(height).toBeGreaterThanOrEqual(40)
    const menu = page.getByRole('combobox', {name: 'Projection'})
    await expect(menu).toBeDisabled()
    const input = page.locator('.oc-search input')
    await input.fill('a')
    await input.press('ArrowUp')
    await expect(input).toHaveAttribute('aria-activedescendant', /option-4$/)
    await page.locator('#refresh').evaluate(button => (button as HTMLButtonElement).click())
    await expect(nav).not.toHaveAttribute('aria-hidden', 'true')
    expect((await nav.boundingBox())!.height).toBe(height)
    await expect(menu).toBeEnabled()
    await expect(page.getByRole('option').filter({hasText: 'Arrakeen'})).toHaveCount(1)
    expect(await input.getAttribute('aria-activedescendant')).toBeNull()
    await input.press('ArrowUp')
    await expect(input).toHaveAttribute('aria-activedescendant', /option-0$/)
    await input.press('Enter')
    expect(await page.evaluate(() => window.log)).toContainEqual(['pick','0'])
    const zoomIn = page.getByRole('button', {name: 'Zoom in'}), zoomOut = page.getByRole('button', {name: 'Zoom out'})
    await expect(zoomOut).toBeDisabled()
    await zoomIn.click()
    await expect(page.locator('#scale')).toHaveText('1.6')
    await expect(zoomIn).toBeDisabled()
    await zoomOut.click()
    await expect(page.locator('#scale')).toHaveText('1')
    expect(served.errors).toEqual([])
  } finally {await served.close()}
})

for (const placement of ['static', 'corner', 'anchor']) {
  test('floating close clears the title of a nested bare name card in ' + placement + ' mode', async ({page}) => {
    await page.setViewportSize({width: 390, height: 780})
    const served = await open(page, placement)
    try {
      const card = page.locator('.oc-map-card'), child = card.locator('.oc-name-card'), close = card.getByRole('button', {name: 'Close'})
      await expect(card).toBeVisible()
      await expect(card.locator('.oc-map-card-header')).toHaveCount(0)
      await expect(child).toHaveCSS('border-top-width', '0px')
      await expect(child).toHaveCSS('padding-top', '0px')
      await expect(child).not.toContainText('12.5')
      await expect(child.locator('.oc-placement-label')).toBeVisible()
      await expect(card).toHaveCSS('position', placement === 'static' ? 'relative' : 'absolute')
      const heading = (await child.getByRole('heading').boundingBox())!, button = (await close.boundingBox())!
      expect(button.x).toBeGreaterThanOrEqual(heading.x + heading.width - 1)
      await close.focus()
      await page.keyboard.press('Escape')
      await expect(card).toHaveCount(0)
      expect(served.errors).toEqual([])
    } finally {await served.close()}
  })
}
