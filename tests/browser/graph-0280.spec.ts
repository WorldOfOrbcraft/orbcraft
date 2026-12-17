import {expect, test} from '@playwright/test'
import {openFixture, REACT_MAP_DEPS} from './server'
import {denseGraphNames} from '../fixtures/graph-0280-labels'

test('dense multilingual graph labels clear other labels and circles during keyboard navigation', async ({page}) => {
  await page.setViewportSize({width: 390, height: 900})
  const served = await openFixture(page, {script: '/tests/fixtures/graph-0280.tsx', path: '/graph-0280',
    deps: REACT_MAP_DEPS, body: '<div id="host-root"></div>'})
  try {
    const graph = page.getByRole('group', {name: '暴风城的关系'})
    await expect(graph.getByRole('link')).toHaveCount(denseGraphNames.length)
    await page.evaluate(() => document.fonts.ready.then(() => undefined))
    const collisions = () => graph.evaluate(element => {
      const labels = [...element.querySelectorAll<SVGTextElement>('.oc-relation-label, .oc-relation-edge')]
      const names = labels.map(label => label.getAttribute('aria-label') ?? label.textContent ?? '')
      const boxes = labels.map(label => label.getBBox())
      const circles = [...element.querySelectorAll<SVGCircleElement>('circle')].map(circle => circle.getBBox())
      const overlaps = (a: DOMRect, b: DOMRect) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
      return boxes.flatMap((box, i) => [
        ...boxes.slice(i + 1).flatMap((other, j) => overlaps(box, other) ? [`${names[i]} / ${names[i + j + 1]}`] : []),
        ...circles.flatMap((other, j) => overlaps(box, other) ? [`${names[i]} / circle ${j}`] : []),
      ])
    })
    expect(await collisions()).toEqual([])
    const links = graph.getByRole('link')
    for (let i = 0; i < denseGraphNames.length; i++) {
      await page.keyboard.press('Tab')
      await expect(links.nth(i)).toBeFocused()
      expect(await collisions()).toEqual([])
    }
    await page.keyboard.press('Enter')
    await expect(page.locator('#navigation')).toHaveText(`/entry/${denseGraphNames.length - 1}`)
    // Exercise the whole label hit box, including the space between rows.
    await expect(graph.locator('rect.oc-relation-hit')).toHaveCount(denseGraphNames.length)
    for (let i = 0; i < denseGraphNames.length; i++) {
      const target = links.nth(i).locator('rect.oc-relation-hit')
      await target.scrollIntoViewIfNeeded()
      const box = await target.boundingBox()
      if (!box) throw Error('Missing hit region for ' + denseGraphNames[i])
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
      await expect(page.locator('#navigation')).toHaveText(`/entry/${i}`)
    }
    expect(served.errors).toEqual([])
  } finally {
    await served.close()
  }
})
