import {eclipseVisibility} from '../eclipse'
import {addPointFlux, addPointIrradiance} from '../pointLights'
import {CLOUD_HEIGHT_RATIO} from '../cloudImage'
// Canvas2D fallback for planet discs (docs/disc-canvas.md): the same PlanetDisc input as createPlanetDiscs, drawn
// without WebGL. Geometry is the GPU program's: a screen point p = ((x - cx) / r, (cy - y) / r) on the visible
// hemisphere is tilted by `pitch` about the screen x axis, then turned by `angle` about the body's north axis, and
// n = (sin lon cos lat, sin lat, cos lon cos lat). Strokes, the force field, the horizon and the far side therefore
// land where a hit test with that inverse puts them, at any spin and pitch.
//
// The body is shaded per sample into a small RGBA buffer, at most `samples` samples per call, and scaled into the
// caller's context. Procedural albedo and relief come from equirectangular maps cached per material and built a few
// rows per call; stroke history is baked into an equirectangular layer a bounded number of texels per call, and the
// newest strokes are evaluated per sample. Halo, corona and rings are vector gradients. The material is
// illustrative and close to, not identical with, the GPU shaders.
import {ringWidth} from '../ringProfile'
import {GLINT_ALPHA2} from '../glint'
import {checkDiscRelief} from './relief'
import {checkSurfaceImage, type SurfaceImageSource} from '../surfaceImage'
import {waterMaskFits, type DiscWaterMask} from './waterMask'
import {emptySample, sampleLens, sphereBounds} from './lens'
import {frameOf, tidalMatricesOnPlanetDisc, type Frame} from './coordinates'
export {projectOnPlanetDisc,locateOnPlanetDisc} from './coordinates'
import {RAD} from '../../core/angles'
import {clamp, mix, sampleChannel, sampleGrid, smooth} from './canvasSample'
import {discNoiseOffset, discNoiseSeed, fbm, lattice, noise, terranLevel, gpuTerranLevel, TERRAN_SEA_LEVEL} from './terrainNoise'
import {fieldLight, fieldOf, fieldSurface, sampleField, type FieldState} from './forceCanvas'
import type {PlanetDisc, PlanetDiscStroke} from '../planetDiscs'
import {StrokeHistory, rgb, strokeAngle, strokeBatch, strokeModes, strokeRect} from './strokes'
import {FRACTURE_FRONT} from '../../simulation/fractureFront'
import {createRealismPixel, deckReflectance, prepareCanvasRealism, realismAerial, realismExtent, realismSky, realismSurface, type CanvasRealism} from './canvasRealism'

export interface PlanetCanvasOptions {
  /** Animation seconds, as passed to the GPU `render(bodies, time)`; moves gas bands, clouds and lava. Default 0. */
  time?: number
  /** Most shaded samples for this call (the body and its halo). Default 32 000; clamped to 1 000..1 000 000. */
  samples?: number
  /**
   * Draw the disc's `fracture` (0.30, docs/render-0300.md §1): plates, opened joints with cooling embers and the dust
   * that fills them, from one end or both (`ends: 2`), a simplified form of the GPU shell. Default false: as in 0.29
   * the Canvas fallback ignores `fracture` and the host draws its own breakup.
   */
  fracture?: boolean
  /**
   * Scratch surface the body is shaded into before it is scaled into the caller's context (0.50). 'auto' (default)
   * keeps 0.49's: an `OffscreenCanvas` the browser may back by the GPU. 'cpu' asks for a 2D context with
   * `willReadFrequently`, which Chromium keeps in memory: drawn into a context that is itself CPU-backed (a thumbnail
   * canvas made with `willReadFrequently`), the picture never visits the GPU process, so encoding it with `toBlob`
   * does not wait for the GPU to finish other work (docs/guides/gpu.md#planet-canvas-cpu). The shaded raster is the
   * same, but Chromium composites a CPU source differently: premultiplied rounding moves about half the pixels by one
   * to four levels, and the raster's last row and column, which a GPU source blends with the cleared border, differ
   * more (measured on 136 px thumbnails in the guide). Use one kind for pictures that must compare equal.
   */
  scratch?: 'auto' | 'cpu'
}

/** A raster of a disc: user-space origin, samples across and down, and the user-space size of one sample. */
export interface DiscRaster {left: number; top: number; width: number; height: number; step: number}

export interface PlanetCanvasStats {
  /** Samples shaded by the last call. */
  samples: number
  /** Surface maps cached, and texels they hold. */
  maps: number
  texels: number
  /** Stroke histories cached and strokes baked into them so far. */
  strokeLayers: number
  baked: number
  /** ImageData buffers created for scratch surfaces since the module loaded (0.50: one per raster size, then reused). */
  imageAllocations: number
}

const TAU = 2 * Math.PI
const defaultLight = [-0.62, 0.55, 0.78] as const
const biomes: readonly PlanetDisc['biome'][] = ['ocean', 'ice', 'magma', 'forest', 'desert', 'metal', 'gas', 'crystal']
const ringAxis = [0.25224, -0.78641, 0.56384] as const
const DEFAULT_SAMPLES = 32000
/** Surface map tiers (columns; rows are half). The first is built at once, larger ones a few rows per call. */
const TIERS = [128, 256, 512] as const
const MAP_TEXELS_PER_CALL = 12288
const MAP_TEXEL_CACHE = 640000
const MAP_STRIDE = 9 // r g b, water, glow, cloud, slope x y z
const STROKE_W = 512, STROKE_H = 256
const STROKE_STRIDE = 10 // premultiplied r g b, coverage, specular, glow scale, glow floor, slope x y z
/** Stroke-texel evaluations per call while catching up on history. */
const BAKE_PER_CALL = 400000

const stats: PlanetCanvasStats = {samples: 0, maps: 0, texels: 0, strokeLayers: 0, baked: 0, imageAllocations: 0}

const finite = (value: number | undefined, fallback: number, lo: number, hi: number) =>
  clamp(Number.isFinite(value) ? value! : fallback, lo, hi)

// ---- Noise: integer-hashed value noise and fractal sums (./terrainNoise), cellular distances. ----

let cellNear = 0, cellNext = 0, cellId = 0
/** Distances to the nearest and second-nearest jittered site (cellNear, cellNext) and a hash of the nearest cell. */
function cells(x: number, y: number, z: number) {
  const fx = Math.floor(x), fy = Math.floor(y), fz = Math.floor(z)
  const ix = fx | 0, iy = fy | 0, iz = fz | 0
  let d1 = 8, d2 = 8, id = 0
  for (let k = -1; k <= 1; k++) for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const cx = ix + i, cy = iy + j, cz = iz + k
    const rx = i + .1 + .8 * lattice(cx, cy, cz) - (x - fx)
    const ry = j + .1 + .8 * lattice(cx + 17, cy, cz) - (y - fy)
    const rz = k + .1 + .8 * lattice(cx, cy - 31, cz) - (z - fz)
    const d = rx * rx + ry * ry + rz * rz
    if (d < d1) { d2 = d1; d1 = d; id = lattice(cx, cy, cz + 7) } else if (d < d2) d2 = d
  }
  cellNear = Math.sqrt(d1); cellNext = Math.sqrt(d2); cellId = id
}

// ---- Surface maps: equirectangular albedo, water, glow, cloud and relief slope per material. ----

interface MaterialSpec {
  natural: boolean
  biome: number
  star: boolean
  color: readonly number[]
  accent: readonly number[]
  shadow: readonly number[]
  scale: number
  seed: number // the GPU's uState.x
  ox: number; oy: number; oz: number
}

interface SurfaceMap {
  key: string
  width: number
  height: number
  data: Float32Array
  heights: Float32Array
  row: number
  done: boolean
  used: number
}

const maps = new Map<string, SurfaceMap>()
let mapClock = 0

function saturate3(out: number[], amount: number) {
  const l = .2126 * out[0] + .7152 * out[1] + .0722 * out[2]
  out[0] = l + (out[0] - l) * amount; out[1] = l + (out[1] - l) * amount; out[2] = l + (out[2] - l) * amount
}

function craterHeight(x: number, y: number, z: number, frequency: number, occupancy: number) {
  const px = x * frequency, py = y * frequency, pz = z * frequency
  const fx = Math.floor(px), fy = Math.floor(py), fz = Math.floor(pz)
  const cx = fx | 0, cy = fy | 0, cz = fz | 0
  if (lattice(cx + 9, cy, cz) > occupancy) return 0
  const j1 = lattice(cx + 3, cy, cz), j2 = lattice(cx, cy + 21, cz), j3 = lattice(cx, cy, cz - 14)
  const radius = .08 + .17 * j1 * j1
  const dx = px - fx - (.32 + .36 * j3), dy = py - fy - (.32 + .36 * j2), dz = pz - fz - (.32 + .36 * j1)
  const r = Math.sqrt(dx * dx + dy * dy + dz * dz) / radius
  if (r > 1.7) return 0
  const rim = Math.exp(-(r - 1) * (r - 1) * 16)
  return ((r < 1 ? .5 * (r * r - 1) : 0) + .18 * rim) * radius / frequency
}

