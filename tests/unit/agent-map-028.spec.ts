import {expect, test} from 'bun:test'
import {mkdtemp, readFile, readdir, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {prepareMap} from '../../src/agent/map'
import {coreProjectionIds} from '../../src/core/projectionIds'

test('headless SVG clips a dateline crossing into two short edge segments', async () => {
  const map = await prepareMap({projection: 'equirectangular', width: 768, height: 480,
    lines: [{id: 'dateline', points: [[179, 0], [-179, 0]]}],
  })
  const image = await map.preview('single')
  expect(image.mimeType).toBe('image/svg+xml')
  const svg = Buffer.from(image.data, 'base64').toString()
  const path = svg.match(/data-id="dateline" d="([^"]+)"/)?.[1]
  expect(path).toBeDefined()
  const segments = path!.split('M').filter(Boolean)
  expect(segments).toHaveLength(2)
  expect(segments.some(segment => segment.includes('752,240'))).toBe(true)
  expect(segments.some(segment => segment.includes('16,240'))).toBe(true)
  for (const segment of segments) {
    const xs = segment.split('L').map(point => Number(point.split(',')[0]))
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(3)
  }
})

test('the probe and SVG omit the back hemisphere of a globe', async () => {
  const map = await prepareMap({projection: 'orthographic', points: [
    {id: 'front', at: [0, 0], label: 'Front'}, {id: 'hidden', at: [180, 0], label: 'Hidden'},
  ], lines: [{id: 'hidden-route', points: [[170, 20], [-170, 20]]}]})
  expect(map.probe([0, 0])).toEqual({at: [0, 0], visible: true, pixel: [384, 240]})
  expect(map.probe([180, 0])).toEqual({at: [180, 0], visible: false, pixel: null})
  expect(map.summary).toMatchObject({points: 2, visiblePoints: 1, lines: 1, vertices: 2})
  const svg = Buffer.from((await map.preview('single')).data, 'base64').toString()
  expect(svg).toContain('data-id="front"')
  expect(svg).not.toContain('hidden')
  expect(() => map.preview('quad')).toThrow('only supports single')
})

test('untrusted labels and IDs render only as escaped SVG text and attributes', async () => {
  const label = `星 <script>alert(1)</script> & "海" '山'`
  const id = 'p"/><image href="https://example.test/p">'
  const map = await prepareMap({points: [{id, label, at: [0, 0]}]})
  const svg = Buffer.from((await map.preview('single')).data, 'base64').toString()
  expect(svg).toContain('星 &lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;海&quot; &apos;山&apos;')
  expect(svg).toContain('data-id="p&quot;/&gt;&lt;image href=&quot;https://example.test/p&quot;&gt;"')
  expect(svg).not.toMatch(/<script|<image|<a\s|\s(?:href|onload)="/)
})

test('exports use only supplied paths and retain original unprojected geometry', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'orbcraft-agent-map-'))
  const point = {id: 'far', at: [178.23456, -12.34567], label: '未投影'}
  const line = {id: 'cross', points: [[179.12, 0], [-179.34, 5]]}
  const map = await prepareMap({projection: 'orthographic', points: [point], lines: [line]})
  point.at[0] = 5
  line.points[1][0] = 5
  try {
    expect(map.files).toEqual({svg: 'map.svg', geojson: 'features.geojson', pdf: 'map.pdf', png: 'map.png'})
    const svg = join(folder, 'preview.svg'), geojson = join(folder, 'picked.geojson')
    await map.write('svg', svg)
    await map.write('geojson', geojson)
    expect((await readdir(folder)).sort()).toEqual(['picked.geojson', 'preview.svg'])
    expect(await readFile(svg, 'utf8')).toBe(Buffer.from((await map.preview('single')).data, 'base64').toString())
    const result = JSON.parse(await readFile(geojson, 'utf8'))
    expect(result.type).toBe('FeatureCollection')
    expect(result.features[0]).toEqual({type: 'Feature', id: 'far', properties: {label: '未投影'}, geometry: {type: 'Point', coordinates: [178.23456, -12.34567]}})
    expect(result.features[1]).toMatchObject({id: 'cross', geometry: {type: 'MultiLineString'}})
    const [east, west] = result.features[1].geometry.coordinates
    expect(east[0]).toEqual([179.12, 0])
    expect(west.at(-1)).toEqual([-179.34, 5])
    expect(east.at(-1)).toEqual([180, west[0][1]])
    expect(west[0][0]).toBe(-180)
    expect(map.scene.lines).toEqual([{id: 'cross', points: [[179.12, 0], [-179.34, 5]]}])
    await expect(map.write('svg', svg)).rejects.toHaveProperty('code', 'EEXIST')
    await expect(map.write('unknown', join(folder, 'malformed.png'))).rejects.toHaveProperty('code', 'invalid_input')
    expect((await readdir(folder)).sort()).toEqual(['picked.geojson', 'preview.svg'])
  } finally {
    await rm(folder, {recursive: true, force: true})
  }
})

