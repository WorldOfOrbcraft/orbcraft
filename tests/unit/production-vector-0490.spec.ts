import {expect, test} from 'bun:test'
import {deflateSync, inflateSync} from 'node:zlib'
import {prepare} from '../../src/production'
import {buildSfnt, mapDocument, parseFont, PathRecorder, subsetTrueType, svgPathData, vectorPdf, vectorSvg, type VectorDocument} from '../../src/production/print'
import {pngWithMetadata} from '../../src/production/pngStream'

const deflate = (b: Uint8Array) => deflateSync(b)
const encodePng = (im: {width: number; height: number; pixels: Uint8Array; channels: 3 | 4}) => pngWithMetadata(im.width, im.height, im.pixels, im.channels)

/** A tiny TrueType font: .notdef, 'A' (simple), '北' (composite of glyph 3), glyph 3 (simple), glyph 4 (unused). */
function testFont() {
  const u16 = (v: number) => [v >> 8 & 255, v & 255], i16 = (v: number) => u16(v & 0xffff), u32 = (v: number) => [...u16(v >>> 16), ...u16(v & 0xffff)]
  const simple = [...i16(1), ...i16(0), ...i16(0), ...i16(500), ...i16(700), ...u16(2), ...u16(0), 1, 1, 1, ...i16(0), ...i16(250), ...i16(250), ...i16(0), ...i16(700), ...i16(-700), 0]
  const composite = [...i16(-1), ...i16(0), ...i16(0), ...i16(500), ...i16(700), ...u16(3), ...u16(3), ...i16(0), ...i16(0)]
  const glyphs = [[], simple, composite, simple, simple]
  const glyf: number[] = [], loca: number[] = []
  for (const g of glyphs) { loca.push(...u16(glyf.length/2)); glyf.push(...g) }
  loca.push(...u16(glyf.length/2))
  const head = [...u32(0x10000), ...u32(0x10000), ...u32(0), ...u32(0x5f0f3cf5), ...u16(0), ...u16(1000), ...new Array(16).fill(0),
    ...i16(0), ...i16(-200), ...i16(800), ...i16(900), ...u16(0), ...u16(8), ...i16(2), ...i16(0), ...i16(0)]
  const hhea = [...u32(0x10000), ...i16(800), ...i16(-200), ...new Array(26).fill(0), ...u16(5)]
  const maxp = [...u32(0x10000), ...u16(5), ...new Array(26).fill(0)]
  const hmtx = [500, 600, 1000, 700, 800].flatMap(w => [...u16(w), ...i16(0)])
  const segs = [[65, 65, 1 - 65], [0x5317, 0x5317, 2 - 0x5317], [0xffff, 0xffff, 1]]
  const sub = [...u16(4), ...u16(16 + 8*segs.length), ...u16(0), ...u16(2*segs.length), ...u16(4), ...u16(1), ...u16(2),
    ...segs.flatMap(s => u16(s[1])), ...u16(0), ...segs.flatMap(s => u16(s[0])), ...segs.flatMap(s => i16(s[2])), ...segs.flatMap(() => u16(0))]
  const cmap = [...u16(0), ...u16(1), ...u16(3), ...u16(1), ...u32(12), ...sub]
  const label = 'TestSans', utf16 = [...label].flatMap(c => u16(c.charCodeAt(0)))
  const name = [...u16(0), ...u16(1), ...u16(18), ...u16(3), ...u16(1), ...u16(0x409), ...u16(6), ...u16(utf16.length), ...u16(0), ...utf16]
  const tables = new Map(Object.entries({head, hhea, maxp, hmtx, cmap, loca, glyf, name}).map(([k, v]) => [k, Uint8Array.from(v)]))
  return buildSfnt(0x10000, tables)
}

