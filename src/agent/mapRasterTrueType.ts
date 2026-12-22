import type {SfntFont} from '../production/fonts'
import type {Contour, RasterPoint} from './mapRasterSurface'

interface ControlPoint {x: number; y: number; onCurve: boolean}
type ControlContour = ControlPoint[]

/** Unhinted TrueType outlines. Metrics and Unicode lookup come from the shared sfnt parser. */
export function trueTypeOutlines(font: SfntFont, size: number) {
  const fontView = new DataView(font.bytes.buffer, font.bytes.byteOffset, font.bytes.byteLength)
  function table(tag: string) {
    for (let i = 0; i < fontView.getUint16(4); i++) {
      const row = 12 + 16 * i
      if (String.fromCharCode(...font.bytes.subarray(row, row + 4)) !== tag) continue
      return new DataView(font.bytes.buffer, font.bytes.byteOffset + fontView.getUint32(row + 8), fontView.getUint32(row + 12))
    }
    throw Error('Font has no ' + tag + ' table')
  }
  const loca = table('loca'), glyf = table('glyf')
  const wide = table('head').getInt16(50) === 1
  const offset = (id: number) => wide ? loca.getUint32(4 * id) : 2 * loca.getUint16(2 * id)
  const scale = size / font.unitsPerEm

  function read(glyph: number, depth: number): ControlContour[] {
    if (depth > 16) throw Error('Excessive TrueType component nesting')
    const start = offset(glyph), end = offset(glyph + 1)
    if (start === end) return []
    const data = new DataView(glyf.buffer, glyf.byteOffset + start, end - start)
    let p = 0
    const uint8 = () => data.getUint8(p++)
    const int8 = () => data.getInt8(p++)
    const uint16 = () => {const value = data.getUint16(p); p += 2; return value}
    const int16 = () => {const value = data.getInt16(p); p += 2; return value}
    const count = int16()
    p = 10
    if (count === 0) return []
    if (count > 0) {
      const ends = Array.from({length: count}, uint16)
      const length = ends[count - 1] + 1
      const instructions = uint16()
      p += instructions
      const flags = new Uint8Array(length)
      for (let i = 0; i < length;) {
        const flag = uint8()
        const repeat = flag & 8 ? uint8() + 1 : 1
        flags.fill(flag, i, i + repeat)
        i += repeat
      }
      function coordinates(short: number, same: number) {
        let value = 0
        return Int32Array.from(flags, flag => {
          if (flag & short) value += (flag & same ? 1 : -1) * uint8()
          else if (!(flag & same)) value += int16()
          return value
        })
      }
      const xs = coordinates(2, 16), ys = coordinates(4, 32)
      let point = 0
      return ends.map(endPoint => {
        const contour: ControlContour = []
        for (; point <= endPoint; point++) contour.push({x: xs[point], y: ys[point], onCurve: Boolean(flags[point] & 1)})
        return contour
      })
    }

    let flags: number
    const contours: ControlContour[] = [], parentPoints: ControlPoint[] = []
    do {
      flags = uint16()
      const id = uint16()
      const xy = Boolean(flags & 2)
      const argument = flags & 1 ? (xy ? int16 : uint16) : (xy ? int8 : uint8)
      const a = argument(), b = argument()
      const fixed = () => int16() / 16384
      let xx = 1, yy = 1, xyScale = 0, yxScale = 0
      if (flags & 8) xx = yy = fixed()
      else if (flags & 64) {xx = fixed(); yy = fixed()}
      else if (flags & 128) {xx = fixed(); yxScale = fixed(); xyScale = fixed(); yy = fixed()}
      const child = read(id, depth + 1)
      let tx = a, ty = b
      if (!xy) {
        const parent = parentPoints[a], anchor = child.flat()[b]
        if (!parent || !anchor) throw Error('Invalid TrueType contour attachment')
        tx = parent.x - xx * anchor.x - xyScale * anchor.y
        ty = parent.y - yxScale * anchor.x - yy * anchor.y
      } else if (flags & 0x0800) {
        tx = xx * a + xyScale * b
        ty = yxScale * a + yy * b
      }
      for (const contour of child) {
        const transformed: ControlContour = []
        for (const {x, y, onCurve} of contour) {
          const point = {x: xx * x + xyScale * y + tx, y: yxScale * x + yy * y + ty, onCurve}
          transformed.push(point)
          parentPoints.push(point)
        }
        contours.push(transformed)
      }
    } while (flags & 32)
    return contours
  }

  const cache = new Map<number, Contour[] | null>()
  return (glyph: number) => {
    if (cache.has(glyph)) return cache.get(glyph)!
    let contours: Contour[] | null
    try {
      contours = read(glyph, 0).map(contour => flatten(contour, scale))
    } catch {
      contours = null
    }
    if (cache.size >= 512) cache.delete(cache.keys().next().value!)
    cache.set(glyph, contours)
    return contours
  }
}

function flatten(contour: ControlContour, scale: number): Contour {
  const midpoint = (a: ControlPoint, b: ControlPoint): ControlPoint =>
    ({x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, onCurve: true})
  const first = contour[0], last = contour[contour.length - 1]
  const start = first.onCurve ? first : last.onCurve ? last : midpoint(last, first)
  const result: RasterPoint[] = []
  const push = (x: number, y: number) => result.push([x * scale, -y * scale])
  push(start.x, start.y)
  let prev = start
  for (let i = first.onCurve ? 1 : 0; i < contour.length; i++) {
    const point = contour[i]
    if (point.onCurve) {
      push(point.x, point.y)
      prev = point
      continue
    }
    const next = contour[i + 1] ?? start
    const end = next.onCurve ? next : midpoint(point, next)
    // A quadratic's chord error falls with the square of the number of steps.
    const bend = Math.hypot(prev.x - 2 * point.x + end.x, prev.y - 2 * point.y + end.y)
    const steps = Math.max(1, Math.ceil(Math.sqrt(bend * scale / .2)))
    for (let step = 1; step <= steps; step++) {
      const t = step / steps, s = 1 - t
      push(s * s * prev.x + 2 * s * t * point.x + t * t * end.x, s * s * prev.y + 2 * s * t * point.y + t * t * end.y)
    }
    if (next.onCurve) i++
    prev = end
  }
  if (result.length > 1 && result[0][0] === result.at(-1)![0] && result[0][1] === result.at(-1)![1]) result.pop()
  return result
}
