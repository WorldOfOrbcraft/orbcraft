import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {parseFont} from '../production/fonts'
import {trueTypeOutlines} from './mapRasterTrueType'
import type {Contour, MapRasterSurface} from './mapRasterSurface'

export interface RasterLabel {x: number; y: number; text: string}
interface Glyph {name: string; advance: number; contours: Contour[]}

const fontSize = 12
const white = [255, 255, 255] as const
const ink = [15, 23, 42] as const
const paths = process.platform === 'win32' ? [
  'arial.ttf', 'msyh.ttc', 'msjh.ttc', 'meiryo.ttc', 'msgothic.ttc', 'malgun.ttf', 'segoeui.ttf', 'seguisym.ttf',
].map(name => join(process.env.WINDIR ?? 'C:/Windows', 'Fonts', name)) : process.platform === 'darwin' ? [
  '/System/Library/Fonts/Supplemental/Arial.ttf', '/System/Library/Fonts/Helvetica.ttc',
  '/System/Library/Fonts/PingFang.ttc', '/System/Library/Fonts/Hiragino Sans GB.ttc',
  '/System/Library/Fonts/AppleSDGothicNeo.ttc', '/System/Library/Fonts/Supplemental/Arial Unicode.ttf',
] : [
  '/usr/share/fonts/truetype/liberation2/LiberationSans-Regular.ttf',
  '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
  '/usr/share/fonts/TTF/DejaVuSans.ttf',
  '/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf',
  '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc',
  '/usr/share/fonts/truetype/arphic/ukai.ttc',
  '/usr/share/fonts/truetype/droid/DroidSansFallbackFull.ttf',
]

async function openFont(path: string) {
  try {
    const font = parseFont(await readFile(path))
    if (font.outlines !== 'truetype') return
    return {font, outline: trueTypeOutlines(font, fontSize)}
  } catch {
    // Unknown, missing or unreadable host font. Continue with the next candidate.
  }
}

const faces = new Map<string, ReturnType<typeof openFont>>()

// Seven rows of five bits. This small original ASCII face keeps labels readable on fontless hosts.
const asciiRows: Record<string, string> = {
  A:'0e11111f111111', B:'1e11111e11111e', C:'0e11101010110e', D:'1e11111111111e', E:'1f10101e10101f',
  F:'1f10101e101010', G:'0e11101711110f', H:'1111111f111111', I:'0e04040404040e', J:'0101010111110e',
  K:'11121418141211', L:'1010101010101f', M:'111b1515111111', N:'11191513111111', O:'0e11111111110e',
  P:'1e11111e101010', Q:'0e11111115120d', R:'1e11111e141211', S:'0f10100e01011e', T:'1f040404040404',
  U:'1111111111110e', V:'11111111110a04', W:'1111111515150a', X:'11110a040a1111', Y:'11110a04040404', Z:'1f01020408101f',
  a:'000e010f11110f', b:'10101e1111111e', c:'00000e1010100e', d:'01010f1111110f', e:'00000e111f100e',
  f:'0609081c080808', g:'000f11110f010e', h:'10101e11111111', i:'04000c0404040e', j:'0200060202120c',
  k:'10101214181412', l:'0c04040404040e', m:'00001a15151515', n:'00001e11111111', o:'00000e1111110e',
  p:'001e11111e1010', q:'000f11110f0101', r:'00001619101010', s:'00000f100e011e', t:'08081e08080906',
  u:'0000111111110f', v:'00001111110a04', w:'0000111115150a', x:'0000110a040a11', y:'001111110f010e', z:'00001f0204081f',
  '0':'0e11131519110e', '1':'040c040404040e', '2':'0e11010204081f', '3':'1e01010601011e', '4':'02060a121f0202',
  '5':'1f10101e01011e', '6':'0608101e11110e', '7':'1f010204080808', '8':'0e11110e11110e', '9':'0e11110f01020c',
  '!':'04040404040004', '"':'0a0a0a00000000', '#':'0a1f0a0a1f0a00', '$':'040f140e051e04', '%':'19190204081313',
  '&':'0c12140815120d', "'":'04040800000000', '(':'02040808080402', ')':'08040202020408', '*':'00150e1f0e1500',
  '+':'0004041f040400', ',':'00000000040408', '-':'0000001f000000', '.':'00000000000004', '/':'01010204081010',
  ':':'00040000040000', ';':'00040000040408', '<':'02040810080402', '=':'00001f001f0000', '>':'08040201020408',
  '?':'0e110102040004', '@':'0e11171517100e', '[':'0e08080808080e', '\\':'10100804020101', ']':'0e02020202020e',
  '^':'040a1100000000', '_':'0000000000001f', '`':'08040200000000', '{':'02040408040402', '|':'04040404040404',
  '}':'08040402040408', '~':'00000009160000',
}

