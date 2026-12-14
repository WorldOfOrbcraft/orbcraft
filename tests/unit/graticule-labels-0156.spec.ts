import {describe, expect, test} from 'bun:test'
import {geoAzimuthalEquidistant, geoEqualEarth, geoEquirectangular, geoIdentity, geoMercator, geoNaturalEarth1, geoOrthographic} from 'd3-geo'
import {geoMollweide} from 'd3-geo-projection'
import {visiblePointProjector} from '../../src/core/projection.ts'
import {graticule, graticuleLabels} from '../../src/guides/index.ts'
import {graticuleLabels as labels0155} from './fixtures/graticule-0155.ts'

const width = 1200, height = 700
const json = (value: unknown) => JSON.stringify(value)
const key = (label: import('../../src/guides/graticule').GraticuleLabel) => `${label.kind}${label.value}@${label.position.join(',')}`
const withoutSide = (labels: import('../../src/guides/graticule').GraticuleLabel[]) => labels.map(({side, ...label}) => label)
const fit = (make: () => import('d3-geo').GeoProjection, zoom = 1, rotate: [number,number] | [number,number,number] = [0, 0]) => {
  const p = make().fitSize([width, height], {type: 'Sphere'})
  return p.scale(p.scale() * zoom).rotate(rotate)
}
const lines30 = graticule({step: [30, 30], precision: 1}), lines10 = graticule({step: [10, 10]})
const stellaris = {meridianLatitude: 0, parallelLongitude: 0}
const stellarisMeasure = (text: string): [number, number, number, number] => {const w = text.length * 5.5; return [w, 9, 2 + w / 2, 6.5]}

describe('without order and step the result is 0.15.5\'s', () => {
  test('anchors, pairs and measured boxes on world maps and globes, seamLabels one', () => {
    let compared = 0
    for (const lines of [lines30, lines10, graticule({step: [15, 5], extent: [[-40, -60], [70, 60]]})])
      for (const make of [geoEquirectangular, geoMollweide, geoOrthographic, geoAzimuthalEquidistant]) for (const zoom of [0.5, 1, 2])
        for (const rotate of [[0, 0], [-30, -10], [100, 40]] as ([number, number] | [number, number, number])[]) {
          const projection = fit(make, zoom, rotate)
          expect(json(graticuleLabels(lines))).toBe(json(labels0155(lines)))
          for (const options of [{minSpacingPx: 20}, {minSpacingPx: [12, 3] as [number, number]}, {...stellaris, measure: stellarisMeasure, minSpacingPx: 4}, {...stellaris, measure: stellarisMeasure}]) {
            const all = {...options, projection}
            expect(json(graticuleLabels(lines, all))).toBe(json(labels0155(lines, all)))
            compared++
          }
        }
    expect(compared).toBe(3 * 4 * 3 * 3 * 4)
  })

  test('seamLabels both on maps that clip nothing and put every anchor somewhere: 0.15.5 and a side on each pair', () => {
    for (const make of [geoEquirectangular, geoEqualEarth, geoNaturalEarth1, geoMollweide]) for (const rotate of [[0, 0], [-30, 0], [90, 0]] as ([number, number] | [number, number, number])[]) {
      const projection = fit(make, 1, rotate)
      for (const options of [{...stellaris, measure: stellarisMeasure, minSpacingPx: [4, 1] as [number, number]}, {...stellaris, minSpacingPx: 30}]) {
        const all = {...options, projection, seamLabels: 'both' as const}
        const now = graticuleLabels(lines30, all), before = labels0155(lines30, all)
        expect(json(withoutSide(now))).toBe(json(before))
        // The pair is the one meridian twice in a row; the left one is at the smaller x.
        const pairs = now.filter(label => label.side)
        expect(pairs).toHaveLength(2)
        const [a, b] = pairs
        expect(now.indexOf(b)).toBe(now.indexOf(a) + 1)
        expect(a.value).toBe(b.value)
        const left = projection(a.position)![0] < projection(b.position)![0] ? a : b
        expect(left.side).toBe('left')
        expect((left === a ? b : a).side).toBe('right')
      }
    }
  })
})

