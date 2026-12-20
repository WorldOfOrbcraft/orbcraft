/**
 * Print-ready vector documents shared by the SVG and PDF writers. Units are PostScript points (1/72 in) with y down;
 * labels stay text in both outputs so they can be searched, selected, translated and re-styled after export.
 * The model is plain data: a builder (`mapDocument`) or a host fills it, `vectorSvg` and `vectorPdf` serialise it.
 */
export interface VectorStyle {
  fill?: string | null
  stroke?: string | null
  strokeWidth?: number
  dash?: readonly number[]
  opacity?: number
  lineJoin?: 'miter' | 'round' | 'bevel'
  lineCap?: 'butt' | 'round' | 'square'
}
/** Packed commands: 0 x y (move), 1 x y (line), 2 x1 y1 x2 y2 x y (cubic), 3 (close). */
export type PathData = readonly number[]
export interface PathItem {id?: string; d: PathData}
export interface LabelStyle {
  fontSize: number
  fill: string
  halo?: string
  haloWidth?: number
  /** CSS family for SVG; PDF uses Helvetica or the embedded font. */
  fontFamily?: string
}
export interface LabelItem {id?: string; text: string; x: number; y: number; anchor?: 'start' | 'middle' | 'end'}
export interface RasterImage {width: number; height: number; channels: 3 | 4; pixels: Uint8Array}
export type VectorLayer =
  | {kind: 'paths'; id: string; style: VectorStyle; items: readonly PathItem[]}
  | {kind: 'labels'; id: string; style: LabelStyle; items: readonly LabelItem[]}
  | {kind: 'image'; id: string; x: number; y: number; width: number; height: number; image: RasterImage}
export interface VectorDocument {
  /** Page size in points. */
  width: number
  height: number
  title?: string
  /** `#rrggbb` page fill; omitted leaves the page blank (paper). */
  background?: string
  layers: readonly VectorLayer[]
}

const OPS = [2, 2, 6, 0]
/** A d3-geo path context that records packed commands; arcs become four cubic Béziers per full turn. */
export class PathRecorder {
  data: number[] = []
  /** Every point becomes (x × scale + dx, y × scale + dy), e.g. a page margin. */
  constructor(readonly dx = 0, readonly dy = 0, readonly scale = 1) {}
  moveTo(x: number, y: number) { this.data.push(0, x*this.scale + this.dx, y*this.scale + this.dy) }
  lineTo(x: number, y: number) { this.data.push(1, x*this.scale + this.dx, y*this.scale + this.dy) }
  closePath() { this.data.push(3) }
  beginPath() {}
  arc(cx: number, cy: number, radius: number, a0: number, a1: number) {
    const x = cx*this.scale + this.dx, y = cy*this.scale + this.dy, r = radius*this.scale
    const turns = Math.max(1, Math.ceil(Math.abs(a1 - a0)/(Math.PI/2)))
    const step = (a1 - a0)/turns, k = 4/3*Math.tan(step/4)
    this.data.push(this.data.length ? 1 : 0, x + r*Math.cos(a0), y + r*Math.sin(a0))
    for (let i = 0; i < turns; i++) {
      const s = a0 + i*step, e = s + step
      this.data.push(2, x + r*(Math.cos(s) - k*Math.sin(s)), y + r*(Math.sin(s) + k*Math.cos(s)),
        x + r*(Math.cos(e) + k*Math.sin(e)), y + r*(Math.sin(e) - k*Math.cos(e)), x + r*Math.cos(e), y + r*Math.sin(e))
    }
  }
  /** Return the recorded commands and start afresh. */
  take(): number[] { const d = this.data; this.data = []; return d }
}

/** Visit each command of packed path data. */
export function eachCommand(d: PathData, visit: (op: number, args: readonly number[]) => void) {
  for (let i = 0; i < d.length;) {
    const op = d[i], n = OPS[op]
    if (n === undefined || i + 1 + n > d.length) throw RangeError('Invalid path data at ' + i)
    visit(op, d.slice(i + 1, i + 1 + n))
    i += 1 + n
  }
}

const fmt = (v: number) => {
  if (!Number.isFinite(v)) throw RangeError('Non-finite coordinate')
  const r = Math.round(v*100)/100
  return Object.is(r, -0) ? '0' : String(r)
}
export {fmt as formatNumber}

export function svgPathData(d: PathData) {
  let out = ''
  eachCommand(d, (op, a) => {
    out += op === 0 ? 'M' + fmt(a[0]) + ' ' + fmt(a[1]) : op === 1 ? 'L' + fmt(a[0]) + ' ' + fmt(a[1]) :
      op === 2 ? 'C' + a.map(fmt).join(' ') : 'Z'
  })
  return out
}

