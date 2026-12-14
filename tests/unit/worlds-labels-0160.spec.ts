import {testContext} from './canvas-fixture'
import {afterAll, beforeAll, expect, test} from 'bun:test'
import {geoEquirectangular} from 'd3-geo'
import {mapLabelBoxes, placeMapLabels} from '../../src/overlays/layout.ts'
import {createRegionPainter} from '../../src/overlays/regions.ts'
import {seedPartition} from '../../src/content/seeds.ts'

// 0.16.0 lib-worlds (docs/worlds-0160.md, #76): point labels and region labels keep clear of each other with what
// 0.15.8 has. Place the point labels first (placeMapLabels), pass their boxes (mapLabelBoxes) to the region painter
// as labelKeepOut: no region label then meets a point label. Without the keep-out they do meet, so the test is not
// empty. Regions from seedPartition, drawn on a canvas that only logs its labels.
const generator = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647
class Quiet {moveTo() {} lineTo() {} closePath() {} arc() {} rect() {} addPath() {}}
let before: typeof Path2D
beforeAll(() => {before = globalThis.Path2D; Object.assign(globalThis, {Path2D: Quiet})})
afterAll(() => {globalThis.Path2D = before})
const painter = (width: number, height: number, texts: [string, number, number][]) => new Proxy({canvas: {width, height}, getTransform: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0}),
  fillText(text: string, x: number, y: number) {texts.push([text, x, y])},
  measureText: (text: string) => ({width: text.length * 6, actualBoundingBoxLeft: 0, actualBoundingBoxRight: 0, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2})},
{get: (t, key) => key in t ? Reflect.get(t, key) : () => {}, set: () => true})
/** The box the painter keeps for a label: its text 6 px a letter plus 2 px each side, 11 px × 1.25 tall. */
const regionBox = ([text, x, y]: [string, number, number]) => [x - text.length * 3 - 2, y - 6.875, x + text.length * 3 + 2, y + 6.875]
const meets = (a: readonly number[], b: import('../../src/overlays/layout').MapKeepOut) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]

test('region labels keep clear of point labels placed first, over 40 maps', () => {
  const random = generator(76)
  let regionLabels = 0, pointLabels = 0, overlapsWithout = 0
  for (let map = 0; map < 40; map++) {
    const seeds = Array.from({length: 30}, (_, i) => ({id: `r${i}`, point: [random() * 340 - 170, random() * 140 - 70]}))
    const world = {type: 'Polygon' as const, coordinates: [[[-180, -80], [180, -80], [180, 80], [-180, 80], [-180, -80]]]}
    const {layer} = seedPartition({surface: 'sphere', seeds, masks: [{id: 'world', geometry: world}], layer: {id: 'l', title: {en: 'l'}, claims: []}})
    const width = 800, height = 400
    const projection = geoEquirectangular().scale(width / (2 * Math.PI)).translate([width / 2, height / 2]).clipExtent([[0, 0], [width, height]])
    const points = Array.from({length: 60}, (_, i) => {const p = projection([random() * 340 - 170, random() * 140 - 70]); return {id: `p${i}`, x: p![0], y: p![1], width: 30 + random() * 50}})
    const placed = placeMapLabels(points, width, height)
    const keepOut = mapLabelBoxes(placed)
    const style = {label: (region: {id: string}) => `Region ${region.id}`}
    const withKeepOut: [string, number, number][] = [], without: [string, number, number][] = []
    const painted = createRegionPainter(layer)
    painted.draw(testContext(painter(width, height, withKeepOut)), projection, {...style, labelKeepOut: keepOut})
    createRegionPainter(layer).draw(testContext(painter(width, height, without)), projection, style)
    for (const label of withKeepOut) for (const box of keepOut) expect(meets(regionBox(label), box)).toBe(false)
    for (const label of without) for (const box of keepOut) if (meets(regionBox(label), box)) overlapsWithout++
    regionLabels += withKeepOut.length; pointLabels += placed.length
  }
  expect(regionLabels).toBeGreaterThan(400)
  expect(pointLabels).toBeGreaterThan(1500)
  expect(overlapsWithout).toBeGreaterThan(100)
})