describe('#54: no label where d3 clips the anchor', () => {
  // Stellaris's azimuthal map: d3 clips at 179.999° from the centre and would put the antipode (180° on the equator) on
  // the rim and a point a millionth of a degree beside it off the disc.
  const centre = [width / 2, height / 2]
  const disc = (projection: import('d3-geo').GeoProjection) => {const r = projection.scale() * Math.PI * 179.999 / 180; return (p: number[]) => Math.hypot(p[0] - centre[0], p[1] - centre[1]) <= r + 1e-6}
  test('a raw d3 azimuthal equidistant projection with a clip angle', () => {
    const projection = geoAzimuthalEquidistant().clipAngle(179.999).fitSize([width, height], {type: 'Sphere'})
    const options = {...stellaris, projection, measure: stellarisMeasure, minSpacingPx: [4, 1] as [number, number], seamLabels: 'both' as const}
    // 0.15.5 put a second 180° off the disc.
    const before = labels0155(lines30, options)
    expect(before.some(label => !disc(projection)(projection(label.position)!))).toBe(true)
    const now = graticuleLabels(lines30, options), shown = visiblePointProjector(projection)
    expect(now.every(label => shown(label.position) && disc(projection)(projection(label.position)!))).toBe(true)
    expect(now.some(label => Math.abs(label.value) === 180)).toBe(false)
    expect(now.filter(label => label.side)).toHaveLength(0)
    // Every 0.15.5 label whose anchor d3 shows is still there.
    expect(before.filter(label => shown(label.position)).map(key)).toEqual(now.map(key))
  })
  test('rotated azimuthal and orthographic maps over many centres: every label is shown by d3', () => {
    let labels = 0
    for (const make of [() => geoAzimuthalEquidistant().clipAngle(179.999), () => geoAzimuthalEquidistant(), geoOrthographic])
      for (let lon = -180; lon < 180; lon += 15) for (const lat of [-60, -20, 0, 35, 80]) {
        const projection = fit(make, 1, [-lon, -lat]), shown = visiblePointProjector(projection)
        const now = graticuleLabels(lines30, {...stellaris, projection, measure: stellarisMeasure, seamLabels: 'both'})
        for (const label of now) expect(shown(label.position)).not.toBeNull()
        labels += now.length
      }
    expect(labels).toBeGreaterThan(1000)
  })
  test('a clip extent counts too', () => {
    const projection = fit(geoEquirectangular).clipExtent([[120, 0], [width - 120, height]])
    const now = graticuleLabels(lines30, {...stellaris, projection, minSpacingPx: 0, seamLabels: 'both'})
    expect(now.map(label => label.value).filter(v => Math.abs(v) >= 150)).toEqual([])
    expect(now.length).toBeGreaterThan(5)
  })
})

describe('#55: boxes that touch crowd; side', () => {
  test('two boxes exactly side by side: the second is left out, a 0.01 px gap keeps both', () => {
    const lines = graticule({step: [10, 10], extent: [[0, 0], [10, 5]]}).filter(line => line.properties.kind === 'meridian')
    const flat = ([lon, lat]: [number, number]): [number, number] => [lon, -lat]
    expect(graticuleLabels(lines, {projection: flat, measure: () => [10, 4]}).map(label => label.value)).toEqual([0])
    expect(labels0155(lines, {projection: flat, measure: () => [10, 4]}).map(label => label.value)).toEqual([0, 10])
    expect(graticuleLabels(lines, {projection: flat, measure: () => [9.99, 4]}).map(label => label.value)).toEqual([0, 10])
    // One above the other, touching: crowd too.
    expect(graticuleLabels(lines, {projection: flat, measure: (text, label) => [10, 4, 0, label.value ? 4 : 0]}).map(label => label.value)).toEqual([0])
  })
  test('measure sees the side, so a page can put the right edge\'s text to the left of its anchor', () => {
    const projection = fit(geoEquirectangular), seen: string[] = []
    graticuleLabels(lines30, {...stellaris, projection, seamLabels: 'both', measure: (text, label) => {if (label.side) seen.push(label.side); return [20, 9]}})
    expect(seen.sort()).toEqual(['left', 'right'])
  })
})

