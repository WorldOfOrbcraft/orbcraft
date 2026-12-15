import {afterAll, beforeAll, expect, test} from 'bun:test'
import {geoAzimuthalEquidistant, geoEquirectangular} from 'd3-geo'
import type {RegionLayer} from '../../src/content/types.ts'
import {buildRegionTopology} from '../../src/content/index.ts'
import {createProjection} from '../../src/core/projection.ts'
import {graticule, graticuleText} from '../../src/guides/index.ts'
import {addAreaLabels, addCurvedLineLabels, areaLabelAnchors, createLabelLayoutCache, createMapLabels, drawCurvedLabel, drawGlyphs, drawMapLabel, estimateTextWidth,
  graticuleLabelRequests, mapLabelCandidates, MAP_LABEL_HEIGHT, MAP_LABEL_LAYOUT, mapLabelKey, svgCurvedLabel, svgLabel, REGIONS_FIRST, type LabelRequest, type MapLabelData} from '../../src/labels/index.ts'
import {auditRegionCoverage, borderClasses, borderKinds, createRegionPainter, placeMapLabels, planeFrameProjection} from '../../src/overlays/index.ts'
import {createPointCloud, fillCloudClasses} from '../../src/overlays/cloud.ts'
import {installPath2D, recordingContext} from '../fixtures/canvas'

let restore: () => void
beforeAll(() => {restore = installPath2D()})
afterAll(() => restore())

// 0.26.0 lib-labels (docs/labels-0260.md): graticule text and rim labels, area names without a painter, two painters in
// one set, names along lines in one step, SVG output, glyph halos, the sphere-coverage audit and outer borders.

const square = (lon: number, lat: number, r: number) => [[[lon - r, lat - r], [lon + r, lat - r], [lon + r, lat + r], [lon - r, lat + r], [lon - r, lat - r]]]
const measure = (text: string) => [text.length * 6 + 4, 12] as const

test('graticule: format changes the text, the measured size and the data; the lines keep their longitudes', () => {
  const lines = graticule({step: [30, 30]}), plate = geoEquirectangular().scale(100).translate([300, 200])
  const sizes: string[] = []
  const sky = graticuleLabelRequests(lines, plate as never, {
    measure: text => {sizes.push(text); return [text.length * 6, 12]}, extent: [[0, 0], [600, 400]],
    format: (kind, value, text) => kind === 'meridian' ? graticuleText('meridian', -value) : text,
  })
  const plain = graticuleLabelRequests(lines, plate as never, {measure: text => [text.length * 6, 12], extent: [[0, 0], [600, 400]]})
  expect(sky.length).toBe(plain.length)
  const east = sky.find(r => r.data!.kind === 'meridian' && r.data!.value === 30)!
  expect(east.data!.text).toBe('30°W')
  expect(sizes).toContain('30°W')
  // Default format leaves the library's text.
  expect(plain.find(r => r.data!.kind === 'meridian' && r.data!.value === 30)!.data!.text).toBe('30°E')
  // The set keeps the formatted text and a stable id by the line.
  const labels = createMapLabels()
  labels.graticule(lines, plate as never, {measure: text => [text.length * 6, 12], extent: [[0, 0], [600, 400]], format: (_k, _v, text) => text.toLowerCase()})
  expect(labels.requests.some(r => r.data!.text === '30°e')).toBe(true)
})

test('graticule: rim labels on a polar azimuthal view stand where the drawn meridian ends', () => {
  const p = geoAzimuthalEquidistant().rotate([0, -90]).clipAngle(80).scale(110).translate([250, 250])
  const lines = graticule({step: [30, 30]}), extent = [[0, 0], [500, 500]] as const
  const request = (rim?: 'also' | 'only' | false) => graticuleLabelRequests(lines, p as never, {measure, extent, rim})
  const edgesOf = (r: LabelRequest<{edges: Uint8Array}>) => Array.from(r.data!.edges)
  const none = request(), also = request('also'), only = request('only')
  expect(none.some(r => edgesOf(r as never).includes(5))).toBe(false)
  const rimmed = only.filter(r => r.data!.kind === 'meridian')
  expect(rimmed.length).toBe(12)
  const radius = 110 * 80 * Math.PI / 180
  for (const r of rimmed) {
    // Only rim candidates: none on the line near the pole, each just inside the rim.
    expect(edgesOf(r as never).every(e => e === 5)).toBe(true)
    for (let c = 0; c < r.candidates.length; c += 3) {
      const d = Math.hypot(r.candidates[c] - 250, r.candidates[c + 1] - 250)
      expect(d).toBeLessThan(radius)
      expect(d).toBeGreaterThan(radius - 30)
      expect(r.candidates[c + 2]).toBe(0)
    }
  }
  // `also` keeps the line candidates and puts the rim first.
  const alsoMeridian = also.find(r => r.data!.kind === 'meridian' && r.data!.value === 30)!
  expect(edgesOf(alsoMeridian as never)).toContain(5)
  expect(edgesOf(alsoMeridian as never)).toContain(0)
  // Parallels are not touched by a meridians-only mode.
  const split = graticuleLabelRequests(lines, p as never, {measure, extent, rim: {meridian: 'only'}})
  expect(split.filter(r => r.data!.kind === 'parallel').map(r => Array.from(r.candidates))).toEqual(none.filter(r => r.data!.kind === 'parallel').map(r => Array.from(r.candidates)))
})