const texel = [0, 0, 0]
/** Writes one texel's albedo (display space), water, glow and cloud at `o`, and returns its relief height. */
function surfaceTexel(m: MaterialSpec, nx: number, ny: number, nz: number, out: Float32Array, o: number, detail: number, texelAngle: number): number {
  const {color: C, accent: A, shadow: S, scale, ox, oy, oz} = m
  const octaves = 3 + detail
  const ts = 3.3 * scale
  const px = nx * ts + ox, py = ny * ts + oy, pz = nz * ts + oz
  let water = 0, glow = 0, cloud = 0, height = 0
  let tiltX = 0, tiltY = 0, tiltZ = 0
  const lat = ny, alat = Math.abs(lat)
  // One texel in noise units: networks of thin lines stay at least about a texel wide instead of vanishing.
  const texelP = ts * texelAngle

  if (m.star) {
    cells(nx * 15 * scale + ox, ny * 15 * scale + oy, nz * 15 * scale + oz)
    const granulation = smooth(0, .45, cellNext - cellNear) * (.85 + .15 * cellId)
    const spots = smooth(.66, .72, fbm(nx * 2.6 * scale + ox * 1.4 + 40, ny * 2.6 * scale + oy * 1.4 + 40, nz * 2.6 * scale + oz * 1.4 + 40, 4))
      * (1 - smooth(.45, .7, alat))
    out[o] = C[0]; out[o + 1] = C[1]; out[o + 2] = C[2]
    out[o + 3] = granulation; out[o + 4] = spots; out[o + 5] = 0
    out[o + 6] = out[o + 7] = out[o + 8] = 0
    return 0
  }

  switch (m.biome) {
    case 6: { // gas: zonal bands, sheared eddies and one oval storm
      const qx = nx * 2.2 * scale + ox, qy = ny * 2.2 * scale + oy, qz = nz * 2.2 * scale + oz
      const turbulence = fbm(qx + 2, qy * 3.2 + 2, qz + 2, 4)
      const b = (lat + .05 * (turbulence - .5)) * (5.2 + 1.4 * scale)
      const bands = .62 * noise(b, ox, .5) + .38 * noise(b * 2.7, oy, 3.5)
      const k = 4 * scale, tw = 1.6 * turbulence
      const eddy = fbm(nx * k + ox + tw, ny * 7 * k + oy + tw, nz * k + oz + tw, octaves)
      const zone = smooth(.36, .64, bands + .28 * (eddy - .5))
      const stormLat = ((m.seed * .0131) % 1 - .5) * .9, stormLon = m.seed * .37
      const sx = Math.cos(stormLat) * Math.sin(stormLon), sy = Math.sin(stormLat), sz = Math.cos(stormLat) * Math.cos(stormLon)
      const oval = Math.hypot(nx - sx, (ny - sy) * 1.9, nz - sz)
      const storm = 1 - smooth(.07, .15, oval + .03 * (eddy - .5))
      const rim = smooth(.10, .15, oval) * (1 - smooth(.15, .21, oval))
      const polar = smooth(.62, .95, alat) * .55
      for (let c = 0; c < 3; c++) {
        const belt = mix(S[c], C[c], .62)
        let v = mix(belt, mix(C[c], A[c], .6), zone) * (.86 + .28 * eddy)
        v = mix(v, mix(C[c], S[c], .25) * 1.08, storm * .8) * (1 - .18 * rim)
        texel[c] = mix(v, mix(S[c], C[c], .45), polar)
      }
      saturate3(texel, .9)
      height = .012 * (eddy + .6 * zone)
      break
    }
    case 0: case 3: { // ocean and forest worlds: coasts, shelves, moisture, ice caps and a cloud channel
      // A temporary CPU frame and the final shader must show the same continents.
      const h = m.natural ? gpuTerranLevel(px, py, pz, texelP) : terranLevel(px, py, pz, octaves)
      const ocean = m.biome === 0
      const elev = h - (ocean ? TERRAN_SEA_LEVEL.ocean : TERRAN_SEA_LEVEL.forest)
      water = 1 - smooth(-.003, .003, elev)
      const depth = Math.sqrt(smooth(0, .13, -elev))
      const moisture = noise(px * 1.1 + 41, py * 1.1 + 41, pz * 1.1 + 41) + .30 * (1 - smooth(.10, .35, alat))
        - .22 * smooth(.18, .30, alat) * (1 - smooth(.42, .55, alat))
      const highland = smooth(.05, .16, elev)
      const grain = .84 + .3 * noise(px * 9 - 2, py * 9 - 2, pz * 9 - 2)
      const snow = smooth(.80, .90, alat + .22 * highland + .08 * (noise(px * 4, py * 4, pz * 4) - .5))
      const lushT = smooth(.38, .62, moisture), beach = (1 - smooth(0, .012, elev)) * .6
      const shallowTint = [.10, .33, .38], deepTint = [.03, .12, .18], dryTint = [.62, .53, .38], rockTint = [.42, .38, .34]
      for (let c = 0; c < 3; c++) {
        const shallow = ocean ? mix(C[c], A[c], .3) : mix(C[c] * .55, shallowTint[c], .6)
        const deep = ocean ? mix(S[c], C[c], .25) * .62 : mix(S[c] * .5, deepTint[c], .6)
        const sea = mix(shallow, deep, depth)
        const lush = ocean ? A[c] * [.46, .62, .34][c] : C[c] * .78
        const dry = ocean ? dryTint[c] : mix(C[c], [.58, .52, .34][c], .55)
        let land = mix(mix(dry, lush, lushT), mix(rockTint[c], S[c], .3), highland * .7) * grain
        land = mix(land, dry * 1.12, beach)
        texel[c] = mix(mix(land, sea, water), [.90, .94, .97][c], snow)
      }
      const cx = nx * 2.3 * scale + ox * 1.7 + 30, cy = ny * 2.3 * scale * 1.7 + oy * 1.7 + 30, cz = nz * 2.3 * scale + oz * 1.7 + 30
      const ux = cx + 1.2 * fbm(cx * 1.1 + 1.7, cy * 1.1 + 1.7, cz * 1.1 + 1.7, 3)
      const uy = cy + 1.2 * fbm(cx * 1.1 + 9.2, cy * 1.1 + 9.2, cz * 1.1 + 9.2, 3)
      const uz = cz + 1.2 * fbm(cx * 1.1 - 4.4, cy * 1.1 - 4.4, cz * 1.1 - 4.4, 3)
      const cn = fbm(ux * 1.3, uy * 1.3, uz * 1.3, octaves) + .05 * (alat - .3) - .04 * smooth(.15, .3, alat)
      cloud = smooth(.53, .73, cn)
      height = (1 - water) * (.012 + .05 * highland) * h
      water *= 1 - snow
      break
    }
    case 1: { // ice: bright plains, darker chaos and stained lineae
      const h = fbm(px, py, pz, octaves)
      const tone = fbm(px * .7 + 9, py * .7 + 9, pz * .7 + 9, 3)
      const l1 = Math.abs(noise(px * 1.6 + h * 1.2, py * 1.6, pz * 1.6) - .5)
      const l2 = Math.abs(noise(px * 3.1 - 13 + h, py * 3.1 - 13 + h, pz * 3.1 - 13 + h) - .5)
      const width = Math.max(.006 + .012 / (1 + detail), .7 * texelP)
      const lines = clamp((1 - smooth(0, width * 1.6, l1)) * .8 + (1 - smooth(0, width, l2)) * .5, 0, 1)
      const stain = [.48, .30, .20]
      for (let c = 0; c < 3; c++) {
        let v = mix(C[c], A[c], .15 + .7 * smooth(.35, .7, h))
        v = mix(v, mix(S[c], C[c], .55), smooth(.55, .75, tone) * .5)
        texel[c] = mix(v, mix(S[c], stain[c], .35), lines * .5)
      }
      saturate3(texel, .9)
      height = .018 * h - .006 * lines
      break
    }
    case 7: { // crystal: facets with seams and a soft glow in them
      const body = fbm(px * .8 + 3, py * .8 + 3, pz * .8 + 3, 4)
      cells(px * .95 + .35 * body, py * .95 + .35 * body, pz * .95 + .35 * body)
      const seam = (cellNext - cellNear) / Math.max(1, 3 * texelP / .03), f1 = cellId
      const idInt = (cellId * 1e6) | 0, f2 = lattice(idInt, 3, 5), f3 = lattice(idInt, 9, 1)
      // Flat facets: a constant tilt per cell, as the GPU material's facet slope.
      tiltX = (f1 - .5) * .42; tiltY = (f2 - .5) * .42; tiltZ = (f3 - .5) * .42
      for (let c = 0; c < 3; c++) {
        let v = mix(S[c], C[c], .35 + .55 * smooth(.3, .7, body))
        v = mix(v, mix(C[c], A[c], f2), .25 + .3 * f1)
        texel[c] = v * (.86 + .14 * smooth(0, .09, seam))
      }
      saturate3(texel, .88)
      glow = (1 - smooth(0, .03, seam)) * .18 * smooth(.5, .85, body + .3 * f1)
      height = .02 * smooth(0, .05, seam)
      break
    }
    case 2: { // magma: dark crust plates, glowing seams and lava lakes
      const h = fbm(px, py, pz, octaves)
      const bx = noise(px * 1.3, py * 1.3, pz * 1.3) - .5, by = noise(px * 1.3 + 7, py * 1.3 + 7, pz * 1.3 + 7) - .5
      const bz = noise(px * 1.3 - 5, py * 1.3 - 5, pz * 1.3 - 5) - .5
      cells(px * 1.05 + 1.1 * bx, py * 1.05 + 1.1 * by, pz * 1.05 + 1.1 * bz)
      const seam = cellNext - cellNear
      const crack = (1 - smooth(0, Math.max(.025 + .04 * noise(px * 4, py * 4, pz * 4), .5 * texelP), seam)) * smooth(.2, .6, noise(px * 2.2 + 9, py * 2.2 + 9, pz * 2.2 + 9))
      const lake = 1 - smooth(.30, .36, h)
      const heat = Math.max(crack, lake) * (.65 + .35 * noise(px * 6 + 3, py * 6 + 3, pz * 6 + 3))
      const grain = .7 + .5 * noise(px * 12, py * 12, pz * 12)
      for (let c = 0; c < 3; c++) {
        const crust = mix(S[c] * .45, C[c] * .5, smooth(.3, .7, h)) * grain
        texel[c] = mix(crust, crust * .35, heat)
      }
      saturate3(texel, .85)
      glow = heat
      height = .04 * h * (1 - heat)
      break
    }
    default: { // desert, metal and other rock: relief, dark plains and craters
      const h = fbm(px, py, pz, octaves)
      const maria = smooth(.46, .62, fbm(px * .55 + 21, py * .55 + 21, pz * .55 + 21, 3))
      const desert = m.biome === 4
      const f = Math.sqrt(scale)
      const crater = craterHeight(nx + ox * .01, ny + oy * .01, nz + oz * .01, 4.5 * f, .7)
        + .8 * craterHeight(-.8 * ny - .6 * nz + 3.7, .8 * nx + .36 * ny - .48 * nz, .6 * nx - .48 * ny + .64 * nz, 10 * f, .65)
        + .6 * craterHeight(nz - 6.1, nx, ny, 22 * f, .6)
      const cratering = desert ? .35 : 1
      const streaks = desert ? noise(px * 2 + 3 * h, py * 9, pz * 2) : 0
      for (let c = 0; c < 3; c++) {
        let v = mix(S[c], C[c], .4 + .75 * h)
        v = desert ? mix(v, A[c], .12 + .35 * smooth(.45, .7, h) + .12 * (streaks - .5)) : mix(v, A[c], .18 * smooth(.5, .75, h))
        texel[c] = mix(v, S[c] * .9, maria * (desert ? .3 : .45)) * (1 + 3 * cratering * crater * f)
      }
      saturate3(texel, .85)
      height = .03 * h + 1.6 * cratering * crater
    }
  }
  out[o] = texel[0]; out[o + 1] = texel[1]; out[o + 2] = texel[2]
  out[o + 3] = water; out[o + 4] = glow; out[o + 5] = cloud
  out[o + 6] = tiltX; out[o + 7] = tiltY; out[o + 8] = tiltZ
  return height
}

function materialOf(disc: PlanetDisc): MaterialSpec {
  const seed = discNoiseSeed(disc.seed)
  const [ox, oy, oz] = discNoiseOffset(seed)
  return {
    natural: disc.natural === true,
    biome: Math.max(0, biomes.indexOf(disc.biome)),
    star: Boolean(disc.emissive),
    color: rgb(disc.color, 0x235886), accent: rgb(disc.accent, 0xa9e7f2), shadow: rgb(disc.shadow, 0x09131f),
    scale: finite(disc.textureScale, 1, .1, 8), seed, ox, oy, oz,
  }
}

function materialKey(disc: PlanetDisc, m: MaterialSpec) {
  return `${m.natural && !m.star && (m.biome===0||m.biome===3)?'n':''}${m.star ? 's' : m.biome}|${m.seed}|${disc.color}|${disc.accent}|${disc.shadow}|${m.scale}`
}

/** Builds rows of `map` within `budget` texels, then its relief slopes. Returns texels spent. */
function buildMap(map: SurfaceMap, m: MaterialSpec, budget: number) {
  const {width: W, height: H, data, heights} = map
  const detail = W >= 512 ? 2 : W >= 256 ? 1 : 0
  let spent = 0
  while (map.row < H && spent < budget) {
    const y = map.row++
    const lat = ((y + .5) / H - .5) * Math.PI
    const cl = Math.cos(lat), sl = Math.sin(lat)
    for (let x = 0; x < W; x++) {
      const lon = ((x + .5) / W - .5) * TAU
      const i = y * W + x
      heights[i] = surfaceTexel(m, Math.sin(lon) * cl, sl, Math.cos(lon) * cl, data, i * MAP_STRIDE, detail, TAU / W)
    }
    spent += W
  }
  if (map.row < H || map.done) return spent
  // Body-fixed slope from central differences per radian of arc; the S axis wraps, rows clamp at the poles.
  for (let y = 0; y < H; y++) {
    const lat = ((y + .5) / H - .5) * Math.PI
    const cl = Math.cos(lat), sl = Math.sin(lat)
    const dLon = TAU / W * Math.max(cl, .05) * 2, dLat = Math.PI / H * 2
    const up = Math.min(H - 1, y + 1) * W, down = Math.max(0, y - 1) * W, row = y * W
    for (let x = 0; x < W; x++) {
      const lon = ((x + .5) / W - .5) * TAU
      const so = Math.sin(lon), co = Math.cos(lon)
      const gE = (heights[row + (x + 1) % W] - heights[row + (x + W - 1) % W]) / dLon
      const gN = (heights[up + x] - heights[down + x]) / dLat
      const o = (row + x) * MAP_STRIDE
      data[o + 6] = clamp(data[o + 6] + gE * co - gN * sl * so, -.6, .6)
      data[o + 7] = clamp(data[o + 7] + gN * cl, -.6, .6)
      data[o + 8] = clamp(data[o + 8] - gE * so - gN * sl * co, -.6, .6)
    }
  }
  map.done = true
  return spent + W * H / 8
}

function mapFor(disc: PlanetDisc, m: MaterialSpec, wantColumns: number): SurfaceMap {
  const key = materialKey(disc, m)
  mapClock++
  let tier = 0
  while (tier < TIERS.length - 1 && TIERS[tier] < wantColumns) tier++
  let best: SurfaceMap | undefined
  let budget = MAP_TEXELS_PER_CALL
  for (let t = 0; t <= tier; t++) {
    const W = TIERS[t], id = `${key}|${W}`
    let map = maps.get(id)
    if (!map) {
      if (t > 0 && best && !best.done) break
      map = {key: id, width: W, height: W / 2, data: new Float32Array(W * W / 2 * MAP_STRIDE), heights: new Float32Array(W * W / 2),
        row: 0, done: false, used: mapClock}
      maps.set(id, map)
    }
    map.used = mapClock
    if (!map.done) budget -= buildMap(map, m, t === 0 ? Infinity : budget)
    if (map.done) best = map
    if (!map.done || budget <= 0) break
  }
  evictMaps()
  return best!
}

