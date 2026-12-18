import {expect, test} from '@playwright/test'
import {mkdirSync} from 'node:fs'
import {openFixture, REACT_MAP_DEPS} from './server'

// docs/ui-0300.md: `minLabelPx` keeps the labels of a relation graph at a readable size on screen. The same page at
// desktop and phone width. `ORBCRAFT_GRAPH_SHOTS=<dir>` writes the before/after screenshots.
const widths = [{name: 'desktop', width: 1280}, {name: 'phone', width: 390}]
for (const {name, width} of widths) test(`minLabelPx keeps labels readable at ${name} width`, async ({page}) => {
  await page.setViewportSize({width, height: 1000})
  const served = await openFixture(page, {script: '/tests/fixtures/graph-0300.tsx', path: '/graph-0300',
    deps: REACT_MAP_DEPS, body: '<div id="host-root"></div>'})
  try {
    await expect(page.locator('#fit-truncate').getByRole('link')).toHaveCount(12)
    await page.evaluate(() => document.fonts.ready.then(() => undefined))
    const measure = (id: string) => page.locator('#' + id).evaluate(section => {
      const svg = section.querySelector('svg')!, box = svg.viewBox.baseVal
      const labels = [...section.querySelectorAll<SVGTextElement>('.oc-relation-label, .oc-relation-edge')]
      const boxes = labels.map(label => label.getBBox()), circles = [...section.querySelectorAll<SVGCircleElement>('circle')].map(circle => circle.getBBox())
      const overlaps = (a: DOMRect, b: DOMRect) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
      const label = section.querySelector('.oc-relation-label')!
      return {
        fontPx: parseFloat(getComputedStyle(label).fontSize) * svg.getBoundingClientRect().width / box.width,
        collisions: boxes.flatMap((a, i) => [...boxes.slice(i + 1).filter(b => overlaps(a, b)), ...circles.filter(b => overlaps(a, b))]).length,
        truncated: section.querySelectorAll('[data-truncated]').length,
      }
    })
    const before = await measure('fit-none'), radius = await measure('fit-radius'), truncate = await measure('fit-truncate')
    expect(before.fontPx).toBeLessThan(12)
    for (const fit of [radius, truncate]) {
      expect(fit.fontPx).toBeGreaterThanOrEqual(12.9)
      expect(fit.collisions).toBe(0)
    }
    expect(before.collisions).toBe(0)
    expect(before.truncated).toBe(0)
    expect(radius.truncated).toBe(0)
    expect(truncate.truncated).toBeGreaterThan(0)
    const titles = await page.locator('#fit-truncate [data-truncated]').evaluateAll(texts => texts.map(text => text.closest('a')!.querySelector('title')!.textContent!))
    // The tooltip carries the whole name (and the relation), not the cut text.
    for (const title of titles) expect(title).not.toContain('…')
    const out = process.env.ORBCRAFT_GRAPH_SHOTS
    if (out) {
      mkdirSync(out, {recursive: true})
      for (const fit of ['none', 'radius', 'truncate']) await page.locator('#fit-' + fit).screenshot({path: `${out}/graph-${name}-${fit}.png`})
    }
    expect(served.errors).toEqual([])
  } finally {
    await served.close()
  }
})