function base64(bytes: Uint8Array) {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

const entities: Record<string, string> = {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;'}
export const xml = (s: string) => s.replace(/[&<>"']/g, c => entities[c])
const colour = /^#[0-9a-f]{6}$/i
function checkColour(c: string | null | undefined, field: string) {
  if (c != null && !colour.test(c)) throw RangeError(field + ' must be #rrggbb')
}

/** Throws on malformed documents before any writer starts. */
export function validateDocument(doc: VectorDocument) {
  if (!(doc.width > 0 && doc.height > 0 && doc.width <= 14400 && doc.height <= 14400)) throw RangeError('Page size must be 0 to 14400 pt')
  checkColour(doc.background, 'background')
  const ids = new Set<string>()
  for (const layer of doc.layers) {
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(layer.id) || ids.has(layer.id)) throw RangeError('Layer ids must be unique names: ' + layer.id)
    ids.add(layer.id)
    if (layer.kind === 'paths') {
      checkColour(layer.style.fill, 'fill'); checkColour(layer.style.stroke, 'stroke')
      for (const item of layer.items) eachCommand(item.d, () => {})
    } else if (layer.kind === 'labels') {
      checkColour(layer.style.fill, 'label fill'); checkColour(layer.style.halo, 'label halo')
      if (!(layer.style.fontSize > 0 && layer.style.fontSize <= 1000)) throw RangeError('Invalid font size')
    } else if (layer.kind === 'image') {
      const {image} = layer
      if (image.pixels.length !== image.width*image.height*image.channels) throw RangeError('Invalid image pixels')
    } else throw RangeError('Unknown layer kind')
  }
}

function svgStyle(s: VectorStyle) {
  const a = [`fill="${s.fill ?? 'none'}"`, `stroke="${s.stroke ?? 'none'}"`]
  if (s.stroke) a.push(`stroke-width="${fmt(s.strokeWidth ?? 1)}"`)
  if (s.dash?.length) a.push(`stroke-dasharray="${s.dash.map(fmt).join(' ')}"`)
  if (s.opacity !== undefined && s.opacity < 1) a.push(`opacity="${fmt(s.opacity)}"`)
  if (s.lineJoin) a.push(`stroke-linejoin="${s.lineJoin}"`)
  if (s.lineCap) a.push(`stroke-linecap="${s.lineCap}"`)
  return a.join(' ')
}

/**
 * SVG 1.1 with one `<g id>` per layer (Inkscape and Illustrator show them as layers). Images embed as PNG data URIs
 * through `encodePng`; labels are `<text>` with a stroked halo painted first.
 */
export function vectorSvg(doc: VectorDocument, encodePng: (image: RasterImage) => Uint8Array): string {
  validateDocument(doc)
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" version="1.1" width="${fmt(doc.width)}pt" height="${fmt(doc.height)}pt" viewBox="0 0 ${fmt(doc.width)} ${fmt(doc.height)}">`]
  if (doc.title) parts.push(`<title>${xml(doc.title)}</title>`)
  if (doc.background) parts.push(`<rect width="100%" height="100%" fill="${doc.background}"/>`)
  for (const layer of doc.layers) {
    if (layer.kind === 'image') {
      const data = base64(encodePng(layer.image))
      parts.push(`<g id="${layer.id}"><image x="${fmt(layer.x)}" y="${fmt(layer.y)}" width="${fmt(layer.width)}" height="${fmt(layer.height)}" preserveAspectRatio="none" xlink:href="data:image/png;base64,${data}"/></g>`)
    } else if (layer.kind === 'paths') {
      parts.push(`<g id="${layer.id}" ${svgStyle(layer.style)}>`)
      for (const item of layer.items) {
        const d = svgPathData(item.d)
        if (d) parts.push(`<path${item.id ? ` data-id="${xml(item.id)}"` : ''} d="${d}"/>`)
      }
      parts.push('</g>')
    } else {
      const s = layer.style
      parts.push(`<g id="${layer.id}" font-family="${xml(s.fontFamily ?? 'Helvetica, Arial, sans-serif')}" font-size="${fmt(s.fontSize)}" fill="${s.fill}"` +
        (s.halo ? ` stroke="${s.halo}" stroke-width="${fmt(s.haloWidth ?? s.fontSize/4)}" stroke-linejoin="round" paint-order="stroke"` : '') + '>')
      for (const item of layer.items) {
        const anchor = item.anchor && item.anchor !== 'start' ? ` text-anchor="${item.anchor}"` : ''
        parts.push(`<text x="${fmt(item.x)}" y="${fmt(item.y)}"${anchor}${item.id ? ` data-for="${xml(item.id)}"` : ''}>${xml(item.text)}</text>`)
      }
      parts.push('</g>')
    }
  }
  parts.push('</svg>')
  return parts.join('\n') + '\n'
}
