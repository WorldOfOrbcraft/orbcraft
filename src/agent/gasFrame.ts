import type {GasSurfaceParameters} from '../procedural/gasSurface'

import {RAD as radians} from '../core/angles'
const srgbToLinear = (value: number) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
const decode = Float32Array.from({length: 256}, (_, byte) => srgbToLinear(byte / 255))
const encode = Uint8Array.from({length: 4096}, (_, index) => {
  const value = index / 4095
  return Math.round(255 * (value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055))
})

const unit = (value: number) => Math.max(0, Math.min(value, 1))
const toByte = (value: number) => encode[Math.round(unit(value) * 4095)]!

const geometryStride = 7
const maxGeometryBytes = 56 * 1024 * 1024
// Reserve space for each row record and its typed-array views and buffers.
const rowOverheadBytes = 512
const emptyGeometry = new Float64Array(0)
interface CachedRow {
  surfaceStart: number
  geometry: Float64Array
  leftStart: number
  left?: Uint8Array
  right?: Uint8Array
}
interface GeometryCache {
  key?: number[]
  rows?: CachedRow[]
}

/** Keep one view's geometry for the duration of a turntable export. */
export function createGasFrameRenderer(
  params: GasSurfaceParameters, texture: Uint8Array, textureWidth: number,
  width: number, height: number, latitude: number,
): (longitude: number, out?: Uint8Array) => Uint8Array {
  const cache: GeometryCache = {}
  return (longitude, out) => renderGasFrame(params, texture, textureWidth, width, height, longitude, latitude, out, cache)
}

/** Orthographic body-fixed preview with north up and transparent space. */
export function gasFrame(
  params: GasSurfaceParameters, texture: Uint8Array, textureWidth: number,
  width: number, height: number, longitude: number, latitude: number, out?: Uint8Array,
): Uint8Array {
  return renderGasFrame(params, texture, textureWidth, width, height, longitude, latitude, out)
}

