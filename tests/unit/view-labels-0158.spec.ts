import {testContext} from './canvas-fixture'
import {afterAll, beforeAll, describe, expect, test} from 'bun:test'
import {geoEqualEarth, geoNaturalEarth1} from 'd3-geo'
import {geoMollweide, geoWinkel3} from 'd3-geo-projection'
import {createRegionPainter, drawRegions, warmRegionPaths} from '../../src/overlays/regions.ts'
import {projectionKey} from '../../src/overlays/regionDraw.ts'
import {graticule, graticuleLabelBoxes, graticuleLabels} from '../../src/guides/index.ts'
import {mapLabelBoxes, placeMapLabels} from '../../src/overlays/layout.ts'
import {graticuleLabels as labels0157} from './fixtures/graticule-0157.ts'
// The frames of the maps, registered as createProjection or a site registers them.
import {marks, runCanvasCorpus, same, WORLD} from './frame-corpus.ts'

// 0.15.8 (docs/view-labels-0158.md): drawRegions and createRegionPainter leave out what does not reach the canvas
// under a world map without a clip rectangle (#68); graticuleLabels takes the canvas (`extent`, #69) and rectangles to
// avoid (`avoid`, #57), and graticuleLabelBoxes and mapLabelBoxes give the boxes of labels kept.

/** A Path2D that keeps the calls d3 makes on it. */
class Recorded {
  calls: (string | number)[]
  constructor() {this.calls = []}
  moveTo(x: number, y: number) {this.calls.push('M', x, y)}
  lineTo(x: number, y: number) {this.calls.push('L', x, y)}
  closePath() {this.calls.push('Z')}
  arc(x: number, y: number, r: number) {this.calls.push('A', x, y, r)}
  rect(x: number, y: number, w: number, h: number) {this.calls.push('R', x, y, w, h)}
  addPath() {}
}
let before: typeof Path2D
beforeAll(() => {before = globalThis.Path2D; Object.assign(globalThis, {Path2D: Recorded})})
afterAll(() => {globalThis.Path2D = before})

const none = () => {}
/** A canvas of w by h; `singular` gives it a transform that cannot be inverted, so that nothing is known of what it shows. */
const context = (w: number, h: number, {e = 0, f = 0, singular = false} = {}) => {
  const painted: [string, Recorded['calls']][] = []
  return {
    painted, canvas: {width: w, height: h}, font: '', lineJoin: 'round', miterLimit: 10, globalCompositeOperation: 'source-over',
    getTransform: () => singular ? {a: 0, b: 0, c: 0, d: 0, e, f} : {a: 1, b: 0, c: 0, d: 1, e, f},
    save: none, restore: none, transform: none, setTransform: none, beginPath: none, rect: none, clip: none, fillText: none, measureText: (text: string) => ({width: text.length * 6}),
    fill(path: Recorded) {painted.push(['fill', path.calls])}, stroke(path: Recorded) {painted.push(['stroke', path.calls])},
  }
}
/** Equal Earth fitted to a canvas of 1280 by 720 and zoomed `zoom` times about its middle, with no clip rectangle. */
const zoomed = (zoom: number, make = geoEqualEarth) => {
  const projection = make().precision(0.7).fitSize([1280, 720], {type: 'Sphere'})
  const [tx, ty] = projection.translate()
  return projection.scale(projection.scale() * zoom).translate([640 + (tx - 640) * zoom, 360 + (ty - 360) * zoom])
}
/** Squares of `r` degrees on a grid over the world, clockwise, as d3 reads an area. */
const grid = (step = 15, r = 4) => {
  const regions = []
  for (let lon = -180 + step / 2; lon < 180; lon += step) for (let lat = -75; lat <= 75; lat += step) {
    const ring = [[lon - r, lat - r], [lon - r, lat + r], [lon + r, lat + r], [lon + r, lat - r], [lon - r, lat - r]]
    regions.push({id: `${lon},${lat}`, name: {en: `${lon},${lat}`}, geometry: {type: 'Polygon' as const, coordinates: [ring]}})
  }
  return {id: 'grid', title: {en: 'grid'}, claims: [], regions}
}

/** Equal Earth at 2000 pixels a radian with 0°, 0° at the top left corner of the canvas, resampled to a tenth of a pixel. */
const tinyProjection = () => geoEqualEarth().precision(0.1).scale(2000).translate([0, 0])
/** A layer of one square, half a pixel across, whose east side lies `off` pixels west of the canvas. */
const tiny = (off: number) => {
  const projection = tinyProjection(), [east, north] = projection.invert!([-off, -0.25])!, [west, south] = projection.invert!([-off - 0.5, 0.25])!
  const ring = [[west, south], [west, north], [east, north], [east, south], [west, south]]
  return {id: 'l', title: {en: 'l'}, claims: [], regions: [{id: 'a', name: {en: 'a'}, geometry: {type: 'Polygon' as const, coordinates: [ring]}}]}
}

