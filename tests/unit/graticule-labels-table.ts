// Prints the before/after table of docs/edit-labels-0155.md: Stellaris's labels (every 30°, on the equator and the
// prime meridian, 9 px text at the anchor + (2, 2)) on three maps at two zooms. bun tests/unit/graticule-labels-table.ts
import {geoEquirectangular, geoOrthographic} from 'd3-geo'
import {geoMollweide} from 'd3-geo-projection'
import {visiblePointProjector} from '../../src/core/projection.ts'
import {graticule, graticuleLabels} from '../../src/guides/index.ts'
import {graticuleLabels as labels0154} from './fixtures/graticule-0154.ts'

const lines = graticule({step: [30, 30], precision: 1}), base = {meridianLatitude: 0, parallelLongitude: 0}
const textBox = (text: string) => [text.length * 5.5, 9]
const measure = (text: string): [number, number, number, number] => {const [w, h] = textBox(text); return [w, h, 2 + w / 2, 2 + h / 2]}
const sizes: Record<string,[number, number]> = {desktop: [1200, 700], phone: [390, 600]}
// A globe hides its far side: labels there are put nowhere, as a page that clips them sees it.
const visible = (p: import('d3-geo').GeoProjection) => Object.assign(visiblePointProjector(p), {rotate: () => p.rotate()})
const views = {
  equirectangular: ([w, h]: [number, number], zoom: number) => {const p = geoEquirectangular().fitSize([w, h], {type: 'Sphere'}); return p.scale(p.scale() * zoom)},
  orthographic: ([w, h]: [number, number], zoom: number) => {const p = geoOrthographic().fitSize([w, h], {type: 'Sphere'}); return visible(p.scale(p.scale() * zoom).rotate([-20, -10]))},
  mollweide: ([w, h]: [number, number], zoom: number) => {const p = geoMollweide().fitSize([w, h], {type: 'Sphere'}); return p.scale(p.scale() * zoom)},
}
const boxes = (labels: import('../../src/guides/graticule').GraticuleLabel[], projection: ReturnType<typeof visible>, [w, h]: [number, number]) => labels.flatMap(label => {
  const at = projection(label.position)
  if (!at || !isFinite(at[0] + at[1])) return []
  const [bw, bh] = textBox(label.text), box = {x0: at[0] + 2, y0: at[1] + 2, x1: at[0] + 2 + bw, y1: at[1] + 2 + bh}
  return box.x1 < 0 || box.x0 > w || box.y1 < 0 || box.y0 > h ? [] : [box]
})
const overlaps = (list: ReturnType<typeof boxes>) => {
  let n = 0
  for (let i = 0; i < list.length; i++) for (let j = 0; j < i; j++) {
    const a = list[i], b = list[j]
    if (a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1) n++
  }
  return n
}
const cell = (labels: import('../../src/guides/graticule').GraticuleLabel[], projection: ReturnType<typeof visible>, size: [number,number]) => {const b = boxes(labels, projection, size); return `${b.length} / ${overlaps(b)}`}
console.log('| map | canvas | zoom | all (0.15.4) | minSpacingPx 30 (0.15.4) | minSpacingPx 120 (0.15.4) | measure (0.15.5) | measure + seamLabels both |')
console.log('|---|---|---|---|---|---|---|---|')
for (const [name, make] of Object.entries(views)) for (const [device, size] of Object.entries(sizes)) for (const zoom of [0.5, 1, 2]) {
  const projection = make(size as [number, number], zoom)
  console.log(`| ${name} | ${device} ${size.join('×')} | ${zoom} | ${cell(labels0154(lines, base), projection, size)} | ${cell(labels0154(lines, {...base, minSpacingPx: 30, projection}), projection, size)} | ${cell(labels0154(lines, {...base, minSpacingPx: 120, projection}), projection, size)} | ${cell(graticuleLabels(lines, {...base, projection, measure}), projection, size)} | ${cell(graticuleLabels(lines, {...base, projection, measure, seamLabels: 'both'}), projection, size)} |`)
}
