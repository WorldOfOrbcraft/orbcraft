import {afterAll, beforeAll, expect, test} from 'bun:test'
import {geoEquirectangular, geoOrthographic} from 'd3-geo'
import {buildRegionTopology, encodeRegionTopology} from '../../src/content/index.ts'
import {createProjection} from '../../src/core/projection.ts'
import {graticule} from '../../src/guides/index.ts'
import {createLabelLayoutCache, createMapLabels, estimateTextWidth, curvedLabelCandidates, curvedLineLabelCandidates, drawMapLabel, graticuleRuns, labelLineRuns, labelVariant,
  labelMarkers, layoutLabels, listLabelIndex, mapLabelKey, pointLabelCandidates, REGIONS_FIRST, type LabelRequest, type MapLabelData} from '../../src/labels/index.ts'
import {cloudClusters, createPointCloud, decodePointCatalog, fillCloudClasses, encodePointCatalog, pointCatalogLevels} from '../../src/overlays/cloud.ts'
import {createRegionPainter, groupMapPoints, pickMapPoint} from '../../src/overlays/index.ts'
import {createMapRaster} from '../../src/raster/index.ts'
import {serveRegionRaster} from '../../src/raster/regions.ts'
import {coordinateTransfer, isPackedCoordinates, packCoordinates, serveWorkerRpc, unpackCoordinates, WorkerRpc} from '../../src/render/frameScheduler.ts'
import {renderElevationPalette, renderElevationPaletteSliced} from '../../src/terrain/index.ts'
import {installOffscreenCanvas, recordingContext, RecordingOffscreenCanvas} from '../fixtures/canvas'
import {pair} from '../fixtures/ports'

// 0.25.0 lib-labels (docs/labels-0250.md): markers in the layout, one label set per frame, names along geographic
// lines, point-cloud classes and clusters, point catalogues, packed coordinates over WorkerRpc, outlines in the
// region Worker, and the palette render with a shade and in time slices.

const box = (x: number, y: number, w = 40, h = 12, data?: string): LabelRequest<string> => ({kind: 'point', width: w, height: h, candidates: [x, y, 0], data})

test('markers: hard by default, a cost per marker covered, counted for the cost hook, and kept clear in the cache', () => {
  const discs = [100, 100, 4]
  // A label centred on a marker is left out; one beside it is placed.
  expect(layoutLabels([box(100, 100)], {markers: labelMarkers(discs)})).toHaveLength(0)
  expect(layoutLabels([box(150, 100)], {markers: labelMarkers(discs)})).toHaveLength(1)
  // A disc that only touches the box does not count; one 1 px inside does.
  expect(layoutLabels([box(100 + 20 + 4, 100)], {markers: labelMarkers(discs)})).toHaveLength(1)
  expect(layoutLabels([box(100 + 20 + 3, 100)], {markers: labelMarkers(discs)})).toHaveLength(0)
  // With a cost, the cheaper candidate that covers a marker loses to a dearer one that does not.
  const two: LabelRequest = {width: 40, height: 12, candidates: [100, 100, 0, 200, 100, 0.5]}
  expect(layoutLabels([two], {markers: labelMarkers(discs, {cost: 1})})[0].candidate).toBe(1)
  expect(layoutLabels([two], {markers: labelMarkers(discs, {cost: 0.1})})[0].candidate).toBe(0)
  // The cost hook counts markers (lovecraft's count of covered markers).
  const counts: number[] = []
  layoutLabels([two], {markers: labelMarkers(discs, {cost: 0}), cost: (x, y, c, r, hits, markers) => {counts.push(markers(x - 20, y - 6, x + 20, y + 6)); return c}})
  expect(counts).toEqual([1, 0])
  // Results equal across index implementations.
  const many = Array.from({length: 60}, (_, i) => box(20 + (i * 37) % 500, 20 + (i * 53) % 300))
  const discs40 = Array.from({length: 40}, (_, i) => [(i * 71) % 520, (i * 29) % 320, 3]).flat(), markers = labelMarkers(discs40)
  const a = layoutLabels(many, {width: 540, height: 340, markers}), b = layoutLabels(many, {width: 540, height: 340, markers, index: listLabelIndex()})
  expect(a.map(l => l.index)).toEqual(b.map(l => l.index))
  for (const label of a) for (let i = 0; i < discs40.length; i += 3) {
    const [x, y, r] = discs40.slice(i, i + 3), [l, t, rr, bb] = label.box
    const dx = Math.max(l - x, 0, x - rr), dy = Math.max(t - y, 0, y - bb)
    expect(dx * dx + dy * dy).toBeGreaterThanOrEqual(r * r)
  }
  // The cache: a kept label that would now cover a marker gives way (sticky and incremental).
  for (const mode of ['sticky', 'incremental'] as const) {
    const cache = createLabelLayoutCache<string>({key: r => r.data})
    expect(cache.layout([box(100, 100, 40, 12, 'a')], {width: 400, height: 300})).toHaveLength(1)
    expect(cache.layout([box(100, 100, 40, 12, 'a')], {width: 400, height: 300, mode, markers: labelMarkers(discs)})).toHaveLength(0)
  }
})