function evictMaps() {
  let texels = 0
  for (const map of maps.values()) texels += map.width * map.height
  if (texels <= MAP_TEXEL_CACHE) return
  const order = [...maps.values()].sort((a, b) => a.used - b.used)
  for (const map of order) {
    if (texels <= MAP_TEXEL_CACHE || map.used === mapClock) break
    maps.delete(map.key)
    texels -= map.width * map.height
  }
}

// ---- Strokes: baked history plus the newest strokes per sample, with the GPU's compositing. ----

/** Baked channels, and one flag per 8 x 8 texel block that any baked stroke may have touched. */
interface StrokeLayer {data: Float32Array; blocks: Uint8Array}
const BLOCK_W = STROKE_W >> 3, BLOCK_H = STROKE_H >> 3

function clearLayer(layer: StrokeLayer) {
  layer.data.fill(0)
  layer.blocks.fill(0)
  for (let i = 5; i < layer.data.length; i += STROKE_STRIDE) layer.data[i] = 1
}

// 0.48: made on the first stroke, not at module load, so that the cache functions and the stats carry no stroke code.
let strokeHistory: StrokeHistory<StrokeLayer> | undefined
const strokeLog = () => strokeHistory ??= new StrokeHistory<StrokeLayer>({
  create() {
    const layer = {data: new Float32Array(STROKE_W * STROKE_H * STROKE_STRIDE), blocks: new Uint8Array(BLOCK_W * BLOCK_H)}
    clearLayer(layer)
    stats.strokeLayers++
    return layer
  },
  release() { stats.strokeLayers-- },
}, {live: strokeBatch, keep: strokeBatch / 2, idle: 120})
let frameOpen = false

function drawable(stroke: PlanetDiscStroke | undefined): stroke is PlanetDiscStroke {
  return !!stroke && [stroke.lon, stroke.lat, stroke.radius, stroke.strength].every(Number.isFinite)
    && stroke.strength > 0 && Math.abs(stroke.lat) <= 90 && strokeModes.includes(stroke.mode)
}

/** Packs a stroke as centre xyz, edge cosine, colour rgb, strength and mode code. */
function packStroke(stroke: PlanetDiscStroke, out: Float64Array, o: number) {
  const lon = (stroke.lon % 360) * RAD, lat = stroke.lat * RAD, cl = Math.cos(lat)
  const [r, g, b] = rgb(stroke.color, 0xffffff)
  const mode = strokeModes.indexOf(stroke.mode)
  const ice = mode === 3
  out[o] = Math.sin(lon) * cl; out[o + 1] = Math.sin(lat); out[o + 2] = Math.cos(lon) * cl
  out[o + 3] = Math.cos(strokeAngle(stroke))
  out[o + 4] = ice ? mix(r, .77, .4) : r; out[o + 5] = ice ? mix(g, .92, .4) : g; out[o + 6] = ice ? mix(b, 1, .4) : b
  out[o + 7] = clamp(stroke.strength, 0, 1); out[o + 8] = mode
}

/** Folds packed stroke `o` into the layer accumulator `acc` (STROKE_STRIDE channels) at body-fixed n. */
function applyStroke(s: Float64Array, o: number, nx: number, ny: number, nz: number, acc: Float64Array) {
  const d = nx * s[o] + ny * s[o + 1] + nz * s[o + 2], edge = s[o + 3]
  if (d <= edge) return false
  const extent = (1 - edge) * .53
  const t = Math.min(1, (d - edge) / extent)
  const strength = s[o + 7], mode = s[o + 8]
  const amount = t * t * (3 - 2 * t) * strength
  const relief = (mode === 0 ? .083 : mode === 1 ? -.105 : .028) * strength * 6 * t * (1 - t) / extent
  acc[7] += relief * (s[o] - nx * d); acc[8] += relief * (s[o + 1] - ny * d); acc[9] += relief * (s[o + 2] - nz * d)
  const mask = mode <= 1 ? amount * .44 : amount, keep = 1 - mask
  acc[0] = acc[0] * keep + s[o + 4] * mask; acc[1] = acc[1] * keep + s[o + 5] * mask; acc[2] = acc[2] * keep + s[o + 6] * mask
  acc[3] = acc[3] * keep + mask
  acc[4] = acc[4] * keep + (mode === 3 ? .7 : .21) * mask
  if (mode === 4) acc[6] = Math.max(acc[6], .75 * amount)
  else { acc[5] *= 1 - mask * .85; acc[6] *= 1 - mask * .85 }
  return true
}

const bakeStroke = new Float64Array(9), bakeAcc = /* @__PURE__ */ new Float64Array(STROKE_STRIDE)
/** Bakes strokes[from, to) into the layer while the texel budget lasts; returns the first stroke not baked. */
function bakeStrokes(layer: StrokeLayer, strokes: readonly PlanetDiscStroke[], from: number, to: number, budget: number) {
  const data = layer.data
  let i = from
  for (; i < to; i++) {
    const stroke = strokes[i]
    const rect = strokeRect(stroke, STROKE_W, STROKE_H)
    if (!rect || !drawable(stroke)) continue
    const cost = (rect.x1 - rect.x0) * (rect.y1 - rect.y0)
    if (cost > budget && i > from) break
    budget -= cost
    packStroke(stroke, bakeStroke, 0)
    for (let by = rect.y0 >> 3; by <= (rect.y1 - 1) >> 3; by++) layer.blocks.fill(1, by * BLOCK_W + (rect.x0 >> 3), by * BLOCK_W + ((rect.x1 - 1) >> 3) + 1)
    for (let y = rect.y0; y < rect.y1; y++) {
      const lat = ((y + .5) / STROKE_H - .5) * Math.PI, cl = Math.cos(lat), sl = Math.sin(lat)
      for (let x = rect.x0; x < rect.x1; x++) {
        const lon = ((x + .5) / STROKE_W - .5) * TAU
        const o = (y * STROKE_W + x) * STROKE_STRIDE
        for (let k = 0; k < STROKE_STRIDE; k++) bakeAcc[k] = data[o + k]
        if (applyStroke(bakeStroke, 0, Math.sin(lon) * cl, sl, Math.cos(lon) * cl, bakeAcc))
          for (let k = 0; k < STROKE_STRIDE; k++) data[o + k] = bakeAcc[k]
      }
    }
  }
  stats.baked += i - from
  return i
}

/** Baked layer and live strokes for one draw. */
function strokesFor(strokes: readonly PlanetDiscStroke[] | undefined, live: Float64Array) {
  if (!strokes || !strokes.length) return {layer: undefined, count: 0}
  if (!frameOpen) {
    // Draws in one synchronous pass share a frame, so histories of discs drawn together are not confused.
    frameOpen = true
    strokeLog().begin()
    queueMicrotask(() => { frameOpen = false; strokeLog().end() })
  }
  const plan = strokeLog().plan(strokes)
  let layer: StrokeLayer | undefined
  let first = plan.live
  if (plan.entry) {
    layer = plan.entry.handle
    if (plan.bake) {
      if (plan.bake.reset) clearLayer(layer)
      const done = bakeStrokes(layer, strokes, plan.bake.from, plan.bake.to, BAKE_PER_CALL)
      plan.entry.ledger.record(strokes, done)
      first = Math.max(done, strokes.length - strokeBatch)
    }
    if (!plan.entry.ledger.count) layer = undefined
  }
  let count = 0
  for (let i = first; i < strokes.length && count < strokeBatch; i++) {
    if (!drawable(strokes[i])) continue
    packStroke(strokes[i], live, count++ * 9)
  }
  return {layer, count}
}

// ---- Rasterising. ----

interface Prepared {
  disc: PlanetDisc
  frame: Frame
  map?: SurfaceMap
  image?: ImageData
  /** Explicit open water for `image`, sampled at its own (full) resolution. */
  water?: DiscWaterMask
  material: MaterialSpec
  light: readonly [number, number, number]
  atmosphere: number
  time: number
  layer?: StrokeLayer
  live: Float64Array
  liveCount: number
  field?: FieldState
  halo: number
  /** The fracture to draw (only with `options.fracture`), direction normalised, progress clamped. */
  fracture?: {x: number; y: number; z: number; progress: number; ends: number}
  seedJitter: number
  /** The physical variant (0.49), for a non-emissive disc with `realism`. */
  realism?: CanvasRealism
}

function unitLight(light: PlanetDisc['light']): [number, number, number] {
  const vector = light ?? defaultLight
  const length = Math.hypot(...vector)
  const [x, y, z] = length > 0 && Number.isFinite(length) ? vector : defaultLight
  const norm = Math.hypot(x, y, z)
  return [x / norm, y / norm, z / norm]
}

function valid(disc: PlanetDisc) {
  return [disc.x, disc.y, disc.radius, disc.angle, disc.seed].every(Number.isFinite) && disc.radius > 0
}

/** Outer extent of the shaded raster in radii: the body and its limb halo. */
function haloOf(disc: PlanetDisc) {
  if (disc.emissive) return 1
  const atmosphere = finite(disc.atmosphere, .48, 0, 1)
  const halo = atmosphere > 0 ? 1 + Math.min(.38, 6 * (.011 + .03 * atmosphere)) : 1
  // The physical sky reaches the top of its shell (0.49).
  return disc.realism?.air ? Math.max(halo, realismExtent(disc.realism)) : halo
}

function prepare(disc: PlanetDisc, step: number, options: PlanetCanvasOptions): Prepared {
  const material = materialOf(disc)
  const live = new Float64Array(strokeBatch * 9)
  const {layer, count} = strokesFor(disc.strokes, live)
  const image = disc.surfaceImage && !material.star ? canvasPixels(disc.surfaceImage) ?? undefined : undefined
  // Like the GPU program, a mask applies only beside the image of exactly its size; otherwise the colour rule.
  const water = image && disc.surfaceWater && waterMaskFits(disc.surfaceWater, disc.surfaceImage!) ? disc.surfaceWater : undefined
  return {
    disc, frame: frameOf(disc), material,
    image, water, map: image && disc.opaqueSurface ? undefined : mapFor(disc, material, 2 * Math.PI * disc.radius / Math.max(step, 1e-6) / 1.6),
    light: unitLight(disc.light), atmosphere: finite(disc.atmosphere, .48, 0, 1),
    time: Number.isFinite(options.time) ? options.time! % 62832 : 0,
    layer, live, liveCount: count, field: fieldOf(disc), halo: haloOf(disc),
    fracture: options.fracture ? fractureOf(disc) : undefined, seedJitter: discNoiseSeed(disc.seed),
    realism: disc.realism && !disc.emissive && !material.star ? prepareCanvasRealism(disc.realism, unitLight(disc.light), disc.eclipse) : undefined,
  }
}

const aces = (c: number) => {
  c = c > 0 ? c : 0
  return Math.sqrt(clamp(c * (2.51 * c + .03) / (c * (2.43 * c + .59) + .14), 0, 1))
}

let images = new WeakMap<SurfaceImageSource, ImageData | null>()
const imageColor = new Float64Array(4), waterSample = new Float64Array(1)
function canvasPixels(source: SurfaceImageSource) {
  if (images.has(source)) return images.get(source)
  const [width] = checkSurfaceImage(source)
  const w = Math.min(width,2048), h = w/2
  try {
    const canvas = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(w,h) : document.createElement('canvas')
    canvas.width=w; canvas.height=h
    const ctx = canvas.getContext('2d') as Scratch['ctx'] | null
    if (!ctx) return
    ctx.drawImage(source,0,0,w,h)
    const image = ctx.getImageData(0,0,w,h)
    images.set(source,image)
    return image
  } catch {images.set(source,null)}
}
/** Same thin-shell intersection and transfer as cloudImageGLSL. */
function skyCover(layer:ImageData, x:number,y:number,z:number, ray:number[], eyePoint:boolean) {
  let dx=ray[0],dy=ray[1],dz=ray[2]
  if(eyePoint){
    dx-=x;dy-=y;dz-=z
    const len=Math.sqrt(dx*dx+dy*dy+dz*dz)||1
    dx/=len;dy/=len;dz/=len
  }
  const mu=Math.max(0,x*dx+y*dy+z*dz)
  const h2=CLOUD_HEIGHT_RATIO*(2+CLOUD_HEIGHT_RATIO)
  const t=h2/(Math.sqrt(mu*mu+h2)+mu)
  x+=dx*t;y+=dy*t;z+=dz*t
  sampleGrid(layer.data,layer.width,layer.height,4,Math.atan2(x,z),-Math.atan2(y,Math.sqrt(x*x+z*z)),imageColor)
  const v=(.2126*imageColor[0]+.7152*imageColor[1]+.0722*imageColor[2])/255
  return smooth(.055,1,v<=.04045?Math.sqrt(v/12.92):Math.pow((v+.055)/1.055,1.2))*imageColor[3]/255
}
const surface = /* @__PURE__ */ new Float64Array(MAP_STRIDE), layerAcc = /* @__PURE__ */ new Float64Array(STROKE_STRIDE)
const lit = new Float64Array(3)
const pointRgb = new Float64Array(3)

