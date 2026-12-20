import {RAD} from '../core/angles'
import {createProjection, fitZoom} from '../core/projection'
import type {ProjectionId} from '../core/types'
import {visitProjectedRows} from '../terrain/projectedPixels'
import {applyPrintSafe, parseHex, type ColourMode, type PrintSafeOptions} from './color'
import {albedo} from './maps'
import type {Production} from './scene'
import {heights} from './svg/terrain'
import {vertexAt} from './topology'
import {paperSizes, type PaperSize} from './paper'

export {paperSizes, type PaperSize} from './paper'

/**
 * A map view of a production planet at any pixel size, painted row band by row band so posters larger than the
 * 4096-pixel frame limit need only one band in memory. Colours are the mesh's baked sRGB vertex colours, bilinear on the
 * (segments + 1) × (segments / 2 + 1) grid; relief is a Lambertian hillshade of the original elevations with the
 * cartographic light from the north-west at 45° (Horn 1981, "Hill shading and the reflectance map"). Pixels come from
 * the library's projected-pixel scan, so every core projection (and a registered one with an inverse) works.
 */
export interface ProjectedView {
  projection?: ProjectionId
  longitude?: number
  latitude?: number
  /** Omitted fits the whole world with `margin`. */
  zoom?: number
  /** Fit margin as a fraction of the shorter side. Default 0.03. */
  margin?: number
  /** `#rrggbb` paper colour, or transparent (RGBA output). Default #ffffff. */
  background?: string
  /** Hillshade strength, 0 for flat colour. Default 1. */
  relief?: number
  /** Vertical exaggeration of the hillshade. Default the recipe's `exaggeration`. */
  reliefExaggeration?: number
  colour?: ColourMode
  printSafe?: PrintSafeOptions
}

export interface ProjectedRaster {
  width: number
  height: number
  channels: 3 | 4
  /** Paint rows [y0, y0 + rows) into `out` (rows × width × channels). */
  rows(y0: number, rows: number, out?: Uint8Array): Uint8Array
  /** Normalised view, part of reproducibility hashes. */
  view: Required<Omit<ProjectedView, 'printSafe' | 'zoom'>> & {zoom: number; printSafe?: PrintSafeOptions}
}


function shadeGrid(scene: Production, strength: number, exaggeration: number) {
  const n = scene.settings.segments, W = n + 1, H = n/2 + 1, R = scene.settings.radiusM
  const {values} = heights(scene)
  const factor = new Float32Array(W*H)
  if (strength === 0) return factor.fill(1)
  const step = 2*Math.PI/n
  const az = 315*RAD, alt = 45*RAD
  const lx = Math.sin(az)*Math.cos(alt), ly = Math.cos(az)*Math.cos(alt), lz = Math.sin(alt)
  const h = (row: number, col: number) => {
    const v = values[vertexAt(n, Math.max(0, Math.min(H - 1, row)), ((col % n) + n) % n)]
    return Number.isFinite(v) ? Math.max(0, v)*exaggeration : 0
  }
  for (let row = 0; row < H; row++) {
    const lat = (90 - row*180/(n/2))*RAD
    const dx = Math.max(1e-6, Math.cos(lat))*R*step, dy = R*step
    for (let col = 0; col < W; col++) {
      const gx = (h(row, col + 1) - h(row, col - 1))/(2*dx), gy = (h(row - 1, col) - h(row + 1, col))/(2*dy)
      const shade = (-gx*lx - gy*ly + lz)/Math.sqrt(gx*gx + gy*gy + 1)
      factor[row*W + col] = Math.max(.25, Math.min(1.6, 1 + strength*(shade/lz - 1)))
    }
  }
  return factor
}

