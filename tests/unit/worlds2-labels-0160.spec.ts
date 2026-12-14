import {testContext} from './canvas-fixture'
import {afterAll, beforeAll, expect, test} from 'bun:test'
import {geoEquirectangular} from 'd3-geo'
import {placeMapLabels} from '../../src/overlays/layout.ts'
import {createRegionPainter} from '../../src/overlays/regions.ts'
import {seedPartition} from '../../src/content/seeds.ts'

// 0.16.0 lib-worlds2 (docs/worlds2-0160.md, #76, the other order): the region painter hands over the boxes of the
// labels it placed (`labelBoxes`), and point labels placed afterwards keep clear of them. Proof over 40 maps: no point
// label meets a region label; without the keep-out many do; the painter places the same labels with or without the
// array, and the boxes are the ones it drew.
const generator = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647
class Quiet {moveTo() {} lineTo() {} closePath() {} arc() {} rect() {} addPath() {}}
let before: typeof Path2D
beforeAll(() => {before = globalThis.Path2D; Object.assign(globalThis, {Path2D: Quiet})})
afterAll(() => {globalThis.Path2D = before})
const painter = (width: number, height: number, texts: [string, number, number][]) => new Proxy({canvas: {width, height}, getTransform: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0}),
  fillText(text: string, x: number, y: number) {texts.push([text, x, y])},
  measureText: (text: string) => ({width: text.length * 6})},
{get: (t, key) => key in t ? Reflect.get(t, key) : () => {}, set: () => true})
const meets = (a: readonly number[], b: readonly number[]) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]
/** A placed point label's box, as placeMapLabels reports it. */
const pointBox = (label: { id: string; x: number; y: number; width: number; }) => [label.x, label.y, label.x + label.width, label.y + 14]

test('point labels keep clear of the region labels placed first, over 40 maps', () => {
  const random = generator(760)
  let regionLabels = 0, pointLabels = 0, overlapsWithout = 0
  for (let map = 0; map < 40; map++) {
    const seeds = Array.from({length: 30}, (_, i) => ({id: `r${i}`, point: [random() * 340 - 170, random() * 140 - 70]}))
    const world = {type: 'Polygon' as const, coordinates: [[[-180, -80], [180, -80], [180, 80], [-180, 80], [-180, -80]]]}
    const {layer} = seedPartition({surface: 'sphere', seeds, masks: [{id: 'world', geometry: world}], layer: {id: 'l', title: {en: 'l'}, claims: []}})
    const width = 800, height = 400
    const projection = geoEquirectangular().scale(width / (2 * Math.PI)).translate([width / 2, height / 2]).clipExtent([[0, 0], [width, height]])
    const points = Array.from({length: 60}, (_, i) => {const p = projection([random() * 340 - 170, random() * 140 - 70]); return {id: `p${i}`, x: p![0], y: p![1], width: 30 + random() * 50}})
    const boxes: import('../../src/labels').LabelBox[] = [], texts: [string, number, number][] = [], plainTexts: [string, number, number][] = []
    const result = createRegionPainter(layer).draw(testContext(painter(width, height, texts)), projection, {label: r => `Region ${r.id}`, labelBoxes: boxes})
    const plain = createRegionPainter(layer).draw(testContext(painter(width, height, plainTexts)), projection, {label: r => `Region ${r.id}`})
    // The same labels as without the array, one box for each, centred on its text.
    expect(plain).toEqual(result)
    expect(texts).toEqual(plainTexts)
    expect(boxes.length).toBe(result.labels)
    boxes.forEach((box, k) => {expect((box[0] + box[2]) / 2).toBeCloseTo(texts[k][1], 9); expect((box[1] + box[3]) / 2).toBeCloseTo(texts[k][2], 9)})
    const placed = placeMapLabels(points, width, height, {keepOut: boxes})
    for (const label of placed) for (const box of boxes) expect(meets(pointBox(label), box)).toBe(false)
    for (const label of placeMapLabels(points, width, height)) for (const box of boxes) if (meets(pointBox(label), box)) overlapsWithout++
    regionLabels += boxes.length; pointLabels += placed.length
  }
  expect(regionLabels).toBeGreaterThan(400)
  expect(pointLabels).toBeGreaterThan(1000)
  expect(overlapsWithout).toBeGreaterThan(100)
})