test('addAreaLabels: a layer drawn by drawPlaneRegions, an outline-only layer and bare points reach one layout', () => {
  const layer = {id: 'l', title: {en: 'L'}, frame: 'plane', claims: [], regions: [
    {id: 'a', name: {en: 'Alpha'}, geometry: {type: 'Polygon', coordinates: square(0, 0, 20)}},
    {id: 'b', name: {en: 'Beta'}, geometry: {type: 'Polygon', coordinates: square(60, 0, 10)}},
  ]} as unknown as RegionLayer
  const projection = planeFrameProjection({extent: [-30, -30, 90, 30]}, [600, 300])
  const labels = createMapLabels()
  addAreaLabels(labels, layer, projection, {text: r => (r as unknown as {name: {en: string}}).name.en, measure, font: '12px sans-serif'})
  expect(labels.requests.map(r => r.data!.id).sort()).toEqual(['a', 'b'])
  // The bigger area claims room first: its priority is the room it gives.
  const [a, b] = ['a', 'b'].map(id => labels.requests.find(r => r.data!.id === id)!)
  expect(a.priority!).toBeGreaterThan(b.priority!)
  // The first candidate sits on the pole of the area, as the painter's anchors put it.
  const at = projection([0, 0])!
  expect(a.candidates[0]).toBeCloseTo(at[0], 0)
  expect(a.candidates[1]).toBeCloseTo(at[1], 0)
  // A point-only item and an item with its own anchors.
  addAreaLabels(labels, [{id: 'p', text: 'Pin', point: [30, 20]}, {id: 'q', text: 'Own', anchors: [{point: [60, -10], distance: 5, cost: 0, source: 'seed'}]}], projection, {measure, kind: 'province', idPrefix: 'x:'})
  expect(labels.requests.map(r => r.data!.id)).toEqual(expect.arrayContaining(['x:p', 'x:q']))
  expect(labels.requests.find(r => r.data!.id === 'x:p')!.kind).toBe('province')
  // Anchors are kept per geometry, nothing is changed.
  const geometry = layer.regions[0].geometry
  const snapshot = JSON.stringify(geometry)
  expect(areaLabelAnchors(geometry)).toBe(areaLabelAnchors(geometry))
  expect(JSON.stringify(geometry)).toBe(snapshot)
  const placed = labels.layout({width: 600, height: 300, order: ['region', 'province']})
  expect(placed.length).toBeGreaterThanOrEqual(3)
  const ctx = recordingContext({width: 600, height: 300})
  for (const label of placed) drawMapLabel(ctx, label)
  expect(ctx.texts.map(([t]) => t)).toContain('Alpha')
  // Unnamed and off-canvas areas have no request: a point the projection puts nowhere, an empty name.
  const none = createMapLabels()
  addAreaLabels(none, [{id: 'n', text: ''}, {id: 'm', text: 'x', point: [0, 0]}, {id: 'z', text: 'y'}], () => null, {measure})
  expect(none.requests).toHaveLength(0)
})

