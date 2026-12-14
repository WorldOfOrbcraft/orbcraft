import {coordinatesOf} from './geometry-fixture'
import {describe, expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {brotliCompressSync, gzipSync} from 'node:zlib'
import * as now from '../../dist/data-points.js'
import * as v0154 from './fixtures/pointWriters-0154.ts'

const {readGpx, readKml, readPointTable, writeDelimited, writeGpx, writeGpxWaypoints, writeKml, writeKmlPoints, writePointTable} = now

// Homo's exports (homo shared/placeFiles.ts as of its eleventh performance round), written with a given set of
// writers: a CSV through writeDelimited, KML placemarks and GPX waypoints of Point features.
const COLUMNS = ['id', 'name', 'kind', 'place', 'longitude', 'latitude', 'older_bp', 'younger_bp', 'dated', 'date_note', 'sources', 'source_urls', 'page']
const NOTICE = 'Homo 人类图谱导出：坐标为现代 WGS84（EPSG:4326）经纬度，不是古地理重建。'
type Row = ReturnType<typeof homoTables>[number]['rows'][number]
type Writers = Pick<typeof v0154, 'writeDelimited' | 'writeKml' | 'writeGpx'>
const age = (r: Row) => r.dated ? `${r.olderBP ?? '?'}–${r.youngerBP ?? '?'} BP` : '年代未定'
const describe_ = (r: Row) => [`${r.kind} · ${r.place}`, age(r), r.dateNote, ...r.sources.map(source => '来源：' + source), r.page].filter(Boolean).join('\n')
const point = (r: Row) => ({type: 'Point' as const, coordinates: [r.longitude, r.latitude]})
function homo(w: Writers, options = {}) {
  return {
    csv: (rows: Row[]) => w.writeDelimited([COLUMNS, ...rows.map(r => [r.id, r.name, r.kind, r.place, r.longitude, r.latitude, r.olderBP, r.youngerBP, r.dated, r.dateNote, r.sources.join(' | '), r.sourceUrls.join(' | '), r.page])], {bom: true}),
    kml: (rows: Row[], title: string) => w.writeKml(rows.map(r => ({type: 'Feature', geometry: point(r), properties: {name: r.name, description: describe_(r), id: r.id, kind: r.kind, place: r.place,
      older_bp: r.olderBP, younger_bp: r.youngerBP, dated: r.dated, date_note: r.dateNote, sources: r.sources.join(' | '), source_urls: r.sourceUrls.join(' | '), page: r.page}})), {name: title, description: NOTICE, ...options}),
    gpx: (rows: Row[], title: string) => w.writeGpx(rows.map(r => ({type: 'Feature', geometry: point(r), properties: {name: r.name, cmt: age(r), desc: describe_(r), src: r.sources.join(' | '), links: [r.page], type: r.kind}})),
      {creator: 'homo', metadata: {name: title, desc: NOTICE}, ...options}),
  }
}
// Homo's hand-written writers before it used the library's (homo d555f2d), which wrote &quot; and &apos;.
const handXml = (text: string) => text.replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;'})[c]!)
const hand = {
  kml(rows: Row[], title: string) {
    const data = (r: Row) => [['id', r.id], ['kind', r.kind], ['place', r.place], ['older_bp', r.olderBP], ['younger_bp', r.youngerBP], ['dated', r.dated], ['date_note', r.dateNote], ['sources', r.sources.join(' | ')], ['source_urls', r.sourceUrls.join(' | ')], ['page', r.page]]
      .map(([name, value]) => `<Data name="${name}"><value>${handXml(value === null ? '' : String(value))}</value></Data>`).join('')
    const marks = rows.map(r => `<Placemark><name>${handXml(r.name)}</name><description>${handXml(describe_(r))}</description><ExtendedData>${data(r)}</ExtendedData><Point><coordinates>${r.longitude},${r.latitude}</coordinates></Point></Placemark>`)
    return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${handXml(title)}</name><description>${handXml(NOTICE)}</description>\n${marks.join('\n')}\n</Document></kml>\n`
  },
  gpx(rows: Row[], title: string) {
    const points = rows.map(r => `<wpt lat="${r.latitude}" lon="${r.longitude}"><name>${handXml(r.name)}</name><cmt>${handXml(age(r))}</cmt><desc>${handXml(describe_(r))}</desc><src>${handXml(r.sources.join(' | '))}</src><link href="${handXml(r.page)}"/><type>${handXml(r.kind)}</type></wpt>`)
    return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="homo" xmlns="http://www.topografix.com/GPX/1/1"><metadata><name>${handXml(title)}</name><desc>${handXml(NOTICE)}</desc></metadata>\n${points.join('\n')}\n</gpx>\n`
  },
}

// Homo's 2,000 random tables (its .local/round11/exportcmp.mjs): 1-6 rows, text from CJK, letters, space, comma,
// quote, apostrophe, &, <, >, tab, LF, CR, |, en dash; every fourth table without quotes and CR, and so on.
function homoTables(count = 2000) {
  let seed = 11
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const alphabet = ['人', '类', '图', 'a', 'Z', ' ', ',', '"', "'", '&', '<', '>', '\t', '\n', '\r', '|', '–']
  const kinds = ['site', 'taxon', 'specimen', 'ancient-sample', 'culture', 'population', 'language', 'ethnicity', 'migration', 'other']
  let pool = alphabet
  const text = (n = 8) => Array.from({length: Math.floor(rnd() * n)}, () => pool[Math.floor(rnd() * pool.length)]).join('')
  const tables = []
  for (let k = 0; k < count; k++) {
    pool = [alphabet, alphabet.filter(c => !`"'\r`.includes(c)), alphabet.filter(c => c !== '\r'), alphabet.filter(c => !`"'`.includes(c))][k % 4]
    const rows = Array.from({length: 1 + Math.floor(rnd() * 6)}, () => {
      const older = rnd() < .2 ? null : Math.floor(rnd() * 3e6), younger = rnd() < .2 ? null : Math.floor(rnd() * 1e5)
      return {id: text(), name: text(), kind: kinds[Math.floor(rnd() * kinds.length)], place: text(), longitude: Math.round((rnd() * 360 - 180) * 1e6) / 1e6, latitude: Math.round((rnd() * 180 - 90) * 1e6) / 1e6,
        olderBP: older, youngerBP: younger, dated: rnd() < .8, dateNote: text(), sources: Array.from({length: Math.floor(rnd() * 3)}, () => text(12)),
        sourceUrls: Array.from({length: Math.floor(rnd() * 2)}, () => 'https://x.test/?a=1&b=' + text(3)), page: 'https://homo.example/?entity=' + encodeURIComponent(text())}
    })
    tables.push({rows, title: '标题' + text(4)})
  }
  return tables
}
const TABLES = homoTables()
// The cases of Homo's check-tools script: quotes, an apostrophe, markup, a carriage return, and a -0 coordinate.
const EDGE = [
  {rows: [{id: 'site-a', name: '洞穴 "A", 北部\n第二行 & <b>', kind: 'site' as const, place: '入口', longitude: 103.4, latitude: 20.2, olderBP: 164000, youngerBP: 131000, dated: true, dateNote: "it's", sources: ['A. (2020). "Q", c.'], sourceUrls: ['https://example.org/a?x=1&y=2'], page: 'https://homo.example/?entity=site-a'}], title: '标题 & <"测试">'},
  {rows: [{id: 'cr', name: '行一\r\n行二', kind: 'site' as const, place: "O'Neil", longitude: -0, latitude: 0, olderBP: 10, youngerBP: 0, dated: true, dateNote: '', sources: [], sourceUrls: [], page: 'https://homo.example/?entity=cr'}], title: '标题 & <"测试">'},
]

describe('Homo-style exports, 2,000 random tables and the edge cases', () => {
  const was = homo(v0154), is = homo(now), lite = homo({writeDelimited, writeKml: writeKmlPoints, writeGpx: writeGpxWaypoints})
  const quoted = homo(now, {quoteEntities: true}), quotedLite = homo({writeDelimited, writeKml: writeKmlPoints, writeGpx: writeGpxWaypoints}, {quoteEntities: true})
  // writeDelimited writes values, not coordinates: a -0 there is written as -0, as in 0.15.4.
  test('are the bytes of 0.15.4, but for a KML or GPX coordinate of -0 written as 0', () => {
    let tables = 0, withMinusZero = 0
    for (const {rows, title} of TABLES) {
      const zeroed = rows.map(r => ({...r, longitude: r.longitude || 0, latitude: r.latitude || 0}))
      if (rows.some((r, k) => !Object.is(r.longitude, zeroed[k].longitude) || !Object.is(r.latitude, zeroed[k].latitude))) withMinusZero++
      else {
        expect(is.kml(rows, title)).toBe(was.kml(rows, title))
        expect(is.gpx(rows, title)).toBe(was.gpx(rows, title))
      }
      expect(is.csv(rows)).toBe(was.csv(rows))
      expect(is.kml(rows, title)).toBe(was.kml(zeroed, title))
      expect(is.gpx(rows, title)).toBe(was.gpx(zeroed, title))
      tables++
    }
    expect(tables).toBe(2000)
    console.log(`Homo-style tables: ${tables}, of which ${withMinusZero} have a coordinate of -0`)
    expect(is.csv(EDGE[0].rows)).toBe(was.csv(EDGE[0].rows))
    expect(is.kml(EDGE[0].rows, EDGE[0].title)).toBe(was.kml(EDGE[0].rows, EDGE[0].title))
    expect(is.gpx(EDGE[0].rows, EDGE[0].title)).toBe(was.gpx(EDGE[0].rows, EDGE[0].title))
    const [r] = EDGE[1].rows, t = EDGE[1].title
    expect(was.csv([r])).toContain(',-0,0,')
    expect(is.csv([r])).toBe(was.csv([r]))
    expect(is.kml([r], t)).toBe(was.kml([r], t).replace('<coordinates>-0,0</coordinates>', '<coordinates>0,0</coordinates>'))
    expect(is.gpx([r], t)).toBe(was.gpx([r], t).replace('lat="0" lon="-0"', 'lat="0" lon="0"'))
  })
  test('writeKmlPoints and writeGpxWaypoints write the bytes of writeKml and writeGpx, with and without quote entities', () => {
    for (const {rows, title} of [...TABLES, ...EDGE]) {
      expect(lite.kml(rows, title)).toBe(is.kml(rows, title))
      expect(lite.gpx(rows, title)).toBe(is.gpx(rows, title))
      expect(quotedLite.kml(rows, title)).toBe(quoted.kml(rows, title))
      expect(quotedLite.gpx(rows, title)).toBe(quoted.gpx(rows, title))
    }
  })
  test('quoteEntities writes the bytes of Homo\'s hand-written writers, but for the references to CR, tab and LF the library has always written', () => {
    // The hand-written writers wrote a CR in text, and a tab, LF or CR in an attribute, as it is; the writers write a
    // reference that a parser does not normalise away. Nothing else differs.
    const raw = (text: string) => text.replaceAll('&#13;', '\r').replaceAll('&#9;', '\t').replaceAll('&#10;', '\n')
    let identical = 0
    for (const {rows, title} of [...TABLES, EDGE[0]]) {
      const kml = quoted.kml(rows, title), gpx = quoted.gpx(rows, title)
      expect(raw(kml)).toBe(hand.kml(rows, title))
      expect(raw(gpx)).toBe(hand.gpx(rows, title))
      if (kml === hand.kml(rows, title) && gpx === hand.gpx(rows, title)) identical++
    }
    // Tables without CR (and, for the GPX links, without tab and LF) are identical byte for byte.
    expect(identical).toBeGreaterThan(400)
  })
  test('quote entities change the bytes, not what the readers give back', () => {
    for (const {rows, title} of [...TABLES.slice(0, 500), ...EDGE]) {
      const kml = quoted.kml(rows, title), gpx = quoted.gpx(rows, title)
      if (/["']/.test(rows.flatMap(r => [r.id, r.name, r.place, r.dateNote, ...r.sources, ...r.sourceUrls, r.page]).join('') + title)) expect(kml).not.toBe(is.kml(rows, title))
      expect(kml).not.toMatch(/<[^>]*>[^<]*["']/)
      expect(readKml(kml)).toEqual(readKml(is.kml(rows, title)))
      expect(readGpx(gpx)).toEqual(readGpx(is.gpx(rows, title)))
    }
  })
})

describe('-0 and the point-only writers', () => {
  const at = (coordinates: number[], properties = {}) => ({type: 'Feature' as const, geometry: {type: 'Point' as const, coordinates}, properties})
  test('a coordinate or height of -0 is written as 0 and read back as 0; a property of -0 keeps its sign', () => {
    const kml = writeKml([at([-0, -0, -0], {v: -0})])
    expect(kml).toContain('<coordinates>0,0,0</coordinates>')
    expect(kml).toContain('<value>-0</value>')
    expect(Object.is(coordinatesOf(readKml(kml).features[0].geometry!, 'Point')[0], 0)).toBe(true)
    const gpx = writeGpx([at([-0, -0, -0])], {creator: 't'})
    expect(gpx).toContain('<wpt lat="0" lon="0"><ele>0</ele></wpt>')
    expect(writeGpx([{type: 'Feature', geometry: {type: 'LineString', coordinates: [[-0, 1], [2, -0]]}, properties: {}}], {creator: 't'})).toContain('<trkpt lat="1" lon="0"></trkpt><trkpt lat="0" lon="2"></trkpt>')
    const table = writePointTable([at([-0, -0], {v: -0})], {newline: '\n'})
    expect(table).toBe('longitude,latitude,v\n0,0,-0\n')
    expect(Object.is(readPointTable(table, {numeric: ['v']}).features[0].properties!.v, -0)).toBe(true)
    expect(writeDelimited([[-0]], {newline: '\n'})).toBe('-0\n')
  })
  test('writeKmlPoints and writeGpxWaypoints refuse other geometries and name the writer that takes them', () => {
    const line = {type: 'Feature' as const, geometry: {type: 'LineString' as const, coordinates: [[0, 0], [1, 1]]}, properties: {}}
    expect(() => writeKmlPoints([line])).toThrow(/writeKml writes a LineString/)
    expect(() => writeKmlPoints([{...line, geometry: {type: 'MultiPoint', coordinates: [[0, 0]]}}])).toThrow(TypeError)
    expect(() => writeGpxWaypoints([line], {creator: 'x'})).toThrow(/writeGpx/)
    expect(() => writeGpxWaypoints([{...line, geometry: null}], {creator: 'x'})).toThrow(TypeError)
    expect(() => Reflect.apply(writeGpxWaypoints, undefined, [[], {}])).toThrow(/creator/)
    // A Placemark without a geometry is written by both KML writers.
    expect(writeKmlPoints([{type: 'Feature', geometry: null, properties: {name: 'n'}}])).toBe(writeKml([{type: 'Feature', geometry: null, properties: {name: 'n'}}]))
    // The checks of writeGpx hold for waypoints: kinds, unknown properties, ids.
    expect(() => writeGpxWaypoints([at([0, 0], {kind: 'track' as const})], {creator: 'x'})).toThrow(/kind/)
    expect(() => writeGpxWaypoints([at([0, 0], {population: 3})], {creator: 'x'})).toThrow(/population/)
    expect(writeGpxWaypoints([at([0, 0], {population: 3, name: 'p'})], {creator: 'x', unwritable: 'skip'})).toBe(writeGpx([at([0, 0], {population: 3, name: 'p'})], {creator: 'x', unwritable: 'skip'}))
  })
  test('quoteEntities in attributes: ids, Data names, hrefs and the creator', () => {
    const kml = writeKml([{type: 'Feature', id: `a"b'c`, geometry: null, properties: {[`k'"`]: `v'"`}}], {quoteEntities: true})
    expect(kml).toContain(`<Placemark id="a&quot;b&apos;c"><ExtendedData><Data name="k&apos;&quot;"><value>v&apos;&quot;</value></Data></ExtendedData></Placemark>`)
    expect(readKml(kml).features[0]).toEqual(readKml(writeKml([{type: 'Feature', id: `a"b'c`, geometry: null, properties: {[`k'"`]: `v'"`}}])).features[0])
    expect(writeGpx([], {creator: `it's "x"`, quoteEntities: true})).toContain(`creator="it&apos;s &quot;x&quot;"`)
    expect(writeGpx([], {creator: `it's "x"`})).toContain(`creator="it's &quot;x&quot;"`)
  })
})

// A page that writes points only, as Homo does, bundled from dist as its bundler meets the package.
const root = fileURLToPath(new URL('../../', import.meta.url))
async function bundle(symbols: string[]) {
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-writers-')), file = join(work, 'probe.mjs')
  try {
    writeFileSync(file, `export {${symbols.join(', ')}} from ${JSON.stringify(join(root, 'dist/data-points.js'))}\n`)
    const result = await Bun.build({entrypoints: [file], minify: true, target: 'browser', format: 'esm'})
    return (await Promise.all(result.outputs.map(output => output.text()))).join('')
  } finally {rmSync(work, {recursive: true, force: true})}
}
const sizes = (code: string) => ({gzip: gzipSync(code, {level: 9}).length, brotli: brotliCompressSync(code).length})
describe('a page that writes points only bundles less', () => {
  test('writeKmlPoints and writeGpxWaypoints leave the line and polygon code out', async () => {
    const readers = ['readGpx', 'readKml', 'readPointTable']
    const full = await bundle([...readers, 'writeDelimited', 'writeKml', 'writeGpx'])
    const lite = await bundle([...readers, 'writeDelimited', 'writeKmlPoints', 'writeGpxWaypoints'])
    for (const word of ['<outerBoundaryIs>', '<MultiGeometry>', '<trkseg>', '<rte>', '<LinearRing>']) {
      expect(full).toContain(word)
      expect(lite).not.toContain(word)
    }
    const f = sizes(full), l = sizes(lite)
    console.log(`Homo's import, minified / gzip / brotli: writeKml + writeGpx ${full.length} / ${f.gzip} / ${f.brotli} B, the point writers ${lite.length} / ${l.gzip} / ${l.brotli} B`)
    expect(l.gzip).toBeLessThan(f.gzip - 400)
    expect(l.brotli).toBeLessThan(f.brotli - 400)
  })
  test('a page that imports only the readers carries no writer', async () => {
    const code = await bundle(['readGpx', 'readKml', 'readPointTable'])
    expect(code).not.toContain('quoteEntities')
    expect(code).not.toContain('requires a creator')
  })
})
