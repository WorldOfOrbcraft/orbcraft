import {applyPrintSafe, parseHex, srgbIcc, type ColourMode, type PrintSafeOptions} from './color'
import {subsetTrueType, type SfntFont} from './fonts'
import {eachCommand, formatNumber as n, validateDocument, type LabelItem, type RasterImage, type VectorDocument, type VectorStyle} from './vector'

/**
 * One-page PDF 1.7 from a vector document. Paths become PDF path operators, rasters become Flate images with PNG
 * predictors (alpha as a soft mask), and labels become text objects: Helvetica (a standard font, WinAnsi) by default,
 * or a host font embedded as a Type 0 / Identity-H font with a ToUnicode map, so every label stays selectable and
 * searchable. The file carries no dates or random IDs, so equal input gives equal bytes. Reference: ISO 32000-1:2008.
 */
export interface PdfOptions {
  /** zlib (RFC 1950) compressor for FlateDecode streams, e.g. node:zlib deflateSync. */
  deflate: (data: Uint8Array) => Uint8Array
  /** Embedded label font from `parseFont`, TrueType outlines only; subset to the glyphs used. */
  font?: SfntFont
  /** `print-safe` maps colours (`applyPrintSafe`), tags images ICCBased sRGB and adds an sRGB output intent. */
  colour?: ColourMode
  printSafe?: PrintSafeOptions
  /**
   * Draw label halos (a stroked copy under each label). The copy is marked as an artifact, which tagged-PDF readers skip
   * when extracting text; other extractors (MuPDF) return each label twice. Default true.
   */
  halos?: boolean
}
export interface PdfResult {
  bytes: Uint8Array
  /** Labels written as text, and code points the font could not show (written as '?' or glyph 0). */
  textRuns: number
  missingGlyphs: number
  font: string
}

// Adobe Helvetica AFM advance widths, code points 32 to 126.
const helvetica = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556,
  556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722,
  667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556,
  556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584]
// WinAnsiEncoding's 0x80–0x9F code points (PDF 32000-1 Annex D).
const winAnsiHigh: Record<number, number> = {0x20ac: 0x80, 0x201a: 0x82, 0x192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87,
  0x2c6: 0x88, 0x2030: 0x89, 0x160: 0x8a, 0x2039: 0x8b, 0x152: 0x8c, 0x17d: 0x8e, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94,
  0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x2dc: 0x98, 0x2122: 0x99, 0x161: 0x9a, 0x203a: 0x9b, 0x153: 0x9c, 0x17e: 0x9e, 0x178: 0x9f}

const latin1 = (s: string) => Uint8Array.from(s, c => c.charCodeAt(0))
const rgb = (hex: string) => parseHex(hex).map(v => n(v/255)).join(' ')

interface Encoded {code: string; width: number; missing: number}