describe('drawRegions on a world map without a clip rectangle (#68)', () => {
  test('the canvas corpus: every path that is drawn is d3\'s, and every region left out leaves no mark', () => {
    for (const map of WORLD) {
      const stats = runCanvasCorpus({views: 36, seed: 20261212 + map.length, maps: [map], draw: drawRegions})
      expect([map, stats.wrong, stats.labels]).toEqual([map, 0, 0])
      expect(stats.off).toBeGreaterThan(0)
    }
    const circles = runCanvasCorpus({views: 60, seed: 7, circles: 1, draw: drawRegions})
    expect([circles.wrong, circles.labels]).toEqual([0, 0])
    expect(circles.off).toBeGreaterThan(0)
  })

  test('zoomed in 1.78 times, the regions off the canvas are not projected, and the projection is left as it was', () => {
    const layer = grid(), projection = zoomed(1.78), key = projectionKey(projection, null)
    const drawn = drawRegions(testContext(context(1280, 720)), projection, layer, {})
    expect(projection.clipExtent()).toBeNull()
    expect(projectionKey(projection, null)).toBe(key)
    const empty = drawn.filter(entry => !(entry.path as Path2D & Recorded).calls.length).length
    expect(empty).toBeGreaterThan(layer.regions.length / 4)
    // The paths that are drawn are those of a draw that culls nothing.
    const whole = drawRegions(testContext(context(1280, 720)), projection, {...layer}, {unculled: true})
    drawn.forEach((entry, i) => {
      if ((entry.path as Path2D & Recorded).calls.length) expect(same((entry.path as Path2D & Recorded).calls, (whole[i].path as Path2D & Recorded).calls)).toBe(true)
      else expect(marks((whole[i].path as Path2D & Recorded).calls, [-3.5, -3.5, 1283.5, 723.5])).toBe(false)
    })
    // A canvas that shows the rest of the map draws what the first one left out.
    const moved = drawRegions(testContext(context(1280, 720, {e: 900, f: 0})), projection, layer, {})
    expect(moved.filter((entry, i) => !(drawn[i].path as Path2D & Recorded).calls.length && (entry.path as Path2D & Recorded).calls.length).length).toBeGreaterThan(0)
  })

  test('a region whose outline reaches the canvas by less than the widest stroke is drawn', () => {
    // A square of half a pixel whose east side lies 3.2 pixels west of the canvas: two pixels of antialiasing and the
    // half of a pen of 0.8 that the selected outline widens to 2.0, a round join to its half, reach it.
    const layer = tiny(3.2)
    expect((drawRegions(testContext(context(400, 300)), tinyProjection(), layer, {})[0].path as Path2D & Recorded).calls.length).toBeGreaterThan(0)
    // Six pixels off, it is left out.
    expect((drawRegions(testContext(context(400, 300)), tinyProjection(), tiny(6), {})[0].path as Path2D & Recorded).calls.length).toBe(0)
  })

  test('a projection that clips its own way (postclip) is not culled by the canvas', () => {
    // A postclip that moves every point 900 pixels west: what lies east of the canvas is drawn on it.
    const layer = grid(), projection = zoomed(1.78)
    projection.postclip(stream => ({point: (x, y) => stream.point(x - 900, y), lineStart: () => stream.lineStart(), lineEnd: () => stream.lineEnd(), polygonStart: () => stream.polygonStart(), polygonEnd: () => stream.polygonEnd(), sphere: () => stream.sphere!()}))
    const drawn = drawRegions(testContext(context(1280, 720)), projection, layer, {})
    const whole = drawRegions(testContext(context(1280, 720)), projection, {...layer}, {unculled: true})
    drawn.forEach((entry, i) => expect(same((entry.path as Path2D & Recorded).calls, (whole[i].path as Path2D & Recorded).calls)).toBe(true))
  })

  test('warmRegionPaths with a view prepares only what the view shows', async () => {
    const layer = grid(), projection = zoomed(4, geoMollweide)
    expect(await warmRegionPaths(projection, layer, {view: [0, 0, 1280, 720]})).toBe(true)
    const whole = drawRegions(testContext(context(1280, 720)), projection, {...layer}, {unculled: true})
    const drawn = drawRegions(testContext(context(1280, 720)), projection, layer, {})
    drawn.forEach((entry, i) => {if ((entry.path as Path2D & Recorded).calls.length) expect(same((entry.path as Path2D & Recorded).calls, (whole[i].path as Path2D & Recorded).calls)).toBe(true)})
    expect(drawn.filter(entry => !(entry.path as Path2D & Recorded).calls.length).length).toBeGreaterThan(layer.regions.length / 2)
  })
})