describe('#56: a linear plane frame labels 180° at its right end too', () => {
  // planeFrameProjection's way: d3's geoIdentity fitted to the frame's extent, here the equirectangular world.
  const frame = (extent = [-180, -90, 180, 90], padding = 0) => {
    const [w, s, e, n] = extent
    return geoIdentity().reflectY(true).fitExtent([[padding, padding], [width - padding, height - padding]], {type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]]})
  }
  test('both ends of the world frame', () => {
    const projection = frame(), options = {...stellaris, projection, measure: stellarisMeasure, minSpacingPx: [4, 1] as [number, number]}
    const one = graticuleLabels(lines30, options), both = graticuleLabels(lines30, {...options, seamLabels: 'both'})
    expect(labels0155(lines30, {...options, seamLabels: 'both'})).toHaveLength(one.length)
    expect(both).toHaveLength(one.length + 1)
    const ends = both.filter(label => label.value === -180)
    expect(ends.map(label => label.position)).toEqual([[-180, 0], [180, 0]])
    expect(ends.map(label => label.side)).toEqual(['left', 'right'])
    expect(ends.map(label => label.text)).toEqual(['180°', '180°'])
    expect(ends.map(label => Math.round(projection(label.position)![0]))).toEqual([0, width])
    // Only ±180°: no other meridian is labelled twice.
    expect(both.filter(label => label.side)).toHaveLength(2)
  })
  test('a frame whose extent ends at 180° labels the other end only where it lies apart', () => {
    // An extent from 0° to 180°: the meridian 180° at the right edge; -180° lies a frame's width to the left.
    const projection = frame([0, -90, 180, 90]), lines = graticule({step: [30, 30], extent: [[0, -90], [180, 90]]})
    const both = graticuleLabels(lines, {...stellaris, projection, minSpacingPx: 0, seamLabels: 'both'})
    const ends = both.filter(label => Math.abs(label.value) === 180)
    expect(ends.map(label => label.side)).toEqual(['right', 'left'])
    expect(projection(ends[1].position)![0]).toBeLessThan(0)
  })
})

describe('#50: step', () => {
  test('labels only the multiples, takes no projection, checks its steps', () => {
    const all = graticuleLabels(lines10), some = graticuleLabels(lines10, {step: [30, 20]})
    expect(some.filter(label => label.kind === 'meridian').map(label => label.value)).toEqual([-180, -150, -120, -90, -60, -30, 0, 30, 60, 90, 120, 150])
    expect(some.filter(label => label.kind === 'parallel').map(label => label.value)).toEqual([-80, -60, -40, -20, 0, 20, 40, 60, 80])
    expect(json(some)).toBe(json(all.filter(label => label.value % (label.kind === 'meridian' ? 30 : 20) === 0)))
    expect(() => graticuleLabels(lines10, {step: [0, 10]})).toThrow(RangeError)
    expect(() => graticuleLabels(lines10, {step: [10, -1]})).toThrow(RangeError)
    // Fractional steps: multiples within 1e-9 (graticule's wrap leaves 0.3 as 0.29999999999995).
    const fine = graticule({step: [0.1, 0.1], extent: [[0, 0], [1, 1]]})
    expect(graticuleLabels(fine, {step: [0.3, 0.5]}).map(label => `${label.kind[0]}${+label.value.toFixed(6)}`)).toEqual(['m0', 'm0.3', 'm0.6', 'm0.9', 'p0', 'p0.5', 'p1'])
  })
})