export function vectorPdf(doc: VectorDocument, options: PdfOptions): PdfResult {
  validateDocument(doc)
  const {deflate, font} = options
  if (font && font.outlines !== 'truetype') throw Error('Embed a TrueType-outline font (.ttf or .ttc); CFF-based OpenType is not supported')
  const printSafe = options.colour === 'print-safe'
  const paint = (hex: string) => {
    if (!printSafe) return rgb(hex)
    const px = Uint8Array.from(parseHex(hex))
    applyPrintSafe(px, 3, options.printSafe)
    return [...px].map(v => n(v/255)).join(' ')
  }
  const objects: (Uint8Array | string)[] = []
  const reserve = () => objects.push('') // object number = index + 1
  const set = (id: number, body: string | Uint8Array) => { objects[id - 1] = body }
  const stream = (dict: string, data: Uint8Array, compress = true) => {
    const body = compress ? deflate(data) : data
    return concat([latin1(`<< ${dict}${compress ? ' /Filter /FlateDecode' : ''} /Length ${body.length} >>\nstream\n`), body, latin1('\nendstream')])
  }
  const catalog = reserve(), pages = reserve(), page = reserve(), content = reserve()
  const resources: string[] = []
  let icc = 0
  if (printSafe) { icc = reserve(); set(icc, stream('/N 3 /Alternate /DeviceRGB', srgbIcc())) }

  // Text encoding: embedded font glyph ids, else WinAnsi Helvetica.
  const used = new Map<number, number>() // glyph -> code point, for ToUnicode
  let textRuns = 0, missingGlyphs = 0
  const encode = (text: string): Encoded => {
    let code = '', width = 0, missing = 0
    if (font) {
      for (const ch of text) {
        const cp = ch.codePointAt(0)!, g = font.glyphOf(cp)
        if (!g) missing++
        else if (!used.has(g)) used.set(g, cp)
        code += g.toString(16).padStart(4, '0')
        width += font.advance(g)*1000/font.unitsPerEm
      }
      return {code: '<' + code + '>', width, missing}
    }
    for (const ch of text) {
      const cp = ch.codePointAt(0)!
      let b = cp >= 32 && cp <= 126 || cp >= 160 && cp <= 255 ? cp : winAnsiHigh[cp] ?? -1
      if (b < 0) { b = 63; missing++ }
      width += b >= 32 && b <= 126 ? helvetica[b - 32] : 556
      code += b === 40 || b === 41 || b === 92 ? '\\' + String.fromCharCode(b) : b < 32 || b > 126 ? '\\' + b.toString(8).padStart(3, '0') : String.fromCharCode(b)
    }
    return {code: '(' + code + ')', width, missing}
  }

  const ops: string[] = [`1 0 0 -1 0 ${n(doc.height)} cm`]
  if (doc.background) ops.push(`${paint(doc.background)} rg 0 0 ${n(doc.width)} ${n(doc.height)} re f`)
  const states = new Map<number, string>()
  const gs = (opacity: number) => {
    let name = states.get(opacity)
    if (!name) { name = 'GS' + (states.size + 1); states.set(opacity, name) }
    return name
  }
  const images: string[] = []
  const style = (s: VectorStyle) => {
    const out: string[] = []
    if (s.fill) out.push(paint(s.fill) + ' rg')
    if (s.stroke) {
      out.push(paint(s.stroke) + ' RG', n(s.strokeWidth ?? 1) + ' w')
      if (s.dash?.length) out.push('[' + s.dash.map(n).join(' ') + '] 0 d')
      out.push(({miter: 0, round: 1, bevel: 2} as const)[s.lineJoin ?? 'miter'] + ' j', ({butt: 0, round: 1, square: 2} as const)[s.lineCap ?? 'butt'] + ' J')
    }
    if (s.opacity !== undefined && s.opacity < 1) out.push('/' + gs(s.opacity) + ' gs')
    return out
  }
  for (const layer of doc.layers) {
    if (layer.kind === 'paths') {
      const s = layer.style
      if (!s.fill && !s.stroke) continue
      const path: string[] = []
      for (const item of layer.items) eachCommand(item.d, (op, a) => {
        path.push(op === 0 ? `${n(a[0])} ${n(a[1])} m` : op === 1 ? `${n(a[0])} ${n(a[1])} l` : op === 2 ? a.map(n).join(' ') + ' c' : 'h')
      })
      if (!path.length) continue
      ops.push('q', ...style(s), ...path, s.fill && s.stroke ? 'B' : s.fill ? 'f' : 'S', 'Q')
    } else if (layer.kind === 'image') {
      const name = 'Im' + (images.length + 1)
      images.push(name + ' ' + imageObject(layer.image) + ' 0 R')
      ops.push('q', `${n(layer.width)} 0 0 ${n(-layer.height)} ${n(layer.x)} ${n(layer.y + layer.height)} cm`, `/${name} Do`, 'Q')
    } else {
      const s = layer.style, size = s.fontSize
      const runs = layer.items.map((item: LabelItem) => {
        const e = encode(item.text)
        missingGlyphs += e.missing
        textRuns++
        const shift = item.anchor === 'middle' ? e.width*size/2000 : item.anchor === 'end' ? e.width*size/1000 : 0
        return `1 0 0 -1 ${n(item.x - shift)} ${n(item.y)} Tm ${e.code} Tj`
      })
      if (!runs.length) continue
      // The halo is a stroked copy under the text, marked as an artifact (ISO 32000-1 §14.8.2.2) so extraction keeps one copy.
      if (s.halo && options.halos !== false) ops.push('/Artifact BMC', 'q', `${paint(s.halo)} RG ${n(s.haloWidth ?? size/4)} w 1 j`, `BT /F1 ${n(size)} Tf 1 Tr`, ...runs, 'ET', 'Q', 'EMC')
      ops.push('q', `${paint(s.fill)} rg`, `BT /F1 ${n(size)} Tf 0 Tr`, ...runs, 'ET', 'Q')
    }
  }

  function imageObject(image: RasterImage) {
    const {width, height, channels} = image
    const colour = new Uint8Array(width*height*3), alpha = channels === 4 ? new Uint8Array(width*height) : undefined
    for (let i = 0, j = 0; i < width*height; i++, j += channels) {
      colour[3*i] = image.pixels[j]; colour[3*i + 1] = image.pixels[j + 1]; colour[3*i + 2] = image.pixels[j + 2]
      if (alpha) alpha[i] = image.pixels[j + 3]
    }
    if (printSafe) applyPrintSafe(colour, 3, options.printSafe)
    const predicted = (data: Uint8Array, c: number) => {
      const stride = width*c, out = new Uint8Array(height*(stride + 1))
      for (let y = 0; y < height; y++) {
        const at = y*(stride + 1), row = data.subarray(y*stride, (y + 1)*stride)
        out[at] = 1
        out.set(row, at + 1)
        for (let i = stride - 1; i >= c; i--) out[at + 1 + i] = (row[i] - row[i - c]) & 255
      }
      return out
    }
    const parms = (c: number) => `/DecodeParms << /Predictor 15 /Colors ${c} /BitsPerComponent 8 /Columns ${width} >>`
    let mask = ''
    if (alpha) {
      const id = reserve()
      set(id, stream(`/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceGray /BitsPerComponent 8 ${parms(1)}`, predicted(alpha, 1)))
      mask = ` /SMask ${id} 0 R`
    }
    const id = reserve()
    const space = printSafe ? `[/ICCBased ${icc} 0 R]` : '/DeviceRGB'
    set(id, stream(`/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace ${space} /BitsPerComponent 8 ${parms(3)}${mask}`, predicted(colour, 3)))
    return id
  }

  // Fonts.
  let fontName = 'Helvetica'
  const fontId = reserve()
  if (font) {
    fontName = font.name
    const scale = 1000/font.unitsPerEm
    const glyphs = [...used.keys()].sort((a, b) => a - b)
    const file = reserve(), descriptor = reserve(), cid = reserve(), unicode = reserve()
    const data = subsetTrueType(font, glyphs)
    set(file, stream(`/Length1 ${data.length}`, data))
    const box = font.bbox.map(v => Math.round(v*scale)).join(' ')
    set(descriptor, `<< /Type /FontDescriptor /FontName /${font.name} /Flags 32 /FontBBox [${box}] /ItalicAngle 0 /Ascent ${Math.round(font.ascent*scale)} ` +
      `/Descent ${Math.round(font.descent*scale)} /CapHeight ${Math.round(font.ascent*scale)} /StemV 80 /FontFile2 ${file} 0 R >>`)
    const widths = glyphs.map(g => `${g} [${Math.round(font.advance(g)*scale)}]`).join(' ')
    set(cid, `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${font.name} ` +
      `/CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${descriptor} 0 R /DW 1000 /W [${widths}]` +
      ' /CIDToGIDMap /Identity >>')
    const chars: string[] = []
    for (let i = 0; i < glyphs.length; i += 100) {
      const block = glyphs.slice(i, i + 100)
      chars.push(`${block.length} beginbfchar`, ...block.map(g => `<${g.toString(16).padStart(4, '0')}> <${utf16(used.get(g)!)}>`), 'endbfchar')
    }
    set(unicode, stream('', latin1(['/CIDInit /ProcSet findresource begin', '12 dict begin', 'begincmap',
      '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def', '/CMapName /Adobe-Identity-UCS def', '/CMapType 2 def',
      '1 begincodespacerange', '<0000> <FFFF>', 'endcodespacerange', ...chars, 'endcmap', 'CMapName currentdict /CMap defineresource pop', 'end', 'end'].join('\n'))))
    set(fontId, `<< /Type /Font /Subtype /Type0 /BaseFont /${font.name} /Encoding /Identity-H /DescendantFonts [${cid} 0 R] /ToUnicode ${unicode} 0 R >>`)
  } else set(fontId, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')

  resources.push(`/Font << /F1 ${fontId} 0 R >>`)
  if (images.length) resources.push(`/XObject << ${images.map(i => '/' + i).join(' ')} >>`)
  if (states.size) resources.push(`/ExtGState << ${[...states].map(([o, name]) => `/${name} << /ca ${n(o)} /CA ${n(o)} >>`).join(' ')} >>`)
  set(content, stream('', latin1(ops.join('\n'))))
  set(page, `<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 ${n(doc.width)} ${n(doc.height)}] /Resources << ${resources.join(' ')} >> /Contents ${content} 0 R >>`)
  set(pages, `<< /Type /Pages /Kids [${page} 0 R] /Count 1 >>`)
  let intent = ''
  if (printSafe) {
    const id = reserve()
    set(id, `<< /Type /OutputIntent /S /GTS_PDFA1 /OutputConditionIdentifier (sRGB IEC61966-2.1) /Info (sRGB IEC61966-2.1) /DestOutputProfile ${icc} 0 R >>`)
    intent = ` /OutputIntents [${id} 0 R]`
  }
  set(catalog, `<< /Type /Catalog /Pages ${pages} 0 R /MarkInfo << /Marked true >>${intent} >>`)
  const info = reserve()
  set(info, `<< /Producer (Orbcraft)${doc.title ? ' /Title ' + pdfText(doc.title) : ''} >>`)

  const chunks: Uint8Array[] = [latin1('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n')]
  const offsets: number[] = []
  let size = chunks[0].length
  objects.forEach((body, i) => {
    offsets.push(size)
    const bytes = concat([latin1(`${i + 1} 0 obj\n`), typeof body === 'string' ? latin1(body) : body, latin1('\nendobj\n')])
    chunks.push(bytes)
    size += bytes.length
  })
  const xref = ['xref', `0 ${objects.length + 1}`, '0000000000 65535 f ', ...offsets.map(o => String(o).padStart(10, '0') + ' 00000 n ')]
  chunks.push(latin1(xref.join('\n') + '\n' + `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${size}\n%%EOF\n`))
  return {bytes: concat(chunks), textRuns, missingGlyphs, font: fontName}
}

function utf16(cp: number) {
  const units = cp > 0xffff ? [0xd800 + ((cp - 0x10000) >> 10), 0xdc00 + ((cp - 0x10000) & 0x3ff)] : [cp]
  return units.map(u => u.toString(16).padStart(4, '0')).join('')
}
/** PDF text string: UTF-16BE with BOM, hex encoded. */
function pdfText(s: string) {
  let hex = 'FEFF'
  for (let i = 0; i < s.length; i++) hex += s.charCodeAt(i).toString(16).padStart(4, '0')
  return '<' + hex + '>'
}
function concat(parts: readonly Uint8Array[]) {
  let size = 0
  for (const p of parts) size += p.length
  const out = new Uint8Array(size)
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}
