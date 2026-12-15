// Screenshot baselines (0.25.0, open-worlds #6): a fixed view of a route, taken by the smoke test once the page is
// ready, compared pixel by pixel with a stored PNG under a tolerance. Node only; nothing here reaches a browser bundle.
//
// The comparison is deliberately plain: a pixel differs when one of its channels moved by more than `threshold`
// (0–255), and the view fails when more than `maxRatio` of its pixels differ. Canvas maps drawn by another GPU or a
// newer Chromium move by a few levels on edges and text; a broken layer, a missing label set or a shifted map moves
// thousands of pixels by far more. The PNG reader takes what browsers write (8 or 16 bits, grey, RGB, palette, with
// or without alpha, not interlaced); the difference image is written by `./production`'s PNG writer, the one encoder.

import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {dirname} from 'node:path'
import {inflateSync} from 'node:zlib'
import {png} from '../production/png'

/** An image as 8-bit RGBA, row-major. */
export interface RgbaImage {width: number; height: number; data: Uint8Array}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10]
const CHANNELS: Record<number, number> = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}

/**
 * Reads a PNG into 8-bit RGBA. Takes bit depths 8 and 16 (16 is cut to its high byte) of colour types grey, RGB,
 * palette, grey with alpha and RGBA, and the palette's `tRNS`; throws on an interlaced image, another bit depth or a
 * damaged file.
 */
export function decodePng(bytes: Uint8Array): RgbaImage {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (buffer.length < 33 || SIGNATURE.some((value, i) => buffer[i] !== value)) throw new TypeError('decodePng: not a PNG')
  let width = 0, height = 0, depth = 0, type = -1, palette: Buffer | null = null, alpha: Buffer | null = null
  const parts: Buffer[] = []
  for (let at = 8; at + 8 <= buffer.length;) {
    const length = buffer.readUInt32BE(at), tag = buffer.toString('ascii', at + 4, at + 8), body = buffer.subarray(at + 8, at + 8 + length)
    if (body.length !== length) throw new RangeError(`decodePng: chunk ${tag} is cut short`)
    if (tag === 'IHDR') {
      width = body.readUInt32BE(0); height = body.readUInt32BE(4); depth = body[8]; type = body[9]
      if (body[12] !== 0) throw new RangeError('decodePng: interlaced images are not read')
      if (!(type in CHANNELS) || (depth !== 8 && depth !== 16) || (type === 3 && depth !== 8)) throw new RangeError(`decodePng: colour type ${type} at ${depth} bits is not read`)
    } else if (tag === 'PLTE') palette = body
    else if (tag === 'tRNS') alpha = body
    else if (tag === 'IDAT') parts.push(body)
    else if (tag === 'IEND') break
    at += 12 + length
  }
  if (!width || !height || !parts.length) throw new RangeError('decodePng: no image data')
  if (type === 3 && !palette) throw new RangeError('decodePng: a palette image without PLTE')
  const raw = inflateSync(Buffer.concat(parts))
  const channels = CHANNELS[type], step = channels * depth / 8, stride = width * step
  if (raw.length < (stride + 1) * height) throw new RangeError('decodePng: image data is cut short')
  const rows = new Uint8Array(stride * height)
  let previous = new Uint8Array(stride)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)], line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    const out = rows.subarray(y * stride, (y + 1) * stride)
    for (let i = 0; i < stride; i++) {
      const left = i >= step ? out[i - step] : 0, up = previous[i], corner = i >= step ? previous[i - step] : 0
      let value = line[i]
      if (filter === 1) value += left
      else if (filter === 2) value += up
      else if (filter === 3) value += (left + up) >> 1
      else if (filter === 4) {
        const p = left + up - corner, pa = Math.abs(p - left), pb = Math.abs(p - up), pc = Math.abs(p - corner)
        value += pa <= pb && pa <= pc ? left : pb <= pc ? up : corner
      } else if (filter !== 0) throw new RangeError(`decodePng: unknown filter ${filter} in row ${y}`)
      out[i] = value
    }
    previous = out
  }
  const data = new Uint8Array(width * height * 4), wide = depth === 16 ? 2 : 1
  for (let i = 0, n = width * height; i < n; i++) {
    const at = i * step, sample = (k: number) => rows[at + k * wide]
    let r: number, g: number, b: number, a = 255
    if (type === 0) { r = g = b = sample(0) }
    else if (type === 4) { r = g = b = sample(0); a = sample(1) }
    else if (type === 2) { r = sample(0); g = sample(1); b = sample(2) }
    else if (type === 6) { r = sample(0); g = sample(1); b = sample(2); a = sample(3) }
    else { const index = rows[at]; r = palette![index * 3]; g = palette![index * 3 + 1]; b = palette![index * 3 + 2]; a = alpha && index < alpha.length ? alpha[index] : 255 }
    data[i * 4] = r; data[i * 4 + 1] = g; data[i * 4 + 2] = b; data[i * 4 + 3] = a
  }
  return {width, height, data}
}

export interface ImageDiffOptions {
  /** A pixel differs when one of its channels moved by more than this, 0–255. Default 24. */
  threshold?: number
  /** The images match while at most this share of the pixels differ. Default 0.002 (0.2 %). */
  maxRatio?: number
  /** Leave alpha out of the comparison (screenshots are opaque). Default false. */
  ignoreAlpha?: boolean
}
export interface ImageDiff {
  ok: boolean
  /** False when the sizes differ (then nothing else is compared and `ratio` is 1). */
  sameSize: boolean
  width: number
  height: number
  /** Pixels that differ, and their share of all pixels. */
  pixels: number
  ratio: number
  /** The largest channel change found, 0–255. */
  maxDelta: number
  /** Per pixel, 1 where it differs (absent when the sizes differ). */
  mask?: Uint8Array
}