test('two painters in one set (snaiad): biomes and provinces with the same ids stay apart by kind and prefix, through the cache', () => {
  const make = (id: string, geometry: number) => buildRegionTopology({id, title: {en: id}, frame: 'earth', claims: [], regions: [
    {id: '1', name: {en: `${id}-one`}, geometry: {type: 'Polygon', coordinates: square(geometry, 0, 20)}},
    {id: '2', name: {en: `${id}-two`}, geometry: {type: 'Polygon', coordinates: square(geometry + 50, 0, 20)}},
  ]})
  const biomes = createRegionPainter(make('biome', 0)), provinces = createRegionPainter(make('province', 0))
  const projection = createProjection('equirectangular', {longitude: 30, latitude: 0, zoom: 1.5}, {width: 600, height: 400})
  const ctx = recordingContext({width: 600, height: 400}), labels = createMapLabels()
  biomes.draw(ctx, projection, {label: r => r.name?.en ?? null, ...labels.regions(biomes, {kind: 'biome', idPrefix: 'b:', priority: 0.5})})
  provinces.draw(ctx, projection, {label: r => r.name?.en ?? null, ...labels.regions(provinces, {idPrefix: 'p:'})})
  expect(ctx.texts).toHaveLength(0)
  const ids = labels.requests.map(r => r.data!.id).sort()
  expect(ids).toEqual(['b:1', 'b:2', 'p:1', 'p:2'])
  expect(new Set(labels.requests.map(r => mapLabelKey(r as LabelRequest<MapLabelData>))).size).toBe(4)
  const cache = createLabelLayoutCache<MapLabelData>({key: mapLabelKey})
  const placed = labels.layout({width: 600, height: 400, order: ['region', 'biome'], cache})
  expect(placed.length).toBeGreaterThan(0)
  // Provinces (kind region) claim room before the biomes under this order.
  expect(placed[0].request.kind).toBe('region')
  expect(placed.every(l => /^[bp]:/.test(l.request.data!.id ?? ''))).toBe(true)
})

test('addCurvedLineLabels: names along lines in one step, drawn on a canvas and written for SVG', () => {
  const plate = geoEquirectangular().scale(200).translate([400, 300])
  const river = {type: 'LineString' as const, coordinates: Array.from({length: 40}, (_, i) => [-30 + i * 1.5, 5 + 4 * Math.sin(i / 5)])}
  const labels = createMapLabels()
  addCurvedLineLabels(labels, [{id: 'r', text: 'Rivermouth', line: river}, {id: 'short', text: 'Overlongnameforashortline', line: {type: 'LineString', coordinates: [[0, 0], [0.1, 0]]}}, {id: 'none', text: null, line: river}],
    plate as never, {measure: g => estimateTextWidth(g, '12px sans-serif'), height: 12, font: '12px sans-serif', idPrefix: 'riv:'})
  expect(labels.requests.map(r => r.data!.id)).toEqual(['riv:r'])
  const placed = labels.layout({width: 800, height: 600})
  expect(placed).toHaveLength(1)
  const data = placed[0].request.data as MapLabelData
  expect(data.curve!.glyphs.join('')).toBe('Rivermouth')
  // Canvas: one glyph at a time, in the font of the data.
  const ctx = recordingContext({width: 800, height: 600}, {getTransform: () => ({}), setTransform() {}, translate() {}, rotate() {}, fillText(this: {texts: [string, number, number][]}, t: string) {this.texts.push([t, 0, 0])}, strokeText() {}})
  drawCurvedLabel(ctx, placed[0], {halo: '#fff'})
  expect(ctx.texts.map(([t]) => t).join('')).toBe('Rivermouth')
  // SVG: a transform per glyph that matches the placement, and a path through the glyph centres.
  const svg = svgCurvedLabel(placed[0])!
  const glyphs = data.curve!.placed(placed[0].candidate)
  expect(svg.glyphs).toHaveLength(10)
  expect(svg.glyphs[0].x).toBeCloseTo(glyphs[0], 2)
  expect(svg.glyphs[3].angle).toBeCloseTo(glyphs[11] * 180 / Math.PI, 2)
  expect(svg.glyphs[0].transform).toMatch(/^translate\(-?[\d.]+ -?[\d.]+\) rotate\(-?[\d.]+\)$/)
  expect(svg.path.startsWith('M')).toBe(true)
  expect(svg.path.split('L')).toHaveLength(11 + 1)
  expect(svgCurvedLabel({...placed[0], request: {...placed[0].request, data: {kind: 'x', text: 't'}}})).toBeUndefined()
})

test('drawGlyphs: a halo strokes each glyph before its fill', () => {
  const order: string[] = []
  const ctx = {save() {}, restore() {}, getTransform: () => ({}), setTransform() {}, translate() {}, rotate() {}, textAlign: '', textBaseline: '', lineWidth: 0, lineJoin: '', strokeStyle: '',
    strokeText: (t: string) => order.push('s' + t), fillText: (t: string) => order.push('f' + t)} as unknown as CanvasRenderingContext2D
  drawGlyphs(ctx, ['a', 'b'], [0, 0, 0, 5, 0, 0], {halo: '#fff', haloWidth: 4})
  expect(order).toEqual(['sa', 'fa', 'sb', 'fb'])
  order.length = 0
  drawGlyphs(ctx, ['a'], [0, 0, 0])
  expect(order).toEqual(['fa'])
})