// Homo (src/tools/guides.ts, read only): it builds a stub line for each multiple of its zoom's steps over the site's 10°
// graticule and hands those to the library. With `step` the library takes the 10° graticule itself.
describe('#50: Homo\'s stub lines are graticule() with step', () => {
  const homoLines = (meridianStep: number, parallelStep: number) => {
    const line = (kind: 'meridian' | 'parallel', value: number) => ({type: 'Feature' as const, properties: {kind, value}, geometry: {type: 'LineString' as const, coordinates: kind === 'meridian' ? [[value, -90], [value, 90]] : [[-180, value], [180, value]]}})
    const lines = []
    for (let value = -180; value < 180; value += meridianStep) lines.push(line('meridian', value))
    for (let value = -80 + 80 % parallelStep; value <= 80; value += parallelStep) lines.push(line('parallel', value))
    return lines
  }
  // Homo's place(): hidden past the clip angle less half a degree from the centre, and off the canvas.
  const place = (projection: import('d3-geo').GeoProjection, center: [number,number]) => (position: [number,number]) => {
    const angle = projection.clipAngle?.()
    if (angle) {
      const r = Math.PI / 180, [l0, p0] = center.map((v: number) => v * r), [l, p] = position.map((v: number) => v * r)
      if (Math.acos(Math.min(1, Math.sin(p0) * Math.sin(p) + Math.cos(p0) * Math.cos(p) * Math.cos(l - l0))) >= (angle - 0.5) * r) return null
    }
    const pixel = projection(position)
    return pixel && pixel[0] >= 0 && pixel[0] <= width && pixel[1] >= 0 && pixel[1] <= height ? pixel : null
  }
  const measure: NonNullable<import('../../src/guides/graticule').GraticuleLabelOptions['measure']> = (text, label) => {const w = text.length * 6 + 3; return label.kind === 'meridian' ? [w, 13] : [w, 13, 4 + w / 2, 0]}
  test('the same labels over 1,620 views', () => {
    let views = 0, labels = 0
    for (const make of [geoEqualEarth, geoOrthographic, geoMercator]) for (const zoom of [1, 2, 4]) for (let lon = -180; lon < 180; lon += 30)
      for (const lat of [-50, -10, 0, 20, 60]) for (const [m, p] of [[10, 10], [20, 30], [30, 60], [60, 90], [90, 20]] as const) {
        const projection = fit(make, zoom, [-lon, -lat]), center = projection.invert!([width / 2, height / 2])
        const options = {meridianLatitude: center![1] - 5, parallelLongitude: center![0], projection: place(projection, center!), measure, seamLabels: 'both' as const}
        const stubs = graticuleLabels(homoLines(m, p), options), stepped = graticuleLabels(lines10, {...options, step: [m, p]})
        expect(json(stepped)).toBe(json(stubs))
        views++; labels += stepped.length
      }
    expect(views).toBe(3 * 3 * 12 * 5 * 5)
    expect(labels).toBeGreaterThan(5000)
  })
})