/** Biome specular weight and roughness for dry ground; water raises one and lowers the other. */
const dryGloss = [[.03, .75], [.22, .4], [.06, .55], [.03, .75], [.04, .8], [.12, .5], [.015, .9], [.55, .26]]

/**
 * Shades `raster` into `out` (non-premultiplied RGBA bytes, width * height * 4), sampling at each sample centre.
 * Returns the number of samples shaded. `drawPlanetCanvas` calls it; from 0.50 it is public (`./gpu/planet-discs`), so
 * a host can shade a disc on the CPU and encode the bytes without any canvas (docs/guides/gpu.md#planet-canvas-cpu).
 * Rings and a star's corona are vector drawing of `drawPlanetCanvas` and are not in the raster.
 */
export function rasterPlanetDisc(disc: PlanetDisc, raster: DiscRaster, out: Uint8ClampedArray, options: PlanetCanvasOptions = {}) {
  out.fill(0, 0, raster.width * raster.height * 4)
  if (!valid(disc)) return 0
  if (disc.requireSurfaceImage && (!disc.surfaceImage || !canvasPixels(disc.surfaceImage))) return 0
  const p = prepare(disc, raster.step, options)
  return shade(p, raster, out)
}

function bodyToWorld(frame:Prepared['frame'], x:number,y:number,z:number,out:Float64Array) {
  const {ca,sa,cp,sp} = frame, front = ca*z + sa*x
  out[0] = ca*x - sa*z
  out[1] = cp*y - sp*front
  out[2] = sp*y + cp*front
}

function reliefNormal(frame:Prepared['frame'], nx:number,ny:number,nz:number, x:number,y:number,z:number,out:Float64Array) {
  const d = x*nx + y*ny + z*nz
  const a=nx-clamp(x - nx*d, -.45,.45), b=ny-clamp(y - ny*d, -.45,.45), c=nz-clamp(z - nz*d, -.45,.45)
  const length = Math.sqrt(a*a + b*b + c*c) || 1
  bodyToWorld(frame, a/length,b/length,c/length, out)
}