test('createMapLabels: painters hand over names, places with markers, the graticule, one layout, drawn with the fallback scale', () => {
  const square = (lon: number, lat: number, r: number) => [[[lon - r, lat - r], [lon + r, lat - r], [lon + r, lat + r], [lon - r, lat + r], [lon - r, lat - r]]]
  const topology = buildRegionTopology({id: 'w', title: {en: 'W'}, frame: 'earth', claims: [], regions: [
    {id: 'a', name: {en: 'Alpha'}, geometry: {type: 'Polygon', coordinates: square(0, 0, 20)}},
    {id: 'b', name: {en: 'Beta'}, geometry: {type: 'Polygon', coordinates: square(50, 0, 20)}},
  ]})
  const painter = createRegionPainter(topology)
  const viewport = {width: 600, height: 400}, projection = createProjection('equirectangular', {longitude: 20, latitude: 0, zoom: 1.5}, viewport)
  const ctx = recordingContext({width: 600, height: 400})
  const labels = createMapLabels()
  painter.draw(ctx, projection, {label: r => r.name?.en ?? null, font: '11px sans-serif', ...labels.regions(painter, {font: '11px sans-serif'})})
  // The painter drew no text: its names are in the set.
  expect(ctx.texts).toHaveLength(0)
  expect(labels.requests.map(r => r.data!.id).sort()).toEqual(['a', 'b'])
  expect(labels.requests.every(r => r.kind === 'region' && r.parts)).toBe(true)
  const [ax, ay] = projection([0, 0])!
  labels.point(ax, ay, 30, 12, 'Town', {marker: 3, id: 'town'})
  labels.graticule(graticule({step: [30, 30]}), projection, {measure: text => [text.length * 6 + 4, 12], extent: [[0, 0], [600, 400]]})
  expect(labels.markers).toEqual([ax, ay, 3])
  const placed = labels.layout({width: 600, height: 400, order: REGIONS_FIRST})
  // The region name over the town's marker stepped aside (nudged or a fallback): it covers no marker.
  const alpha = placed.find(l => l.request.data!.id === 'a')!
  expect(alpha).toBeDefined()
  const [l, t, r, b] = alpha.box
  expect(ax <= l - 3 || ax >= r + 3 || ay <= t - 3 || ay >= b + 3 || Math.hypot(Math.max(l - ax, 0, ax - r), Math.max(t - ay, 0, ay - b)) >= 3).toBe(true)
  expect(placed.some(p => p.request.kind === 'graticule')).toBe(true)
  for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) {
    const [p, q] = [placed[i].box, placed[j].box]
    expect(p[2] <= q[0] || q[2] <= p[0] || p[3] <= q[1] || q[3] <= p[1]).toBe(true)
  }
  // Drawn at its place and scale.
  const draw = recordingContext({width: 600, height: 400})
  for (const label of placed) drawMapLabel(draw, label, {halo: '#fff'})
  expect(draw.texts.map(([text]) => text)).toContain('Alpha')
  // Keys for the cache; a still second frame through the cache equals the first.
  expect(mapLabelKey(labels.requests[0] as LabelRequest<MapLabelData>)).toMatch(/^region\u0000/)
  const cache = createLabelLayoutCache<MapLabelData>({key: mapLabelKey})
  const first = labels.layout({width: 600, height: 400, order: REGIONS_FIRST, cache})
  expect(first.map(p => [p.index, p.candidate])).toEqual(placed.map(p => [p.index, p.candidate]))
  expect(labelVariant(first[0]).scale).toBeGreaterThan(0)
  labels.clear()
  expect(labels.requests).toHaveLength(0)
  expect(labels.markers).toHaveLength(0)
})