/** Compares two RGBA images pixel by pixel under a tolerance. Neither input is changed. */
export function compareImages(actual: RgbaImage, expected: RgbaImage, options: ImageDiffOptions = {}): ImageDiff {
  const threshold = options.threshold ?? 24, maxRatio = options.maxRatio ?? 0.002
  if (!(threshold >= 0 && threshold <= 255)) throw new RangeError(`compareImages: threshold ${threshold} is not from 0 to 255`)
  if (!(maxRatio >= 0 && maxRatio <= 1)) throw new RangeError(`compareImages: maxRatio ${maxRatio} is not from 0 to 1`)
  if (actual.width !== expected.width || actual.height !== expected.height) {
    return {ok: false, sameSize: false, width: actual.width, height: actual.height, pixels: actual.width * actual.height, ratio: 1, maxDelta: 255}
  }
  const n = actual.width * actual.height, channels = options.ignoreAlpha ? 3 : 4, mask = new Uint8Array(n)
  let pixels = 0, maxDelta = 0
  for (let i = 0; i < n; i++) {
    let delta = 0
    for (let c = 0; c < channels; c++) delta = Math.max(delta, Math.abs(actual.data[i * 4 + c] - expected.data[i * 4 + c]))
    if (delta > maxDelta) maxDelta = delta
    if (delta > threshold) { mask[i] = 1; pixels++ }
  }
  const ratio = n ? pixels / n : 0
  return {ok: ratio <= maxRatio, sameSize: true, width: actual.width, height: actual.height, pixels, ratio, maxDelta, mask}
}

/** A picture of a difference: the expected image faded to grey, the pixels that differ in red. */
export function diffImage(expected: RgbaImage, diff: ImageDiff): RgbaImage {
  if (!diff.mask) throw new TypeError('diffImage: the sizes differ; there is no pixel difference to draw')
  const data = new Uint8Array(expected.data.length)
  for (let i = 0; i < diff.mask.length; i++) {
    if (diff.mask[i]) { data[i * 4] = 230; data[i * 4 + 1] = 30; data[i * 4 + 2] = 40 }
    else {
      const grey = 160 + Math.round((expected.data[i * 4] * 0.3 + expected.data[i * 4 + 1] * 0.59 + expected.data[i * 4 + 2] * 0.11) * 0.37)
      data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = grey
    }
    data[i * 4 + 3] = 255
  }
  return {width: expected.width, height: expected.height, data}
}

/** Writes an RGBA image as a PNG (`./production`'s writer). */
export function encodePng(image: RgbaImage): Uint8Array {
  return png(image.width, image.height, new Uint8ClampedArray(image.data.buffer, image.data.byteOffset, image.data.byteLength))
}

/** How a screenshot compared with its baseline. */
export type BaselineStatus = 'match' | 'differs' | 'size' | 'created' | 'updated'
export interface BaselineResult {
  status: BaselineStatus
  /** The baseline file. */
  path: string
  /** Set for `match`, `differs` and `size`. */
  diff?: Omit<ImageDiff, 'mask'>
  /** The difference picture written for `differs`. */
  diffPath?: string
}
export interface BaselineCompareOptions extends ImageDiffOptions {
  /**
   * `missing` (the default): a view without a baseline stores the screenshot as its baseline; true: every screenshot
   * replaces its baseline (after a change that is meant); false: a missing baseline is a `size` failure.
   */
  update?: boolean | 'missing'
  /** Where the difference picture of a view that differs goes; none when unset. */
  diffPath?: string
}

/** Compares a PNG screenshot with the baseline PNG at `path`, storing or replacing the baseline as `update` says. */
export function compareWithBaseline(screenshot: Uint8Array, path: string, options: BaselineCompareOptions = {}): BaselineResult {
  const update = options.update ?? 'missing'
  const store = () => { mkdirSync(dirname(path), {recursive: true}); writeFileSync(path, screenshot) }
  if (update === true) { const had = existsSync(path); store(); return {status: had ? 'updated' : 'created', path} }
  if (!existsSync(path)) {
    if (update === 'missing') { store(); return {status: 'created', path} }
    return {status: 'size', path, diff: {ok: false, sameSize: false, width: 0, height: 0, pixels: 0, ratio: 1, maxDelta: 255}}
  }
  const expected = decodePng(readFileSync(path)), actual = decodePng(screenshot)
  const {mask, ...diff} = compareImages(actual, expected, options)
  if (diff.ok) return {status: 'match', path, diff}
  if (!diff.sameSize) return {status: 'size', path, diff}
  let diffPath: string | undefined
  if (options.diffPath) {
    mkdirSync(dirname(options.diffPath), {recursive: true})
    writeFileSync(options.diffPath, encodePng(diffImage(expected, {...diff, mask})))
    diffPath = options.diffPath
  }
  return {status: 'differs', path, diff, ...(diffPath ? {diffPath} : {})}
}

/** A one-line account of a result that failed, for the smoke report; null for one that passed. */
export function baselineProblem(result: BaselineResult, options: ImageDiffOptions = {}): string | null {
  const percent = (value: number) => `${(value * 100).toFixed(value < 0.01 ? 2 : 1)}%`
  if (result.status === 'size') return result.diff && result.diff.width ? `the screenshot is ${result.diff.width}x${result.diff.height}, not the size of ${result.path}` : `no baseline ${result.path}`
  if (result.status !== 'differs' || !result.diff) return null
  return `${percent(result.diff.ratio)} of the pixels differ from ${result.path} (more than ${percent(options.maxRatio ?? 0.002)} by over ${options.threshold ?? 24} levels; at most ${result.diff.maxDelta})${result.diffPath ? `, see ${result.diffPath}` : ''}`
}
