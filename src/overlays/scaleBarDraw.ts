import type {ScaleBar} from '../guides/scaleBar'
import {DEFAULT_MAP_THEME, labelStyle, type MapThemeSlice} from './theme'

type Painter = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

/** How `drawScaleBar` draws. */
export interface ScaleBarDrawOptions {
  /** The bar's left end and its baseline, in CSS pixels. */
  x: number
  y: number
  /** The text; default the distance in metres up to 1,000 and in kilometres above. */
  text?: string
  /** A map theme or a part of one: `scaleBar` of it (the bar's colour, the plate behind it, the text's font, colour and halo). */
  theme?: MapThemeSlice
  /** Padding of the plate behind the bar and its text, in pixels. Default 6; zero draws no plate. */
  padding?: number
}

/** `1 km`, `500 m`, `2,000 km`: a round distance of `scaleBar` as text. */
export function scaleBarText(metres: number): string {
  return metres >= 1000 ? `${(metres / 1000).toLocaleString('en-US')} km` : `${metres} m`
}

/**
 * Draws a scale bar from `scaleBar(...)` (0.27.0): a plate, the bar with a tick at each end, and its distance above it, in
 * the theme's scale bar style. Returns the box it took, `[left, top, right, bottom]`, for `labelKeepOut`. A bar drawn
 * for one direction holds for that direction only (`bar.isotropic`).
 */
export function drawScaleBar(ctx: Painter, bar: ScaleBar, options: ScaleBarDrawOptions): [number, number, number, number] {
  const {x, y} = options, pad = options.padding ?? 6, look = {...DEFAULT_MAP_THEME.scaleBar, ...options.theme?.scaleBar}
  const text = options.text ?? scaleBarText(bar.metres), type = labelStyle(options.theme, 'scale')
  ctx.save()
  ctx.font = type.font; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'
  const size = Number(/(\d+(?:\.\d+)?)px/.exec(type.font)?.[1] ?? 11), width = Math.max(bar.pixels, ctx.measureText(text).width)
  const box: [number, number, number, number] = [x - pad, y - size - 6 - pad, x + width + pad, y + 4 + pad]
  if (pad > 0) {ctx.fillStyle = look.fill; ctx.fillRect(box[0], box[1], box[2] - box[0], box[3] - box[1])}
  ctx.strokeStyle = look.stroke; ctx.lineWidth = 2; ctx.lineCap = 'butt'
  ctx.beginPath(); ctx.moveTo(x, y - 4); ctx.lineTo(x, y + 2); ctx.lineTo(x + bar.pixels, y + 2); ctx.lineTo(x + bar.pixels, y - 4); ctx.stroke()
  ctx.fillStyle = type.fill
  if (type.halo && type.haloWidth > 0) {ctx.lineWidth = type.haloWidth; ctx.lineJoin = 'round'; ctx.strokeStyle = type.halo; ctx.strokeText(text, x, y - 8)}
  ctx.fillText(text, x, y - 8)
  ctx.restore()
  return box
}