test('svgLabel: attributes of a placed label, a fallback scale as a transform', () => {
  const labels = createMapLabels()
  labels.point(100, 100, 40, 12, 'Town', {id: 't'})
  labels.add({kind: 'point', width: 40, height: 12, candidates: [200, 100, 0], data: {kind: 'point', text: 'Edge', id: 'e'}})
  const placed = labels.layout({width: 400, height: 300})
  const first = svgLabel(placed[0]), left = svgLabel(placed[0], {align: 'left', inset: 2})
  expect(first.text).toBe('Town')
  expect(first.attributes['text-anchor']).toBe('middle')
  expect(first.props.textAnchor).toBe('middle')
  expect(first.x).toBe(placed[0].x)
  expect(first.transform).toBeUndefined()
  expect(left.attributes['text-anchor']).toBe('start')
  expect(left.x).toBe(placed[0].box[0] + 2)
  // A shrunk fallback keeps its place and gains a scale.
  const request = {kind: 'region', width: 100, height: 12, candidates: [50, 50, 0], data: {kind: 'region', text: 'Crowded', id: 'c'}}
  const set = createMapLabels()
  set.add({kind: 'point', width: 60, height: 40, candidates: [50, 50, 0], data: {kind: 'point', text: 'Block', id: 'b'}})
  set.add(request)
  const shrunk = set.layout({width: 300, height: 200, order: ['point', 'region']})
  expect(shrunk).toHaveLength(1)
})

test('auditRegionCoverage: a ring wound the wrong way, a ring over the seam and a cap round a pole', () => {
  // d3 reads a ring that runs clockwise on a map (north up) as the area inside it: the counter-clockwise one is the rest of the globe.
  const ccw = square(0, 0, 10)[0], cw = [...ccw].reverse()
  const layer = {id: 'l', title: {en: 'L'}, frame: 'earth', claims: [], regions: [
    {id: 'small', name: {en: 's'}, geometry: {type: 'Polygon', coordinates: [ccw]}},
    {id: 'other', name: {en: 'o'}, geometry: {type: 'Polygon', coordinates: [cw]}},
    {id: 'seam', name: {en: 'x'}, geometry: {type: 'Polygon', coordinates: [[[170, 0], [-170, 0], [-170, 10], [170, 10], [170, 0]]]}},
    {id: 'cap', name: {en: 'c'}, geometry: {type: 'Polygon', coordinates: [[[-180, 60], [-90, 60], [0, 60], [90, 60], [180, 60], [180, 90], [-180, 90], [-180, 60]]]}},
    {id: 'ocean', name: {en: 'O'}, geometry: {type: 'Polygon', coordinates: [[[-180, -80], [180, -80], [180, 80], [-180, 80], [-180, -80]]]}},
  ]} as unknown as RegionLayer
  const {regions, issues} = auditRegionCoverage(layer)
  const by = (id: string) => regions.find(r => r.id === id)!
  // The painters wind a counter-clockwise ring, so it paints the small square; d3 reads it as the rest of the globe.
  expect(by('small').painted).toBeLessThan(0.01)
  expect(by('small').asGiven).toBeGreaterThan(0.99)
  expect(by('other').asGiven).toBeLessThan(0.01)
  // The cap's ring runs west to east along 60°N: as given d3 reads the other side of it too.
  expect(issues.filter(i => i.kind === 'complement').map(i => i.id)).toEqual(['small', 'cap'])
  expect(by('cap').windsPole).toBe(true)
  expect(issues.some(i => i.id === 'cap' && i.kind === 'pole')).toBe(true)
  expect(by('cap').painted).toBeLessThan(0.1)
  expect(by('seam').crossesSeam).toBe(true)
  expect(issues.some(i => i.id === 'seam' && i.kind === 'seam')).toBe(true)
  expect(issues.some(i => i.kind === 'over-half' && i.id === 'ocean')).toBe(true)
  expect(auditRegionCoverage(layer, {allow: ['ocean', 'small']}).issues.some(i => i.id === 'ocean' || i.id === 'small')).toBe(false)
  expect(auditRegionCoverage(layer, {seams: false}).issues.every(i => i.kind === 'over-half' || i.kind === 'complement')).toBe(true)
  expect(auditRegionCoverage(layer.regions).regions).toHaveLength(5)
})