describe('createRegionPainter on a world map without a clip rectangle (#68)', () => {
  /** The subpaths of a path's calls, each as its calls. */
  const subpaths = (calls: (string | number)[]) => {
    const out: (string | number)[][] = []
    for (let k = 0; k < calls.length;) {
      if (calls[k] === 'M') out.push([])
      const size = calls[k] === 'Z' ? 1 : 3
      out[out.length - 1].push(...calls.slice(k, k + size))
      k += size
    }
    return out
  }
  for (const [name, make] of [['Equal Earth', geoEqualEarth], ['Natural Earth', geoNaturalEarth1], ['Winkel tripel', geoWinkel3]] as const) {
    test(`${name}: fills, borders and the selected outline that reach the canvas are d3's, and what is left out leaves no mark`, () => {
      const layer = grid(10, 4.9), painter = createRegionPainter(layer), projection = zoomed(1.78, make)
      const style = {selected: layer.regions[40].id, hovered: layer.regions[41].id}
      // A canvas whose transform cannot be inverted: what it shows is not known, and nothing is left out.
      const all = context(1280, 720, {singular: true}), seen = context(1280, 720)
      const whole = painter.draw(testContext(all), projection, style), culled = painter.draw(testContext(seen), projection, style)
      expect(culled.regions).toBe(whole.regions)
      const reach = [-2 - 1, -2 - 1, 1282 + 1, 722 + 1]
      const fills = (list: [string, (string | number)[]][]) => list.filter(([kind]) => kind === 'fill').map(([, calls]) => calls)
      const kept = fills(seen.painted), every = fills(all.painted)
      expect(kept.length).toBeLessThan(every.length)
      let k = 0
      for (const calls of every) {
        if (k < kept.length && same(kept[k], calls)) k++
        else expect(marks(calls, [-2, -2, 1282, 722])).toBe(false)
      }
      expect(k).toBe(kept.length)
      // The borders: one mesh, of which the lines that reach the canvas are kept, in order.
      const strokes = (list: [string, (string | number)[]][]) => list.filter(([kind]) => kind === 'stroke').map(([, calls]) => calls)
      const [mesh, ...marked] = strokes(seen.painted), [wholeMesh, ...wholeMarked] = strokes(all.painted)
      const lines = subpaths(mesh), wholeLines = subpaths(wholeMesh)
      expect(lines.length).toBeLessThan(wholeLines.length)
      let j = 0
      for (const line of wholeLines) {
        if (j < lines.length && same(lines[j], line)) j++
        else expect(marks(line, reach)).toBe(false)
      }
      expect(j).toBe(lines.length)
      // The hovered and selected outlines, where they reach.
      for (const calls of wholeMarked) if (marks(calls, [-4, -4, 1284, 724])) expect(marked.some(other => same(other, calls))).toBe(true)
      expect(projection.clipExtent()).toBeNull()
    })
  }
  test('the selected outline of a region just off the canvas is stroked', () => {
    const painter = createRegionPainter(tiny(3.2)), seen = context(400, 300)
    painter.draw(testContext(seen), tinyProjection(), {selected: 'a'})
    // The border (0.8 wide) and the selected outline (2) reach the canvas 3.2 pixels off.
    expect(seen.painted.filter(([kind]) => kind === 'stroke').map(([, calls]) => calls.length > 0)).toEqual([true, true])
    const away = context(400, 300)
    createRegionPainter(tiny(6)).draw(testContext(away), tinyProjection(), {selected: 'a'})
    expect(away.painted.filter(([, calls]) => calls.length)).toEqual([])
  })
})