test('rejects invalid scene fields, dimensions, coordinates and cardinalities', async () => {
  const point = {id: 'a', at: [0, 0]}
  const bad = [
    {unknown: 1}, {projection: 'mollweide'}, {projection: null}, {width: 0}, {height: 4097}, {width: 768.5}, {zoom: Infinity},
    {latitude: 91}, {longitude: -181}, {zoom: -1}, {points: null}, {lines: {}},
    {points: [{...point, extra: true}]}, {points: [{...point, at: [180, -91]}]}, {points: [{...point, at: [1]}]},
    {points: [{...point, id: ''}]}, {points: [{...point, label: '\u0000'}]}, {points: [{...point, label: 'x'.repeat(257)}]},
    {points: [point, point]}, {points: [point], lines: [{id: 'a', points: [[0, 0], [1, 1]]}]},
    {points: new Array(513)}, {lines: new Array(257)}, {lines: [{id: 'short', points: [[0, 0]]}]},
    {lines: [{id: 'long', points: new Array(20_001)}]},
  ]
  for (const scene of bad) await expect(async () => await prepareMap(scene)).toThrow()
  const map = await prepareMap({})
  expect(() => map.probe([181, 0])).toThrow('probe point longitude')
  expect(map.scene).toMatchObject({projection: 'equal-earth', width: 768, height: 480})
})

test('all five projections render finite paths on an extreme crop', async () => {
  for (const projection of coreProjectionIds) for (const latitude of [-90, 0, 90]) {
    const map = await prepareMap({projection, longitude: 180, latitude, zoom: 14, width: 64, height: 64})
    const svg = Buffer.from((await map.preview('single')).data, 'base64').toString()
    expect(svg).toContain('viewBox="0 0 64 64"')
    expect(svg).not.toMatch(/NaN|Infinity/)
  }
})

test('camera edits reuse validated arrays and partial replacements preserve cross-layer ID checks', async () => {
  const scene = {
    points: [{id: 'a', at: [0, 0], label: 'Start'}],
    lines: [{id: 'b', points: [[179, 0], [-179, 2]]}],
  }
  const first = await prepareMap(scene)
  const edit = await prepareMap({...first.scene, longitude: 60}, first)
  const direct = await prepareMap({...scene, longitude: 60})
  expect(edit.cache).toBe(first.cache)
  expect(edit.summary).toEqual(direct.summary)
  expect(await edit.preview('single')).toEqual(await direct.preview('single'))
  const extra = await prepareMap({...edit.scene, points: [{id: 'c', at: [1, 1]}]}, edit)
  expect(extra.scene.lines).toBe(first.scene.lines)
  expect(extra.scene.points).not.toBe(first.scene.points)
  const cleared = await prepareMap({...extra.scene, lines: []}, extra)
  expect(cleared.scene.points).toBe(extra.scene.points)
  expect(cleared.summary.vertices).toBe(0)
  for (const change of [
    {points: [{id: 'b', at: [2, 2]}]},
    {lines: [{id: 'a', points: [[20, 0], [50, 0]]}]},
    {lines: [{id: 'c', points: [[0, 0], [180, 0]]}]},
  ]) await expect(async () => await prepareMap({...edit.scene, ...change}, edit)).toThrow()
  expect(edit.scene.lines).toEqual(scene.lines)
})