function pdfObjects(bytes: Uint8Array) {
  const text = Buffer.from(bytes).toString('latin1')
  const start = Number(/startxref\n(\d+)/.exec(text)![1])
  const xref = text.slice(start).split('\n')
  const count = Number(xref[1].split(' ')[1])
  const offsets = xref.slice(3, 2 + count).map(line => Number(line.slice(0, 10)))
  offsets.forEach((offset, i) => expect(text.startsWith(`${i + 1} 0 obj`, offset)).toBe(true))
  return {text, offsets}
}
function streams(text: string) {
  const out: string[] = []
  for (const m of text.matchAll(/<< ([^\n]*?)\/Length (\d+) >>\nstream\n/g)) {
    const at = m.index! + m[0].length, data = Buffer.from(text.slice(at, at + Number(m[2])), 'latin1')
    out.push(m[1].includes('/FlateDecode') ? inflateSync(data).toString('latin1') : data.toString('latin1'))
  }
  return out
}

test('the recorder turns d3 arcs into Béziers and paths into SVG data', () => {
  const r = new PathRecorder(10, 20, .5)
  r.moveTo(0, 0); r.lineTo(4, 0); r.closePath()
  expect(svgPathData(r.take())).toBe('M10 20L12 20Z')
  r.arc(0, 0, 2, 0, 2*Math.PI)
  const d = r.take()
  expect(d.filter((_, i) => i === 0 || d[i - 1] === undefined).length).toBeGreaterThan(0)
  expect(svgPathData(d).match(/C/g)!.length).toBe(4)
})

test('a map page keeps labels as text in SVG and PDF, and caches unchanged layers', () => {
  const scene = prepare({segments: 64, seed: 3})
  const cache = new Map()
  const options = {paper: 'a4' as const, reliefDpi: 60, meshKey: 'm', title: 'Atlas & Co',
    points: [{id: 'a', at: [20, 10] as [number, number], label: 'Port <Alder>'}, {id: 'b', at: [-60, -20] as [number, number], label: 'Nordhavn'}],
    lines: [{id: 'r', points: [[20, 10], [-60, -20]] as [number, number][]}]}
  const first = mapDocument(scene, options, cache)
  expect(first.layers.map(l => l.id)).toEqual(['sphere', 'relief', 'graticule', 'coastline', 'outline', 'routes', 'places', 'labels', 'title'])
  expect(first.layers.every(l => !l.cached)).toBe(true)
  expect(first.doc.width).toBeCloseTo(841.89, 1)
  const svg = vectorSvg(first.doc, encodePng)
  expect(svg).toContain('>Port &lt;Alder&gt;</text>')
  expect(svg).toContain('<g id="coastline"')
  expect(svg).toContain('data:image/png;base64,')
  // Moving one label rebuilds labels and places only.
  const moved = mapDocument(scene, {...options, points: [options.points[0], {...options.points[1], at: [-50, -25] as [number, number]}]}, cache)
  expect(moved.layers.filter(l => !l.cached).map(l => l.id)).toEqual(['places', 'labels'])
  const pdf = vectorPdf(first.doc, {deflate})
  const {text} = pdfObjects(pdf.bytes)
  expect(text.startsWith('%PDF-1.7')).toBe(true)
  expect(text).toContain('/BaseFont /Helvetica /Encoding /WinAnsiEncoding')
  expect(text).not.toContain('CreationDate')
  const content = streams(text).find(s => s.includes(' Tj'))!
  expect(content).toContain('(Port <Alder>) Tj')
  expect(content).toContain('/Artifact BMC')
  expect(pdf).toMatchObject({textRuns: 3, missingGlyphs: 0, font: 'Helvetica'})
  expect(Buffer.from(vectorPdf(first.doc, {deflate}).bytes).equals(Buffer.from(pdf.bytes))).toBe(true)
  const plain = vectorPdf(first.doc, {deflate, halos: false})
  expect(streams(Buffer.from(plain.bytes).toString('latin1')).join('')).not.toContain('/Artifact')
})