function shade(P: Prepared, raster: DiscRaster, out: Uint8ClampedArray) {
  const {disc, frame: {ca, sa, cp, sp}, map, material: M, atmosphere, time, layer, live, liveCount, field} = P
  const {x: cx, y: cy, radius: R,lens} = disc
  // sampleLens reports a world normal for the material, a view normal for eclipses.
  // Rotate light and halfway into that same world frame before the pixel loop.
  const [sxLight,syLight,szLight]=P.light
  const inWorld=(x:number,y:number,z:number)=>lens?lens.axes.map(([a,b,c])=>a*x+b*y+c*z):[x,y,z]
  const [lx,ly,lz]=inWorld(sxLight,syLight,szLight)
  const image=P.image
  const weather=disc.cloudImage && canvasPixels(disc.cloudImage)
  const relief=disc.relief && checkDiscRelief(disc.relief)
  const toLocal=(x:number,y:number,z:number)=>{
    const f=cp*z-sp*y
    return [ca*x+sa*f,cp*y+sp*z,ca*f-sa*x]
  }
  const sunRay=weather?toLocal(lx,ly,lz):undefined
  // The perspective eye is a fixed point in local radii. For the orthographic
  // case keep a direction, so the same footprint works on the whole disc.
  let eyeRay:number[]|undefined
  if(weather){
    if(lens){
      const [x,y,z]=lens.center
      const eye=lens.axes.map(([a,b,c])=>-(a*x+b*y+c*z))
      eyeRay=toLocal(eye[0],eye[1],eye[2])
    }else eyeRay=toLocal(0,0,1)
  }
  const sample=emptySample()
  const star = M.star, biome = M.biome
  const px = raster.step / R
  const lin = (c: number) => c * c
  const C = M.color, A = M.accent, S = M.shadow
  // Sky tint (linear) for the limb halo and haze.
  const skyBase = [0, 1, 2].map(c => mix(C[c], A[c], .5))
  const skyLuma = .2126 * skyBase[0] + .7152 * skyBase[1] + .0722 * skyBase[2]
  const sky = skyBase.map(c => lin(mix(skyLuma, c, .8)))
  const accentLin = A.map(lin), colorLin = C.map(lin), shadowLin = S.map(lin)
  const hzl = Math.hypot(sxLight, syLight, szLight + 1)||1
  const [hx,hy,hz]=inWorld(sxLight/hzl,syLight/hzl,(szLight+1)/hzl)
  const [ex,ey,ez]=inWorld(0,0,1)
  const fresnelBase = .96 * Math.pow(1 - Math.max((szLight+1)/hzl, 0), 5)
  const [dSpec, dRough] = dryGloss[biome]
  const wrap = .04 + .10 * atmosphere + (biome === 6 ? .08 : biome === 1 ? .05 : 0)
  const cloudScale = (biome === 0 || biome === 3) && atmosphere > .02 ? clamp(atmosphere * 2.2, 0, 1) * .9 : 0
  const reach = .011 + .03 * atmosphere
  const backlit = Math.pow(Math.max(0, -szLight), 2)
  const haloLimit = P.halo
  const bandDrift = biome === 6 ? time * .004 : 0, cloudDrift = time * .006
  const detailOn = map && R / raster.step * 2 * Math.PI / map.width > 2.5 // finer than the map: add per-sample grain
  const detailFreq = map ? 3.3 * M.scale * map.width / 32 : 0
  const sun = [0, 0, 0]
  const normal = new Float64Array(3), wave = field?.wave
  const cloudTint = [0, 1, 2].map(c => lin(mix(.96, A[c], .1)))
  // Live strokes per 16 x 16 sample tile: a cap of angular radius a stays within 2 R sin(a / 2) of its centre's
  // projection, so a sample outside every such circle cannot be touched.
  const tilesX = (raster.width + 15) >> 4, tilesY = (raster.height + 15) >> 4
  const tileCount = new Uint8Array(liveCount ? tilesX * tilesY : 0)
  const tileList = new Uint8Array(liveCount ? tilesX * tilesY * strokeBatch : 0)
  // Every live stroke is tested per sample under a lens or a tidal figure, whose outlines the tiles do not follow.
  const figure = tidalMatricesOnPlanetDisc(disc)
  const allStrokes = !!lens || !!figure
  for (let s = 0; !allStrokes && s < liveCount; s++) {
    const o = s * 9, sinA = Math.sqrt(Math.max(0, 1 - live[o + 3] * live[o + 3]))
    const tx = ca * live[o] - sa * live[o + 2], tz = sa * live[o] + ca * live[o + 2]
    const vy = cp * live[o + 1] - sp * tz, depth = sp * live[o + 1] + cp * tz
    if (depth < -sinA - .01) continue
    const reachPx = R * 2 * Math.sqrt(Math.max(0, (1 - live[o + 3]) / 2)) + 2 * raster.step
    const x = cx + R * tx, y = cy - R * vy
    const i0 = Math.max(0, Math.floor((x - reachPx - raster.left) / raster.step) >> 4), i1 = Math.min(tilesX - 1, Math.floor((x + reachPx - raster.left) / raster.step) >> 4)
    const j0 = Math.max(0, Math.floor((y - reachPx - raster.top) / raster.step) >> 4), j1 = Math.min(tilesY - 1, Math.floor((y + reachPx - raster.top) / raster.step) >> 4)
    for (let tj = j0; tj <= j1; tj++) for (let ti = i0; ti <= i1; ti++) {
      const t = tj * tilesX + ti
      tileList[t * strokeBatch + tileCount[t]++] = s
    }
  }
  let samples = 0
  // Tidal figure (0.30): the ray through the closest point toward the eye, in the unit-sphere space of the figure.
  const F = figure?.forward, Fi = figure?.inverse
  const toBody = (x: number, y: number, z: number, out: Float64Array, o: number) => {
    const ty = cp * y + sp * z, tz = cp * z - sp * y
    out[o] = ca * x + sa * tz; out[o + 1] = ty; out[o + 2] = ca * tz - sa * x
  }
  const ray = new Float64Array(6), unitHit = new Float64Array(3), worldEye = new Float64Array(3), hit = new Float64Array(3), hitNormal = new Float64Array(3)
  const toEclipseAxes = (v: Float64Array) => {
    // World axes to the camera axes the eclipse and point lights use under a lens (the transpose of lens.axes).
    if (!lens) return
    const [A, B, C] = lens.axes, x = v[0], y = v[1], z = v[2]
    v[0] = x * A[0] + y * B[0] + z * C[0]; v[1] = x * A[1] + y * B[1] + z * C[1]; v[2] = x * A[2] + y * B[2] + z * C[2]
  }
  const broken = P.fracture
  const shell = new Float64Array(4)
  // Point sources that also light the clouds and the air (0.30).
  const pointLayers = disc.pointLights?.layers ? disc.pointLights : undefined
  const deckRgb = new Float64Array(3)
  // The physical variant (0.49): per-sample inputs, the deck height, and the air's top for the observer.
  const RZ = P.realism, rp = RZ && createRealismPixel(), skyRgb = new Float64Array(3)
  const deckH = RZ?.cloud ? RZ.cloud[2] : 0, airTop = RZ?.air ? RZ.air.top : 0
  const deckRay = new Float64Array(3)

  for (let j = 0; j < raster.height; j++) {
    const sy = raster.top + (j + .5) * raster.step
    const rowY = (cy - sy) / R
    for (let i = 0; i < raster.width; i++) {
      const sx = raster.left + (i + .5) * raster.step
      if(lens&&!sampleLens(lens,sx,sy,sample))continue
      const pxv = lens?sample.dx:(sx - cx) / R, py=lens?sample.dy:rowY
      let d2 = pxv * pxv + py * py
      if (F && Fi) {
        let ox = pxv, oy = py, oz = 0, ex = 0, ey = 0, ez = 1
        if (lens) {
          const [A, B, C] = lens.axes
          ox = A[0] * sample.ox + A[1] * sample.oy + A[2] * sample.oz; oy = B[0] * sample.ox + B[1] * sample.oy + B[2] * sample.oz; oz = C[0] * sample.ox + C[1] * sample.oy + C[2] * sample.oz
          ex = A[0] * sample.ix + A[1] * sample.iy + A[2] * sample.iz; ey = B[0] * sample.ix + B[1] * sample.iy + B[2] * sample.iz; ez = C[0] * sample.ix + C[1] * sample.iy + C[2] * sample.iz
        }
        worldEye[0] = ex; worldEye[1] = ey; worldEye[2] = ez
        toBody(ox, oy, oz, ray, 0); toBody(ex, ey, ez, ray, 3)
        const ux = Fi[0] * ray[0] + Fi[3] * ray[1] + Fi[6] * ray[2], uy = Fi[1] * ray[0] + Fi[4] * ray[1] + Fi[7] * ray[2], uz = Fi[2] * ray[0] + Fi[5] * ray[1] + Fi[8] * ray[2]
        let vx = Fi[0] * ray[3] + Fi[3] * ray[4] + Fi[6] * ray[5], vy = Fi[1] * ray[3] + Fi[4] * ray[4] + Fi[7] * ray[5], vz = Fi[2] * ray[3] + Fi[5] * ray[4] + Fi[8] * ray[5]
        const vl = Math.hypot(vx, vy, vz) || 1
        vx /= vl; vy /= vl; vz /= vl
        const along = ux * vx + uy * vy + uz * vz
        const cx0 = ux - vx * along, cy0 = uy - vy * along, cz0 = uz - vz * along
        d2 = cx0 * cx0 + cy0 * cy0 + cz0 * cz0
        // The visible point of the unit sphere, or the limb outside it.
        const out = d2 > 1 ? 1 / Math.sqrt(d2) : 1, rise = d2 > 1 ? 0 : Math.sqrt(1 - d2)
        unitHit[0] = cx0 * out + vx * rise; unitHit[1] = cy0 * out + vy * rise; unitHit[2] = cz0 * out + vz * rise
      }
      if (d2 > haloLimit * haloLimit) continue
      samples++
      const rr = Math.sqrt(d2)
      const cover = 1 - smooth(1 - .7 * px, 1 + .7 * px, rr)
      let hr = 0, hg = 0, hb = 0, ha = 0
      // Lens geometry for the air: the eye direction and its distance from the ray's closest point.
      const along = RZ && lens ? -(lens.center[0] * sample.ix + lens.center[1] * sample.iy + lens.center[2] * sample.iz) : 0
      if (RZ) {
        if (RZ.air && !star && rr > 1 - 2 * px && rr < airTop) {
          const ex0 = lens ? sample.ix : 0, ey0 = lens ? sample.iy : 0, ez0 = lens ? sample.iz : 1, reach = lens ? along : airTop + 1
          const ox = (lens ? sample.ox : pxv) + ex0 * reach, oy = (lens ? sample.oy : py) + ey0 * reach, oz = (lens ? sample.oz : 0) + ez0 * reach
          if (realismSky(RZ, ox, oy, oz, ex0, ey0, ez0, skyRgb)) {
            const limb = lens ? sample.limb : 1
            hr = aces(skyRgb[0]) * limb; hg = aces(skyRgb[1]) * limb; hb = aces(skyRgb[2]) * limb
            ha = Math.min(1, Math.max(hr, hg, hb))
          }
        }
      } else if (!star && atmosphere > 0 && rr > .96) {
        // Limb halo: brightest where sunlit, reddened near the terminator, a full ring when backlit.
        const edge = Math.max(0, rr - 1)
        const density = Math.exp(-edge / reach) * atmosphere * (lens?sample.limb:1)
        const rs = F ? Math.hypot(pxv, py) : rr
        const dx = pxv / Math.max(rs, .001), dy = py / Math.max(rs, .001)
        const sunward = dx * sxLight + dy * syLight
        const amount = smooth(-.35, .55, sunward) + 1.4 * backlit * smooth(-.7, .2, sunward)
        const red = (1 - smooth(0, .35, Math.abs(sunward))) * .6
        let fr = 0, fg = 0, fb = 0
        if (pointLayers) {
          // Point sources light the shell too (0.30), at its closest point to the ray.
          pointRgb[0] = pointRgb[1] = pointRgb[2] = 0
          if (lens) addPointFlux(pointLayers, sample.ox, sample.oy, sample.oz, pointRgb)
          else addPointFlux(pointLayers, pxv, py, 0, pointRgb)
          fr = sky[0] * pointRgb[0] * 1.7; fg = sky[1] * pointRgb[1] * 1.7; fb = sky[2] * pointRgb[2] * 1.7
        }
        hr = aces(sky[0] * mix(1, 1.25, red) * amount * 1.7 + fr) * density
        hg = aces(sky[1] * mix(1, .75, red) * amount * 1.7 + fg) * density
        hb = aces(sky[2] * mix(1, .55, red) * amount * 1.7 + fb) * density
        ha = Math.min(1, Math.max(hr, hg, hb) * .9)
      }
      let br = 0, bg = 0, bb = 0
      if (cover > 0) {
        // View vector, then the GPU's pitch and spin into body-fixed n.
        let vx = pxv, vy = py, vz = Math.sqrt(Math.max(0, 1 - d2))
        if (d2 > 1) { vx /= rr; vy /= rr; vz = 0 }
        let facingEye=vz
        if(lens){vx=sample.x;vy=sample.y;vz=sample.z}
        const ty = cp * vy + sp * vz, tz = cp * vz - sp * vy
        let nx = ca * vx + sa * tz, ny = ty, nz = ca * tz - sa * vx
        // Base normal of the relief, body frame: the sphere's own direction unless a tidal figure separates them.
        let tnx = nx, tny = ny, tnz = nz
        if (F && Fi) {
          const u0 = unitHit[0], u1 = unitHit[1], u2 = unitHit[2]
          const px0 = F[0] * u0 + F[3] * u1 + F[6] * u2, py0 = F[1] * u0 + F[4] * u1 + F[7] * u2, pz0 = F[2] * u0 + F[5] * u1 + F[8] * u2
          const pl = Math.hypot(px0, py0, pz0) || 1
          nx = px0 / pl; ny = py0 / pl; nz = pz0 / pl
          tnx = Fi[0] * u0 + Fi[3] * u1 + Fi[6] * u2; tny = Fi[1] * u0 + Fi[4] * u1 + Fi[7] * u2; tnz = Fi[2] * u0 + Fi[5] * u1 + Fi[8] * u2
          const tl = Math.hypot(tnx, tny, tnz) || 1
          tnx /= tl; tny /= tl; tnz /= tl
          bodyToWorld(P.frame, tnx, tny, tnz, hitNormal)
          vx = hitNormal[0]; vy = hitNormal[1]; vz = hitNormal[2]
          facingEye = Math.max(0, vx * worldEye[0] + vy * worldEye[1] + vz * worldEye[2])
          bodyToWorld(P.frame, px0, py0, pz0, hit)
          toEclipseAxes(hit); toEclipseAxes(hitNormal)
        }
        let mx = nx, my = ny, mz = nz
        const lon0 = Math.atan2(nx, nz), lat0 = Math.asin(ny > 1 ? 1 : ny < -1 ? -1 : ny)
        let lon = lon0, lat = lat0
        let cloudLon = lon0, cloudLat = lat0, cx = nx, cy = ny, cz = nz
        if (field && sampleField(field,lon0,lat0)) {
          cloudLon = field.origin[0]; cloudLat = field.origin[1]
          const parallel = Math.cos(cloudLat)
          cx = Math.sin(cloudLon)*parallel; cy = Math.sin(cloudLat); cz = Math.cos(cloudLon)*parallel
          if (field.mode >= 4) {lon = cloudLon; lat = cloudLat; mx = cx; my = cy; mz = cz}
        }
        if (map) sampleGrid(map.data, map.width, map.height, MAP_STRIDE, lon + bandDrift * (1 + .5 * Math.cos(3 * lat)), lat, surface)
        else surface.fill(0)
        let ar = surface[0], ag = surface[1], ab = surface[2]
        let water = surface[3], glow = surface[4], cloud = 0, groundTransmission = 1
        let slx = surface[6], sly = surface[7], slz = surface[8]
        if (map && cloudScale && !weather) {
          cloud = sampleChannel(map.data, map.width, map.height, MAP_STRIDE, 5, cloudLon + cloudDrift, cloudLat) * cloudScale
        }
        if (detailOn && !star) {
          const g = noise(mx * detailFreq + 11, my * detailFreq, mz * detailFreq - 7) - .5
          const f = 1 + g * (biome === 6 ? .06 : .16)
          ar *= f; ag *= f; ab *= f
          const k = biome === 6 ? .01 : .05 * (1 - water)
          slx += g * k * mx; sly += g * k * my; slz += g * k * mz
        }
        let spec = mix(dSpec, 1, water), rough = mix(dRough, .16, water)
        if (image && !star) {
          sampleGrid(image.data,image.width,image.height,4,lon,-lat,imageColor)
          const a = imageColor[3]/255
          ar = mix(ar,imageColor[0]/255,a); ag = mix(ag,imageColor[1]/255,a); ab = mix(ab,imageColor[2]/255,a)
          let ocean: number
          if (P.water) {
            sampleGrid(P.water.data,P.water.width,P.water.height,1,lon,-lat,waterSample)
            ocean = waterSample[0]/255
          } else ocean = biome===0 && ab>Math.max(ar*1.3,ag*.92) ? 1 : 0
          water = mix(water,ocean,a)
          spec = mix(spec,.035+.57*water,a)
          slx *= 1-a; sly *= 1-a; slz *= 1-a; glow *= 1-a; cloud *= 1-a
        }
        if(relief&&!star){
          sampleGrid(relief.slopes,relief.width,relief.height,2,lon,-lat,imageColor)
          const east=(imageColor[0]-128)/254,north=(imageColor[1]-128)/254
          const el=Math.sqrt(mx*mx+mz*mz)||1,ex=mz/el,ez=-mx/el
          slx=ex*east+my*ez*north
          sly=(mz*ex-mx*ez)*north
          slz=ez*east-my*ex*north
        }
        if (field && field.mode < 4) {
          const response = fieldSurface(field,lon0,lat0,nx,ny,nz,water,ar,ag,ab,spec,rough)
          ar = response[0]; ag = response[1]; ab = response[2]
          slx = slx*response[9] + response[3]; sly = sly*response[9] + response[4]; slz = slz*response[9] + response[5]
          spec = response[6]; rough = response[7]; water = response[8]
        }
        let layerA = 0
        if (layer || liveCount) {
          let touched = false
          if (layer) {
            // Skip the bilinear read where no baked stroke reached (blocks carry a one-texel margin).
            const bx = ((lon0 / TAU + .5) * STROKE_W) >> 3, by = ((lat0 / Math.PI + .5) * STROKE_H) >> 3
            if (layer.blocks[(by >= BLOCK_H ? BLOCK_H - 1 : by) * BLOCK_W + (bx >= BLOCK_W ? BLOCK_W - 1 : bx)]) {
              sampleGrid(layer.data, STROKE_W, STROKE_H, STROKE_STRIDE, lon0, lat0, layerAcc)
              touched = true
            }
          }
          if (!touched) { layerAcc.fill(0); layerAcc[5] = 1 }
          const tile = ((j >> 4) * tilesX + (i >> 4)) * strokeBatch
          for (let s = 0, n = allStrokes ? liveCount : tileCount[tile / strokeBatch]; s < n; s++) applyStroke(live, (allStrokes?s:tileList[tile + s]) * 9, nx, ny, nz, layerAcc)
          layerA = layerAcc[3]
          if (layerA > 0 || layerAcc[6] > 0 || layerAcc[7] || layerAcc[8] || layerAcc[9]) {
            ar = ar * (1 - layerA) + layerAcc[0]; ag = ag * (1 - layerA) + layerAcc[1]; ab = ab * (1 - layerA) + layerAcc[2]
            spec = spec * (1 - layerA) + layerAcc[4]
            water *= 1 - layerA
            glow = Math.max(glow * layerAcc[5], layerAcc[6])
            cloud *= 1 - .7 * layerA
            slx += layerAcc[7]; sly += layerAcc[8]; slz += layerAcc[9]
          }
        }

        // Local water coverage is usually sharper than the field temperature grid.
        if (field?.mode === 0) groundTransmission = 1 - clamp(water, 0, 1)
        if (star) {
          // Limb-darkened photosphere with granulation and spots; strokes are emitted colour.
          const mu = facingEye
          const gran = surface[3], spots = surface[4]
          const intensity = (1 - .58 * (1 - mu) - .12 * (1 - mu) * (1 - mu)) * (.9 + .16 * gran) * (1 - .75 * spots) * 2.6
          const edgeT = smooth(0, .3, mu), coreT = smooth(.25, .95, mu)
          for (let c = 0; c < 3; c++) {
            const photosphere = mix(shadowLin[c], mix(colorLin[c], accentLin[c], coreT), edgeT) * intensity
            const painted = c === 0 ? ar : c === 1 ? ag : ab
            lit[c] = mix(photosphere, lin(painted) * 2 / 2.6 * intensity, layerA * .8)
          }
          lavaAdd(glow, accentLin)
        } else if (RZ && rp) {
          // Physical photometry (0.49): the same optics as the GPU's realismLighting, sample by sample.
          reliefNormal(P.frame,tnx,tny,tnz,slx,sly,slz,normal)
          rp.N[0] = normal[0]; rp.N[1] = normal[1]; rp.N[2] = normal[2]
          const w = water * .85
          if (wave && wave[3]>0) reliefNormal(P.frame,tnx,tny,tnz,slx-wave[0],sly-wave[1],slz-wave[2],normal)
          let snx = mix(normal[0], vx, w), sny = mix(normal[1], vy, w), snz = mix(normal[2], vz, w)
          if (wave && wave[3]>0) {
            bodyToWorld(P.frame,wave[0],wave[1],wave[2],normal)
            snx -= normal[0]*wave[3]; sny -= normal[1]*wave[3]; snz -= normal[2]*wave[3]
          }
          const snl = Math.sqrt(snx * snx + sny * sny + snz * snz) || 1
          rp.G[0] = snx / snl; rp.G[1] = sny / snl; rp.G[2] = snz / snl
          rp.V[0] = vx; rp.V[1] = vy; rp.V[2] = vz
          rp.L[0] = lx; rp.L[1] = ly; rp.L[2] = lz
          // View axes: the point, the eye; world axes: the eye for the glint.
          if (F) {const l = Math.hypot(hit[0], hit[1], hit[2]) || 1; rp.at[0] = hit[0] / l; rp.at[1] = hit[1] / l; rp.at[2] = hit[2] / l}
          else if (lens) {rp.at[0] = sample.viewX; rp.at[1] = sample.viewY; rp.at[2] = sample.viewZ}
          else {rp.at[0] = vx; rp.at[1] = vy; rp.at[2] = vz}
          if (lens) {rp.eye[0] = sample.ix; rp.eye[1] = sample.iy; rp.eye[2] = sample.iz}
          else {rp.eye[0] = 0; rp.eye[1] = 0; rp.eye[2] = 1}
          const [wx, wy, wz] = inWorld(rp.eye[0], rp.eye[1], rp.eye[2])
          rp.E[0] = wx; rp.E[1] = wy; rp.E[2] = wz
          if (F) {rp.q[0] = hit[0]; rp.q[1] = hit[1]; rp.q[2] = hit[2]} else {rp.q[0] = rp.at[0]; rp.q[1] = rp.at[1]; rp.q[2] = rp.at[2]}
          // Local east and north of the body direction, in the material frame.
          const el = Math.sqrt(tnx * tnx + tnz * tnz) || 1e-6
          bodyToWorld(P.frame, tnz / el, 0, -tnx / el, rp.east)
          bodyToWorld(P.frame, -tnx * tny / el, (tnx * tnx + tnz * tnz) / el, -tny * tnz / el, rp.north)
          rp.r0 = ar * ar * (biome === 6 ? mix(1, Math.pow(Math.max(facingEye, 0), .3), .45) : 1)
          rp.g0 = ag * ag * (biome === 6 ? mix(1, Math.pow(Math.max(facingEye, 0), .3), .45) : 1)
          rp.b0 = ab * ab * (biome === 6 ? mix(1, Math.pow(Math.max(facingEye, 0), .3), .45) : 1)
          rp.water = water; rp.spec = spec; rp.rough = rough; rp.cloud = cloud; rp.gas = biome === 6; rp.px = px
          rp.lon = lon; rp.lat = lat; rp.tint = cloudTint
          rp.deckEye = rp.deckSun = -1; rp.filmLayer = rp.filmShadow = -1
          if (RZ.cloud) {
            // The deck point along the eye's ray, in view axes (as the GPU's ocBodyToView of ocCloudDeck).
            const mu = Math.max(0, rp.at[0] * rp.eye[0] + rp.at[1] * rp.eye[1] + rp.at[2] * rp.eye[2]), h2 = deckH * (2 + deckH)
            const t = h2 / (Math.sqrt(mu * mu + h2) + mu)
            const kx = rp.at[0] + rp.eye[0] * t, ky = rp.at[1] + rp.eye[1] * t, kz = rp.at[2] + rp.eye[2] * t, kl = Math.hypot(kx, ky, kz) || 1
            rp.capEye[0] = kx / kl; rp.capEye[1] = ky / kl; rp.capEye[2] = kz / kl
            if (weather && sunRay && eyeRay) {
              let rx = eyeRay[0], ry = eyeRay[1], rz = eyeRay[2]
              if (lens) {rx -= cx; ry -= cy; rz -= cz; const l = Math.hypot(rx, ry, rz) || 1; rx /= l; ry /= l; rz /= l}
              rp.deckEye = deckReflectance(weather, cx, cy, cz, rx, ry, rz, deckH, deckRay)
              rp.deckSun = deckReflectance(weather, cx, cy, cz, sunRay[0], sunRay[1], sunRay[2], deckH, deckRay)
            }
          } else if (weather && sunRay && eyeRay) {
            rp.filmLayer = skyCover(weather,cx,cy,cz,eyeRay,!!lens)
            rp.filmShadow = skyCover(weather,cx,cy,cz,sunRay,false)
          }
          const viewT = realismSurface(RZ, rp, lit)
          groundTransmission *= viewT
          if (disc.pointLights) {
            pointRgb[0]=pointRgb[1]=pointRgb[2]=0
            if(F)addPointIrradiance(disc.pointLights,hit[0],hit[1],hit[2],lens?hitNormal[0]:rp.N[0],lens?hitNormal[1]:rp.N[1],lens?hitNormal[2]:rp.N[2],pointRgb,disc.eclipse)
            else if(lens)addPointIrradiance(disc.pointLights,sample.viewX,sample.viewY,sample.viewZ,sample.viewX,sample.viewY,sample.viewZ,pointRgb,disc.eclipse)
            else addPointIrradiance(disc.pointLights,vx,vy,vz,rp.N[0],rp.N[1],rp.N[2],pointRgb,disc.eclipse)
            lit[0] += viewT * rp.r0 * pointRgb[0]; lit[1] += viewT * rp.g0 * pointRgb[1]; lit[2] += viewT * rp.b0 * pointRgb[2]
          }
          if (biome === 7 && glow < .5) for (let c = 0; c < 3; c++) lit[c] += accentLin[c] * glow * .9
          else if (glow > 0) lavaAdd(glow * (biome === 2 ? .88 + .12 * Math.sin(time * 1.6 + lon * 7 + lat * 5) : 1), accentLin)
          if (RZ.air) {
            // Aerial perspective from the observer down to the ground.
            const reach = lens ? along : airTop + 1
            const nx0 = lens ? sample.ox : pxv, ny0 = lens ? sample.oy : py, nz0 = lens ? sample.oz : 0
            const depth = (rp.at[0] - nx0) * rp.eye[0] + (rp.at[1] - ny0) * rp.eye[1] + (rp.at[2] - nz0) * rp.eye[2]
            groundTransmission *= realismAerial(RZ, nx0 + rp.eye[0] * reach, ny0 + rp.eye[1] * reach, nz0 + rp.eye[2] * reach,
              rp.eye[0], rp.eye[1], rp.eye[2], reach - depth, lit)
          }
          lit[0] *= RZ.exposure; lit[1] *= RZ.exposure; lit[2] *= RZ.exposure
        } else {
          // Relief normal: tangential slope removed from n, then back to screen space.
          reliefNormal(P.frame,tnx,tny,tnz,slx,sly,slz,normal)
          const Nx = normal[0], Ny = normal[1], Nz = normal[2]
          const facing = vx * lx + vy * ly + vz * lz
          const diffuse = clamp((Nx * lx + Ny * ly + Nz * lz + wrap) / (1 + wrap), 0, 1) * smooth(-wrap, .5 * wrap + .03, facing)
          const warm = clamp(atmosphere * 1.6, 0, 1), dusk = smooth(-.02, .32, facing)
          sun[0] = 1; sun[1] = mix(1, mix(.6, 1, dusk), warm); sun[2] = mix(1, mix(.4, 1, dusk), warm)
          const gasLimb = biome === 6 ? mix(1, Math.pow(Math.max(facingEye, 0), .3), .45) : 1
          const fill = (.35 + .65 * facingEye) * (.06 + .04 * atmosphere)
          const direct = diffuse * 1.1, night = (1 - diffuse) * (.5 + .5 * facingEye)
          const r0 = ar * ar * gasLimb, g0 = ag * ag * gasLimb, b0 = ab * ab * gasLimb
          lit[0] = r0 * sun[0] * direct + (r0 * .6 + .010) * fill + .006 * night
          lit[1] = g0 * sun[1] * direct + (g0 * .6 + .012) * fill + .008 * night
          lit[2] = b0 * sun[2] * direct + (b0 * .6 + .018) * fill + .013 * night
          // GGX highlight on the relief normal, a calmer normal over water.
          const w = water * .85
          if (wave && wave[3]>0) reliefNormal(P.frame,tnx,tny,tnz,slx-wave[0],sly-wave[1],slz-wave[2],normal)
          let snx = mix(normal[0], vx, w), sny = mix(normal[1], vy, w), snz = mix(normal[2], vz, w)
          if (wave && wave[3]>0) {
            // Only the physical slope redirects reflected light. Wind broadens the lobe separately.
            bodyToWorld(P.frame,wave[0],wave[1],wave[2],normal)
            snx -= normal[0]*wave[3]; sny -= normal[1]*wave[3]; snz -= normal[2]*wave[3]
          }
          const snl = Math.sqrt(snx * snx + sny * sny + snz * snz) || 1
          snx /= snl; sny /= snl; snz /= snl
          const r2 = rough > .05 ? rough * rough : .0025, a2 = r2 * r2
          const nh = Math.max(snx * hx + sny * hy + snz * hz, 0)
          const q = nh * nh * (a2 - 1) + 1
          const fresnel = mix(.04, .02, water) + fresnelBase, nl = Math.max(snx * lx + sny * ly + snz * lz, 0)
          // Open water: the natural material's Cox–Munk lobe with Smith visibility (docs/render-realism-0280.md).
          const wa2 = Math.max(GLINT_ALPHA2, a2), wq = nh * nh * (wa2 - 1) + 1
          const nv = Math.max(snx * ex + sny * ey + snz * ez, 1e-3)
          const wv = .5 / (nl * Math.sqrt(nv * nv * (1 - wa2) + wa2) + nv * Math.sqrt(nl * nl * (1 - wa2) + wa2) + 1e-6)
          const highlight = mix(spec * a2 / (Math.PI * q * q) * fresnel * .25 * nl, 1.1 * wa2 / (wq * wq) * fresnel * wv * nl, water)
            * smooth(-.02, .1, facing)
          if (highlight > 0) for (let c = 0; c < 3; c++) lit[c] += sun[c] * highlight
          let veil = 0
          if (cloud > 0) {
            veil = cloud
            groundTransmission *= 1-cloud
            const cloudLight = clamp((facing + .12) / 1.12, 0, 1) * smooth(-.12, .05, facing)
            for (let c = 0; c < 3; c++) {
              const cc = cloudTint[c] * (sun[c] * cloudLight * 1.15 + .025)
              lit[c] = mix(lit[c] * (1 - .3 * cloud), cc, cloud)
            }
          }
          if (weather && sunRay && eyeRay) {
            const layer=skyCover(weather,cx,cy,cz,eyeRay,!!lens)
            const shadow=skyCover(weather,cx,cy,cz,sunRay,false)
            const transmittance=1-.54*smooth(-.065,.05,facing)*shadow
            const amount=layer*(1+.54*(1-layer)*(1-facingEye))
            groundTransmission *= 1-amount
            veil = 1 - (1 - veil) * (1 - amount)
            const direct=(.075+.93*Math.max(facing,0))*smooth(-.062,.043,facing)
            const noon=smooth(-.02,.16,facing)
            lit[0]=mix(lit[0]*transmittance,direct+.001,amount)
            lit[1]=mix(lit[1]*transmittance,direct*mix(.69,.99,noon)+.0013,amount)
            lit[2]=mix(lit[2]*transmittance,direct*mix(.48,.98,noon)+.002,amount)
          }
          const haze = atmosphere > 0 ? clamp(atmosphere * Math.pow(1 - facingEye, 2.4) * .85, 0, 1) : 0
          if (haze > 0) {
            groundTransmission *= 1-haze
            const hazeLight = 1.2 * smooth(-.28, .55, facing) + .02
            for (let c = 0; c < 3; c++) lit[c] = mix(lit[c], sky[c] * sun[c] * hazeLight, haze)
          }
          if(disc.eclipse&&facing>-.1){
            const visible=F?eclipseVisibility(disc.eclipse,hit[0],hit[1],hit[2]):lens?eclipseVisibility(disc.eclipse,sample.viewX,sample.viewY,sample.viewZ):eclipseVisibility(disc.eclipse,vx,vy,vz)
            for(let k=0;k<3;k++)lit[k]*=.015+.985*visible
          }
          if(disc.pointLights){
            // With a lens the material normal is in world axes; the eclipse axes take the smooth view normal.
            pointRgb[0]=pointRgb[1]=pointRgb[2]=0
            if(F)addPointIrradiance(disc.pointLights,hit[0],hit[1],hit[2],lens?hitNormal[0]:Nx,lens?hitNormal[1]:Ny,lens?hitNormal[2]:Nz,pointRgb,disc.eclipse)
            else if(lens)addPointIrradiance(disc.pointLights,sample.viewX,sample.viewY,sample.viewZ,sample.viewX,sample.viewY,sample.viewZ,pointRgb,disc.eclipse)
            else addPointIrradiance(disc.pointLights,vx,vy,vz,Nx,Ny,Nz,pointRgb,disc.eclipse)
            if (pointLayers) {
              // Cloud tops (white Lambert, .85) on the smooth normal cover the lit ground; the haze scatters the flux.
              deckRgb[0]=deckRgb[1]=deckRgb[2]=0
              const qx=F?hit[0]:lens?sample.viewX:vx, qy=F?hit[1]:lens?sample.viewY:vy, qz=F?hit[2]:lens?sample.viewZ:vz
              const mx0=F&&lens?hitNormal[0]:lens?sample.viewX:vx, my0=F&&lens?hitNormal[1]:lens?sample.viewY:vy, mz0=F&&lens?hitNormal[2]:lens?sample.viewZ:vz
              if (veil > 0) addPointIrradiance(disc.pointLights,qx,qy,qz,mx0,my0,mz0,deckRgb,disc.eclipse)
              const v = clamp(veil, 0, 1)
              lit[0]+=mix(r0*1.1*pointRgb[0],.935*deckRgb[0],v)*(1-haze); lit[1]+=mix(g0*1.1*pointRgb[1],.935*deckRgb[1],v)*(1-haze); lit[2]+=mix(b0*1.1*pointRgb[2],.935*deckRgb[2],v)*(1-haze)
              if (haze > 0) {
                deckRgb[0]=deckRgb[1]=deckRgb[2]=0
                addPointFlux(pointLayers,qx,qy,qz,deckRgb)
                for (let c = 0; c < 3; c++) lit[c] += sky[c] * 1.2 * deckRgb[c] * haze
              }
            }
            else {lit[0]+=r0*1.1*pointRgb[0]; lit[1]+=g0*1.1*pointRgb[1]; lit[2]+=b0*1.1*pointRgb[2]}
          }
          if (biome === 7 && glow < .5) for (let c = 0; c < 3; c++) lit[c] += accentLin[c] * glow * .9
          else if (glow > 0) lavaAdd(glow * (biome === 2 ? .88 + .12 * Math.sin(time * 1.6 + lon * 7 + lat * 5) : 1), accentLin)
        }
        if (field) fieldLight(field, groundTransmission, lit)
        br = aces(lit[0]); bg = aces(lit[1]); bb = aces(lit[2])
      }
      let bodyCover = cover
      if (broken) {
        // The breaking shell (opt-in): view-space point on the surface, as the GPU's ocBreakShell takes it.
        let qx: number, qy: number, qz: number
        if (F) {const l = Math.hypot(hit[0], hit[1], hit[2]) || 1; qx = hit[0] / l; qy = hit[1] / l; qz = hit[2] / l}
        else if (lens) {qx = sample.viewX; qy = sample.viewY; qz = sample.viewZ}
        else {const z = Math.sqrt(Math.max(0, 1 - d2)); qx = pxv; qy = py; qz = z}
        if (breakShell(broken, d2, qx, qy, qz, M.biome, P.seedJitter, br, bg, bb, shell)) {
          if (d2 > 1) {ha *= shell[3]; hr *= shell[3]; hg *= shell[3]; hb *= shell[3]}
          else {br = shell[0]; bg = shell[1]; bb = shell[2]; bodyCover = cover * shell[3]}
        }
      }
      // Body over halo, then unpremultiply for ImageData.
      const a = bodyCover + ha * (1 - bodyCover)
      if (a <= 0) continue
      const o = (j * raster.width + i) * 4
      out[o] = (br * bodyCover + hr * (1 - bodyCover)) / a * 255
      out[o + 1] = (bg * bodyCover + hg * (1 - bodyCover)) / a * 255
      out[o + 2] = (bb * bodyCover + hb * (1 - bodyCover)) / a * 255
      out[o + 3] = a * 255
    }
  }
  stats.samples = samples
  return samples
}

