import {test, expect, type Page} from '@playwright/test'
import {REACT_MAP_DEPS, openFixture} from './server'

// 0.27.0 lib-styles (docs/styles-0270.md): the style sheets on a page of the components, in a real browser — light and
// dark by the system and by attribute, a preset, a site's own rule without !important, no sheets at all, print, reduced
// motion, the focus ring, touch targets, and pixels of the screenshot.
const LINKS = ['tokens', 'base', 'components', 'themes/parchment', 'themes/print'].map(name => `<link rel="stylesheet" href="/dist/styles/${name}.css">`).join('')
const BODY = (links: string, extra = '') => `${links}${extra}<div id="host"></div>`

async function board(page: Page, options: {links?: string; search?: string; extra?: string} = {}) {
  const server = await openFixture(page, {script: '/tests/fixtures/styles-board.tsx', path: '/styles-board', deps: REACT_MAP_DEPS, search: options.search,
    body: BODY(options.links ?? LINKS, options.extra)})
  await expect(page.locator('#board')).toBeVisible()
  await page.waitForFunction(() => document.styleSheets.length >= 0)
  return server
}
const css = (page: Page, selector: string, property: string) => page.locator(selector).first().evaluate((element, p) => getComputedStyle(element).getPropertyValue(p), property)
const token = (page: Page, name: string) => page.evaluate(n => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name)
const rgb = (hex: string) => `rgb(${[1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`
/** The pixel at (x, y) of a PNG screenshot, read back through a canvas in the page. */
const pixelOf = (page: Page, png: Buffer, x: number, y: number) => page.evaluate(async ([data, px, py]) => {
  const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob())
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height), ctx = canvas.getContext('2d')!
  ctx.drawImage(bitmap, 0, 0)
  const [r, g, b] = ctx.getImageData(px as number, py as number, 1, 1).data
  return `rgb(${r}, ${g}, ${b})`
}, [png.toString('base64'), x, y] as const)

for (const scheme of ['light', 'dark'] as const) {
  test(`${scheme}: the tokens, the components and the pixels (system preference)`, async ({page}) => {
    await page.emulateMedia({colorScheme: scheme})
    const server = await board(page, {links: LINKS.split('<link').filter(link => link && !link.includes('themes/')).map(link => '<link' + link).join('')})
    try {
      const surface = scheme === 'light' ? '#ffffff' : '#171c23', bg = scheme === 'light' ? '#f6f7f9' : '#0f1318'
      expect(await token(page, '--oc-bg')).toBe(bg)
      expect(await token(page, '--oc-surface')).toBe(surface)
      expect(await token(page, '--oc-tap')).toBe('44px')
      expect(await css(page, 'body', 'background-color')).toBe(rgb(bg))
      expect(await css(page, '.oc-ledger-card', 'background-color')).toBe(rgb(surface))
      expect(await css(page, '.oc-ledger-card', 'border-top-width')).toBe('1px')
      expect(await css(page, '.oc-ledger-card', 'border-top-color')).toBe(rgb(scheme === 'light' ? '#dde1e6' : '#272f3a'))
      expect(await css(page, '.oc-badge[data-tone=illustrative]', 'color')).toBe(rgb(scheme === 'light' ? '#855500' : '#e0b45a'))
      expect(await css(page, '.oc-badge[data-tone=unverified]', 'border-top-style')).toBe('dashed')
      expect(await css(page, '.oc-state[data-kind=error]', 'color')).toBe(rgb(scheme === 'light' ? '#b3261e' : '#ff8a80'))
      expect(await css(page, '.oc-popup', 'background-color')).toBe(rgb(scheme === 'light' ? '#ffffff' : '#1f2630'))
      expect(await css(page, '.oc-nesting-cell', 'fill')).not.toBe('rgb(0, 0, 0)')
      // Touch targets: every control of the ledger is at least 44 px tall and wide.
      for (const box of await page.locator('.oc-ledger-controls button, .oc-ledger-controls select, .oc-state-action button').evaluateAll(list => list.map(e => e.getBoundingClientRect().toJSON())))
        expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(43.5)
      // Pixels: the middle of the ledger card shows the surface, the page margin shows the page.
      const png = await page.screenshot({animations: 'disabled'})
      const card = (await page.locator('.oc-ledger-card').first().boundingBox())!
      expect(await pixelOf(page, png, Math.round(card.x + card.width - 6), Math.round(card.y + card.height - 6))).toBe(rgb(surface))
      expect(await pixelOf(page, png, 2, 2)).toBe(rgb(bg))
      // The skip link is off screen until it has focus.
      expect((await page.locator('.oc-skip-link').boundingBox())!.y).toBeLessThan(0)
      await page.keyboard.press('Tab')
      await expect(page.locator('.oc-skip-link')).toBeFocused()
      expect((await page.locator('.oc-skip-link').boundingBox())!.y).toBeGreaterThanOrEqual(0)
      expect(await css(page, '.oc-skip-link', 'outline-style')).toBe('solid')
      await test.info().attach(`styles-${scheme}.png`, {body: png, contentType: 'image/png'})
      expect(server.errors).toEqual([])
    } finally {await server.close()}
  })
}