test('borderClasses: the layer\'s outer edge is left out by a class given null, so no extent box shows (teyvat #5)', () => {
  const topology = buildRegionTopology({id: 'w', title: {en: 'W'}, frame: 'earth', claims: [], regions: [
    {id: 'a', name: {en: 'A'}, kind: 'land', geometry: {type: 'Polygon', coordinates: square(0, 0, 20)}},
    {id: 'b', name: {en: 'B'}, kind: 'water', geometry: {type: 'Polygon', coordinates: [[[20, -20], [60, -20], [60, 20], [20, 20], [20, -20]]]}},
  ]})
  const painter = createRegionPainter(topology)
  const projection = createProjection('equirectangular', {longitude: 20, latitude: 0, zoom: 2}, {width: 600, height: 400})
  const strokes = (classes?: ReturnType<typeof borderClasses>) => {
    const ctx = recordingContext({width: 600, height: 400})
    painter.draw(ctx, projection, {strokeWidth: 1, borderClasses: classes})
    return ctx.stroked.reduce((n, path) => n + path.calls.filter(c => c === 'L').length, 0)
  }
  const all = strokes()
  const inner = strokes(borderClasses((a, b) => b ? undefined : 'outer', {outer: null}))
  expect(all).toBeGreaterThan(inner)
  expect(inner).toBeGreaterThan(0)
  expect(borderKinds({kind: 'water'} as never, null)).toBe('water|')
})

test('mapLabelCandidates: layoutLabels places what placeMapLabels places, at the same places (traveller #5)', () => {
  let seed = 7
  const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const width = 800, height = 500, keepOut = [[width - 52, 0, width, 110]] as const
  for (const crowd of [60, 300, 900]) {
    const labels = Array.from({length: crowd}, (_, i) => ({id: String(i), x: -50 + random() * (width + 100), y: -20 + random() * (height + 40), width: 20 + Math.floor(random() * 90)}))
    const old = placeMapLabels(labels, width, height, {keepOut})
    const set = createMapLabels()
    for (const l of labels) set.point(l.x, l.y, l.width, MAP_LABEL_HEIGHT, l.id, {id: l.id, candidates: mapLabelCandidates})
    const placed = set.layout({...MAP_LABEL_LAYOUT, width, height, keepOut})
    expect(placed.map(p => p.request.data!.id)).toEqual(old.map(o => o.id))
    for (let k = 0; k < old.length; k++) {
      expect(placed[k].box[0]).toBeCloseTo(old[k].x, 6)
      expect(placed[k].box[1]).toBeCloseTo(old[k].y, 6)
      expect(placed[k].box[2] - placed[k].box[0]).toBeCloseTo(old[k].width, 6)
    }
  }
  // The generator itself: the four places and their costs.
  expect(Array.from(mapLabelCandidates(100, 100, 40))).toEqual([127, 99, 0, 127, 117, 1, 73, 99, 2, 73, 117, 3])
})

test('fillCloudClasses keepOrder: paint order decides, one style set per run', () => {
  const dots = Array.from({length: 8}, (_, i) => ({x: 10 * i, y: 5, kind: i < 3 || i > 5 ? 'dry' : 'wet'}))
  const cloud = createPointCloud<typeof dots[number]>()
  cloud.update(dots, {width: 100, height: 20, project: d => [d.x, d.y]})
  const styles: string[] = []
  let fills = 0, begins = 0
  const ctx = {beginPath: () => {begins++}, moveTo() {}, arc() {}, fill: () => {fills++}, set fillStyle(v: string) {styles.push(v)}} as unknown as CanvasRenderingContext2D
  fillCloudClasses(ctx, cloud, 2, {by: d => d.kind, keepOrder: true})
  expect(styles).toEqual(['dry', 'wet', 'dry'])
  expect(fills).toBe(8)
  styles.length = 0; fills = 0; begins = 0
  fillCloudClasses(ctx, cloud, 2, {by: d => d.kind, keepOrder: true, batch: 'path'})
  expect(styles).toEqual(['dry', 'wet', 'dry'])
  expect([begins, fills]).toEqual([3, 3])
  // Without it the classes are drawn one after the other.
  styles.length = 0
  fillCloudClasses(ctx, cloud, 2, {by: d => d.kind})
  expect(styles).toEqual(['dry', 'wet'])
})
