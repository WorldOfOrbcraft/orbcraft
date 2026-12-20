import {readFileSync} from 'node:fs'
import {test, expect, type Page} from '@playwright/test'
import {REACT_DEPS, REACT_MAP_DEPS, openFixture} from './server'
import {a11yCheck, auditPage, contrastCheck, keyboardCheck} from '../../dist/site.js'
import type {A11yReport} from '../../src/react/a11y/audit'
import type {SmokePage, SmokeVisit} from '../../src/site/smoke'

// 0.49 ui (docs/guides/site-shell.md): the shell assembled from the library's components (tests/fixtures/ui-0490.tsx)
// in Chromium: the audit of `./react/a11y` through the site kit's checks finds nothing in light and dark, at desktop
// and phone sizes and in the presets; the keyboard reaches everything with a visible focus; tabs, segmented control,
// dialog, shortcuts, theme, phone menu, share and time slider by keyboard and pointer; reduced motion. Also the
// audit of the 0.27 shell and map pages (tests/fixtures/ui-0270.tsx). Uses dist (bun run build:lib).
const open = (page: Page, search = '') => openFixture(page, {script: '/tests/fixtures/ui-0490.tsx', path: '/ui-0490', search, deps: REACT_DEPS, body: '<div id="host-root"></div>'})
const ready = (page: Page) => page.getByRole('heading', {level: 1, name: 'Arrakis'}).waitFor()
const visit = (path: string): SmokeVisit => ({route: {path}, viewport: 'test', url: path, timeoutMs: 10000})
const run = (check: ReturnType<typeof a11yCheck>, page: Page, path = '/ui-0490') => check.run(page as unknown as SmokePage, visit(path)) as Promise<string[]>
const logOf = (page: Page) => page.evaluate(() => window.log as unknown[][])
const active = (page: Page) => page.evaluate(() => {
  const element = document.activeElement as HTMLElement | null
  return element ? `${element.tagName.toLowerCase()}${element.getAttribute('role') ? `[${element.getAttribute('role')}]` : ''}:${(element.getAttribute('aria-label') ?? element.textContent ?? '').trim().slice(0, 30)}` : ''
})

test('the assembled shell passes the audit in light and dark, at desktop and phone width', async ({page}) => {
  const served = await open(page)
  try {
    await ready(page)
    const reports: A11yReport[] = []
    const problems = await run(a11yCheck({schemes: ['light', 'dark'], minImpact: 'minor', onReport: report => reports.push(report)}), page)
    expect(problems).toEqual([])
    expect(reports).toHaveLength(2)
    // The audit did look: names, contrast and targets of dozens of elements.
    for (const report of reports) {
      expect(report.checked['button-name']).toBeGreaterThan(15)
      expect(report.checked['color-contrast']).toBeGreaterThan(40)
      expect(report.checked['target-size']).toBeGreaterThan(25)
      expect(report.incomplete.filter(finding => finding.rule !== 'color-contrast')).toEqual([])
    }
    await page.setViewportSize({width: 390, height: 844})
    expect(await run(a11yCheck({schemes: ['light', 'dark'], minImpact: 'minor'}), page)).toEqual([])
    // Every control of the kit is 44 px high at least on a phone (its own rule, stricter than 2.5.8's 24); the page's
    // own bare buttons and text links are the site's.
    const small = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('button[class^="oc-"], [role="tab"], [role="radio"], .oc-shell-nav a, input[class^="oc-"], .oc-search input, select')]
      .filter(element => element.getClientRects().length && !element.closest('[hidden]'))
      .map(element => ({text: (element.getAttribute('aria-label') ?? element.textContent ?? '').trim(), box: element.getBoundingClientRect()}))
      .filter(({box}) => box.width < 43.5 || box.height < 43.5).map(({text, box}) => `${text} ${Math.round(box.width)}x${Math.round(box.height)}`))
    expect(small).toEqual([])
    expect(served.errors).toEqual([])
  } finally {await served.close()}
})

test('every preset keeps text contrast in light and dark', async ({page}) => {
  for (const preset of ['parchment', 'dark-scientific', 'dark-terrain', 'star-chart']) {
    const served = await openFixture(page, {script: '/tests/fixtures/ui-0490.tsx', path: '/ui-0490', search: `?preset=${preset}`, deps: REACT_DEPS, body: '<div id="host-root"></div>'})
    try {
      await ready(page)
      // The preset's stylesheet is the token file of styles/themes, added by the test.
      await page.addStyleTag({content: readFileSync(`src/styles/themes/${preset}.css`, 'utf8')})
      expect(await run(contrastCheck({minImpact: 'minor'}), page), preset).toEqual([])
    } finally {await served.close()}
  }
})