test('data-oc-theme forces a set against the system, and a scoped element takes its own', async ({page}) => {
  await page.emulateMedia({colorScheme: 'light'})
  const server = await board(page, {search: '?theme=dark', extra: '<style>#names{display:block}</style>'})
  try {
    expect(await token(page, '--oc-surface')).toBe('#171c23')
    expect(await css(page, '.oc-ledger-card', 'background-color')).toBe(rgb('#171c23'))
    expect(await css(page, 'html', 'color-scheme')).toBe('dark')
    await page.evaluate(() => {document.documentElement.dataset.ocTheme = 'light'; document.querySelector<HTMLElement>('#states')!.dataset.ocTheme = 'dark'})
    expect(await css(page, '.oc-ledger-card', 'background-color')).toBe(rgb('#ffffff'))
    expect(await css(page, '#states .oc-state', 'color')).not.toBe(await css(page, '.oc-ledger-card', 'color'))
    expect(await page.locator('#states').evaluate(e => getComputedStyle(e).getPropertyValue('--oc-bg').trim())).toBe('#0f1318')
  } finally {await server.close()}
})

test('a preset overrides the tokens in both modes, and a site rule beats the library without !important', async ({page}) => {
  const server = await board(page, {search: '?preset=parchment', extra: '<style>.oc-ledger-card{border-color: rgb(255, 0, 0)} :root{--oc-radius: 3px}</style>'})
  try {
    await page.emulateMedia({colorScheme: 'light'})
    expect(await token(page, '--oc-accent')).toBe('#8a3b2a')
    expect(await token(page, '--oc-map-ocean')).toBe('#a9c4d8')
    await page.emulateMedia({colorScheme: 'dark'})
    expect(await token(page, '--oc-accent')).toBe('#e09a7a')
    expect(await token(page, '--oc-bg')).toBe('#15171c')
    // A rule of the page, in no layer, wins over every layered rule, whatever its selector.
    expect(await css(page, '.oc-ledger-card', 'border-top-color')).toBe('rgb(255, 0, 0)')
    // And a token the page sets itself wins over the preset's and the default's.
    expect(await token(page, '--oc-radius')).toBe('3px')
    expect(await css(page, '.oc-ledger-card', 'border-top-left-radius')).toBe('3px')
    // Swapping the preset swaps the look.
    await page.evaluate(() => {document.documentElement.dataset.ocPreset = 'print'})
    expect(await token(page, '--oc-font-sans')).toContain('Georgia')
    expect(await token(page, '--oc-map-land')).toBe('#3a3526') // 0.27.0 merge: the stylesheets carry the lib-themes presets (tools/themes-css.ts)
  } finally {await server.close()}
})

test('the components work without any style sheet: nothing hidden, nothing broken, sight-hidden text stays hidden', async ({page}) => {
  const server = await board(page, {links: ''})
  try {
    await expect(page.getByText('End-Permian')).toBeVisible()
    await expect(page.getByRole('button', {name: 'Cards'})).toBeVisible()
    expect(await css(page, '.oc-ledger-card', 'border-top-width')).toBe('0px')
    const hidden = await page.locator('#names [data-compact] [style*="clip"]').first().boundingBox()
    expect(hidden!.width).toBeLessThanOrEqual(1)
    expect(await page.locator('.oc-skeleton').first().getAttribute('aria-hidden')).toBe('true')
    expect(await page.locator('.oc-ledger-bar').count()).toBeGreaterThan(0)
    expect(server.errors).toEqual([])
  } finally {await server.close()}
})

test('print takes light tokens and drops the controls; reduced motion stops the pulse', async ({page}) => {
  await page.emulateMedia({colorScheme: 'dark'})
  const server = await board(page, {links: LINKS.split('<link').filter(link => link && !link.includes('themes/')).map(link => '<link' + link).join('')})
  try {
    expect(await css(page, '.oc-skeleton-line', 'animation-name')).toBe('oc-pulse')
    await page.emulateMedia({reducedMotion: 'reduce'})
    expect(await css(page, '.oc-skeleton-line', 'animation-name')).toBe('none')
    await page.emulateMedia({reducedMotion: 'no-preference', media: 'print'})
    expect(await token(page, '--oc-bg')).toBe('#ffffff')
    expect(await token(page, '--oc-text')).toBe('#000000')
    expect(await css(page, '.oc-ledger-controls', 'display')).toBe('none')
    expect(await css(page, '.oc-skip-link', 'display')).toBe('none')
    await page.emulateMedia({media: 'screen'})
    await page.emulateMedia({contrast: 'more'} as never)
    expect(await token(page, '--oc-line')).toBe(await token(page, '--oc-text'))
  } finally {await server.close()}
})

test('keyboard focus shows a ring in the focus colour on buttons and tree items', async ({page}) => {
  await page.emulateMedia({colorScheme: 'light'})
  const server = await board(page)
  try {
    await page.getByRole('button', {name: 'Age'}).focus()
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Tab')
    const age = page.getByRole('button', {name: 'Age'})
    await expect(age).toBeFocused()
    expect(await css(page, 'button:focus', 'outline-style')).toBe('solid')
    expect(await css(page, 'button:focus', 'outline-color')).toBe(await page.evaluate(() => {const probe = document.createElement('i'); probe.style.color = 'var(--oc-focus)'; document.body.append(probe); const c = getComputedStyle(probe).color; probe.remove(); return c}))
    await page.locator('.oc-nesting [role=treeitem]').first().focus()
    await page.keyboard.press('ArrowDown')
    expect(await page.locator('.oc-nesting-cell:focus > rect').evaluate(e => getComputedStyle(e).strokeWidth)).toBe('3px')
  } finally {await server.close()}
})