function renderGasFrame(
  params: GasSurfaceParameters, texture: Uint8Array, textureWidth: number,
  width: number, height: number, longitude: number, latitude: number,
  out?: Uint8Array, cache?: GeometryCache,
): Uint8Array {
  const textureHeight = texture.length / (4 * textureWidth)
  const length = width * height * 4
  if (![width, height, textureWidth, textureHeight, length].every(size => Number.isSafeInteger(size) && size > 0)) {
    throw new RangeError('Gas frame and RGBA texture dimensions must be positive integers')
  }
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude) || Math.abs(latitude) > 90) {
    throw new RangeError('Gas frame needs finite longitude and latitude in [-90, 90]')
  }

  const lon = (longitude % 360) / 360
  const sinLat = Math.sin(latitude * radians)
  const cosLat = Math.cos(latitude * radians)
  const ringInner = Math.max(1, params.gasRingInner)
  const ringOuter = params.gasRingOuter
  const ringOpacity = params.gasRingsEnabled && ringOuter > ringInner && Math.abs(sinLat) > 1e-8
    ? Math.max(0, params.gasRingOpacity) : 0
  const atmosphere = Math.max(0, params.gasAtmoStrength)
  const haze = unit(params.gasAtmoHaze)
  const atmosphereDepth = atmosphere > 0 ? 0.025 + 0.07 * haze : 0
  const haloRadius = 1 + atmosphereDepth
  const limb = unit(params.gasLimb)
  const [airR, airG, airB] = params.gasAtmoColor.map(srgbToLinear) as [number, number, number]
  const [ringR, ringG, ringB] = params.gasRingColor.map(srgbToLinear) as [number, number, number]
  const halfWidth = width / 2
  const halfHeight = height / 2
  // The ring plane is the body's equator. Obliquity relative to an orbit does
  // not alter its projection from a body-fixed latitude.
  const ringHeight = ringOpacity > 0 ? ringOuter * Math.abs(sinLat) : 0
  const horizontalExtent = ringOpacity > 0 ? Math.max(haloRadius, ringOuter) : haloRadius
  const verticalExtent = Math.max(haloRadius, ringHeight)
  const step = 1 / (0.93 * Math.min(halfWidth / horizontalExtent, halfHeight / verticalExtent))
  const haloLimit = haloRadius + step / 2
  const surfaceLimit = 1 + step / 2
  const surfaceLimit2 = surfaceLimit * surfaceLimit
  const haloLimit2 = haloLimit * haloLimit
  if (out && (out.byteLength !== length || out.buffer === texture.buffer)) {
    throw new RangeError('Gas output must be an independent RGBA buffer of the requested size')
  }
  const pixels = out ? out.fill(0) : new Uint8Array(length)
  const key = cache && [ringInner, ringOuter, ringOpacity, atmosphere, haze, limb, airR, airG, airB, ringR, ringG, ringB]
  const sameView = key?.every((value, index) => Object.is(value, cache?.key?.[index]))
  const cached = sameView ? cache?.rows : undefined
  let rows: CachedRow[] | undefined = key && !sameView ? [] : undefined
  if (rows && cache) {
    cache.key = undefined
    cache.rows = undefined
    // Every point this far inside the projected disc has a nearest pixel centre
    // inside the surface. Its area bounds the number of cached samples below.
    const innerRadius = Math.max(0, surfaceLimit / step - Math.SQRT1_2)
    if (Math.PI * innerRadius ** 2 * geometryStride * Float64Array.BYTES_PER_ELEMENT > maxGeometryBytes) {
      cache.key = key
      rows = undefined
    }
  }
  let retainedBytes = 0
  const scratch = cached ? emptyGeometry : new Float64Array(width * geometryStride)
  const startY = Math.max(0, Math.ceil(halfHeight - verticalExtent / step - 1))
  const endY = Math.min(height, Math.ceil(halfHeight + verticalExtent / step))

  for (let row = startY; row < endY; row++) {
    const rowPixel = row * width
    const saved = cached?.[row - startY]
    const geometry = saved?.geometry ?? scratch
    let startX: number, endX: number
    let surfaceStart = 0, surfaceEnd = 0
    let firstPixel = width, lastPixel = -1
    if (saved) {
      startX = saved.surfaceStart
      endX = startX + geometry.length / geometryStride
      if (saved.left) pixels.set(saved.left, 4 * (rowPixel + saved.leftStart))
      if (saved.right) pixels.set(saved.right, 4 * (rowPixel + endX))
    } else {
      const y = (halfHeight - row - 0.5) * step
      const y2 = y * y
      const ringRow = ringOpacity > 0 && Math.abs(y) <= ringHeight + step / 2
      const ringY = ringRow ? y / sinLat : 0
      // The equator satisfies y * cosLat + z * sinLat = 0 in view space.
      const ringZ = -ringY * cosLat
      const haloWidth = Math.sqrt(Math.max(0, haloLimit2 - y2))
      const extent = ringRow ? Math.max(haloWidth, ringOuter + step / 2) : haloWidth
      startX = Math.max(0, Math.ceil(halfWidth - extent / step - 0.5))
      endX = Math.min(width, Math.floor(halfWidth + extent / step - 0.5) + 1)

      for (let col = startX; col < endX; col++) {
        const entry = (col - startX) * geometryStride
        let turnOffset = 0, v = 0, light = 0, signedRing = 0, ringLight = 0
        // Negative coverage marks pixels outside the corresponding layers.
        let surface = -1, air = -1
        const x = (col + 0.5 - halfWidth) * step
        const distance2 = x * x + y2
        const z = Math.sqrt(Math.max(0, 1 - distance2))
        if (ringRow) {
          const radius = Math.sqrt(x * x + ringY * ringY)
          // Convert one screen pixel to radial ring-plane distance at the edge.
          const feather = step * Math.sqrt(x * x + (ringY / sinLat) ** 2) / Math.max(radius, ringInner)
          const edge = Math.min(radius - ringInner, ringOuter - radius)
          const pixelSpan = Math.max(step, feather)
          const ringWidth = ringOuter - ringInner
          const coverage = unit(0.5 + edge / pixelSpan) * unit(2 * ringWidth / pixelSpan)
          if (coverage > 0) {
            const band = (radius - ringInner) / ringWidth
            const density = 0.66 + 0.17 * Math.cos(31 * band) + 0.10 * Math.cos(83 * band)
            const rings = coverage * unit(ringOpacity * density)
            // The sign records which side of the surface to composite.
            signedRing = ringZ >= z ? rings : -rings
            ringLight = unit(0.69 - 0.16 * x / ringOuter + 0.10 * ringZ / ringOuter)
          }
        }
        if (distance2 < surfaceLimit2) {
          if (rows) {
            if (surfaceEnd === 0) surfaceStart = col
            surfaceEnd = col + 1
          }
          const distance = Math.sqrt(distance2)
          const scale = 1 / Math.max(1, distance)
          const north = y * scale * cosLat + z * sinLat
          const forward = z * cosLat - y * scale * sinLat
          turnOffset = Math.atan2(x * scale, forward) / (2 * Math.PI)
          v = Math.max(0, Math.min(textureHeight - 1, (0.5 - Math.asin(Math.max(-1, Math.min(north, 1))) / Math.PI) * textureHeight - 0.5))
          surface = unit(0.5 + (1 - distance) / step) / 255
          light = (0.16 + 0.84 * unit(-0.52 * x + 0.36 * y + 0.77 * z)) * (1 - 0.8 * limb * (1 - z))
        }
        if (atmosphere > 0 && distance2 < haloLimit2) {
          const rim = distance2 <= 1 ? (1 - z) ** 3
            : unit((haloRadius - Math.sqrt(distance2) + step / 2) / (atmosphereDepth + step / 2)) ** 2
          air = unit(atmosphere * (0.25 + 0.35 * haze) * rim * unit(0.65 - 0.27 * x + 0.18 * y))
        }
        geometry[entry] = turnOffset
        geometry[entry + 1] = v
        geometry[entry + 2] = surface
        geometry[entry + 3] = light
        geometry[entry + 4] = signedRing
        geometry[entry + 5] = ringLight
        geometry[entry + 6] = air
      }
    }

    for (let col = startX; col < endX; col++) {
      const entry = (col - startX) * geometryStride
      const surface = geometry[entry + 2]!
      let alpha = 0
      let r = 0, g = 0, b = 0
      if (surface !== -1) {
        const turnOffset = geometry[entry]!
        const v = geometry[entry + 1]!
        const turn = lon + turnOffset + 0.5
        const u = (turn - Math.floor(turn)) * textureWidth - 0.5
        const left = Math.floor(u)
        const top = Math.floor(v)
        const fx = u - left, fy = v - top
        const x0 = left < 0 ? textureWidth - 1 : left
        const x1 = x0 + 1 === textureWidth ? 0 : x0 + 1
        const topRow = top * textureWidth
        const bottomRow = Math.min(top + 1, textureHeight - 1) * textureWidth
        const tl = 4 * (topRow + x0), tr = 4 * (topRow + x1)
        const bl = 4 * (bottomRow + x0), br = 4 * (bottomRow + x1)
        const wtl = (1 - fx) * (1 - fy) * texture[tl + 3]! * surface
        const wtr = fx * (1 - fy) * texture[tr + 3]! * surface
        const wbl = (1 - fx) * fy * texture[bl + 3]! * surface
        const wbr = fx * fy * texture[br + 3]! * surface
        alpha = wtl + wtr + wbl + wbr
        const light = geometry[entry + 3]!
        r = (decode[texture[tl]!]! * wtl + decode[texture[tr]!]! * wtr + decode[texture[bl]!]! * wbl + decode[texture[br]!]! * wbr) * light
        g = (decode[texture[tl + 1]!]! * wtl + decode[texture[tr + 1]!]! * wtr + decode[texture[bl + 1]!]! * wbl + decode[texture[br + 1]!]! * wbr) * light
        b = (decode[texture[tl + 2]!]! * wtl + decode[texture[tr + 2]!]! * wtr + decode[texture[bl + 2]!]! * wbl + decode[texture[br + 2]!]! * wbr) * light
      }

      const signedRing = geometry[entry + 4]!
      const ringLight = geometry[entry + 5]!
      const farRing = signedRing < 0 ? -signedRing * (1 - alpha) : 0
      if (farRing > 0) {
        r += ringR * ringLight * farRing
        g += ringG * ringLight * farRing
        b += ringB * ringLight * farRing
        alpha += farRing
      }
      const air = geometry[entry + 6]!
      if (air !== -1) {
        r = r * (1 - air) + airR * air
        g = g * (1 - air) + airG * air
        b = b * (1 - air) + airB * air
        alpha = alpha * (1 - air) + air
      }
      if (signedRing > 0) {
        const rings = signedRing
        r = r * (1 - rings) + ringR * ringLight * rings
        g = g * (1 - rings) + ringG * ringLight * rings
        b = b * (1 - rings) + ringB * ringLight * rings
        alpha = alpha * (1 - rings) + rings
      }

      const opacity = Math.round(255 * alpha)
      if (opacity === 0) continue
      if (rows) {
        if (firstPixel === width) firstPixel = col
        lastPixel = col
      }
      const offset = 4 * (rowPixel + col)
      pixels[offset] = toByte(r / alpha)
      pixels[offset + 1] = toByte(g / alpha)
      pixels[offset + 2] = toByte(b / alpha)
      pixels[offset + 3] = opacity
    }
    if (rows && cache && key) {
      // Outside the surface span the rings and air do not sample the texture.
      // Keep their final bytes plus the full-precision inputs to surface shading.
      if (surfaceEnd === 0) surfaceStart = surfaceEnd = Math.max(0, endX)
      const leftLength = Math.max(0, Math.min(surfaceStart, lastPixel + 1) - firstPixel)
      const rightLength = Math.max(0, lastPixel + 1 - surfaceEnd)
      const surfaceBytes = (surfaceEnd - surfaceStart) * geometryStride * Float64Array.BYTES_PER_ELEMENT
      retainedBytes += rowOverheadBytes + surfaceBytes + 4 * (leftLength + rightLength)
      if (retainedBytes <= maxGeometryBytes) {
        rows.push({
          surfaceStart,
          geometry: surfaceBytes
            ? geometry.slice((surfaceStart - startX) * geometryStride, (surfaceEnd - startX) * geometryStride)
            : emptyGeometry,
          leftStart: firstPixel,
          // Buffer.slice() aliases a caller-owned output. Copy both spans.
          left: leftLength ? new Uint8Array(pixels.subarray(4 * (rowPixel + firstPixel), 4 * (rowPixel + firstPixel + leftLength))) : undefined,
          right: rightLength ? new Uint8Array(pixels.subarray(4 * (rowPixel + surfaceEnd), 4 * (rowPixel + lastPixel + 1))) : undefined,
        })
      } else {
        rows = undefined
        cache.key = key
      }
    }
  }
  if (cache && key && rows) {
    cache.key = key
    cache.rows = rows
  }
  return pixels
}