test('a small page projects through a scaled viewport instead of clamping the zoom', () => {
  const doc = mapDocument(undefined, {widthMm: 60, heightMm: 40, marginMm: 2, graticule: 30}).doc
  const sphere = doc.layers.find(l => l.id === 'sphere')!
  if (sphere.kind !== 'paths') throw Error('paths expected')
  const xs = sphere.items[0].d.filter((_, i, d) => i > 0 && d[i - 1] !== undefined && (i % 3) === 1)
  expect(Math.max(...xs)).toBeLessThanOrEqual(doc.width)
  expect(Math.min(...xs)).toBeGreaterThanOrEqual(0)
})

test('Helvetica reports code points outside WinAnsi; an embedded TrueType font writes them', () => {
  const doc: VectorDocument = {width: 200, height: 100, layers: [
    {kind: 'labels', id: 'l', style: {fontSize: 12, fill: '#000000'}, items: [{text: 'A北€', x: 10, y: 50}]}]}
  const latin = vectorPdf(doc, {deflate})
  expect(latin.missingGlyphs).toBe(1)
  expect(streams(Buffer.from(latin.bytes).toString('latin1')).join('')).toContain('(A?\\200) Tj')
  const font = parseFont(testFont())
  expect(font).toMatchObject({name: 'TestSans', unitsPerEm: 1000, outlines: 'truetype'})
  expect([font.glyphOf(65), font.glyphOf(0x5317), font.glyphOf(66)]).toEqual([1, 2, 0])
  const embedded = vectorPdf(doc, {deflate, font, colour: 'print-safe'})
  expect(embedded).toMatchObject({missingGlyphs: 1, font: 'TestSans'})
  const {text} = pdfObjects(embedded.bytes)
  expect(text).toContain('/Subtype /Type0 /BaseFont /TestSans /Encoding /Identity-H')
  expect(text).toContain('/CIDToGIDMap /Identity')
  expect(text).toContain('/W [1 [600] 2 [1000]]')
  expect(text).toContain('/OutputIntents')
  const decoded = streams(text)
  expect(decoded.join('')).toContain('<000100020000> Tj')
  expect(decoded.find(s => s.includes('beginbfchar'))).toContain('<0002> <5317>')
  // The subset keeps glyph ids and the composite's part, and empties the unused glyph.
  const subset = subsetTrueType(font, [1, 2])
  const view = new DataView(subset.buffer, subset.byteOffset, subset.byteLength)
  const tables = new Map<string, number>()
  for (let i = 0; i < view.getUint16(4); i++) tables.set(String.fromCharCode(...subset.subarray(12 + 16*i, 16 + 16*i)), view.getUint32(20 + 16*i))
  expect([...tables.keys()].sort()).toEqual(['glyf', 'head', 'hhea', 'hmtx', 'loca', 'maxp'].sort())
  const loca = tables.get('loca')!, at = (g: number) => view.getUint32(loca + 4*g)
  expect([1, 2, 3].map(g => at(g + 1) - at(g) > 0)).toEqual([true, true, true])
  expect(at(5) - at(4)).toBe(0)
  expect(() => vectorPdf(doc, {deflate, font: {...font, outlines: 'cff'}})).toThrow('TrueType')
})

test('documents are validated before writing', () => {
  expect(() => vectorSvg({width: 10, height: 10, layers: [{kind: 'paths', id: 'a', style: {fill: 'red'}, items: []}]}, encodePng)).toThrow('#rrggbb')
  expect(() => vectorSvg({width: 10, height: 10, layers: [{kind: 'paths', id: 'a', style: {}, items: [{d: [1, 2]}]}]}, encodePng)).toThrow('path data')
  expect(() => vectorPdf({width: 10, height: 10, layers: [{kind: 'paths', id: 'a', style: {}, items: []}, {kind: 'paths', id: 'a', style: {}, items: []}]}, {deflate})).toThrow('unique')
})
