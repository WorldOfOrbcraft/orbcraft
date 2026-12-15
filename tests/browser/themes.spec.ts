import {test, expect} from '@playwright/test'
import {openFixture} from './server'

async function open(page: import('@playwright/test').Page) {
  const server = await openFixture(page, {script: '/tests/fixtures/themes.ts', path: '/themes', body: '', bodyStyle: 'margin:0'})
  await expect(page.locator('body[data-ready]')).toHaveCount(1)
  return server
}

test('map themes: every preset in light and dark paints the sea, the land and the names in the theme\'s colours', async ({page}) => {
  test.setTimeout(120000)
  const server = await open(page)
  try {
    const out = await page.evaluate(() => window.themesFixture.regions()) as Record<string, {background: boolean; sea: boolean; land: boolean; label: number}>
    expect(Object.keys(out)).toHaveLength(10)
    for (const [name, found] of Object.entries(out)) {
      expect(found.background, `${name} background`).toBe(true)
      expect(found.sea, `${name} sea`).toBe(true)
      expect(found.land, `${name} land`).toBe(true)
      expect(found.label, `${name} names`).toBeGreaterThan(3)
    }
    // The defect of four sites: a region name did not change with the scheme. Under a theme it is the scheme's.
    const names = await page.evaluate(() => window.themesFixture.names())
    expect(names.inLight).toBeGreaterThan(3)
    expect(names.inDark).toBeGreaterThan(3)
    expect(names.differs).toBe(true)
    expect(server.errors).toEqual([])
  } finally {await server.close()}
})

test('map themes: a sheet of all ten, attached as a picture', async ({page}, testInfo) => {
  const server = await open(page)
  try {
    const url = await page.evaluate(() => window.themesFixture.sheet())
    await testInfo.attach('themes.png', {body: Buffer.from(url.split(',')[1], 'base64'), contentType: 'image/png'})
    // OC_THEMES_SHEET=path.png writes the picture to look at.
    if (process.env.OC_THEMES_SHEET) (await import('node:fs')).writeFileSync(process.env.OC_THEMES_SHEET, Buffer.from(url.split(',')[1], 'base64'))
    expect(url.length).toBeGreaterThan(5000)
    expect(server.errors).toEqual([])
  } finally {await server.close()}
})

test('map themes: the region painter, point bubbles and the scale bar take a theme', async ({page}) => {
  test.setTimeout(120000)
  const server = await open(page)
  try {
    const painter = await page.evaluate(() => window.themesFixture.painter())
    expect(painter.sea).toBe(true)
    expect(painter.land).toBe(true)
    expect(painter.ring).toBeGreaterThan(10)
    const points = await page.evaluate(() => window.themesFixture.points())
    expect(points.point).toBe(true)
    expect(points.cluster).toBe(true)
    const scale = await page.evaluate(() => window.themesFixture.scale())
    expect(scale.bar).toBe(true)
    expect(scale.text).toBe(true)
    expect(server.errors).toEqual([])
  } finally {await server.close()}
})

test('map themes: --oc-map-* variables are read back as a theme and a forced scheme is watched', async ({page}) => {
  test.setTimeout(120000)
  const server = await open(page)
  try {
    const css = await page.evaluate(() => window.themesFixture.css())
    expect(css.read).toEqual({bg: '#112233', ocean: '#223344', land: '#334455', stroke: '#445566', graticule: '#556677', place: '#667788', region: '#667788', halo: '#778899', selected: '#8899aa', hovered: '#99aabb', haloWidth: 4, water: '#28506e'})
    expect(css.again).toEqual({bg: '#112233', land: '#334455', haloWidth: 4})
    expect(css.written).toBe(true)
    // Dark, then light; the same scheme again is no change; nothing after the watch is stopped.
    expect(css.seen).toEqual(['dark', 'light'])
    const api = await page.evaluate(() => window.themesFixture.api())
    expect(api.land).toBe('#123456')
    expect(api.water).toBe('#8fb3cc')
    expect(api.halo).toBe(5)
    expect(api.colors).toBe('#123456')
    expect(api.label).toBe(5)
    expect(api.paint).toEqual({fill: '#1f1a16', stroke: '#ffffffcc', strokeWidth: 5, paintOrder: 'stroke', strokeLinejoin: 'round', font: '600 12.5px system-ui'})
    expect(server.errors).toEqual([])
  } finally {await server.close()}
})