// Evo (src/components/map/MapGuides.tsx, read only), simplified: every label of 0.15.5's graticuleLabels with
// seamLabels 'both' (no spacing) that its projection shows on the canvas, parallels first and then meridians, each in
// the order of the lines, kept when its box overlaps none placed before. The box is 6 px a character + 4 wide, 14 high,
// right of a parallel's anchor, centred above a meridian's, and from the anchor inwards for the second label of a seam
// meridian. Simplified: the canvas test is in the projection the library sees, so a seam's second label off the canvas
// makes no pair.
describe('#50: Evo\'s parallels first over 5,040 views', () => {
  const evoBox = (label: import('./fixtures/graticule-0155').GraticuleLabel, pixel: number[], edge: string | null) => {
    const w = label.text.length * 6 + 4
    return label.kind === 'parallel' ? [pixel[0], pixel[1] - 7, pixel[0] + w, pixel[1] + 7]
      : edge === 'start' ? [pixel[0], pixel[1] - 12, pixel[0] + w, pixel[1] + 2]
      : edge === 'end' ? [pixel[0] - w, pixel[1] - 12, pixel[0], pixel[1] + 2]
      : [pixel[0] - w / 2, pixel[1] - 12, pixel[0] + w / 2, pixel[1] + 2]
  }
  function evo(lines: readonly import('./fixtures/graticule-0155').GraticuleLine[], options: import('./fixtures/graticule-0155').GraticuleLabelOptions | undefined, projection: (p: [number, number]) => [number, number] | null) {
    const all = labels0155(lines, {...options, projection, seamLabels: 'both'})
    const seam = new Set(all.filter((item, index) => index > 0 && item.kind === 'meridian' && all[index - 1].kind === 'meridian' && all[index - 1].value === item.value))
    const placed: number[][] = [], kept = []
    for (const label of [...all.filter(item => item.kind === 'parallel'), ...all.filter(item => item.kind === 'meridian')]) {
      const pixel = projection(label.position)
      if (!pixel) continue
      const box = evoBox(label, pixel, seam.has(label) ? (pixel[0] < width / 2 ? 'start' : 'end') : null)
      if (placed.some(other => box[0] < other[2] && other[0] < box[2] && box[1] < other[3] && other[1] < box[3])) continue
      placed.push(box); kept.push(label)
    }
    return kept
  }
  // The library's: the same box from measure, which knows the side; Evo gives the edge only to the second of a pair,
  // whose position is not its value.
  const measure: NonNullable<import('../../src/guides/graticule').GraticuleLabelOptions['measure']> = (text, label) => {
    const [x0, y0, x1, y1] = evoBox(label, [0, 0], label.side && label.position[0] !== label.value ? (label.side === 'left' ? 'start' : 'end') : null)
    return [x1 - x0, y1 - y0, (x0 + x1) / 2, (y0 + y1) / 2]
  }
  test('the same labels kept', () => {
    let views = 0, labels = 0, pairs = 0
    const makes = [geoEqualEarth, geoNaturalEarth1, geoMercator, geoEquirectangular, geoOrthographic, geoAzimuthalEquidistant]
    for (const make of makes) for (let lon = -180; lon < 180; lon += 30) for (const lat of [-60, -40, -20, 0, 20, 40, 60])
      for (const zoom of [1, 1.25, 1.5, 2, 2.5, 3, 4, 6, 8, 12]) {
        const projection = fit(make, zoom, make === geoMercator || make === geoEquirectangular || make === geoEqualEarth || make === geoNaturalEarth1 ? [-lon, 0] : [-lon, -lat])
        const shown = visiblePointProjector(projection)
        const inside = (position: import('../../src/core/types').LonLat) => {const at = shown(position); return at && at[0] >= 0 && at[0] <= width && at[1] >= 0 && at[1] <= height ? at : null}
        const centre = projection.invert!([width / 2, height / 2]) ?? [lon, lat]
        const bottom = projection.invert!([width / 2, height - 16]), left = projection.invert!([12, height / 2])
        const options = {meridianLatitude: Math.max(-60, Math.min(60, bottom && inside(bottom) ? bottom[1] : centre[1])), parallelLongitude: left && inside(left) ? left[0] : centre[0]}
        const lines = zoom < 3 ? lines30 : lines10
        const site = evo(lines, options, inside)
        const library = graticuleLabels(lines, {...options, projection: inside, seamLabels: 'both', order: 'parallels-first', measure})
        expect(library.map(key).sort()).toEqual(site.map(key).sort())
        views++; labels += library.length; pairs += library.filter(label => label.side === 'right').length
      }
    expect(views).toBe(5040)
    expect(labels).toBeGreaterThan(30000)
    expect(pairs).toBeGreaterThan(100)
  })
})