test('curvedLineLabelCandidates: a river in degrees, split at the seam and behind the globe', () => {
  const advances = new Float64Array(6).fill(7)
  const river = Array.from({length: 41}, (_, i) => [150 + i, 10 + 5 * Math.sin(i / 6)])
  const plate = geoEquirectangular().scale(200).translate([400, 300])
  // Across the antimeridian a plate carrée puts it at both edges: two runs, no glyph across the map.
  const runs = labelLineRuns(river, p => plate(p as [number, number]), 256)
  expect(runs).toHaveLength(2)
  const found = curvedLineLabelCandidates({type: 'LineString', coordinates: river}, (p: readonly [number, number]) => plate(p as [number, number]), advances, 12)
  expect(found.candidates.length).toBeGreaterThan(0)
  for (let c = 0; c < found.candidates.length / 3; c++) {
    const glyphs = found.glyphs(c)
    for (let g = 3; g < glyphs.length; g += 3) expect(Math.abs(glyphs[g] - glyphs[g - 3])).toBeLessThan(20)
  }
  // On one run it equals curvedLabelCandidates of the projected line.
  const west = river.slice(0, 30)
  const one = curvedLineLabelCandidates(west, (p: readonly [number, number]) => plate(p as [number, number]), advances, 12)
  const direct = curvedLabelCandidates(Float64Array.from(west.flatMap(p => plate(p as [number, number])!)), advances, 12)
  expect(Array.from(one.candidates)).toEqual(Array.from(direct.candidates))
  // The far side of a globe: no candidates there.
  const globe = geoOrthographic().rotate([-160, 0]).scale(200).translate([300, 300])
  expect(curvedLineLabelCandidates(river.map(([x, y]) => [x - 180, y]), globe, advances, 12).candidates.length).toBe(0)
  expect(curvedLineLabelCandidates(river, globe, advances, 12).candidates.length).toBeGreaterThan(0)
  // graticuleRuns is unchanged through the shared runs.
  const lines = graticule({step: [30, 30]})
  expect(graticuleRuns(lines, plate).length).toBe(lines.length)
})

test('point cloud: fills by class in one path each, clusters with members', () => {
  const stars = Array.from({length: 50}, (_, i) => ({id: i, x: (i % 10) * 10, y: Math.floor(i / 10) * 10, kind: i % 3 === 0 ? 'hot' : 'cool'}))
  const cloud = createPointCloud<typeof stars[number]>()
  cloud.update(stars, {width: 200, height: 200, project: s => [s.x, s.y]})
  const calls: string[] = []
  let arcs = 0
  const ctx = {beginPath: () => calls.push('begin'), moveTo() {}, arc: () => {arcs++}, fill: () => calls.push('fill:' + ctx.fillStyle), fillStyle: ''} as unknown as CanvasRenderingContext2D
  fillCloudClasses(ctx, cloud, 2, {by: s => s.kind, style: k => k === 'hot' ? '#fff' : '#f80', order: ['cool'], batch: 'path'})
  expect(calls).toEqual(['begin', 'fill:#f80', 'begin', 'fill:#fff'])
  expect(arcs).toBe(50)
  // By default a fill per dot, the cool class's 33 first, then the hot class's 17.
  calls.length = 0
  fillCloudClasses(ctx, cloud, 2, {by: s => s.kind, style: k => k === 'hot' ? '#fff' : '#f80', order: ['cool']})
  expect(calls.filter(c => c === 'fill:#f80')).toHaveLength(33)
  expect(calls.lastIndexOf('fill:#f80')).toBeLessThan(calls.indexOf('fill:#fff'))
  expect(calls.filter(c => c === 'fill:#fff')).toHaveLength(17)
  // The single fill is unchanged: one path in the context's fill.
  calls.length = 0
  ctx.fillStyle = '#0f0'
  cloud.fill(ctx, 2)
  expect(calls).toEqual(['begin', 'fill:#0f0'])
  const {clusters, points} = cloudClusters(cloud, 25, {exclude: s => s.id === 0})
  expect(points).toContain(0)
  const total = clusters.reduce((sum, c) => sum + c.count, 0) + points.length
  expect(total).toBe(50)
  for (const cluster of clusters) {
    expect(cluster.members.map(s => s.id)).toEqual(Array.from(cluster.indices))
    expect(cluster.count).toBe(cluster.members.length)
  }
  // groupMapPoints carries its members, and pickMapPoint gives them back.
  const groups = groupMapPoints(stars.map(s => ({...s, id: 's' + String(s.id).padStart(2, '0')})), 25)
  expect(groups.reduce((sum, g) => sum + g.members.length, 0)).toBe(50)
  for (const g of groups) expect(g.members.length).toBe(g.count)
  const hit = pickMapPoint(groups, [groups[0].point.x, groups[0].point.y], 5)
  expect(hit?.members).toEqual(groups[0].members)
})

