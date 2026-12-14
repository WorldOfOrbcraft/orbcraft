import {expect, test} from 'bun:test'
import {parseDelimited, readPointTable, readGpx, readKml, writeDelimited, writePointTable, writeKml, writeGpx, writeGeoJSON} from '../../dist/data-points.js'

function random(seed: number) {
  return () => {seed = seed * 1664525 + 1013904223 >>> 0; return seed / 2 ** 32}
}
// Text with everything the formats must escape or quote: delimiters, quotes, line breaks, markup, references, a BOM, non-ASCII.
const ALPHABET = ['a', 'Z', '7', ' ', ',', ';', '"', "'", '\n', '\r\n', '\r', '\t', '<', '>', '&', '&amp;', ']]>', '地', 'é', '😀', '﻿', '=', '-', '']
function text(rand: () => number, max = 8) {
  return Array.from({length: Math.floor(rand() * max)}, () => ALPHABET[Math.floor(rand() * ALPHABET.length)]).join('')
}
// Doubles of every kind the readers must give back exactly: integers, tiny and huge exponents, -0, many digits.
function number(rand: () => number) {
  const kinds = [() => Math.floor(rand() * 2000) - 1000, () => (rand() - .5) * 1e-300, () => (rand() - .5) * 1e300, () => -0, () => rand() * 360 - 180, () => 0.1 + 0.2]
  return kinds[Math.floor(rand() * kinds.length)]()
}
const lonLat = (rand: () => number) => [rand() < .05 ? 180 : rand() < .05 ? -180 : rand() * 360 - 180, rand() < .05 ? 90 : rand() < .05 ? -0 : rand() * 180 - 90]
const trimmed = (value: string) => value.trim()
// Since 0.15.5 a coordinate of -0 is written as 0, and reads back as 0.
const asWritten = (geometry: GeoJSON.Geometry | null) => geometry && JSON.parse(JSON.stringify(geometry))

test('writeDelimited is read back by parseDelimited as the same strings: 500 random tables, both delimiters, both line ends, with a BOM', () => {
  const rand = random(11)
  for (let t = 0; t < 500; t++) {
    const columns = 1 + Math.floor(rand() * 5)
    const rows = Array.from({length: 1 + Math.floor(rand() * 6)}, () => Array.from({length: columns}, () => text(rand)))
    const delimiter = t % 3 === 0 ? '\t' : t % 3 === 1 ? ',' : ';'
    const written = writeDelimited(rows, {delimiter, newline: t % 2 ? '\n' : '\r\n', bom: t % 5 === 0})
    expect(parseDelimited(written, delimiter)).toEqual(rows)
  }
})

test('writeDelimited quotes only what needs it, writes numbers exactly and guards formulas when asked', () => {
  expect(writeDelimited([['a', 'b c', 'd,e', 'say "hi"', 'two\nlines'], [1, -0, 1e21, null, true]])).toBe('a,b c,"d,e","say ""hi""","two\nlines"\r\n1,-0,1e+21,,true\r\n')
  expect(writeDelimited([['']], {newline: '\n'})).toBe('""\n')
  expect(writeDelimited([['=SUM(A1)', '+1', '-x', '@a', 'b'], [-1]], {formulaGuard: true, newline: '\n'})).toBe("'=SUM(A1),'+1,'-x,'@a,b\n-1\n")
  expect(() => writeDelimited([[NaN]])).toThrow(RangeError)
  expect(() => Reflect.apply(writeDelimited, undefined, [[[{}]]])).toThrow(TypeError)
  expect(() => writeDelimited([['a']], {delimiter: '"'})).toThrow(RangeError)
})

test('writePointTable is read back by readPointTable field for field: 300 random tables of points', () => {
  const rand = random(3)
  for (let t = 0; t < 300; t++) {
    const tsv = t % 2 === 1
    const features = Array.from({length: Math.floor(rand() * 8)}, (_, k) => ({
      type: 'Feature' as const, id: `f${k}${text(rand, 3)}`,
      geometry: {type: 'Point' as const, coordinates: lonLat(rand)},
      properties: {name: text(rand), note: text(rand), count: rand() < .2 ? null : number(rand)},
    }))
    const written = writePointTable({type: 'FeatureCollection' as const, features}, {id: 'id', delimiter: tsv ? '\t' : ',', bom: t % 7 === 0, columns: ['name', 'note', 'count']})
    const read = readPointTable(written, {id: 'id', numeric: ['count'], delimiter: tsv ? '\t' : ','})
    expect(read.rejected).toEqual([])
    expect(read.features.length).toBe(features.length)
    read.features.forEach((feature, k) => {
      const given = features[k]
      expect(feature.id).toBe(given.id)
      expect(Object.is(feature.geometry.coordinates[0], given.geometry.coordinates[0] || 0) && Object.is(feature.geometry.coordinates[1], given.geometry.coordinates[1] || 0)).toBe(true)
      expect(feature.properties!.name).toBe(given.properties.name)
      expect(feature.properties!.note).toBe(given.properties.note)
      expect(Object.is(feature.properties!.count, given.properties.count)).toBe(true)
    })
  }
})

