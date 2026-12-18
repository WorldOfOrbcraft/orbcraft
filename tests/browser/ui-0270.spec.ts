import {test, expect, type Page} from '@playwright/test'
import {writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {REACT_MAP_DEPS, openFixture} from './server'

// 0.27.0 lib-ui (docs/ui-0270.md): in Chromium, the shell (router, skip link, language, search combobox), the map
// controls (keys, focus, the full-screen toggle, card and drawer), pixels of both colour schemes, and the camera link of
// a page with its own router and of a page with two camera models. Uses dist (bun run build:lib).
const open = (page: Page, search = '') => openFixture(page, {script: '/tests/fixtures/ui-0270.tsx', path: '/ui-0270', search, deps: REACT_MAP_DEPS, body: '<div id="host-root"></div>'})
/** Reloads a fixture page whose query the page has changed since it was opened (the test's route answered the first URL only). */
const reload = async (page: Page) => {
  await page.route(url => url.pathname === '/ui-0270', route => route.fulfill({contentType: 'text/html', body:
    '<!doctype html><body><div id="host-root"></div><script type="module" src="/tests/fixtures/ui-0270.tsx"></script></body>'}))
  await page.reload()
}
/** UI_SHOTS=<folder> keeps the screenshots of the pixel tests there, to look at. */
const keep = (name: string, shot: Buffer) => {if (process.env.UI_SHOTS) writeFileSync(join(process.env.UI_SHOTS, name), shot)}
const where = (page: Page) => page.locator('#where').textContent()
const logOf = (page: Page) => page.evaluate(() => window.log)

type Rgba = [number, number, number, number]
/** The pixels of a screenshot at points (device pixels = CSS pixels here), read back through a canvas. */
async function pixels(page: Page, shot: Buffer, points: [number, number][]): Promise<Rgba[]> {
  return page.evaluate(async ({data, points}) => {
    const image = new Image()
    image.src = 'data:image/png;base64,' + data
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.width; canvas.height = image.height
    const context = canvas.getContext('2d')!
    context.drawImage(image, 0, 0)
    return points.map(([x, y]) => [...context.getImageData(x, y, 1, 1).data] as Rgba)
  }, {data: shot.toString('base64'), points})
}
const luminance = ([r, g, b]: Rgba) => 0.2126 * r + 0.7152 * g + 0.0722 * b
/** The rgb of a computed colour: 'rgb(0, 0, 238)' or 'rgba(...)'. */
const rgbOf = (colour: string) => (colour.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number)
const centreLeft = async (page: Page, selector: string): Promise<[number, number]> => {
  const box = (await page.locator(selector).first().boundingBox())!
  return [Math.round(box.x + 5), Math.round(box.y + box.height / 2)]
}

test('the router: links move the page without a load, the current page is marked, back works, outside links are left alone', async ({page}) => {
  const served = await open(page)
  try {
    await page.evaluate(() => {
      Object.assign(window, {marker: 1, prevented: null as boolean | null})
      document.addEventListener('click', event => {Object.assign(window, {prevented: event.defaultPrevented}); event.preventDefault()})
    })
    expect(await where(page)).toBe('/ui-0270')
    await expect(page.locator('.oc-shell-nav a[aria-current="page"]')).toHaveCount(0)
    await page.getByRole('link', {name: 'Names link'}).click()
    expect(await where(page)).toBe('/names?x=1')
    await expect(page.locator('.oc-shell-nav a[aria-current="page"]')).toHaveText('Names')
    expect(await page.evaluate(() => (window as unknown as {marker: number}).marker)).toBe(1)
    await page.getByRole('link', {name: 'About'}).click()
    await expect(page.locator('.oc-shell-nav a[aria-current="page"]')).toHaveText('About')
    await page.goBack()
    expect(await where(page)).toBe('/names?x=1')
    await expect(page.locator('.oc-shell-nav a[aria-current="page"]')).toHaveText('Names')
    // An address outside the site is the browser's, not the router's.
    await page.getByRole('link', {name: 'Outside'}).click()
    expect(await page.evaluate(() => (window as unknown as {prevented: boolean}).prevented)).toBe(false)
    expect(served.errors).toEqual([])
  } finally {await served.close()}
})

test('the skip link, the language switch that is kept, the chips', async ({page}) => {
  const served = await open(page)
  try {
    const skip = page.getByRole('link', {name: 'Skip to content'})
    // Navigation may finish before React commits the shell. Send the first real Tab only once it exists.
    await skip.waitFor({state: 'attached'})
    await page.keyboard.press('Tab')
    await expect(skip).toBeFocused()
    expect((await skip.boundingBox())!.y).toBeGreaterThanOrEqual(0)
    await page.keyboard.press('Enter')
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('main')

    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    const toggle = page.getByRole('button', {name: 'Switch language: 中文'})
    expect((await toggle.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await toggle.click()
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-Hans')
    await expect(page.getByRole('button', {name: 'Switch language: English'})).toHaveText('EN')
    expect(await page.evaluate(() => localStorage.getItem('ui-test-language'))).toBe('zh')
    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-Hans')
    expect(await page.locator('.oc-shell-brand').textContent()).toBe('Atlas zh')

    const salt = page.getByRole('button', {name: /^Salt/})
    await expect(salt).toHaveAttribute('aria-pressed', 'false')
    await salt.click()
    await expect(salt).toHaveAttribute('aria-pressed', 'true')
    expect(served.errors).toEqual([])
  } finally {await served.close()}
})

test('the search box is a combobox: arrow keys, Enter, Escape, the count announced, a click', async ({page}) => {
  const served = await open(page)
  try {
    const field = page.locator('.oc-search input')
    await field.focus()
    await page.keyboard.type('ar')
    const options = page.locator('.oc-search [role="option"]')
    await expect(options).toHaveCount(2)
    await expect(field).toHaveAttribute('aria-expanded', 'true')
    await expect(page.locator('.oc-search [role="status"]')).toHaveText('2 results')
    await page.keyboard.press('ArrowDown')
    await expect(options.nth(0)).toHaveAttribute('aria-selected', 'true')
    expect(await field.getAttribute('aria-activedescendant')).toBe(await options.nth(0).getAttribute('id'))
    await page.keyboard.press('ArrowDown')
    await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('ArrowDown')
    await expect(options.nth(0)).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('Enter')
    expect(await where(page)).toBe('/entry/1')
    await expect(page.getByRole('listbox')).toHaveCount(0)
    // Escape closes the list; a second Escape clears the text.
    await field.fill('cal')
    await expect(options).toHaveCount(1)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('listbox')).toHaveCount(0)
    expect(await field.inputValue()).toBe('cal')
    await page.keyboard.press('Escape')
    expect(await field.inputValue()).toBe('')
    // No hits: the site's words, and the form goes to the search page on Enter.
    await field.fill('zzz')
    await expect(page.locator('.oc-search-empty')).toHaveText('Nothing found')
    await page.keyboard.press('Enter')
    expect(await where(page)).toBe('/search?q=zzz')
    // A click on an option goes there and the field keeps the focus meanwhile.
    await field.fill('kait')
    await page.getByRole('option', {name: /Kaitain/}).click()
    expect(await where(page)).toBe('/entry/4')
    expect(served.errors).toEqual([])
  } finally {await served.close()}
})

test('the projection picker waits for the choice\'s module; layer toggles report', async ({page}) => {
  const served = await open(page)
  try {
    const menu = page.getByLabel('Projection').first()
    await menu.selectOption('mollweide')
    await expect.poll(() => logOf(page)).toContainEqual(['projection', 'mollweide'])
    await expect(menu).toHaveValue('mollweide')
    await expect(page.locator('select optgroup')).toHaveCount(3)
    await page.getByRole('button', {name: 'Equal Earth'}).click()
    await expect.poll(() => logOf(page)).toContainEqual(['projection', 'equal-earth'])
    const rivers = page.getByRole('checkbox', {name: 'Rivers'}), roads = page.getByRole('checkbox', {name: 'Roads'})
    await expect(rivers).toBeChecked()
    await roads.check()
    await rivers.uncheck()
    expect(await logOf(page)).toEqual(expect.arrayContaining([['layer', 'roads', true], ['layer', 'rivers', false]]))
    await expect(page.getByRole('checkbox', {name: 'Towns'})).toBeDisabled()
    expect((await roads.locator('xpath=..').boundingBox())!.height).toBeGreaterThanOrEqual(44)
    expect(served.errors).toEqual([])
  } finally {await served.close()}
})

test('the zoom buttons, the toolbar keys, the card and the drawers', async ({page}) => {
  const served = await open(page, '?page=map')
  try {
    const zoomIn = page.getByRole('button', {name: 'Zoom in'}), zoomOut = page.getByRole('button', {name: 'Zoom out'})
    for (const button of [zoomIn, zoomOut, page.getByRole('button', {name: 'Home view'}), page.getByRole('button', {name: 'Whole map'}), page.getByRole('button', {name: 'Full screen'})]) {
      const box = (await button.boundingBox())!
      expect(box.width).toBeGreaterThanOrEqual(44)
      expect(box.height).toBeGreaterThanOrEqual(44)
    }
    await zoomIn.click(); await zoomIn.click(); await zoomIn.click()
    expect((await logOf(page)).filter(entry => (entry as unknown[])[0] === 'zoomBy')).toEqual([['zoomBy', 0.7], ['zoomBy', 0.7], ['zoomBy', 0.7]])
    await expect(zoomIn).toBeDisabled()
    await zoomOut.click()
    await expect(zoomIn).toBeEnabled()
    await page.getByRole('button', {name: 'Home view'}).click()
    await page.getByRole('button', {name: 'Whole map'}).click()
    expect(await logOf(page)).toEqual(expect.arrayContaining([['home'], ['whole']]))
    // The arrow keys of the toolbar's direction, Home and End.
    await zoomOut.focus()
    await page.keyboard.press('ArrowDown')
    await expect(page.getByRole('button', {name: 'Home view'})).toBeFocused()
    await page.keyboard.press('End')
    await expect(page.getByRole('button', {name: 'Whole map'})).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(zoomIn).toBeFocused()
    await page.keyboard.press('ArrowUp')
    await expect(page.getByRole('button', {name: 'Whole map'})).toBeFocused()
    await page.keyboard.press('Home')
    await expect(zoomIn).toBeFocused()
    await expect(page.getByRole('toolbar', {name: 'Map actions'})).toHaveAttribute('aria-orientation', 'horizontal')

    // The card closes with its button and with Escape.
    const card = page.getByRole('region', {name: 'Arrakeen'})
    await expect(card).toBeVisible()
    await card.getByRole('button', {name: 'Close'}).focus()
    await page.keyboard.press('Escape')
    await expect(card).toHaveCount(0)

    // A drawer beside the map: opens, takes the focus, Escape closes and the focus goes back to the button.
    const details = page.getByRole('button', {name: 'Details', exact: true}), drawer = page.locator('#detail')
    await expect(drawer).toBeHidden()
    await details.click()
    await expect(details).toHaveAttribute('aria-expanded', 'true')
    await expect(drawer).toBeVisible()
    await expect(drawer).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(drawer).toBeHidden()
    await expect(details).toBeFocused()
    await expect(details).toHaveAttribute('aria-expanded', 'false')
    // A modal drawer keeps Tab inside it.
    const modal = page.getByRole('button', {name: 'Modal details'})
    await modal.click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await expect(page.locator('.oc-drawer-backdrop')).toBeVisible()
    for (let press = 0; press < 5; press++) {
      await page.keyboard.press('Tab')
      expect(await page.evaluate(() => !!document.activeElement?.closest('#detail'))).toBe(true)
    }
    await page.keyboard.press('Shift+Tab')
    expect(await page.evaluate(() => !!document.activeElement?.closest('#detail'))).toBe(true)
    await page.locator('.oc-drawer-backdrop').click({position: {x: 10, y: 10}})
    await expect(drawer).toBeHidden()
    await expect(modal).toBeFocused()
    expect(served.errors).toEqual([])
  } finally {await served.close()}
})

test('the full-screen button toggles, and says so', async ({page}) => {
  const served = await open(page, '?page=map')
  try {
    const enter = page.getByRole('button', {name: 'Full screen'})
    await expect(enter).toHaveAttribute('aria-pressed', 'false')
    await enter.click()
    const leave = page.getByRole('button', {name: 'Leave full screen'})
    await expect(leave).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('#full')).toHaveText('true')
    // The map's box is what is full screen: natively, or filling the window where the browser cannot.
    expect(await page.evaluate(() => document.fullscreenElement?.id === 'map' || document.getElementById('map')!.hasAttribute('data-oc-expanded'))).toBe(true)
    await leave.click()
    await expect(page.getByRole('button', {name: 'Full screen'})).toHaveAttribute('aria-pressed', 'false')
    await expect(page.locator('#full')).toHaveText('false')
    await expect(page.locator('#map')).not.toHaveAttribute('data-oc-expanded', '')
    expect(served.errors).toEqual([])
  } finally {await served.close()}
})

test('the relation graph: links with full names, a router takes the click, a node without a page is no link', async ({page}) => {
  const served = await open(page, '?page=map')
  try {
    const graph = page.getByRole('group', {name: 'Relations of Arrakis'})
    await expect(graph.getByRole('link')).toHaveCount(3)
    await expect(graph.getByRole('link', {name: 'Paul · rules'})).toHaveAttribute('href', '/e/b')
    await expect(graph.locator('text', {hasText: /^Sietch Tabr$/})).toHaveCount(1)
    await expect(graph.getByRole('link', {name: /Sietch/})).toHaveCount(0)
    // Kinds in their order (people, factions, places) and in the site's colours.
    const colours = await graph.locator('circle[data-kind]').evaluateAll(circles => circles.map(circle => [circle.getAttribute('data-kind'), getComputedStyle(circle).fill]))
    expect(colours).toEqual([['place', 'rgb(79, 122, 94)'], ['person', 'rgb(75, 106, 147)'], ['faction', 'rgb(122, 90, 140)'], ['place', 'rgb(79, 122, 94)'], ['place', 'rgb(79, 122, 94)']])
    expect(await graph.locator('line[data-direction]').evaluateAll(lines => lines.map(line => line.getAttribute('data-direction')))).toEqual(['both', 'in', 'both', 'both'])
    // The two pole captions have decorative leaders. They must not be announced or intercept link clicks.
    await expect(graph.locator('line.oc-relation-leader[aria-hidden="true"][pointer-events="none"]:not([data-direction])')).toHaveCount(2)
    await graph.getByRole('link', {name: /House Harkonnen/}).click()
    expect(await logOf(page)).toContainEqual(['navigate', 'c'])
    expect(new URL(page.url()).pathname).toBe('/ui-0270')
    await page.keyboard.press('Tab')
    await graph.getByRole('link', {name: /Paul/}).focus()
    // A key brought the focus: a ring is drawn, in the focus colour.
    expect(await graph.getByRole('link', {name: /Paul/}).evaluate(link => getComputedStyle(link).outline)).toMatch(/^2px solid rgb/)
    expect(served.errors).toEqual([])
  } finally {await served.close()}
})

for (const scheme of ['light', 'dark'] as const) {
  test(`pixels, ${scheme}: the shell and the controls are painted from the scheme, and the tokens of a site win`, async ({page}, testInfo) => {
    await page.emulateMedia({colorScheme: scheme})
    await page.setViewportSize({width: 900, height: 1500})
    const served = await open(page)
    try {
      const shell = await page.screenshot()
      await testInfo.attach(`shell-${scheme}.png`, {body: shell, contentType: 'image/png'})
      keep(`shell-${scheme}.png`, shell)
      const [header, notice] = await pixels(page, shell, [[4, 4], [4, 1490]])
      const body = await pixels(page, shell, [[880, 700]])
      // The page's own ground: white or black as the scheme says, the header and the footer the same.
      expect(scheme === 'light' ? luminance(body[0]) > 250 : luminance(body[0]) < 40).toBe(true)
      expect(scheme === 'light' ? luminance(header) > 235 : luminance(header) < 40).toBe(true)
      expect(scheme === 'light' ? luminance(notice) > 235 : luminance(notice) < 40).toBe(true)
      // What the browser computed for a pressed chip is what was painted: the accent (here LinkText of the scheme).
      const chip = page.getByRole('button', {name: /^River/}), at = await centreLeft(page, 'button[aria-pressed="true"]')
      const accent = rgbOf(await chip.evaluate(element => getComputedStyle(element).backgroundColor)), [painted] = await pixels(page, shell, [at])
      expect(painted.slice(0, 3)).toEqual(accent)
      // An unpressed chip is the raised surface, which is not the accent.
      const [flat] = await pixels(page, shell, [await centreLeft(page, '.oc-chip button[aria-pressed="false"]')])
      expect(flat.slice(0, 3)).not.toEqual(accent)
      expect(scheme === 'light' ? luminance(flat) > 235 : luminance(flat) < 40).toBe(true)
      // The scheme changes the accent too (LinkText is blue in light, a pale blue in dark).
      expect(scheme === 'light' ? accent[0] < 40 : accent[0] > 120).toBe(true)
    } finally {await served.close()}

    // A site's tokens: the accent and the radius are the site's, in either scheme.
    const custom = await open(page, '?tokens=custom')
    try {
      const shot = await page.screenshot()
      const [painted] = await pixels(page, shot, [await centreLeft(page, 'button[aria-pressed="true"]')])
      expect(painted.slice(0, 3)).toEqual([200, 30, 30])
      expect(await page.locator('.oc-search input').evaluate(input => getComputedStyle(input).borderRadius)).not.toBe('')
    } finally {await custom.close()}
  })

  test(`pixels, ${scheme}: the map controls and their swatches`, async ({page}, testInfo) => {
    await page.emulateMedia({colorScheme: scheme})
    await page.setViewportSize({width: 900, height: 1100})
    const served = await open(page, '?page=map')
    try {
      const shot = await page.locator('body').screenshot()
      await testInfo.attach(`map-${scheme}.png`, {body: shot, contentType: 'image/png'})
      keep(`map-${scheme}.png`, shot)
      const origin = (await page.locator('body').boundingBox())!
      const at = async (selector: string, dx: number, dy: number): Promise<[number, number]> => {
        const box = (await page.locator(selector).first().boundingBox())!
        return [Math.round(box.x - origin.x + dx), Math.round(box.y - origin.y + dy)]
      }
      // The swatch of the first legend item is the colour the site gave, to the pixel.
      const [land] = await pixels(page, shot, [await at('.oc-legend .oc-swatch', 10, 10)])
      expect(land.slice(0, 3)).toEqual([185, 201, 143])
      // The line swatch is 3 px of its colour through the middle.
      const [river] = await pixels(page, shot, [await at('.oc-legend li:nth-child(2) .oc-swatch', 10, 10)])
      expect(river.slice(0, 3)).toEqual([63, 121, 166])
      // The scale bar is as long as it was told (96 px) and drawn in the text colour of the scheme.
      const scale = (await page.locator('.oc-scale-bar').boundingBox())!
      expect(Math.round(scale.width)).toBe(96)
      const [rule] = await pixels(page, shot, [await at('.oc-scale-bar', 40, 5)])
      expect(scheme === 'light' ? luminance(rule) < 80 : luminance(rule) > 175).toBe(true)
      // The card and the zoom buttons are the raised surface of the scheme, over a bright map.
      const [card] = await pixels(page, shot, [await at('.oc-map-card-body', 200, 6)])
      expect(scheme === 'light' ? luminance(card) > 235 : luminance(card) < 40).toBe(true)
      const [button] = await pixels(page, shot, [await at('.oc-map-toolbar .oc-map-button', 4, 22)])
      expect(scheme === 'light' ? luminance(button) > 200 : luminance(button) < 80).toBe(true)
    } finally {await served.close()}
  })
}

const drag = async (page: Page, dx: number, dy: number) => {
  const box = (await page.locator('#host').boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy, {steps: 8})
  await page.mouse.up()
}
const cameraOf = (page: Page) => page.evaluate(() => (window.control.view as {controller: {camera: {longitude: number; latitude: number; zoom: number}}}).controller.camera)

test('the camera link of a page with a router: its own parameter, the others kept, the router told, no history entry', async ({page}) => {
  const served = await open(page, '?page=link&other=1&at=10,20,2')
  try {
    await page.waitForFunction(() => !!window.control?.view)
    expect(await cameraOf(page)).toMatchObject({longitude: 10, latitude: 20, zoom: 2})
    const entries = await page.evaluate(() => history.length)
    await drag(page, 120, 40)
    await expect.poll(() => new URL(page.url()).searchParams.get('at')).not.toBe('10,20,2')
    const url = new URL(page.url())
    expect(url.searchParams.get('other')).toBe('1')
    expect(url.searchParams.get('page')).toBe('link')
    expect(url.searchParams.get('at')).toMatch(/^-?[\d.]+,-?[\d.]+,2$/)
    // The router saw the write: the page's own state follows the URL.
    expect(await where(page)).toContain('at=')
    expect(await where(page)).toContain('other=1')
    expect(await page.evaluate(() => history.length)).toBe(entries)
    expect(served.errors).toEqual([])
  } finally {await served.close()}
})

test('the map and the camera of a page with two camera models', async ({page}) => {
  const served = await open(page, '?page=maplink&focus=a&map=chart&view=100,50,2')
  try {
    await page.waitForFunction(() => !!window.control?.view)
    // A link to the chart starts on the chart, with the chart's camera in plane units.
    expect(await cameraOf(page)).toMatchObject({longitude: 100, latitude: 50, zoom: 2})
    await drag(page, -60, 30)
    await expect.poll(() => new URL(page.url()).searchParams.get('view')).not.toBe('100,50,2')
    expect(new URL(page.url()).searchParams.get('map')).toBe('chart')
    expect(new URL(page.url()).searchParams.get('focus')).toBe('a')
    const chart = await cameraOf(page)
    // Switching to the sphere drops the chart's camera: it is no camera of the sphere.
    await page.locator('#to-sphere').click()
    await expect.poll(() => new URL(page.url()).search).toBe('?page=maplink&focus=a')
    await page.waitForFunction(() => (window.control.view as {controller: {model: {wraps?: boolean}}} | null)?.controller.model.wraps === true)
    await drag(page, 80, 20)
    await expect.poll(() => new URL(page.url()).searchParams.get('view')).toMatch(/^-?[\d.]+,-?[\d.]+,1$/)
    expect(new URL(page.url()).searchParams.get('map')).toBeNull()
    const sphere = await cameraOf(page)
    // Reloading the link gives the sphere and its camera.
    await reload(page)
    await page.waitForFunction(() => !!window.control?.view)
    const again = await cameraOf(page)
    expect(again.longitude).toBeCloseTo(sphere.longitude, 1)
    expect(again.latitude).toBeCloseTo(sphere.latitude, 1)
    await page.locator('#to-chart').click()
    await expect.poll(() => new URL(page.url()).search).toBe('?page=maplink&focus=a&map=chart')
    expect(chart.longitude).not.toBe(100)
    expect(served.errors).toEqual([])
  } finally {await served.close()}
})