function fractureOf(disc: PlanetDisc): Prepared['fracture'] {
  const f = disc.fracture
  if (!f) return
  const [x, y, z] = f.direction, l = Math.hypot(x, y, z), t = Number.isFinite(f.progress) ? clamp(f.progress, 0, 1) : 0
  if (!(l > 0 && Number.isFinite(l)) || !(t > 0)) return
  return {x: x / l, y: y / l, z: z / l, progress: t, ends: f.ends === 2 ? 2 : 1}
}

/**
 * Canvas form of the GPU's `ocBreakShell` (./fracture) on display colour: a front `progress · FRACTURE_FRONT` chords
 * from the nearer end breaks the shell into Worley plates whose joints open, scorch and glow as they cool, filled by
 * dust. (vx, vy, vz) is the unit view-space surface point; `r2` > 1 is the halo, which fades. Writes colour and
 * coverage to `out`; false where the front has not arrived.
 */
function breakShell(f: NonNullable<Prepared['fracture']>, r2: number, vx: number, vy: number, vz: number, biome: number, seed: number,
  r: number, g: number, b: number, out: Float64Array) {
  const t = f.progress
  if (r2 > 1) {out[3] = 1 - smooth(.01, .3, t); return true}
  let dx = f.x, dy = f.y, dz = f.z
  // Two ends: each point follows the nearer one, so the fronts meet on the plane through the centre.
  if (f.ends === 2 && vx * dx + vy * dy + vz * dz < 0) {dx = -dx; dy = -dy; dz = -dz}
  const dist = Math.hypot(vx - dx, vy - dy, vz - dz), local = t * FRACTURE_FRONT - dist
  if (local < -.2) return false
  const jx = seed * .037, jy = seed * .03, jz = 2.1
  const rough = noise(vx * 13 + jx, vy * 13 + jy, vz * 13 + jz) - .5
  const fine = noise(vx * 137 + jx * 1.7, vy * 137 + jy * 1.7, vz * 137 + jz * 1.7) - .5
  const wave = local - .27 * rough - .08 * fine, age = Math.max(wave, 0), shock = smooth(-.04, .16, wave)
  if (biome === 6) {
    // Gas shears into filaments instead of plates.
    const clear = smooth(.07, 1.2, wave - .3 * rough) * shock, k = 1 + .25 * rough * shock
    out[0] = clamp(r * k, 0, 1); out[1] = clamp(g * k, 0, 1); out[2] = clamp(b * k, 0, 1); out[3] = 1 - clear
    return true
  }
  const scale = 3.55 + 4.8 / (1 + dist * 2.4)
  cells(vx * scale + .54 * rough + jx, vy * scale - .31 * rough + jy, vz * scale + .23 * rough + jz)
  const key = cellId, border = cellNext - cellNear + .105 * fine
  const open = smooth(.075, 1.19, wave + .16 * rough), joint = border - open * (.56 + .59 * key)
  const edge = smooth(-.015 - .045 * open, .015 + .04 * open, joint)
  const coverage = mix(1, edge * (1 - smooth(.61 + key * .43, .94 + key * .43, wave)), shock)
  const cold = biome === 1, wallWidth = .012 + .21 * open
  // Plates: scorched rims, a dust lift behind the front and a tilt that turns some toward the light.
  const scorch = shock * (1 - smooth(wallWidth, wallWidth + .015 + (.06 + .05 * rough) * open, joint))
  const shade = (1 - (cold ? .3 : .62) * scorch) * (1 - .18 * Math.exp(-Math.abs(wave - .05) * 12) * shock) * (1 + (key - .5) * .6 * open * shock)
  // Still-hot rock glows a dull ember in the opened joints, cooling with time since the front passed.
  const cool = Math.exp(-age * 1.85), heat = cold ? 0 : cool * (.14 + .86 * Math.exp(-dist * 1.95))
  const melt = clamp(.68 + .41 * rough + .53 * fine, 0, 1), h = melt * cool
  const e0 = (.85 * smooth(0, .45, h) + .15 * smooth(.4, 1, h)) * (.2 + .8 * melt) * heat
  const e1 = (.2 * smooth(0, .45, h) + .38 * smooth(.4, 1, h)) * (.2 + .8 * melt) * heat
  const e2 = (.04 * smooth(0, .45, h) + .12 * smooth(.4, 1, h)) * (.2 + .8 * melt) * heat
  const fill = 1 - smooth(.24, .91, age), opaque = mix(.1 + .25 * fill, 1, 1 - smooth(.27, .64, age))
  const dust = cold ? [.58, .64, .7] : [.3, .26, .23]
  const gap = (1 - coverage) * opaque, a = coverage + gap
  const plate = (c: number, e: number) => clamp(c * shade + (1 - c * shade) * e * .3 * open, 0, 1)
  const below = (d: number, e: number) => d * .45 + (1 - d * .45) * e * .9
  out[0] = a > 0 ? (plate(r, e0) * coverage + below(dust[0], e0) * gap) / a : 0
  out[1] = a > 0 ? (plate(g, e1) * coverage + below(dust[1], e1) * gap) / a : 0
  out[2] = a > 0 ? (plate(b, e2) * coverage + below(dust[2], e2) * gap) / a : 0
  out[3] = a
  return true
}