test('the keyboard reaches every control from the skip link on, each with a visible focus', async ({page}) => {
  const served = await open(page)
  try {
    await ready(page)
    expect(await run(keyboardCheck({maxTabs: 60, minStops: 25}), page)).toEqual([])
    await page.setViewportSize({width: 390, height: 844})
    expect(await run(keyboardCheck({maxTabs: 60, minStops: 15}), page)).toEqual([])
  } finally {await served.close()}
})

test('tabs: one stop, the arrow keys choose and skip the disabled tab, Home and End', async ({page}) => {
  const served = await open(page)
  try {
    await ready(page)
    const overview = page.getByRole('tab', {name: 'Overview'})
    await overview.focus()
    await page.keyboard.press('ArrowRight')
    await expect(page.getByRole('tab', {name: 'Layers'})).toBeFocused()
    await expect(page.getByRole('tab', {name: 'Layers'})).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('tabpanel', {name: 'Layers'})).toContainText('Qanats')
    await page.keyboard.press('End')
    await expect(page.getByRole('tab', {name: 'Sources'})).toBeFocused() // 'Unavailable' is disabled
    await page.keyboard.press('ArrowRight')
    await expect(page.getByRole('tab', {name: 'Overview'})).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(page.getByRole('tabpanel', {name: 'Overview'})).toBeFocused()
    expect((await logOf(page)).filter(entry => entry[0] === 'tab').map(entry => entry[1])).toEqual(['layers', 'sources', 'overview'])
  } finally {await served.close()}
})

test('segmented control: a radio group the arrow keys move through', async ({page}) => {
  const served = await open(page)
  try {
    await ready(page)
    const group = page.getByRole('radiogroup', {name: 'Map'})
    await group.getByRole('radio', {name: 'Surface'}).focus()
    await page.keyboard.press('ArrowRight')
    await expect(group.getByRole('radio', {name: 'Detail map'})).toBeFocused()
    await expect(group.getByRole('radio', {name: 'Detail map'})).toHaveAttribute('aria-checked', 'true')
    await page.keyboard.press('ArrowUp')
    await expect(group.getByRole('radio', {name: 'Surface'})).toHaveAttribute('aria-checked', 'true')
    await group.getByRole('radio', {name: /Sky/}).click()
    expect((await logOf(page)).filter(entry => entry[0] === 'frame').map(entry => entry[1])).toEqual(['detail', 'surface', 'sky'])
    // Only the chosen option is in the tab order.
    expect(await group.locator('[tabindex="0"]').count()).toBe(1)
  } finally {await served.close()}
})

test('dialog: opens on its button, keeps the focus, closes on Escape and returns the focus', async ({page}) => {
  const served = await open(page)
  try {
    await ready(page)
    const opener = page.getByRole('button', {name: 'Open the note'})
    await opener.click()
    const dialog = page.getByRole('dialog', {name: 'A note'})
    await expect(dialog).toBeVisible()
    await expect(dialog).toHaveAttribute('aria-describedby', /.+/)
    const seen = new Set<string>()
    for (let i = 0; i < 6; i++) {seen.add(await active(page)); await page.keyboard.press('Tab')}
    // The focus went round the dialog's three controls and never left it.
    expect([...seen].sort()).toEqual(['a:Spice', 'button:Close', 'button:Done'])
    expect(await page.evaluate(() => document.querySelector('dialog[open]')!.contains(document.activeElement))).toBe(true)
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(opener).toBeFocused()
    // The backdrop closes it too.
    await opener.click()
    await page.mouse.click(5, 5)
    await expect(dialog).toBeHidden()
    expect((await logOf(page)).filter(entry => entry[0] === 'dialog')).toHaveLength(2)
  } finally {await served.close()}
})