test('point catalogues: levels by rank, binary round trip, the first levels from the start of the bytes', () => {
  const stars = Array.from({length: 1000}, (_, i) => ({name: i % 7 ? `HD ${i}` : `Ætna ${i} 星`, x: Math.cos(i) * 100, y: Math.sin(i) * 100, z: i / 10, mag: ((i * 37) % 100) / 10}))
  const levels = pointCatalogLevels(stars.length, i => stars[i].mag, [100, 300])
  expect(levels.map(l => l.length)).toEqual([100, 300, 600])
  expect(Math.max(...levels[0].map(i => stars[i].mag))).toBeLessThanOrEqual(Math.min(...levels[1].map(i => stars[i].mag)))
  const bytes = encodePointCatalog(stars, {dimensions: 3, coordinates: s => [s.x, s.y, s.z], attributes: {mag: s => s.mag}, name: s => s.name, levels})
  const json = new TextEncoder().encode(JSON.stringify(stars)).length
  expect(bytes.length).toBeLessThan(json / 2)
  const whole = decodePointCatalog(bytes)
  expect(whole.complete).toBe(true)
  expect(whole.levels.map(l => [l.start, l.count])).toEqual([[0, 100], [100, 300], [400, 600]])
  levels.forEach((level, k) => level.forEach((i, j) => {
    const got = whole.levels[k]
    expect(got.names![j]).toBe(stars[i].name)
    expect(got.coordinates[3 * j]).toBeCloseTo(stars[i].x, 3)
    expect(got.coordinates[3 * j + 2]).toBeCloseTo(stars[i].z, 3)
    expect(got.attributes.mag[j]).toBeCloseTo(stars[i].mag, 5)
  }))
  // A prefix holds the first level; more bytes give the rest, continuing from the first decode.
  const part = decodePointCatalog(bytes.subarray(0, whole.levels[0].count * 40 + 200))
  expect(part.complete).toBe(false)
  expect(part.levels).toHaveLength(1)
  const rest = decodePointCatalog(bytes, part)
  expect(rest.complete).toBe(true)
  expect(rest.levels[2].names![599]).toBe(whole.levels[2].names![599])
  // Unaligned bytes are copied, float64 kept exactly.
  const wide = encodePointCatalog(stars.slice(0, 3), {coordinates: s => [s.x, s.y], precision: 'float64'})
  const shifted = new Uint8Array(wide.length + 1); shifted.set(wide, 1)
  expect(Array.from(decodePointCatalog(shifted.subarray(1)).levels[0].coordinates)).toEqual(stars.slice(0, 3).flatMap(s => [s.x, s.y]))
  expect(() => encodePointCatalog(stars, {coordinates: s => [s.x, s.y], levels: [[0, 0]]})).toThrow()
})

test('packed coordinates: one buffer, sharing kept, through WorkerRpc both ways', async () => {
  const shared = [1, 2]
  const value = {systems: [{id: 's', at: shared}], lanes: [[shared, [3, 4]], [[5, 6], [7, 8], [9, 10]]], ring: [[0, 0], [1, 0], [1, 1]], date: new Date(0), typed: new Float32Array(2)}
  const {packed, transfer} = packCoordinates(value)
  expect(isPackedCoordinates(packed)).toBe(true)
  expect(transfer).toHaveLength(2)
  // The lane that holds the shared pair stays arrays; the other lane and the ring are packed.
  expect(packed.coords.length).toBe(12)
  const back = unpackCoordinates(structuredClone(packed, {transfer: []})) as typeof value
  expect(back).toEqual(value)
  // The pair held twice is one object on the other side too.
  expect(back.lanes[0][0]).toBe(back.systems[0].at)
  const [page, worker] = pair()
  const transfers: unknown[] = []
  const posted = worker.postMessage.bind(worker)
  worker.postMessage = (message: never, list?: Transferable[]) => {transfers.push(list); posted(message, list)}
  const stop = serveWorkerRpc<{line: number[][]}, {line: number[][]; n: number}>(request => ({line: request.line.map(([x, y]) => [x * 2, y * 2]), n: request.line.length}),
    {scope: worker, listen: 'listener', coordinates: coordinateTransfer()})
  const rpc = new WorkerRpc<{line: number[][]}, {line: number[][]; n: number}>({create: () => page, listen: 'listener', coordinates: coordinateTransfer(), terminate: false})
  const result = await rpc.call({line: [[1, 2], [3, 4], [5, 6]]}, {packCoordinates: true})
  expect(result).toEqual({line: [[2, 4], [6, 8], [10, 12]], n: 3})
  expect((transfers[0] as unknown[]).length).toBe(2)
  // Without the option on the call, the request goes as it is and the reply still comes back unpacked.
  expect(await rpc.call({line: [[1, 1], [2, 2]]})).toEqual({line: [[2, 2], [4, 4]], n: 2})
  await expect(new WorkerRpc({create: () => page, listen: 'listener', terminate: false}).call({}, {packCoordinates: true})).rejects.toThrow(/coordinates/)
  stop()
})