test('writePointTable writes only what it is given and refuses what its reader could not give back', () => {
  const point = (coordinates: number[], properties = {}) => ({type: 'Feature' as const, geometry: {type: 'Point' as const, coordinates}, properties})
  expect(writePointTable([point([10, 20], {b: 'x', a: 1}), point([-0.5, 1e-7], {c: true})], {newline: '\n'})).toBe('longitude,latitude,b,a,c\n10,20,x,1,\n-0.5,1e-7,,,true\n')
  expect(writePointTable([], {newline: '\n'})).toBe('longitude,latitude\n')
  expect(writePointTable([point([1, 2], {x: 'y'})], {longitude: 'lon', latitude: 'lat', columns: [], newline: '\n'})).toBe('lon,lat\n1,2\n')
  expect(() => writePointTable([point([1, 2, 3])])).toThrow(/height/)
  expect(() => writePointTable([point([181, 2])])).toThrow(/outside/)
  expect(() => writePointTable([point([NaN, 2])])).toThrow(RangeError)
  expect(() => writePointTable([{type: 'Feature' as const, geometry: {type: 'LineString' as const, coordinates: [[0, 0], [1, 1]]}, properties: {}}])).toThrow(TypeError)
  expect(() => writePointTable([point([1, 2], {o: {a: 1}})])).toThrow(/object/)
  expect(() => writePointTable([point([1, 2], {longitude: 'x'})])).toThrow(/Repeated/)
  expect(() => writePointTable([point([1, 2], {' padded': 'x'})])).toThrow(/space/)
})

/** A random geometry of every type KML holds, with heights on some positions. */
function geometry(rand: () => number, depth = 0): GeoJSON.Geometry | null {
  const position = () => {const p = lonLat(rand); if (rand() < .3) p.push(number(rand)); return p}
  const line = () => Array.from({length: 2 + Math.floor(rand() * 4)}, position)
  const ring = () => {const r = Array.from({length: 3 + Math.floor(rand() * 4)}, position); r.push(r[0].slice()); return r}
  const polygon = () => [ring(), ...Array.from({length: Math.floor(rand() * 3)}, ring)]
  const types = ['Point', 'LineString', 'Polygon', 'MultiPoint', 'MultiLineString', 'MultiPolygon', ...(depth < 2 ? ['GeometryCollection'] : []), 'null']
  switch (types[Math.floor(rand() * types.length)]) {
    case 'Point': return {type: 'Point' as const, coordinates: position()}
    case 'LineString': return {type: 'LineString' as const, coordinates: line()}
    case 'Polygon': return {type: 'Polygon' as const, coordinates: polygon()}
    case 'MultiPoint': return {type: 'MultiPoint' as const, coordinates: Array.from({length: 1 + Math.floor(rand() * 3)}, position)}
    case 'MultiLineString': return {type: 'MultiLineString' as const, coordinates: Array.from({length: 1 + Math.floor(rand() * 3)}, line)}
    case 'MultiPolygon': return {type: 'MultiPolygon' as const, coordinates: Array.from({length: 1 + Math.floor(rand() * 3)}, polygon)}
    case 'GeometryCollection': return {type: 'GeometryCollection' as const, geometries: Array.from({length: 1 + Math.floor(rand() * 3)}, () => geometry(rand, depth + 1) ?? {type: 'Point' as const, coordinates: [0, 0]})}
    default: return null
  }
}
/** What KML makes of a geometry: a Multi type is a MultiGeometry, read back as a GeometryCollection of its parts. */
function asKml(g: GeoJSON.Geometry | null): GeoJSON.Geometry | null {
  if (!g) return null
  switch (g.type) {
    case 'MultiPoint': return {type: 'GeometryCollection' as const, geometries: g.coordinates.map(coordinates => ({type: 'Point' as const, coordinates}))}
    case 'MultiLineString': return {type: 'GeometryCollection' as const, geometries: g.coordinates.map(coordinates => ({type: 'LineString' as const, coordinates}))}
    case 'MultiPolygon': return {type: 'GeometryCollection' as const, geometries: g.coordinates.map(coordinates => ({type: 'Polygon' as const, coordinates}))}
    case 'GeometryCollection': return {type: 'GeometryCollection' as const, geometries: g.geometries.map(part => asKml(part)!)}
    default: return g
  }
}
// toEqual tells -0 from 0 (Object.is), so the coordinates below are compared exactly (with -0 as written: 0).