test('shortcuts: / and Ctrl+K search, not while typing; ? lists them; t switches the theme and it is kept', async ({page}) => {
  const served = await open(page)
  try {
    await ready(page)
    await page.locator('body').click({position: {x: 600, y: 5}})
    await page.keyboard.press('/')
    const field = page.getByRole('combobox', {name: 'Search'})
    await expect(field).toBeFocused()
    await page.keyboard.type('t/')
    await expect(field).toHaveValue('t/')
    await expect(page.locator('html')).not.toHaveAttribute('data-oc-theme', /./)
    await field.blur()
    await page.keyboard.press('Control+k')
    await expect(field).toBeFocused()
    await field.blur()
    await page.keyboard.press('Shift+?')
    const help = page.getByRole('dialog', {name: 'Keyboard shortcuts'})
    await expect(help).toBeVisible()
    await expect(help.locator('kbd')).toContainText(['/', 'Ctrl+K', 'T', 'Escape', '?'])
    await expect(help.locator('dd')).toContainText(['Search', 'Switch theme', 'Close the card', 'Show keyboard shortcuts'])
    await page.keyboard.press('Escape')
    await expect(help).toBeHidden()
    await page.keyboard.press('t')
    await expect(page.locator('html')).toHaveAttribute('data-oc-theme', 'dark')
    const bg = await page.evaluate(() => getComputedStyle(document.querySelector('.oc-shell')!).backgroundColor)
    expect(bg).toBe('rgb(15, 19, 24)')
    await page.reload()
    await ready(page)
    await expect(page.locator('html')).toHaveAttribute('data-oc-theme', 'dark')
    await page.getByRole('button', {name: 'System'}).click()
    await expect(page.locator('html')).not.toHaveAttribute('data-oc-theme', /./)
    expect(await page.evaluate(() => localStorage.getItem('ui-0490-theme'))).toBe('system')
  } finally {await served.close()}
})

test('phone menu: the links give way to a button; the panel keeps the focus, closes on Escape and on a link', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844})
  const served = await open(page)
  try {
    await ready(page)
    await expect(page.locator('.oc-shell-nav')).toBeHidden()
    await expect(page.locator('.oc-shell-header > .oc-shell-search')).toBeHidden()
    const button = page.getByRole('button', {name: 'Menu', exact: true})
    await expect(button).toBeVisible()
    await button.click()
    const panel = page.getByRole('dialog', {name: 'Menu'})
    await expect(panel).toBeVisible()
    await expect(button).toHaveAttribute('aria-expanded', 'true')
    for (let i = 0; i < 14; i++) await page.keyboard.press('Tab')
    expect(await page.evaluate(() => !!document.activeElement?.closest('.oc-nav-menu-panel'))).toBe(true)
    await expect(panel.getByRole('combobox', {name: 'Search'})).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(panel).toBeHidden()
    await expect(button).toBeFocused()
    await button.click()
    await panel.getByRole('link', {name: 'Names'}).click()
    await expect(panel).toBeHidden()
    await expect(page.locator('#where')).toHaveText('/names')
    // Wider than the menu's width: the links are back and the button is gone.
    await page.setViewportSize({width: 1100, height: 800})
    await expect(page.locator('.oc-shell-nav')).toBeVisible()
    await expect(button).toBeHidden()
  } finally {await served.close()}
})

test('share: copies the link and says so; shows the link to copy by hand when the clipboard refuses', async ({page, context}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const served = await open(page)
  try {
    await ready(page)
    await page.getByRole('button', {name: 'Copy link'}).click()
    await expect(page.locator('.oc-share-note')).toHaveText('Link copied')
    await expect(page.locator('[data-oc-announcer="polite"]')).toHaveText('Link copied')
    const copied = await page.evaluate(() => navigator.clipboard.readText())
    expect(copied).toMatch(/\/ui-0490\?frame=surface&year=10191$/)
    await page.evaluate(() => {navigator.clipboard.writeText = () => Promise.reject(new Error('denied'))})
    await page.getByRole('button', {name: 'Copy link'}).click()
    const field = page.getByLabel('Copy this link:')
    await expect(field).toHaveValue(copied)
    expect(await field.evaluate((input: HTMLInputElement) => [input.selectionStart, input.selectionEnd, input.value.length])).toEqual([0, copied.length, copied.length])
    expect((await logOf(page)).filter(entry => entry[0] === 'share').map(entry => entry[1])).toEqual(['copied', 'manual'])
  } finally {await served.close()}
})

test('time slider: the keys and buttons step, the value is read as words, play runs to the end and stops', async ({page}) => {
  const served = await open(page)
  try {
    await ready(page)
    const range = page.getByRole('slider', {name: 'Year'})
    await expect(range).toHaveAttribute('aria-valuetext', '10191 AG')
    await range.focus()
    await page.keyboard.press('ArrowRight')
    await expect(range).toHaveAttribute('aria-valuetext', '10192 AG')
    await page.getByRole('button', {name: 'Earlier'}).click()
    await page.getByRole('button', {name: 'Earlier'}).click()
    await expect(page.locator('.oc-time-value')).toHaveText('10190 AG')
    await page.getByRole('button', {name: 'Arrival'}).click()
    await expect(range).toHaveValue('10175')
    await page.getByRole('button', {name: 'Play'}).click()
    await expect(page.getByRole('button', {name: 'Pause'})).toHaveAttribute('aria-pressed', 'true')
    await expect(range).toHaveValue('10200', {timeout: 8000})
    await expect(page.getByRole('button', {name: 'Play'})).toHaveAttribute('aria-pressed', 'false')
    await expect(page.getByRole('button', {name: 'Later'})).toBeDisabled()
  } finally {await served.close()}
})

