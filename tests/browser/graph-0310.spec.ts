import {expect, test} from '@playwright/test'
import {mkdirSync} from 'node:fs'
import {openFixture, REACT_MAP_DEPS} from './server'

// docs/view-0310.md: `labelWrap: 'word'` keeps words whole ('Middenheim', not 'Middenhe' / 'im'), and `fitNodes` gives
// up nodes to keep the labels at `minLabelPx`. The same page at desktop and phone width.
// `ORBCRAFT_GRAPH_SHOTS=<dir>` writes the before/after screenshots.
const widths = [{name: 'desktop', width: 1280}, {name: 'phone', width: 390}]
for (const {name, width} of widths) test(`word wrapping keeps names whole at ${name} width`, async ({page}) => {
  await page.setViewportSize({width, height: 1000})
  const served = await openFixture(page, {script: '/tests/fixtures/graph-0310.tsx', path: '/graph-0310',
    deps: REACT_MAP_DEPS, body: '<div id="host-root"></div>'})
  try {
    await expect(page.locator('#wrap-word').getByRole('link')).toHaveCount(12)
    await page.evaluate(() => document.fonts.ready.then(() => undefined))
    const measure = (id: string) => page.locator('#' + id).evaluate(section => {
      const svg = section.querySelector('svg')!, box = svg.viewBox.baseVal
      const labels = [...section.querySelectorAll<SVGTextElement>('.oc-relation-label')]
      const boxes = labels.map(label => label.getBBox()), circles = [...section.querySelectorAll<SVGCircleElement>('circle')].map(circle => circle.getBBox())
      const overlaps = (a: DOMRect, b: DOMRect) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
      // A row is split inside a word when it is not a run of the name's whole words.
      const split = labels.filter(label => {
        const name = label.closest('a')!.getAttribute('aria-label')!.replace(/ · .*$/, '')
        if (/[\p{Script=Han}]/u.test(name)) return false
        const rows = label.querySelectorAll('tspan').length ? [...label.querySelectorAll('tspan')].map(t => t.textContent!) : [label.textContent!]
        const words = name.split(/ |(?<=-)/)
        return rows.some(row => row.replace(/…$/, '').split(/ |(?<=-)/).some(part => part && !words.includes(part) && !(row.endsWith('…'))))
      }).length
      return {
        fontPx: parseFloat(getComputedStyle(labels[0]).fontSize) * svg.getBoundingClientRect().width / box.width,
        collisions: boxes.flatMap((a, i) => [...boxes.slice(i + 1).filter(b => overlaps(a, b)), ...circles.filter(b => overlaps(a, b))]).length,
        nodes: section.querySelectorAll('.oc-relation-node').length,
        split,
        caption: section.querySelector('figcaption')?.textContent ?? '',
      }
    })
    const char = await measure('wrap-char'), word = await measure('wrap-word'), nodes = await measure('wrap-nodes'), truncate = await measure('wrap-truncate')
    console.log(JSON.stringify({name, char, word, nodes, truncate}))
    // 0.30 splits words; the word modes do not.
    expect(char.split).toBeGreaterThan(0)
    for (const fit of [word, nodes, truncate]) expect(fit.split).toBe(0)
    for (const fit of [char, word, nodes, truncate]) expect(fit.collisions).toBe(0)
    expect(char.fontPx).toBeGreaterThanOrEqual(12.9)
    // Whole words make wider rows: with all twelve nodes the labels may stay below 13 px (best effort); fitNodes then
    // gives up nodes until they reach it.
    if (word.fontPx < 12.9) expect(nodes.nodes).toBeLessThan(12)
    else expect(nodes.nodes).toBe(12)
    expect(nodes.nodes).toBeGreaterThanOrEqual(6)
    expect(nodes.fontPx).toBeGreaterThanOrEqual(12.9)
    expect(nodes.caption).toBe(nodes.nodes < 12 ? `${12 - nodes.nodes} more` : '')
    const out = process.env.ORBCRAFT_GRAPH_SHOTS
    if (out) {
      mkdirSync(out, {recursive: true})
      for (const fit of ['char', 'word', 'nodes', 'truncate']) await page.locator('#wrap-' + fit).screenshot({path: `${out}/wrap-${name}-${fit}.png`})
    }
    expect(served.errors).toEqual([])
  } finally {
    await served.close()
  }
})