test('writeKml is read back by readKml: 300 random documents with every geometry, folders, ids and ExtendedData', () => {
  const rand = random(17)
  const folderNames = ['A', 'B & C', '地图', '']
  for (let t = 0; t < 300; t++) {
    const features = Array.from({length: Math.floor(rand() * 6)}, (_, k) => {
      const properties: Record<string, unknown> = {}
      if (rand() < .7) properties.name = trimmed(text(rand))
      if (rand() < .5) properties.description = trimmed(text(rand))
      if (rand() < .2) properties.styleUrl = '#s' + k
      const depth = Math.floor(rand() * 3)
      if (depth) properties.folders = Array.from({length: depth}, () => folderNames[Math.floor(rand() * folderNames.length)])
      for (let d = 0; d < Math.floor(rand() * 3); d++) properties[`field ${d} <"&'>`] = trimmed(text(rand))
      const feature: GeoJSON.Feature<GeoJSON.Geometry | null> = {type: 'Feature' as const, geometry: geometry(rand), properties}
      if (rand() < .5) feature.id = `p${k}-${t}`
      return feature
    })
    const read = readKml(writeKml({type: 'FeatureCollection' as const, features}, {name: text(rand), description: text(rand)}))
    expect(read.features).toEqual(features.map(f => ({...f, geometry: asKml(asWritten(f.geometry))})))
  }
})

test('writeKml writes the given text and nothing else, and refuses what KML cannot hold', () => {
  const kml = writeKml([{type: 'Feature' as const, id: 'x1', geometry: {type: 'Point' as const, coordinates: [116.4, 39.9, -0]}, properties: {name: 'Zhoukoudian 周口店', older_bp: 780000, dated: true, empty: null}}], {name: 'Homo export', description: 'WGS84 lon/lat.'})
  expect(kml).toBe('<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Homo export</name><description>WGS84 lon/lat.</description>\n'
    + '<Placemark id="x1"><name>Zhoukoudian 周口店</name><ExtendedData><Data name="older_bp"><value>780000</value></Data><Data name="dated"><value>true</value></Data><Data name="empty"><value></value></Data></ExtendedData><Point><coordinates>116.4,39.9,0</coordinates></Point></Placemark>\n</Document></kml>\n')
  // KML text is text: numbers and booleans come back as their text, null as an empty string.
  expect(readKml(kml).features[0].properties).toEqual({name: 'Zhoukoudian 周口店', older_bp: '780000', dated: 'true', empty: ''})
  expect(writeKml([])).toBe('<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document>\n</Document></kml>\n')
  // A line break in text survives a parser that normalises line ends: \r is written as a reference.
  expect(writeKml([{type: 'Feature' as const, geometry: null, properties: {name: 'a\r\nb'}}])).toContain('<name>a&#13;\nb</name>')
  expect(() => writeKml([{type: 'Feature' as const, geometry: {type: 'Polygon' as const, coordinates: [[[0, 0], [1, 0], [0, 1]]]}, properties: {}}])).toThrow(/ring/)
  expect(() => writeKml([{type: 'Feature' as const, geometry: {type: 'LineString' as const, coordinates: [[0, 0]]}, properties: {}}])).toThrow(/two/)
  expect(() => writeKml([{type: 'Feature' as const, geometry: null, properties: {name: 'bell\u0007'}}])).toThrow(/XML 1.0/)
  expect(() => writeKml([{type: 'Feature' as const, geometry: null, properties: {list: [1]}}])).toThrow(TypeError)
  expect(() => writeKml([{type: 'Feature' as const, geometry: null, properties: {folders: 'A'}}])).toThrow(/folders/)
})

test('writeGpx is read back by readGpx: 300 random files of waypoints, routes and tracks with heights, times and links', () => {
  const rand = random(23)
  const time = () => rand() < .3 ? null : new Date(Date.UTC(2000, 0, 1) + Math.floor(rand() * 1e12)).toISOString()
  for (let t = 0; t < 300; t++) {
    const features = Array.from({length: Math.floor(rand() * 6)}, () => {
      const position = () => {const p = lonLat(rand); if (rand() < .5) p.push(number(rand)); return p}
      const line = () => Array.from({length: 2 + Math.floor(rand() * 4)}, position)
      const kind = ['waypoint', 'route', 'track', 'track'][Math.floor(rand() * 4)]
      const properties: Record<string, unknown> = {kind}
      for (const name of ['name', 'cmt', 'desc', 'src', 'type']) if (rand() < .4) properties[name as keyof typeof properties] = trimmed(text(rand))
      if (rand() < .3) properties.links = ['https://example.org/a?b=1&c=2', 'x"y'].slice(0, 1 + Math.floor(rand() * 2))
      if (kind === 'waypoint') {
        if (rand() < .4) properties.sym = 'Flag'
        const at = time()
        if (at) properties.time = at
        return {type: 'Feature' as const, geometry: {type: 'Point' as const, coordinates: position()}, properties}
      }
      const lines = kind === 'route' || rand() < .5 ? [line()] : Array.from({length: 2 + Math.floor(rand() * 2)}, line)
      if (rand() < .5) {
        const times = lines.map(l => l.map(time))
        if (times.some(list => list.some(Boolean))) properties.times = times
      }
      return {type: 'Feature' as const, geometry: lines.length === 1 ? {type: 'LineString' as const, coordinates: lines[0]} : {type: 'MultiLineString' as const, coordinates: lines}, properties}
    })
    const written = writeGpx(features, {creator: 'test', metadata: {name: text(rand), desc: text(rand)}})
    // The reader gives a feature's properties in its own order; compare them as sets of fields.
    const read = readGpx(written).features
    expect(read.length).toBe(features.length)
    read.forEach((feature, k) => {
      expect(feature.geometry).toEqual(asWritten(features[k].geometry))
      expect(feature.properties).toEqual(features[k].properties)
    })
  }
})

