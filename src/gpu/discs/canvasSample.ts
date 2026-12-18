import {clamp, mix} from '../interpolation'
export {clamp, smooth, mix} from '../interpolation'

const TAU = 2 * Math.PI

/** Bilinear sample of `stride` channels at body-fixed lon/lat (radians); rows run south to north. */
export function sampleGrid(data: Float32Array | Uint8ClampedArray | Uint8Array, W: number, H: number, stride: number, lon: number, lat: number, out: Float64Array) {
  const u = (lon / TAU + .5) * W - .5, v = (lat / Math.PI + .5) * H - .5
  const fu = Math.floor(u), fv = Math.floor(v)
  const tu = u - fu, tv = v - fv
  const x0 = ((fu % W) + W) % W, x1 = (x0 + 1) % W
  const y0 = fv < 0 ? 0 : fv >= H ? H - 1 : fv, y1 = fv + 1 >= H ? H - 1 : fv + 1 < 0 ? 0 : fv + 1
  const a = (y0 * W + x0) * stride, b = (y0 * W + x1) * stride, c = (y1 * W + x0) * stride, d = (y1 * W + x1) * stride
  const wa = (1 - tu) * (1 - tv), wb = tu * (1 - tv), wc = (1 - tu) * tv, wd = tu * tv
  for (let k = 0; k < stride; k++) out[k] = data[a + k] * wa + data[b + k] * wb + data[c + k] * wc + data[d + k] * wd
}

/** One bilinear channel of a south-up equirectangular grid. */
export function sampleChannel(data: Float32Array, W: number, H: number, stride: number, k: number, lon: number, lat: number) {
  const u = (lon / TAU + .5) * W - .5, v = (lat / Math.PI + .5) * H - .5
  const fu = Math.floor(u), fv = Math.floor(v)
  const tu = u - fu, tv = v - fv
  const x0 = ((fu % W) + W) % W, x1 = (x0 + 1) % W
  const y0 = fv < 0 ? 0 : fv >= H ? H - 1 : fv, y1 = fv + 1 >= H ? H - 1 : fv + 1 < 0 ? 0 : fv + 1
  return mix(mix(data[(y0 * W + x0) * stride + k], data[(y0 * W + x1) * stride + k], tu),
    mix(data[(y1 * W + x0) * stride + k], data[(y1 * W + x1) * stride + k], tu), tv)
}
