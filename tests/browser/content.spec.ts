import {test, expect} from '@playwright/test'
import {createServer} from 'vite'

test('content components: axis zoom reveals finer bands, ledger ranks within one scope, dispersals paint', async ({page}) => {
  const server = await createServer({configFile: false, publicDir: false,
    optimizeDeps: {noDiscovery: true, include: ['react', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-dom/client', 'd3-geo']},
    server: {host: '127.0.0.1', port: 0}})
  try {
    await server.listen()
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    const url = new URL('/content-board', server.resolvedUrls!.local[0]).href
    await page.route(url, route => route.fulfill({contentType: 'text/html', body:
      '<!doctype html><div id="host"></div><script type="module" src="/tests/fixtures/content-board.tsx"></script>'}))
    page.on('console', m => m.type() === 'error' && errors.push(m.text()))
    await page.goto(url)
    const axis = page.getByRole('slider')
    await expect(axis).toBeVisible()
    await expect(page.locator('[data-rank="age"]')).toHaveCount(0)

    // Wheel-zoom around the K–Pg boundary until stage bands appear.
    const box = await axis.boundingBox()
    const kpgX = box!.x + (538.8 - 66) / 538.8 * 600
    for (let i = 0; i < 12 && !(await page.locator('[data-rank="age"]').count()); i++) {
      await page.mouse.move(kpgX, box!.y + 5)
      await page.mouse.wheel(0, -600)
    }
    await expect(page.locator('[data-rank="age"]')).toHaveCount(1)
    const state = await page.evaluate(() => window.axisState)
    expect(state.window.older - state.window.younger).toBeLessThan(100e6)
    expect(state.window.older).toBeGreaterThan(66e6)
    expect(state.window.younger).toBeLessThan(66e6)

    // A click without dragging moves the cursor.
    const before = (await page.evaluate(() => window.axisState)).cursor
    await page.mouse.click(box!.x + 300, box!.y + 5)
    expect((await page.evaluate(() => window.axisState)).cursor).not.toBe(before)

    // Severity ranks the two comparable events; the third has no comparable measure.
    const cards = page.locator('.oc-ledger-card')
    await expect(cards).toHaveCount(3)
    await expect(cards.nth(0)).toContainText('End-Permian')
    await expect(cards.nth(0)).toContainText('#1')
    await expect(cards.nth(1)).toContainText('#2')
    await expect(cards.nth(2)).not.toContainText('#')
    await page.getByRole('button', {name: 'Age'}).click()
    await expect(cards.nth(0)).toContainText('End-Ordovician')
    await page.getByRole('button', {name: 'Table'}).click()
    await page.getByRole('cell', {name: 'K–Pg'}).click()
    expect((await page.evaluate(() => window.axisState)).selected).toBe('kpg')

    await expect(page.locator('.oc-evidence a')).toHaveAttribute('href', 'https://doi.org/10.1/x')
    await expect(page.locator('.oc-evidence [data-missing]')).toHaveText('missing')
    await expect(page.locator('.oc-dispersal-legend li')).toHaveCount(4)
    expect(Number(await page.locator('canvas').first().getAttribute('data-painted'))).toBeGreaterThan(200)
    const regions = page.locator('canvas[data-picked]')
    const rbox = await regions.boundingBox()
    await page.mouse.click(rbox!.x + 150, rbox!.y + 50)
    await expect(regions).toHaveAttribute('data-picked', 'east')
    await page.mouse.click(rbox!.x + 40, rbox!.y + 50)
    await expect(regions).toHaveAttribute('data-picked', 'west')
    await expect(page.locator('.oc-datings dt')).toHaveText('c. 10,000 BDP')
    await expect(page.locator('.oc-datings [data-calendar=k]')).toContainText('c. -8,000 KC')
    await expect(page.locator('.oc-datings dd').last()).toContainText('7,000 BDP')
    expect(errors).toEqual([])
  } finally {
    await server.close()
  }
})

test('long ledgers arrive over frames, hosts keep ledger state, tick labels do not run into each other', async ({page}) => {
  const server = await createServer({configFile: false, publicDir: false,
    optimizeDeps: {noDiscovery: true, include: ['react', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-dom/client']},
    server: {host: '127.0.0.1', port: 0}})
  try {
    await server.listen()
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', m => m.type() === 'error' && errors.push(m.text()))
    const url = new URL('/content-long', server.resolvedUrls!.local[0]).href
    await page.route(url, route => route.fulfill({contentType: 'text/html', body:
      '<!doctype html><div id="host"></div><script type="module" src="/tests/fixtures/content-long.tsx"></script>'}))
    await page.goto(url)

    // Twenty rows at first, twenty more on every frame, all 240 in the end.
    const plain = page.getByTestId('plain')
    await expect(plain.locator('.oc-ledger-card')).toHaveCount(240)
    await expect(plain.locator('.oc-ledger')).not.toHaveAttribute('aria-busy', /.*/)
    const counts = await page.evaluate(() => window.plain)
    expect(counts).toEqual(Array.from({length: 12}, (_, i) => 20 * (i + 1)))
    // A selected row far down is there from the first frame on.
    await expect(page.getByTestId('linked').locator('.oc-ledger-card')).toHaveCount(240)
    const linked = await page.evaluate(() => window.linked)
    expect(linked[0]).toBe(151)
    expect(linked.at(-1)).toBe(240)
    expect(linked).toEqual([151, 171, 191, 211, 231, 240])
    await expect(page.getByTestId('linked').locator('[aria-current=true]')).toContainText('Event 150')

    // The host keeps the state: a click reports the whole state and shows what the host then passes.
    const hosted = page.getByTestId('hosted')
    await expect(hosted.locator('.oc-ledger-card')).toHaveCount(6)
    await expect(hosted.locator('.oc-ledger-rank')).toHaveCount(0)
    await hosted.getByRole('button', {name: 'Table'}).click()
    await expect(hosted.locator('table')).toBeVisible()
    await hosted.getByRole('combobox').selectOption({index: 1})
    await hosted.getByRole('button', {name: 'Age'}).click()
    await hosted.getByRole('combobox').selectOption({index: 0})
    expect(await page.evaluate(() => window.hostedCalls)).toEqual([
      {sort: 'severity', comparison: null, view: 'table'},
      {sort: 'severity', comparison: 'genus-loss|%|marine genera' as const, view: 'table'},
      {sort: 'age', comparison: 'genus-loss|%|marine genera' as const, view: 'table'},
      {sort: 'age', comparison: null, view: 'table'},
    ])
    expect(JSON.parse((await hosted.getAttribute('data-state'))!)).toEqual({sort: 'age', comparison: null, view: 'table'})
    // A host that does not follow keeps what it passes; the other values stay the ledger's own.
    const pinned = page.getByTestId('pinned')
    await pinned.getByRole('button', {name: 'Table'}).click()
    await pinned.getByRole('button', {name: 'Duration'}).click()
    await expect(pinned.locator('.oc-ledger-card')).toHaveCount(6)
    await expect(pinned.locator('table')).toHaveCount(0)
    await expect(pinned.getByRole('button', {name: 'Duration'})).toHaveAttribute('aria-pressed', 'true')
    expect(await page.evaluate(() => window.pinnedCalls)).toEqual([
      {sort: 'age', comparison: 'genus-loss|%|marine genera' as const, view: 'table'},
      {sort: 'duration', comparison: 'genus-loss|%|marine genera' as const, view: 'cards'},
    ])

    // Tick labels as the browser lays them out: none touches the next, and short ones are all there.
    const boxes = (name: string) => page.evaluate(id => [...document.querySelectorAll(`[data-testid=${id}] text[font-size="10"]`)]
      .map(text => {const box = text.getBoundingClientRect(); return [box.left, box.right, text.textContent] as const}).sort((a, b) => a[0] - b[0]), name)
    const long = await boxes('long-axis'), short = await boxes('short-axis')
    expect(short.length).toBe(4)
    expect(long.length).toBeGreaterThan(0)
    expect(long.length).toBeLessThan(4)
    for (const list of [long, short]) for (let i = 1; i < list.length; i++) expect(list[i][0]).toBeGreaterThan(list[i - 1][1])
    expect(errors).toEqual([])
  } finally {
    await server.close()
  }
})

test('a wheel turn that zooms the axis does not scroll the page; one that leaves the window as it is does', async ({page}) => {
  const server = await createServer({configFile: false, publicDir: false,
    optimizeDeps: {noDiscovery: true, include: ['react', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-dom/client']},
    server: {host: '127.0.0.1', port: 0}})
  try {
    await server.listen()
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', m => m.type() === 'error' && errors.push(m.text()))
    const url = new URL('/time-axis-wheel', server.resolvedUrls!.local[0]).href
    await page.route(url, route => route.fulfill({contentType: 'text/html', body:
      '<!doctype html><body style="margin:0"><div id="host"></div><script type="module" src="/tests/fixtures/time-axis-wheel.tsx"></script>'}))
    await page.goto(url)
    const scrollY = () => page.evaluate(() => scrollY)
    const centre = async (name: string): Promise<[number, number]> => {
      const box = await page.getByRole('slider', {name}).boundingBox()
      return [box!.x + box!.width / 2, box!.y + box!.height / 2]
    }

    // Twelve turns over an axis that follows: all twelve zoom it, none scrolls the page.
    await page.mouse.move(...await centre('zoom'))
    for (let i = 0; i < 12; i++) {
      await page.mouse.wheel(0, i % 2 ? 120 : -240)
      await page.waitForFunction(n => window.wheels.length === n, i + 1)
    }
    expect(await page.evaluate(() => window.calls.zoom)).toBe(12)
    expect(await page.evaluate(() => window.wheels)).toEqual(Array(12).fill(true))
    expect(await scrollY()).toBe(0)
    expect(JSON.parse((await page.getByTestId('zoom').getAttribute('data-window'))!)).not.toEqual({older: 800, younger: 200})

    // A horizontal turn changes nothing and is left to the page.
    await page.mouse.wheel(120, 0)
    await page.waitForFunction(() => window.wheels.length === 13)
    expect(await page.evaluate(() => window.wheels[12])).toBe(false)
    expect(await page.evaluate(() => window.calls.zoom)).toBe(12)

    // Zooming out an axis already at its limits changes nothing: the page scrolls.
    await page.mouse.move(...await centre('full'))
    await page.mouse.wheel(0, 240)
    await page.waitForFunction(() => window.wheels.length === 14)
    expect(await page.evaluate(() => [window.wheels[13], window.calls.full])).toEqual([false, 0])
    await expect.poll(scrollY).toBeGreaterThan(0)

    // An axis without onWindowChange never holds the page.
    await page.evaluate(() => scrollTo(0, 0))
    await page.mouse.move(...await centre('still'))
    await page.mouse.wheel(0, -240)
    await page.waitForFunction(() => window.wheels.length === 15)
    expect(await page.evaluate(() => window.wheels[14])).toBe(false)
    expect(errors).toEqual([])
  } finally {
    await server.close()
  }
})