describe('graticuleLabels on a canvas (#69) and among other labels (#57)', () => {
  const width = 1200, height = 700
  const lines30 = graticule({step: [30, 30], precision: 1}), lines10 = graticule({step: [10, 10]})
  const stellaris = {meridianLatitude: 0, parallelLongitude: 0}
  const measure = (text: string): [number, number, number, number] => {const w = text.length * 5.5; return [w, 9, 2 + w / 2, 6.5]}
  /** A world map fitted to the canvas, zoomed `zoom` times about the point `[x, y]` of it. */
  const zoomedAt = (make: () => import('d3-geo').GeoProjection, zoom: number, [x, y]: [number, number], clip: boolean) => {
    const p = make().fitSize([width, height], {type: 'Sphere'}), [tx, ty] = p.translate()
    p.scale(p.scale() * zoom).translate([x + (tx - x) * zoom, y + (ty - y) * zoom])
    return clip ? p.clipExtent([[0, 0], [width, height]]) : p
  }
  const canvas = [[0, 0], [width, height]] as [[number, number], [number, number]]

  test('without extent and avoid the result is 0.15.7\'s', () => {
    let compared = 0
    for (const lines of [lines30, lines10]) for (const make of [geoEqualEarth, geoMollweide]) for (const zoom of [1, 1.78, 3]) for (const clip of [false, true]) {
      const projection = zoomedAt(make, zoom, [width, height / 2], clip)
      for (const options of [{}, {minSpacingPx: 20}, {...stellaris, measure, minSpacingPx: [4, 1] as [number, number]}, {...stellaris, measure, seamLabels: 'both' as const}, {seamLabels: 'both' as const, order: 'parallels-first' as const, step: [20, 20] as [number, number], minSpacingPx: 10}]) {
        const all = {...options, projection}
        const before = JSON.stringify(labels0157(lines, all))
        expect(JSON.stringify(graticuleLabels(lines, all))).toBe(before)
        expect(JSON.stringify(graticuleLabels(lines, {...all, avoid: []}))).toBe(before)
        compared++
      }
    }
    expect(compared).toBe(2 * 2 * 3 * 2 * 5)
  })

  test('a seam meridian whose other label the clip rectangle cuts off still gets its side; labels off the canvas are left out', () => {
    // Zoomed 1.78 times about the east edge of the map: 180° east is on the canvas, 180° west off it.
    for (const make of [geoEqualEarth, geoMollweide]) {
      const projection = zoomedAt(make, 1.78, [width, height / 2], true), base = {...stellaris, measure, seamLabels: 'both' as const, projection}
      const before = graticuleLabels(lines30, base).find(label => label.kind === 'meridian' && label.value === 180)
      expect(before?.side).toBeUndefined()
      const now = graticuleLabels(lines30, {...base, extent: canvas})
      const seam = now.filter(label => label.kind === 'meridian' && Math.abs(label.value) === 180)
      expect(seam).toHaveLength(1)
      expect(seam[0].side).toBe('right')
      for (const label of now) {
        const [x, y] = projection(label.position)!
        expect(x >= 0 && x <= width && y >= 0 && y <= height).toBe(true)
      }
      // Without a clip rectangle the other label is put off the canvas: the pair is found either way, and extent
      // leaves the one off the canvas out.
      const open = zoomedAt(make, 1.78, [width, height / 2], false)
      const pair = graticuleLabels(lines30, {...base, projection: open}).filter(label => label.side)
      expect(pair).toHaveLength(2)
      const kept = graticuleLabels(lines30, {...base, projection: open, extent: canvas}).filter(label => label.side)
      expect(kept.map(label => label.side)).toEqual(['right'])
    }
  })

  test('avoid: no label meets a rectangle placed before it, and the boxes of the labels kept can be avoided in turn', () => {
    const projection = zoomedAt(geoEqualEarth, 1, [width / 2, height / 2], false), base = {...stellaris, measure, projection}
    const all = graticuleLabels(lines10, base)
    const boxes = graticuleLabelBoxes(all, base)
    expect(boxes).toHaveLength(all.length)
    // A rectangle over the middle of the map, where 0° and the equator cross.
    const control: [number, number, number, number] = [width / 2 - 60, height / 2 - 30, width / 2 + 60, height / 2 + 30]
    const avoided = graticuleLabels(lines10, {...base, avoid: [control]})
    expect(avoided.length).toBeLessThan(all.length)
    for (const [left, top, right, bottom] of graticuleLabelBoxes(avoided, base)) {
      expect(right <= control[0] || left >= control[2] || bottom <= control[1] || top >= control[3]).toBe(true)
    }
    // The labels kept by one call leave no room for those of another call that avoids them.
    expect(graticuleLabels(lines10, {...base, avoid: boxes})).toEqual([])
    // Anchors without measure are boxes of no size.
    expect(graticuleLabelBoxes(all.slice(0, 1), {projection})[0]).toEqual([...projection(all[0].position)!, ...projection(all[0].position)!])
  })

  test('mapLabelBoxes gives the boxes placeMapLabels keeps apart, for graticuleLabels to avoid', () => {
    const placed = placeMapLabels([{id: 'a', x: 600, y: 350, width: 80}, {id: 'b', x: 100, y: 100, width: 40}], width, height)
    const boxes = mapLabelBoxes(placed, 2)
    expect(boxes).toEqual(placed.map(({x, y, width: w}) => [x - 2, y - 2, x + w + 2, y + 16]))
    const projection = zoomedAt(geoEqualEarth, 1, [width / 2, height / 2], false)
    const base = {...stellaris, measure, projection}
    const kept = graticuleLabels(lines10, {...base, avoid: boxes})
    for (const [left, top, right, bottom] of graticuleLabelBoxes(kept, base)) for (const box of boxes) {
      expect(right <= box[0] || left >= box[2] || bottom <= box[1] || top >= box[3]).toBe(true)
    }
  })
})
