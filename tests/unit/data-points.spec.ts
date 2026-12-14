import {expect, test} from 'bun:test'
import {parseDelimited, readPointTable, readGpx, readKml, parseXml, strictNumber, PointFormatError, XmlError} from '../../dist/data-points.js'

function random(seed: number) {
  return () => {seed = seed * 1664525 + 1013904223 >>> 0; return seed / 2 ** 32}
}
const escapeXml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

test('parseDelimited reads RFC 4180 records: quotes, doubled quotes, line breaks in fields, CRLF and a BOM', () => {
  expect(parseDelimited('﻿a,b\r\n"x, y","say ""hi"""\n"two\nlines",\n')).toEqual([['a', 'b'], ['x, y', 'say "hi"'], ['two\nlines', '']])
  expect(parseDelimited('a\tb\n1\t2', '\t')).toEqual([['a', 'b'], ['1', '2']])
  expect(parseDelimited('')).toEqual([])
  expect(() => parseDelimited('a,"b')).toThrow(PointFormatError)
  expect(() => parseDelimited('a,b"c"')).toThrow(/Quote inside/)
  expect(() => parseDelimited('"a"b')).toThrow(/after a closing quote/)
})

test('parseDelimited round-trips 300 random tables written by an RFC 4180 writer', () => {
  const rand = random(5), alphabet = ['a', 'Z', '7', ' ', ',', '"', '\n', '\r\n', '\t', '地', 'é', '']
  const write = (rows: string[][], d: string) => rows.map(row => row.map((f: string) => /[",\n\r\t]/.test(f) || f === '' && row.length === 1 ? `"${f.replace(/"/g, '""')}"` : f).join(d)).join(rand() < .5 ? '\n' : '\r\n')
  for (let t = 0; t < 300; t++) {
    const columns = 1 + Math.floor(rand() * 5), rows = Array.from({length: 1 + Math.floor(rand() * 6)}, () => Array.from({length: columns}, () => Array.from({length: Math.floor(rand() * 6)}, () => alphabet[Math.floor(rand() * alphabet.length)]).join('')))
    const d = t % 2 ? ',' : '\t'
    expect(parseDelimited(write(rows, d), d)).toEqual(rows)
  }
})

test('strictNumber takes only decimal numbers written in full', () => {
  for (const [text, value] of [['1', 1], ['-0.5', -.5], ['+.25', .25], ['1e3', 1000], [' 12.50 ', 12.5], ['7.', 7]] as const) expect(strictNumber(text)).toBe(value)
  for (const text of ['', ' ', 'NaN', 'Infinity', '0x10', '1,000', '1e', '--1', '1 2', '½']) expect(strictNumber(text)).toBeNull()
})

test('readPointTable reads coordinate columns by name, keeps other columns as text and refuses bad rows', () => {
  const csv = 'name,Lat,Lon,pop\n"Quito, EC",-0.22,-78.5125,2800000\nNuuk,64.18,-51.72,\n'
  expect(readPointTable(csv, {numeric: ['pop'], id: 'name'})).toEqual({type: 'FeatureCollection', rejected: [], features: [
    {type: 'Feature', id: 'Quito, EC', geometry: {type: 'Point', coordinates: [-78.5125, -0.22]}, properties: {pop: 2800000}},
    {type: 'Feature', id: 'Nuuk', geometry: {type: 'Point', coordinates: [-51.72, 64.18]}, properties: {pop: null}},
  ]})
  // Tab-separated is detected from the header; columns may be named explicitly.
  expect(readPointTable('x\ty\tnote\n179.9\t-89\tsouth\n', {longitude: 'x', latitude: 'y'}).features[0]).toEqual({type: 'Feature', geometry: {type: 'Point', coordinates: [179.9, -89]}, properties: {note: 'south'}})
  expect(() => readPointTable('lat,lon\n1,2,3\n')).toThrow(/Line 2: 3 fields/)
  expect(() => readPointTable('lat,lon\n91,0\n')).toThrow(/outside/)
  expect(() => readPointTable('lat,lon\n1,0x10\n')).toThrow(/decimal/)
  expect(() => readPointTable('lat,lon\n,1\n')).toThrow(/decimal/)
  expect(() => readPointTable('a,b\n1,2\n')).toThrow(/No longitude/)
  expect(() => readPointTable('lat,lat,lon\n')).toThrow(/Repeated/)
  expect(() => readPointTable('lat,lon,n\n1,2,x\n', {numeric: ['n']})).toThrow(/n is not a decimal/)
  const skipped = readPointTable('lat,lon\n1,2\nbad,2\n3,200\n\n4,5\n', {invalid: 'skip'})
  expect(skipped.features.map(f => f.geometry.coordinates)).toEqual([[2, 1], [5, 4]])
  expect(skipped.rejected.map(r => r.line)).toEqual([3, 4])
  expect(readPointTable('')).toEqual({type: 'FeatureCollection', features: [], rejected: []})
})

test('parseXml reads elements, attributes, references and CDATA, skips comments and declarations, refuses bad markup', () => {
  const root = parseXml('<?xml version="1.0"?>\n<!DOCTYPE a [<!ENTITY x "y">]><!-- c --><a k="1 &amp; 2" q=\'&#x41;\'><b>t&lt;&#233;</b><gx:c/><d><![CDATA[<raw>]]></d></a>')
  expect(root.name).toBe('a')
  expect(root.attributes).toEqual({k: '1 & 2', q: 'A'})
  expect(root.children.map(c => [c.name, c.local, c.text])).toEqual([['b', 'b', 't<é'], ['gx:c', 'c', ''], ['d', 'd', '<raw>']])
  for (const bad of ['<a><b></a>', '<a>', '<a></a><b/>', '<a x="1" x="2"/>', '<a>&unknown;</a>', '<a>&amp</a>', 'text', '<a><!-- open</a>', '<a b=1/>']) expect(() => parseXml(bad)).toThrow(XmlError)
})

const GPX = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="hand" xmlns="http://www.topografix.com/GPX/1/1">
  <wpt lat="-33.8568" lon="151.2153"><ele>4.5</ele><name>Opera &amp; House</name><sym>Flag</sym></wpt>
  <rte><name>R</name><rtept lat="0" lon="179.5"/><rtept lat="0.5" lon="-179.5"/></rte>
  <trk><name>T</name><type>walk</type>
    <trkseg><trkpt lat="1" lon="2"><ele>10</ele><time>2026-01-01T00:00:00Z</time></trkpt><trkpt lat="1.5" lon="2.5"><ele>11</ele></trkpt></trkseg>
    <trkseg><trkpt lat="3" lon="4"/><trkpt lat="5" lon="6"/></trkseg>
    <trkseg><trkpt lat="7" lon="8"/></trkseg>
  </trk>
</gpx>`

test('readGpx reads waypoints, routes and multi-segment tracks exactly', () => {
  expect(readGpx(GPX)).toEqual({type: 'FeatureCollection', features: [
    {type: 'Feature', geometry: {type: 'Point', coordinates: [151.2153, -33.8568, 4.5]}, properties: {kind: 'waypoint' as const, name: 'Opera & House', sym: 'Flag'}},
    // Crossing the antimeridian: longitudes are kept as written.
    {type: 'Feature', geometry: {type: 'LineString', coordinates: [[179.5, 0], [-179.5, .5]]}, properties: {kind: 'route' as const, name: 'R'}},
    {type: 'Feature', geometry: {type: 'MultiLineString', coordinates: [[[2, 1, 10], [2.5, 1.5, 11]], [[4, 3], [6, 5]]]}, properties: {kind: 'track' as const, name: 'T', type: 'walk' as const, times: [['2026-01-01T00:00:00Z', null], [null, null]]}},
  ]})
  expect(readGpx('<gpx/>')).toEqual({type: 'FeatureCollection', features: []})
  expect(() => readGpx('<kml/>')).toThrow(/not <gpx>/)
  expect(() => readGpx('<gpx><wpt lat="91" lon="0"/></gpx>')).toThrow(/outside/)
  expect(() => readGpx('<gpx><wpt lat="1"/></gpx>')).toThrow(/wpt 1/)
  expect(() => readGpx('<gpx><wpt lat="1" lon="2"><ele>high</ele></wpt></gpx>')).toThrow(/ele/)
})

test('readGpx round-trips 200 random documents written by a GPX writer', () => {
  const rand = random(9), coordinate = () => [Math.round((rand() * 360 - 180) * 1e6) / 1e6, Math.round((rand() * 180 - 90) * 1e6) / 1e6]
  for (let t = 0; t < 200; t++) {
    const expected = [], parts = []
    for (let k = 0, n = Math.floor(rand() * 6); k < n; k++) {
      const name = `n<${k}>&"`
      if (rand() < .4) {
        const [lon, lat] = coordinate(), ele = Math.round(rand() * 9000)
        parts.push(`<wpt lat="${lat}" lon="${lon}"><ele>${ele}</ele><name>${escapeXml(name)}</name></wpt>`)
        expected.push({type: 'Feature' as const, geometry: {type: 'Point' as const, coordinates: [lon, lat, ele]}, properties: {kind: 'waypoint' as const, name}})
      } else {
        const segments = Array.from({length: 1 + Math.floor(rand() * 3)}, () => Array.from({length: 2 + Math.floor(rand() * 5)}, coordinate))
        const point = (tag: string, [lon, lat]: [number, number]) => `<${tag} lat="${lat}" lon="${lon}"/>`
        parts.push(`<trk><name>${escapeXml(name)}</name>${segments.map(s => `<trkseg>${s.map(p => point('trkpt', p as [number, number])).join('')}</trkseg>`).join('')}</trk>`)
        expected.push({type: 'Feature' as const, geometry: segments.length === 1 ? {type: 'LineString' as const, coordinates: segments[0]} : {type: 'MultiLineString' as const, coordinates: segments}, properties: {kind: 'track' as const, name}})
      }
    }
    expect(readGpx(`<gpx version="1.1">${parts.join('\n')}</gpx>`).features).toEqual(expected)
  }
})

const KML = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
<Document><name>Doc</name>
  <Placemark id="p1"><name>Pin</name><description><![CDATA[<b>bold</b>]]></description><styleUrl>#s</styleUrl>
    <ExtendedData><Data name="height"><value>12</value></Data><SchemaData schemaUrl="#x"><SimpleData name="kind">peak</SimpleData></SchemaData></ExtendedData>
    <Point><coordinates>8.5,47.25,410</coordinates></Point></Placemark>
  <Folder><name>Outer</name>
    <Folder><name>Inner</name>
      <Placemark><name>Lake</name><Polygon>
        <outerBoundaryIs><LinearRing><coordinates>0,0 4,0 4,4 0,4 0,0</coordinates></LinearRing></outerBoundaryIs>
        <innerBoundaryIs><LinearRing><coordinates>1,1 1,2 2,2 2,1 1,1</coordinates></LinearRing></innerBoundaryIs>
      </Polygon></Placemark>
    </Folder>
    <Placemark><name>Mixed</name><MultiGeometry>
      <Point><coordinates>179,0</coordinates></Point>
      <LineString><coordinates>
        179,0 -179,1
      </coordinates></LineString>
    </MultiGeometry></Placemark>
    <Placemark><name>No geometry</name></Placemark>
  </Folder>
</Document>
</kml>`

test('readKml reads placemarks, folders, ExtendedData, holes and MultiGeometry exactly', () => {
  expect(readKml(KML)).toEqual({type: 'FeatureCollection', features: [
    {type: 'Feature', id: 'p1', geometry: {type: 'Point', coordinates: [8.5, 47.25, 410]}, properties: {name: 'Pin', description: '<b>bold</b>', styleUrl: '#s', height: '12', kind: 'peak' as const}},
    {type: 'Feature', geometry: {type: 'Polygon', coordinates: [[[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]], [[1, 1], [1, 2], [2, 2], [2, 1], [1, 1]]]}, properties: {name: 'Lake', folders: ['Outer', 'Inner']}},
    {type: 'Feature', geometry: {type: 'GeometryCollection', geometries: [{type: 'Point', coordinates: [179, 0]}, {type: 'LineString', coordinates: [[179, 0], [-179, 1]]}]}, properties: {name: 'Mixed', folders: ['Outer']}},
    {type: 'Feature', geometry: null, properties: {name: 'No geometry', folders: ['Outer']}},
  ]})
})

test('readKml refuses what it does not support and broken geometry', () => {
  const wrap = (body: string) => `<kml><Document>${body}</Document></kml>`
  expect(() => readKml(wrap('<Placemark><gx:Track><when>x</when></gx:Track></Placemark>'))).toThrow(/gx:Track> is not supported/)
  expect(() => readKml(wrap('<NetworkLink><Link><href>x.kml</href></Link></NetworkLink>'))).toThrow(/NetworkLink> is not supported/)
  expect(() => readKml(wrap('<GroundOverlay/>'))).toThrow(/not supported/)
  expect(() => readKml(wrap('<Placemark><Point><coordinates>1,2</coordinates></Point><Point><coordinates>1,2</coordinates></Point></Placemark>'))).toThrow(/more than one/)
  expect(() => readKml(wrap('<Placemark><Polygon><outerBoundaryIs><LinearRing><coordinates>0,0 1,0 1,1 0,1</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>'))).toThrow(/not closed/)
  expect(() => readKml(wrap('<Placemark><Point><coordinates>1;2</coordinates></Point></Placemark>'))).toThrow(/lon,lat/)
  expect(() => readKml(wrap('<Placemark><Point><coordinates>181,2</coordinates></Point></Placemark>'))).toThrow(/outside/)
  expect(() => readKml(wrap('<Placemark><LineString><coordinates>1,2</coordinates></LineString></Placemark>'))).toThrow(/two coordinates/)
  expect(() => readKml('<gpx/>')).toThrow(/not <kml>/)
  expect(readKml('<kml/>')).toEqual({type: 'FeatureCollection', features: []})
})

test('readKml round-trips 200 random documents written by a KML writer', () => {
  const rand = random(13), coordinate = () => [Math.round((rand() * 360 - 180) * 1e5) / 1e5, Math.round((rand() * 180 - 90) * 1e5) / 1e5]
  const text = (list: number[][]) => list.map(p => p.join(',')).join(' ')
  for (let t = 0; t < 200; t++) {
    const expected = [], parts = []
    for (let k = 0, n = Math.floor(rand() * 6); k < n; k++) {
      const kind = Math.floor(rand() * 3), value = `v&${k}<`
      let geometry, xml
      if (kind === 0) {const p = coordinate(); geometry = {type: 'Point' as const, coordinates: p}; xml = `<Point><coordinates>${text([p])}</coordinates></Point>`}
      else if (kind === 1) {const l = Array.from({length: 2 + Math.floor(rand() * 4)}, coordinate); geometry = {type: 'LineString' as const, coordinates: l}; xml = `<LineString><coordinates>${text(l)}</coordinates></LineString>`}
      else {const r = Array.from({length: 3 + Math.floor(rand() * 3)}, coordinate); r.push(r[0]); geometry = {type: 'Polygon' as const, coordinates: [r]}; xml = `<Polygon><outerBoundaryIs><LinearRing><coordinates>${text(r)}</coordinates></LinearRing></outerBoundaryIs></Polygon>`}
      const folder = rand() < .5
      parts.push(`${folder ? '<Folder><name>F</name>' : ''}<Placemark><name>p${k}</name><ExtendedData><Data name="d"><value>${escapeXml(value)}</value></Data></ExtendedData>${xml}</Placemark>${folder ? '</Folder>' : ''}`)
      expected.push({type: 'Feature' as const, geometry, properties: {name: `p${k}`, ...(folder ? {folders: ['F']} : {}), d: value}})
    }
    expect(readKml(`<kml xmlns="http://www.opengis.net/kml/2.2"><Document>${parts.join('\n')}</Document></kml>`).features).toEqual(expected)
  }
})