test('reduced motion: the hook follows the setting and the dialog and menu do not animate', async ({page}) => {
  await page.emulateMedia({reducedMotion: 'reduce'})
  const served = await open(page)
  try {
    await ready(page)
    await expect(page.locator('#state')).toContainText('motion reduced')
    await page.getByRole('button', {name: 'Open the note'}).click()
    await expect(page.getByRole('dialog', {name: 'A note'})).toBeVisible()
    expect(await page.evaluate(() => getComputedStyle(document.querySelector('dialog[open]')!).animationName)).toBe('none')
    await page.keyboard.press('Escape')
    await page.emulateMedia({reducedMotion: 'no-preference'})
    await expect(page.locator('#state')).toContainText('motion full')
    await page.getByRole('button', {name: 'Open the note'}).click()
    await expect(page.getByRole('dialog', {name: 'A note'})).toBeVisible()
    expect(await page.evaluate(() => getComputedStyle(document.querySelector('dialog[open]')!).animationName)).toBe('oc-dialog-in')
  } finally {await served.close()}
})

test('the 0.27 shell and map pages pass the audit after the 0.49 fixes', async ({page}) => {
  for (const which of ['shell', 'map']) {
    const served = await openFixture(page, {script: '/tests/fixtures/ui-0270.tsx', path: '/ui-0270', search: `?page=${which}`, deps: REACT_MAP_DEPS, body: '<div id="host-root"></div>'})
    try {
      await page.waitForFunction(() => document.querySelector('.oc-shell, #map'))
      await page.evaluate(() => {document.title = 'Fixture'; document.documentElement.lang = 'en'})
      // The fixture page is not a site: its own markup (a bare output, a gradient map) is left to the site's check.
      const report = await auditPage(page, {disable: ['landmark-one-main', 'heading-order']})
      expect(report.violations.map(finding => `${finding.rule}: ${finding.message} at ${finding.selector}`), which).toEqual([])
    } finally {await served.close()}
  }
})

test('the audit finds what it claims to find', async ({page}) => {
  const served = await open(page)
  try {
    await ready(page)
    await page.evaluate(() => {
      const bad = document.createElement('div')
      bad.id = 'bad'
      bad.innerHTML = `<button id="b1"></button><a id="a1" href="/x"></a><input id="i1"><img id="m1" src="data:,">
        <p id="p1" style="color:#999;background:#fff">Pale text</p>
        <button id="b2" style="all:unset;display:inline-block;width:12px;height:12px">x</button><button id="b3" style="all:unset;display:inline-block;width:12px;height:12px">y</button>
        <div aria-hidden="true"><button id="b4">Hidden</button></div><div role="tabpanel" id="t1"></div><span role="buttn">?</span>
        <div tabindex="3">Jump</div><button id="b5" aria-controls="nowhere">Ref</button><li id="l1" role="listitem">Orphan</li>
        <a href="/y" id="a2"><button>Nested</button></a><dialog id="d1" open>Unnamed</dialog><h2>Top</h2><h4>Deep</h4>
        <input id="f1" type="file" aria-label="Open a scene" style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)">`
      document.querySelector('main')!.append(bad)
    })
    const report = await auditPage(page, {root: '#bad', limit: 100})
    const rules = new Set(report.violations.map(finding => finding.rule))
    for (const rule of ['button-name', 'link-name', 'label', 'image-alt', 'color-contrast', 'target-size', 'aria-hidden-focus', 'aria-roles', 'tabindex',
      'aria-reference', 'aria-required-parent', 'nested-interactive', 'dialog-name', 'heading-order']) expect(rules, rule).toContain(rule)
    expect(report.violations.find(finding => finding.rule === 'color-contrast')!.message).toMatch(/2\.8\d?:1/)
    // A visually hidden control is no pointer target; its name still counts.
    expect(report.violations.filter(finding => finding.selector.includes('#f1'))).toEqual([])
    // The page-wide rules look at the document.
    await page.evaluate(() => {document.title = ''; document.documentElement.removeAttribute('lang')})
    const page2 = await auditPage(page, {rules: ['document-title', 'html-has-lang']})
    expect(page2.violations.map(finding => finding.rule).sort()).toEqual(['document-title', 'html-has-lang'])
  } finally {await served.close()}
})