let restore: () => void
beforeAll(() => {restore = installOffscreenCanvas()})
afterAll(() => restore())

test('serveRegionRaster outlines several regions in the Worker', async () => {
  const square = (lon: number, lat: number, r: number) => [[[lon - r, lat - r], [lon + r, lat - r], [lon + r, lat + r], [lon - r, lat + r], [lon - r, lat - r]]]
  const layer = {id: 'w', title: {en: 'W'}, frame: 'earth' as const, claims: [], regions: [
    {id: 'a', name: {en: 'A'}, geometry: {type: 'Polygon' as const, coordinates: square(10, 20, 6)}},
    {id: 'b', name: {en: 'B'}, geometry: {type: 'Polygon' as const, coordinates: square(30, 20, 6)}},
    {id: 'c', name: {en: 'C'}, geometry: {type: 'Polygon' as const, coordinates: square(50, 20, 6)}},
  ]}
  const strokes = () => RecordingOffscreenCanvas.contexts.reduce((sum, ctx) => sum + ctx.stroked.length, 0)
  const [page, worker] = pair()
  serveRegionRaster({}, worker)
  const raster = createMapRaster(page)
  await raster.load('base', encodeRegionTopology(buildRegionTopology(layer)))
  const render = async (outlines?: {ids: string[]; stroke: string; strokeWidth: number}[]) => {
    const start = strokes()
    await raster.render({projection: {kind: 'map', id: 'equal-earth', camera: {longitude: 30, latitude: 20, zoom: 2}},
      viewport: {width: 400, height: 300}, params: {layers: [{data: 'base', fill: '#888', outlines}]}})
    return strokes() - start
  }
  const plain = await render(), outlined = await render([{ids: ['a', 'c'], stroke: '#fd0', strokeWidth: 2}])
  expect(plain).toBeGreaterThan(0)
  expect(outlined).toBeGreaterThan(plain)
  raster.dispose()
})

test('renderElevationPalette with a shade, and in time slices with the same pixels', async () => {
  const grid = {width: 36, height: 18, values: Float32Array.from({length: 36 * 18}, (_, i) => (i % 36) * 100 - 1000), bounds: [-180, -90, 180, 90] as [number, number, number, number]}
  const viewport = {width: 120, height: 60}
  const request = {projection: createProjection('equirectangular', {longitude: 0, latitude: 0, zoom: 0}, viewport), projectionId: 'equirectangular' as const, viewport, width: 120, height: 60}
  const plain = renderElevationPalette(grid, request, 'relief')
  const half = renderElevationPalette(grid, {...request, shade: () => 0.5}, 'relief')
  let checked = 0
  for (let i = 0; i < plain.length; i += 4) if (plain[i + 3]) {expect(Math.abs(half[i] - plain[i] / 2)).toBeLessThanOrEqual(1); checked++}
  expect(checked).toBeGreaterThan(1000)
  // A grid of factors: the same as the function giving them.
  const ones = {width: 2, height: 2, values: Float32Array.of(0.5, 0.5, 0.5, 0.5), bounds: [-180, -90, 180, 90] as [number, number, number, number]}
  expect(Array.from(renderElevationPalette(grid, {...request, shade: ones}, 'relief'))).toEqual(Array.from(half))
  const sliced = await renderElevationPaletteSliced(grid, request, 'relief', {budgetMs: 0, rows: 3})
  expect(Array.from(sliced)).toEqual(Array.from(plain))
  const controller = new AbortController()
  const pending = renderElevationPaletteSliced(grid, request, 'relief', {budgetMs: 0, signal: controller.signal})
  controller.abort(new Error('stop'))
  await expect(pending).rejects.toThrow('stop')
})

test('estimateTextWidth: one em per CJK character, 0.58 em otherwise, from a CSS font', () => {
  expect(estimateTextWidth('塞瑞纳', '12px system-ui')).toBe(36)
  expect(estimateTextWidth('Serina', 10)).toBeCloseTo(34.8, 9)
  expect(estimateTextWidth('A B', '600 20px serif')).toBeCloseTo(20 * (0.58 * 2 + 0.28), 9)
  expect(estimateTextWidth('ｶﾞ', 10, {other: 0.5})).toBeCloseTo(10, 9)
  expect(estimateTextWidth('𠀋', 10)).toBe(10)
})