function lavaAdd(t: number, accentLin: readonly number[]) {
  if (!(t > 0)) return
  const hot = smooth(.55, 1, t), on = smooth(.08, .6, t), k = t * 2.6
  lit[0] += mix(.45, mix(1, accentLin[0] * 1.4, hot), on) * k
  lit[1] += mix(.03, mix(.36, accentLin[1] * 1.4, hot), on) * k
  lit[2] += mix(.005, mix(.05, accentLin[2] * 1.4, hot), on) * k
}

// ---- Vector parts: rings and corona. ----

function css(r: number, g: number, b: number, a: number) {
  return `rgba(${Math.round(clamp(r, 0, 1) * 255)},${Math.round(clamp(g, 0, 1) * 255)},${Math.round(clamp(b, 0, 1) * 255)},${clamp(a, 0, 1).toFixed(4)})`
}

/** Back (`front` false) or front half of the rings, as an elliptical annulus with a banded radial gradient. */
function drawRings(ctx: CanvasRenderingContext2D, disc: PlanetDisc, m: MaterialSpec, front: boolean) {
  const {x, y, radius: R} = disc
  const profile = disc.ringProfile
  const pitch = disc.pitch ?? 0
  const [ax, ay, az] = profile ? [0, Math.cos(pitch), Math.sin(pitch)] : ringAxis
  if (Math.abs(az) < .00001) return
  const light = unitLight(disc.light)
  const lightSide = ax * light[0] + ay * light[1] + az * light[2]
  const illumination = Math.abs(lightSide)
  const litFace = lightSide * az >= 0
  ctx.save()
  ctx.translate(x, y)
  // Local x runs along the ring's major axis on screen; local y along the axis's screen projection (y down).
  ctx.rotate(Math.atan2(-ax, -ay))
  ctx.scale(1, az)
  const inner = profile?.inner ?? 1.17, outer = profile?.outer ?? 1.93
  const gradient = ctx.createRadialGradient(0, 0, inner * R, 0, 0, outer * R)
  const seed = m.seed * .37
  const bins = profile ? ringWidth(profile) : 0
  const steps = profile ? Math.min(bins - 1, 420, Math.max(48, Math.ceil(2 * R))) : 40
  for (let s = 0; s <= steps; s++) {
    if (profile) {
      const i = 4 * Math.round((bins - 1) * s / steps)
      const tau = profile.maxDepth * profile.rgba[i + 3] / 255
      const alpha = 1 - Math.exp(-tau / Math.max(.006, Math.abs(az)))
      const flux = (litFace ? .24 + 1.25 * Math.sqrt(illumination)
        : (.10 + .99 * Math.exp(-tau * 1.9)) * Math.sqrt(illumination)) + .018
      const band = (c: number) => aces((profile.rgba[i + c] / 255) ** 2.2 * flux)
      gradient.addColorStop(s / steps, css(band(0), band(1), band(2), alpha))
      continue
    }
    const r = 1.17 + .76 * s / steps
    const xr = (r - 1.18) / .74
    const body = mix(.22, .95, smooth(0, .32, xr)) * (1 - .5 * smooth(.8, 1, xr))
    const structure = .30 + .45 * noise(r * 31, seed, 1) + .35 * noise(r * 117, seed, 7)
    const gaps = smooth(.016, .028, Math.abs(r - 1.54)) * (1 - .8 * (1 - smooth(.003, .008, Math.abs(r - 1.80))))
    const edge = smooth(1.17, 1.19, r) * (1 - smooth(1.91, 1.93, r))
    const tau = clamp(body * structure * gaps * edge, 0, 1)
    const alpha = 1 - Math.exp(-1.2 * tau / Math.max(az, .1))
    const tint = noise(r * 23, seed, 9)
    const shade = (litFace ? .30 + .85 * illumination : (.10 + 1.1 * (1 - alpha)) * illumination) * 1.15
    const col = [0, 1, 2].map(c => {
      const base = mix(mix(m.color[c], [.80, .75, .66][c], .5), m.accent[c], .2 + .5 * tint)
      return aces(base * base * (.8 + .4 * tau) * shade + base * base * .012)
    })
    gradient.addColorStop(s / steps, css(col[0], col[1], col[2], alpha))
  }
  ctx.beginPath()
  // In this frame the ring's near half (toward the viewer) has negative y.
  if (front) { ctx.arc(0, 0, outer * R, Math.PI, TAU); ctx.arc(0, 0, inner * R, TAU, Math.PI, true) }
  else { ctx.arc(0, 0, outer * R, 0, Math.PI); ctx.arc(0, 0, inner * R, Math.PI, 0, true) }
  ctx.closePath()
  ctx.fillStyle = gradient
  ctx.fill()
  ctx.restore()
}

