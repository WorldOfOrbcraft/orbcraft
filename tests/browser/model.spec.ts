import {test, expect} from '@playwright/test'
import {createServer} from 'vite'

// 0.18.0 lib-ui (docs/ui-0180.md): the nesting diagram is a tree a keyboard can walk; the era list's buttons answer
// Enter and Space. Uses dist (bun run build:lib).
test('nesting diagram and era list by keyboard', async ({page}) => {
  const server = await createServer({configFile: false, publicDir: false,
    optimizeDeps: {noDiscovery: true, include: ['react', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-dom/client']},
    server: {host: '127.0.0.1', port: 0}})
  try {
    await server.listen()
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', m => m.type() === 'error' && errors.push(m.text()))
    const url = new URL('/model-board', server.resolvedUrls!.local[0]).href
    await page.route(url, route => route.fulfill({contentType: 'text/html', body:
      '<!doctype html><div id="host"></div><script type="module" src="/tests/fixtures/model-board.tsx"></script>'}))
    await page.goto(url)
    const tree = page.getByRole('tree', {name: 'Frames'})
    await expect(tree).toBeVisible()
    await expect(tree.getByRole('treeitem')).toHaveCount(6)
    const focused = () => page.evaluate(() => document.activeElement?.getAttribute('data-id'))

    // Tab enters at the selected cell; one stop per diagram.
    await page.locator('#before').focus()
    await page.keyboard.press('Tab')
    expect(await focused()).toBe('toril')
    await page.keyboard.press('ArrowDown')
    expect(await focused()).toBe('faerun')
    await page.keyboard.press('ArrowRight')
    expect(await focused()).toBe('maztica')
    await page.keyboard.press('ArrowRight')
    expect(await focused()).toBe('maztica')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('ArrowUp')
    expect(await focused()).toBe('space')
    await page.keyboard.press('End')
    expect(await focused()).toBe('astral')
    await page.keyboard.press('Home')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowRight')
    expect(await focused()).toBe('moon')
    await page.keyboard.press('Enter')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press(' ')
    expect(await page.evaluate(() => window.selected)).toEqual(['moon', 'toril'])
    await expect(tree.locator('[data-id="toril"]')).toHaveAttribute('aria-selected', 'true')
    await expect(tree.locator('[data-id="moon"]')).toHaveAttribute('aria-selected', 'false')
    // A click selects too, and Tab leaves the tree for the next diagram.
    await tree.locator('[data-id="faerun"] rect').click()
    expect(await page.evaluate(() => window.selected.at(-1))).toBe('faerun')
    await page.keyboard.press('Tab')
    expect(await page.evaluate(() => document.activeElement?.closest('[role="tree"]')?.getAttribute('aria-label'))).toBe('Rings')
    // The rings are drawn, with the label of a root that has room.
    await expect(page.getByRole('tree', {name: 'Rings'}).locator('text', {hasText: 'Realmspace'})).toHaveCount(1)

    // The era list.
    await page.getByRole('button', {name: 'Storm'}).focus()
    await page.keyboard.press('Enter')
    await page.getByRole('button', {name: 'Dawn'}).focus()
    await page.keyboard.press(' ')
    expect(await page.evaluate(() => window.eras)).toEqual(['storm', 'dawn'])
    expect(errors).toEqual([])
  } finally {
    await server.close()
  }
})