const fallbackName = 'Orbcraft ASCII'
const missing: Glyph = {name: fallbackName, advance: 7, contours: [
  [[.5, -8], [6.5, -8], [6.5, 0], [.5, 0]],
  [[1.5, -7], [1.5, -1], [5.5, -1], [5.5, -7]],
]}
const blank: Glyph = {name: '', advance: 3.3, contours: []}

function fallback(char: string): Glyph | undefined {
  const rows = asciiRows[char]
  if (!rows) return
  const contours: Contour[] = []
  const step = 1.12
  for (let row = 0; row < 7; row++) {
    const value = Number.parseInt(rows.slice(2 * row, 2 * row + 2), 16)
    for (let col = 0; col < 5; col++) if (value & (16 >>> col)) {
      const x = col * step, y = (row - 7) * step
      contours.push([[x, y], [x + step, y], [x + step, y + step], [x, y + step]])
    }
  }
  return {name: fallbackName, advance: 6 * step, contours}
}

export async function paintMapLabels(surface: MapRasterSurface, labels: readonly RasterLabel[]) {
  const used = new Set<string>()
  const cache = new Map<string, Glyph | undefined>()
  async function lookup(char: string) {
    if (cache.has(char)) return cache.get(char)
    const cp = char.codePointAt(0)!
    for (const path of paths) {
      let face = faces.get(path)
      if (!face) {
        face = openFont(path)
        faces.set(path, face)
      }
      const loaded = await face
      if (!loaded) continue
      const index = loaded.font.glyphOf(cp)
      if (!index) continue
      const contours = loaded.outline(index)
      if (contours) {
        const glyph = {name: loaded.font.name, advance: loaded.font.advance(index) * fontSize / loaded.font.unitsPerEm, contours}
        cache.set(char, glyph)
        return glyph
      }
    }
    const glyph = fallback(char)
    cache.set(char, glyph)
    return glyph
  }

  let missingGlyphs = 0
  for (const label of labels) {
    const glyphs: Glyph[] = []
    let width = 0
    // Match the SVG's default whitespace handling. NFC resolves common decomposed accents.
    for (const char of label.text.replace(/[\t\n\r ]+/g, ' ').replace(/^ +| +$/g, '').normalize('NFC')) {
      const glyph = char === ' ' ? blank : await lookup(char)
      if (!glyph) missingGlyphs++
      const selected = glyph ?? missing
      if (selected.name) used.add(selected.name)
      glyphs.push(selected)
      width += selected.advance
    }
    const start = label.x - width / 2, baseline = label.y + fontSize * .35
    let x = start
    for (const glyph of glyphs) {
      for (const contour of glyph.contours) surface.stroke(contour, 1.5, true, false, x, baseline)
      x += glyph.advance
    }
    surface.paint(white)
    x = start
    for (const glyph of glyphs) {
      surface.fill(glyph.contours, x, baseline)
      x += glyph.advance
    }
    surface.paint(ink)
  }
  return {textRuns: labels.length, missingGlyphs, font: [...used].join(', ') || 'none', textLayout: 'unicode-code-point'}
}