function drawCorona(ctx: CanvasRenderingContext2D, disc: PlanetDisc, m: MaterialSpec) {
  const {x, y, radius: R} = disc
  const gradient = ctx.createRadialGradient(x, y, .96 * R, x, y, 2 * R)
  for (const s of [0, .02, .05, .1, .16, .24, .34, .46, .6, .78, 1]) {
    const edge = Math.max(0, .96 + 1.04 * s - 1)
    const g = (.45 * Math.exp(-edge * 16) + .4 * Math.exp(-edge * 4.5) * .8 + .12 * Math.exp(-edge * 1.7)) * (1 - smooth(.75, 1, edge))
    const t = Math.exp(-edge * 7)
    const col = [0, 1, 2].map(c => aces(mix(m.color[c] ** 2, m.accent[c] ** 2, t) * g * 1.5))
    const a = Math.max(...col)
    gradient.addColorStop(s, a > 0 ? css(col[0] / a, col[1] / a, col[2] / a, a) : 'rgba(0,0,0,0)')
  }
  ctx.fillStyle = gradient
  ctx.beginPath()
  ctx.arc(x, y, 2 * R, 0, TAU)
  ctx.fill()
}

// ---- Scratch surface and the public entry. ----

type Scratch = {canvas: OffscreenCanvas | HTMLCanvasElement; ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D
  images: Map<number, ImageData>; bytes: number}
/** 'auto' and 'cpu' scratch surfaces; `false` records a context that cannot make one. */
const scratches: {auto?: Scratch | false; cpu?: Scratch | false} = {}
/** ImageData kept per scratch surface, least recently used dropped first (0.50). One buffer per raster size. */
const IMAGE_POOL_BYTES = 8 << 20

function scratchFor(owner: CanvasRenderingContext2D, width: number, height: number, kind: 'auto' | 'cpu' = 'auto'): {scratch: Scratch, image: ImageData} | undefined {
  let scratch = scratches[kind]
  if (scratch === undefined) {
    let canvas: OffscreenCanvas | HTMLCanvasElement | undefined
    if (typeof OffscreenCanvas === 'function') canvas = new OffscreenCanvas(width, height)
    else canvas = (owner.canvas as HTMLCanvasElement | undefined)?.ownerDocument?.createElement('canvas')
    const context = (kind === 'cpu' ? canvas?.getContext('2d', {willReadFrequently: true}) : canvas?.getContext('2d')) as Scratch['ctx'] | null | undefined
    scratch = scratches[kind] = canvas && context ? {canvas, ctx: context, images: new Map(), bytes: 0} : false
  }
  if (!scratch) return
  if (scratch.canvas.width < width + 2 || scratch.canvas.height < height + 2) {
    scratch.canvas.width = Math.max(scratch.canvas.width, width + 2)
    scratch.canvas.height = Math.max(scratch.canvas.height, height + 2)
  }
  // Each disc of a frame has its own raster size: keep one buffer per size instead of a new one per call.
  const key = width * 65536 + height
  let image = scratch.images.get(key)
  if (image) scratch.images.delete(key)
  else {
    image = scratch.ctx.createImageData(width, height)
    scratch.bytes += image.data.byteLength
    stats.imageAllocations++
    for (const [old, kept] of scratch.images) {
      if (scratch.bytes <= IMAGE_POOL_BYTES) break
      scratch.images.delete(old)
      scratch.bytes -= kept.data.byteLength
    }
  }
  scratch.images.set(key, image)
  return {scratch, image}
}

/**
 * The raster `drawPlanetCanvas` shades: the disc and its halo, cut to the context's visible area when its transform
 * is axis-aligned, at no more than `samples` samples and no finer than one device pixel. Any object with the canvas
 * size will do for a raster shaded straight into memory (`{canvas: {width, height}}`, identity transform; 0.50).
 */
export function planPlanetRaster(disc: PlanetDisc, ctx: {readonly canvas: {readonly width: number; readonly height: number}} & Partial<Pick<CanvasRenderingContext2D, 'getTransform'>>,
  samples = DEFAULT_SAMPLES): DiscRaster | undefined {
  if (!valid(disc)) return
  const extent = disc.radius * haloOf(disc) + 1
  let left = disc.x - extent, right = disc.x + extent, top = disc.y - extent, bottom = disc.y + extent
  let scale = 1
  const m = typeof ctx.getTransform === 'function' ? ctx.getTransform() : undefined
  if(disc.lens) {
    const box=sphereBounds(disc.lens,haloOf(disc),ctx.canvas.width/Math.abs(m?.a||1),ctx.canvas.height/Math.abs(m?.d||1))
    if(!box)return
    ;({left,right,top,bottom}=box)
  }
  if (m) {
    scale = Math.max(Math.hypot(m.a, m.b), Math.hypot(m.c, m.d)) || 1
    const width = ctx.canvas?.width, height = ctx.canvas?.height
    if (m.b === 0 && m.c === 0 && m.a !== 0 && m.d !== 0 && width > 0 && height > 0) {
      const x0 = -m.e / m.a, x1 = (width - m.e) / m.a, y0 = -m.f / m.d, y1 = (height - m.f) / m.d
      left = Math.max(left, Math.min(x0, x1)); right = Math.min(right, Math.max(x0, x1))
      top = Math.max(top, Math.min(y0, y1)); bottom = Math.min(bottom, Math.max(y0, y1))
    }
  }
  if (!(left < right && top < bottom)) return
  const budget = clamp(Math.floor(samples), 1000, 1000000)
  const step = Math.max(1 / scale, Math.sqrt((right - left) * (bottom - top) / budget))
  const width = Math.max(1, Math.ceil((right - left) / step)), height = Math.max(1, Math.ceil((bottom - top) / step))
  return {left, top, width, height, step}
}

/**
 * Draws one planet disc into a 2D context without WebGL, matching `createPlanetDiscs` in geometry (spin, pitch,
 * horizon, far side), strokes and force field. Coordinates are in the context's current user space. The caller's
 * transform, alpha, composite operation, clip and smoothing are preserved (save/restore); `opacity` multiplies the
 * caller's alpha. Cost per call is bounded by `options.samples` shaded samples plus bounded map and stroke work.
 */
export function drawPlanetCanvas(ctx: CanvasRenderingContext2D, disc: PlanetDisc, options: PlanetCanvasOptions = {}): void {
  if (!ctx || !disc || !valid(disc)) return
  if (disc.requireSurfaceImage && (!disc.surfaceImage || !canvasPixels(disc.surfaceImage))) return
  const opacity = finite(disc.opacity, 1, 0, 1)
  if (!opacity) return
  const raster = planPlanetRaster(disc, ctx, options.samples)
  ctx.save()
  try {
    ctx.globalAlpha *= opacity
    const material = materialOf(disc)
    if (disc.rings && !disc.lens) drawRings(ctx, disc, material, false)
    if (disc.emissive && !disc.lens) drawCorona(ctx, disc, material)
    if (!raster) return
    const target = scratchFor(ctx, raster.width, raster.height, options.scratch === 'cpu' ? 'cpu' : 'auto')
    if (!target) {
      if (disc.requireSurfaceImage) return
      // No scratch surface: a flat lit gradient keeps the body visible.
      const g = ctx.createRadialGradient(disc.x - .4 * disc.radius, disc.y - .45 * disc.radius, 0, disc.x, disc.y, disc.radius)
      g.addColorStop(0, disc.accent); g.addColorStop(.5, disc.color); g.addColorStop(1, disc.shadow)
      ctx.fillStyle = g
      ctx.beginPath(); ctx.arc(disc.x, disc.y, disc.radius, 0, TAU); ctx.fill()
    } else {
      const {scratch, image} = target
      rasterPlanetDisc(disc, raster, image.data, options)
      scratch.ctx.putImageData(image, 0, 0)
      scratch.ctx.clearRect(raster.width, 0, 2, raster.height + 2)
      scratch.ctx.clearRect(0, raster.height, raster.width + 2, 2)
      ctx.imageSmoothingEnabled = true
      ctx.drawImage(scratch.canvas as CanvasImageSource, 0, 0, raster.width, raster.height,
        raster.left, raster.top, raster.width * raster.step, raster.height * raster.step)
    }
    if (disc.rings && !disc.lens) drawRings(ctx, disc, material, true)
  } finally {
    ctx.restore()
  }
}

export interface PlanetFallbackBudget {
  /** Samples shared by all discs of one frame, by on-screen area. Default 24 000. */
  frameSamples?: number
  /** Samples a visible disc keeps at least. Default 3 000. */
  minSamples?: number
  /** Samples a disc gets at most: its steady-state count. Default 32 000 (`drawPlanetCanvas`'s default). */
  maxSamples?: number
}

/**
 * Samples of each disc for one frame of a temporary software fallback (0.50; Doomsday library needs of the 0.49 round,
 * §1.2): `frameSamples` shared by on-screen area (radius², halo included as for every disc), each disc between
 * `minSamples` and `maxSamples`. A frame then costs about the same however many worlds it shows. Discs that cannot
 * be drawn get 0. Use it while the GPU programs compile (`createPlanetDiscs(...).render` returned false); a permanent
 * Canvas renderer keeps `drawPlanetCanvas`'s full count.
 */
export function planetFallbackSamples(discs: readonly PlanetDisc[], budget: PlanetFallbackBudget = {}): number[] {
  const total = finite(budget.frameSamples, 24000, 1000, 4e6), most = finite(budget.maxSamples, DEFAULT_SAMPLES, 1000, 1e6)
  const least = Math.min(most, finite(budget.minSamples, 3000, 1000, 1e6))
  let area = 0
  const weights = discs.map(disc => {
    if (!disc || !valid(disc) || !(finite(disc.opacity, 1, 0, 1) > 0)) return -1
    const extent = disc.radius * haloOf(disc)
    area += extent * extent
    return extent * extent
  })
  return weights.map(w => w < 0 ? 0 : Math.round(Math.min(most, Math.max(least, area > 0 ? total * w / area : total))))
}

/**
 * Draws discs in order with `drawPlanetCanvas`, their samples shared by `planetFallbackSamples` (0.50): the library's
 * frame budget for the software frames drawn while the GPU programs compile. The other options apply to every disc.
 */
export function drawPlanetsCanvas(ctx: CanvasRenderingContext2D, discs: readonly PlanetDisc[],
  options: Omit<PlanetCanvasOptions, 'samples'> & PlanetFallbackBudget = {}): number[] {
  const samples = planetFallbackSamples(discs, options)
  discs.forEach((disc, i) => {if (samples[i] > 0) drawPlanetCanvas(ctx, disc, {...options, samples: samples[i]})})
  return samples
}

/** Cache and work counters, for tests and diagnostics. */
export function planetCanvasStats(): Readonly<PlanetCanvasStats> {
  let texels = 0
  for (const map of maps.values()) texels += map.width * map.height
  return {...stats, maps: maps.size, texels}
}

/** Drops cached maps, stroke layers and (0.50) the scratch surfaces with their buffers; all rebuild on the next draw. */
export function clearPlanetCanvasCaches() {
  maps.clear()
  images = new WeakMap()
  scratches.auto = scratches.cpu = undefined
  strokeHistory?.clear()
  stats.baked = 0
}