test('writeGpx follows the GPX 1.1 element order, needs a creator and refuses what GPX has no element for', () => {
  const gpx = writeGpx([
    {type: 'Feature' as const, geometry: {type: 'Point' as const, coordinates: [-0.1, 51.5, 11]}, properties: {name: 'A', cmt: 'c', desc: 'd', src: 's', links: ['https://x.org/?a=1&b=2'], sym: 'Pin', type: 'site' as const, time: '2020-01-01T00:00:00Z'}},
    {type: 'Feature' as const, geometry: {type: 'LineString' as const, coordinates: [[0, 0], [1, 1]]}, properties: {kind: 'route' as const, name: 'R'}},
  ], {creator: 'homo', metadata: {name: 'Export', desc: 'Notice given by the site.'}})
  expect(gpx).toBe('<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="homo" xmlns="http://www.topografix.com/GPX/1/1"><metadata><name>Export</name><desc>Notice given by the site.</desc></metadata>\n'
    + '<wpt lat="51.5" lon="-0.1"><ele>11</ele><time>2020-01-01T00:00:00Z</time><name>A</name><cmt>c</cmt><desc>d</desc><src>s</src><link href="https://x.org/?a=1&amp;b=2"/><sym>Pin</sym><type>site</type></wpt>\n'
    + '<rte><name>R</name><rtept lat="0" lon="0"></rtept><rtept lat="1" lon="1"></rtept></rte>\n</gpx>\n')
  expect(() => Reflect.apply(writeGpx, undefined, [[]])).toThrow(/creator/)
  const extra = [{type: 'Feature' as const, id: 7, geometry: {type: 'Point' as const, coordinates: [0, 0]}, properties: {name: 'n', population: 3}}]
  expect(() => writeGpx(extra, {creator: 'x'})).toThrow(/population/)
  expect(readGpx(writeGpx(extra, {creator: 'x', unwritable: 'skip'})).features[0].properties).toEqual({kind: 'waypoint' as const, name: 'n'})
  expect(() => writeGpx([{type: 'Feature' as const, geometry: {type: 'Polygon' as const, coordinates: []}, properties: {}}], {creator: 'x'})).toThrow(/points and lines/)
  expect(() => writeGpx([{type: 'Feature' as const, geometry: {type: 'Point' as const, coordinates: [0, 0]}, properties: {kind: 'track' as const}}], {creator: 'x'})).toThrow(/kind/)
  expect(() => writeGpx([{type: 'Feature' as const, geometry: {type: 'LineString' as const, coordinates: [[0, 0], [1, 1]]}, properties: {sym: 'x'}}], {creator: 'x'})).toThrow(/sym/)
  expect(() => writeGpx([{type: 'Feature' as const, geometry: {type: 'LineString' as const, coordinates: [[0, 0], [1, 1]]}, properties: {times: [[null]]}}], {creator: 'x'})).toThrow(/times/)
})

test('writeGeoJSON writes the features as given and refuses numbers JSON cannot hold', () => {
  const features = [{type: 'Feature' as const, id: 1, geometry: {type: 'Point' as const, coordinates: [1.5, -2]}, properties: {a: 'b'}}]
  expect(writeGeoJSON(features)).toBe('{"type":"FeatureCollection","features":[{"type":"Feature","id":1,"geometry":{"type":"Point","coordinates":[1.5,-2]},"properties":{"a":"b"}}]}')
  expect(JSON.parse(writeGeoJSON({type: 'FeatureCollection' as const, features}, {space: 2}))).toEqual({type: 'FeatureCollection' as const, features})
  expect(() => writeGeoJSON([{type: 'Feature' as const, geometry: {type: 'Point' as const, coordinates: [Infinity, 0]}, properties: {}}])).toThrow(RangeError)
})
