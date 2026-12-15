import {expect, test} from 'bun:test'
import {placeMapLabels} from '../../src/overlays/layout.ts'
import {layoutLabels, gridLabelIndex, listLabelIndex, pointLabelCandidates, REGIONS_FIRST} from '../../src/labels/index.ts'
import {lcg as generator} from '../fixtures/random'

// 0.17.0 lib-labels (docs/labels-0170.md): the layout of 10,000 labels, against placeMapLabels (row buckets, four
// places) and against the same layout over a list index (what the region painter and graticuleLabels do: every new
// box against every box kept). Median of 5 runs, after one warm-up; numbers are printed for the docs. 0.25.0
// (docs/nobudget-0250.md): the times are printed, not compared.
const median = (run: () => void) => {
  run()
  const times = []
  for (let k = 0; k < 5; k++) {const t = performance.now(); run(); times.push(performance.now() - t)}
  return times.sort((a, b) => a - b)[2]
}

test('10,000 labels: the grid index places what placeMapLabels places; times against a list index and placeMapLabels printed', () => {
  const rows = []
  for (const [width, height] of [[1600, 1000], [4000, 2500]]) {
    const random = generator(width)
    const labels = Array.from({length: 10000}, (_, i) => ({id: 'p' + i, x: random() * width, y: random() * height, width: 20 + 60 * random()}))
    const four = labels.map(label => {
      const w = label.width, c = new Float64Array(12)
      for (let a = 0; a < 4; a++) {c[3 * a] = label.x + (a < 2 ? 7 : -w - 7) + w / 2; c[3 * a + 1] = label.y + (a & 1 ? 10 : -8) + 7; c[3 * a + 2] = a}
      return {width: w, height: 14, candidates: c}
    })
    const eight = labels.map((label, i) => ({kind: i % 4 ? 'point' : 'region', priority: i % 7, width: label.width, height: 12,
      candidates: pointLabelCandidates(label.x, label.y, label.width, 12)}))
    let placedOld = 0, placedGrid = 0, placedEight = 0
    const old = median(() => {placedOld = placeMapLabels(labels, width, height).length})
    const grid = median(() => {placedGrid = layoutLabels(four, {width, height, gap: 4}).length})
    const list = median(() => layoutLabels(four, {width, height, gap: 4, index: listLabelIndex()}))
    const mixed = median(() => {placedEight = layoutLabels(eight, {width, height, order: REGIONS_FIRST, index: gridLabelIndex()}).length})
    const generate = median(() => {for (const label of labels) pointLabelCandidates(label.x, label.y, label.width, 12)})
    expect(placedGrid).toBe(placedOld)
    rows.push({canvas: `${width}×${height}`, placed: placedOld, placeMapLabels: old, grid4: grid, list4: list, grid8mixed: mixed, placed8: placedEight, candidates8: generate})
  }
  console.log(JSON.stringify(rows.map(row => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, typeof v === 'number' && !Number.isInteger(v) ? +v.toFixed(2) : v]))), null, 1))
}, 120000)
