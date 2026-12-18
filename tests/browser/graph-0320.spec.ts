import {expect, test} from '@playwright/test'
import {openFixture, REACT_MAP_DEPS} from './server'

// 0.32: RelationGraph lays its names out with the font the stylesheet gives `.oc-relation-label`, so the rendered text
// stays inside the box the layout reserved for it (the link's hit area) and clear of the other labels and nodes.
test('labels follow a site stylesheet that changes their font', async ({page}) => {
  await page.setViewportSize({width: 1280, height: 1600})
  const served = await openFixture(page, {script: '/tests/fixtures/graph-0320.tsx', path: '/graph-0320',
    deps: REACT_MAP_DEPS, body: '<div id="host-root"></div>'})
  try {
    await expect(page.locator('#font-site').getByRole('link')).toHaveCount(12)
    await page.evaluate(() => document.fonts.ready.then(() => undefined))
    const measure = (id: string) => page.locator('#' + id).evaluate(section => {
      const labels = [...section.querySelectorAll<SVGTextElement>('.oc-relation-label')]
      const boxes = labels.map(label => label.getBBox()), circles = [...section.querySelectorAll<SVGCircleElement>('circle')].map(circle => circle.getBBox())
      const overlaps = (a: DOMRect, b: DOMRect) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
      // How far the rendered text reaches out of its reserved box, in drawing units (the widest name and the tallest).
      let width = 0, height = 0
      for (const [i, label] of labels.entries()) {
        const hit = label.parentElement!.querySelector<SVGRectElement>('.oc-relation-hit')!.getBBox(), box = boxes[i]
        width = Math.max(width, hit.x - box.x, box.x + box.width - hit.x - hit.width)
        height = Math.max(height, hit.y - box.y, box.y + box.height - hit.y - hit.height)
      }
      const rows = [...section.querySelectorAll('tspan[dy]')].map(t => Number(t.getAttribute('dy'))).filter(dy => dy > 0)
      return {
        fontSize: parseFloat(getComputedStyle(labels[0]).fontSize),
        collisions: boxes.flatMap((a, i) => [...boxes.slice(i + 1).filter(b => overlaps(a, b)), ...circles.filter(b => overlaps(a, b))]).length,
        width, height, rows: [...new Set(rows)],
      }
    })
    const plain = await measure('font-plain'), site = await measure('font-site'), fixed = await measure('font-fixed')
    console.log(JSON.stringify({plain, site, fixed}))
    expect(plain.fontSize).toBe(11)
    expect(site.fontSize).toBe(15)
    expect(plain.rows).toEqual([15])
    expect(site.rows).toEqual([21])
    for (const graph of [plain, site]) {
      expect(graph.collisions).toBe(0)
      // The width is the library's estimate of the glyphs, the height the font's own box: a few units of slack.
      expect(graph.height).toBeLessThan(4)
      expect(graph.width).toBeLessThan(15)
    }
    // Reckoned at 11 and 15, the same stylesheet's 15 px rows overflow their boxes.
    expect(fixed.rows).toEqual([15])
    expect(fixed.height).toBeGreaterThan(site.height + 2)
    expect(served.errors).toEqual([])
  } finally {
    await served.close()
  }
})