export function projectedRaster(scene: Production, width: number, height: number, input: ProjectedView = {}): ProjectedRaster {
  if (![width, height].every(v => Number.isInteger(v) && v > 0 && v <= 200_000)) throw RangeError('Invalid raster size')
  const projection = input.projection ?? 'equal-earth'
  const viewport = {width, height}
  const margin = input.margin ?? .03
  if (!(margin >= 0 && margin < .5)) throw RangeError('Invalid margin')
  const zoom = input.zoom ?? fitZoom(projection, viewport, margin*Math.min(width, height))
  const camera = {longitude: input.longitude ?? 0, latitude: input.latitude ?? 0, zoom}
  const relief = input.relief ?? 1, exaggeration = input.reliefExaggeration ?? scene.settings.exaggeration
  if (!(relief >= 0 && relief <= 4) || !(exaggeration >= 0 && exaggeration <= 10000)) throw RangeError('Invalid relief')
  const background = input.background ?? '#ffffff'
  const transparent = background === 'transparent'
  const paper = transparent ? [0, 0, 0] : parseHex(background)
  const colour = input.colour ?? 'srgb'
  if (colour !== 'srgb' && colour !== 'print-safe') throw RangeError('colour must be srgb or print-safe')
  const channels: 3 | 4 = transparent ? 4 : 3
  // Below zoom 0 the camera would be clamped: paint a small raster from a proportionally larger viewport instead.
  const k = zoom < 0 ? 2**Math.ceil(-zoom) : 1
  if (zoom > 14) throw RangeError('zoom above 14')
  const scaled = {width: width*k, height: height*k}
  const geo = createProjection(projection, {...camera, zoom: zoom + Math.log2(k)}, scaled)
  const n = scene.settings.segments, W = n + 1, H = n/2 + 1
  const {pixels: rgba} = albedo(scene)
  const shade = shadeGrid(scene, relief, exaggeration)
  const frame = {viewport: scaled, width, height, camera: {...camera, zoom: zoom + Math.log2(k)}}
  function rows(y0: number, count: number, out = new Uint8Array(count*width*channels)) {
    if (!Number.isInteger(y0) || !Number.isInteger(count) || y0 < 0 || count < 0 || y0 + count > height) throw RangeError('Rows outside the raster')
    if (out.length !== count*width*channels) throw RangeError('Invalid row buffer')
    if (transparent) out.fill(0)
    else for (let i = 0; i < out.length; i += 3) { out[i] = paper[0]; out[i+1] = paper[1]; out[i+2] = paper[2] }
    const base = y0*width
    visitProjectedRows(geo, projection, frame, y0, y0 + count, (offset, [lon, lat]) => {
      const p = (offset/4 - base)*channels
      const x = (lon + 180)/360*n, y = (90 - lat)/180*(n/2)
      const i = Math.min(n - 1, Math.max(0, Math.floor(x))), j = Math.min(n/2 - 1, Math.max(0, Math.floor(y)))
      const fx = x - i, fy = y - j
      const a = j*W + i, b = a + 1, c = a + W, d = c + 1
      const wa = (1 - fx)*(1 - fy), wb = fx*(1 - fy), wc = (1 - fx)*fy, wd = fx*fy
      const f = wa*shade[a] + wb*shade[b] + wc*shade[c] + wd*shade[d]
      for (let k = 0; k < 3; k++) {
        const v = (wa*rgba[4*a + k] + wb*rgba[4*b + k] + wc*rgba[4*c + k] + wd*rgba[4*d + k])*f
        out[p + k] = v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v)
      }
      if (channels === 4) out[p + 3] = 255
    })
    if (colour === 'print-safe') applyPrintSafe(out, channels, input.printSafe)
    return out
  }
  return {width, height, channels, rows, view: {projection, longitude: camera.longitude, latitude: camera.latitude, zoom, margin, background,
    relief, reliefExaggeration: exaggeration, colour, ...input.printSafe && {printSafe: {...input.printSafe}}}}
}

export interface PosterSize {
  /** Named paper, or explicit millimetres. */
  paper?: PaperSize
  widthMm?: number
  heightMm?: number
  landscape?: boolean
  dpi?: number
  /** Bleed added on every side, millimetres. Default 0. */
  bleedMm?: number
}
/** Pixel size of a print at `dpi` (default 300), bleed included. */
export function posterLayout(size: PosterSize) {
  const dpi = size.dpi ?? 300
  if (!(dpi >= 36 && dpi <= 2400)) throw RangeError('dpi must be 36 to 2400')
  let [w, h] = size.paper ? paperSizes[size.paper] ?? [NaN, NaN] : [size.widthMm ?? NaN, size.heightMm ?? NaN]
  if (size.landscape) [w, h] = [h, w]
  const bleed = size.bleedMm ?? 0
  if (!(w > 0 && h > 0 && w <= 10000 && h <= 10000 && bleed >= 0 && bleed <= 50)) throw RangeError('Invalid poster size')
  const px = (mm: number) => Math.round((mm + 2*bleed)/25.4*dpi)
  return {dpi, widthMm: w, heightMm: h, bleedMm: bleed, width: px(w), height: px(h), bleedPx: Math.round(bleed/25.4*dpi)}
}
