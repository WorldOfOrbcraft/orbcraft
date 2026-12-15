#!/usr/bin/env bun
// Benchmarks of the geo line (docs/geo-0240.md), from the sources, in one process:
//
//   bun tools/perf/geo-0240.ts [--rounds=21]
//
// Each workload runs its contenders in alternation, the order flipped every round, and reports the median. The site
// copies (ochre's MOLA hillshade, homo's dem.worker shading) and the 0.23.0 detailPixels loop are verbatim apart from
// formatting, so the comparison is old code against the library call that replaces it.
import {median} from '../../src/perf/stats'
import {hillshadeGrid, shadeElevationGrid} from '../../src/terrain/hillshadeGrid'
import {hillshadeShade, hillshadeLight, DETAIL_HILLSHADE} from '../../src/terrain/hillshade'
import {detailPixels} from '../../src/terrain/terrainDetail'
import {detailLandPalette, detailOceanPalette, detailIcePalette, packElevationPalette, writeShadedElevationColor} from '../../src/terrain/palette'
import {pointInsideBy, flatPointInsideBy, signedDistance, flatRingsOf} from '../../src/geometry/planar'
import {sphereInsideBy, sphereSignedDistance} from '../../src/geodesy/sphereRegion'

const rounds = +(process.argv.find(a => a.startsWith('--rounds='))?.split('=')[1] ?? 21)
function race(name: string, contenders: Record<string, () => unknown>) {
  const names = Object.keys(contenders), times: Record<string, number[]> = Object.fromEntries(names.map(n => [n, []]))
  for (const n of names) contenders[n]()
  for (let r = 0; r < rounds; r++) {
    for (const n of r % 2 ? [...names].reverse() : names) {
      const start = performance.now(); contenders[n](); times[n].push(performance.now() - start)
    }
  }
  console.log(name)
  for (const n of names) console.log(`  ${n.padEnd(34)} ${median(times[n])!.toFixed(2)} ms`)
}

// ochre-atlas src/map/relief-decode.ts (0.23.0), parameterised by size.
function ochre(z: Float32Array, W: number, H: number) {
  const out = new Float32Array(z.length), CELL_M = Math.PI * 3_389_500 / (2 * (H - 1)), az = 315 * Math.PI / 180, alt = 45 * Math.PI / 180, exaggeration = 12
  for (let j = 0; j < H; j++) {
    const lat = 90 - j * 180 / (H - 1), dx = Math.max(CELL_M * Math.cos(lat * Math.PI / 180), CELL_M * .05) * 2, dy = CELL_M * 2
    const n = Math.max(j - 1, 0), s = Math.min(j + 1, H - 1)
    for (let i = 0; i < W; i++) {
      const w = i === 0 ? W - 2 : i - 1, e = i === W - 1 ? 1 : i + 1
      const gx = (z[j * W + e] - z[j * W + w]) / dx * exaggeration, gy = (z[n * W + i] - z[s * W + i]) / dy * exaggeration
      const slope = Math.atan(Math.hypot(gx, gy)), aspect = Math.atan2(gy, -gx)
      out[j * W + i] = Math.max(0, Math.sin(alt) * Math.cos(slope) + Math.cos(alt) * Math.sin(slope) * Math.cos(az - Math.PI / 2 - aspect))
    }
  }
  return out
}
// homo src/workers/dem.worker.ts (0.23.0), the shading part.
function homo(values: Float32Array, width: number, height: number, bounds: number[]) {
  const [west, south, east, north] = bounds, M = 111320
  const pixels = new Uint8Array(width * height * 4), metersY = (north - south) * M / height, metersX = (east - west) * M * Math.max(.05, Math.cos((north + south) * Math.PI / 360)) / width
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const index = y * width + x, value = values[index]; if (!Number.isFinite(value)) continue
    const left = values[y * width + Math.max(0, x - 1)], right = values[y * width + Math.min(width - 1, x + 1)], up = values[Math.max(0, y - 1) * width + x], down = values[Math.min(height - 1, y + 1) * width + x]
    const dx = (Number.isFinite(right - left) ? right - left : 0) / (2 * metersX), dy = (Number.isFinite(down - up) ? down - up : 0) / (2 * metersY), shade = Math.max(.35, Math.min(1.25, (1 + (-dx + dy) * .8) / Math.sqrt(1 + dx * dx + dy * dy)))
    const t = Math.max(0, Math.min(1, value / 4500)), r = 80 + t * 150, g = 115 + t * 115, b = 83 + t * 140
    pixels[index * 4] = Math.min(255, r * shade); pixels[index * 4 + 1] = Math.min(255, g * shade); pixels[index * 4 + 2] = Math.min(255, b * shade); pixels[index * 4 + 3] = 255
  }
  return pixels
}
// detailPixels' shading loop at 0.23.0 (the ocean fill, unchanged, is left out of both sides by timing the whole call
// against this copy plus the same fill).
function detail023(elevations: Float32Array, ice: Float32Array, width: number, height: number, bounds: number[], boundary: Uint8Array) {
  const radiusM = 6378137, style = DETAIL_HILLSHADE
  const land = packElevationPalette(detailLandPalette), sea = packElevationPalette(detailOceanPalette), frozen = packElevationPalette(detailIcePalette), basin = [91, 105, 104]
  const count = width * height, ocean = new Uint8Array(count), queue = new Int32Array(count); let head = 0, tail = 0
  const seed = (i: number) => {if (!ocean[i] && boundary[i] && elevations[i] < 0 && ice[i] < 1) {ocean[i] = 1; queue[tail++] = i}}
  for (let x = 0; x < width; x++) {seed(x); seed((height - 1) * width + x)} for (let y = 1; y < height - 1; y++) {seed(y * width); seed(y * width + width - 1)}
  const visit = (i: number) => {if (!ocean[i] && elevations[i] < 0 && ice[i] < 1) {ocean[i] = 1; queue[tail++] = i}}
  while (head < tail) {const i = queue[head++], x = i % width, y = Math.floor(i / width); if (x) visit(i - 1); if (x < width - 1) visit(i + 1); if (y) visit(i - width); if (y < height - 1) visit(i + width)}
  const [le, ln, lu] = style.light, [lo, hi] = style.clamp
  const metres = radiusM * Math.PI / 180, pixels = new Uint8Array(count * 4), dy = (bounds[3] - bounds[1]) * metres / height
  for (let y = 0; y < height; y++) {
    const lat = bounds[3] - (y + .5) / height * (bounds[3] - bounds[1]), dx = (bounds[2] - bounds[0]) * metres * Math.max(.02, Math.cos(lat * Math.PI / 180)) / width
    const up = Math.max(0, y - 1), down = Math.min(height - 1, y + 1), runY = (down - up) * dy
    for (let x = 0; x < width; x++) {
      const i = y * width + x, h = elevations[i], j = i * 4; if (!Number.isFinite(h)) continue
      let slopeEast = 0
      if (x && x < width - 1) slopeEast = (elevations[i + 1] - elevations[i - 1]) / (2 * dx)
      else if (width > 1) slopeEast = x ? (h - elevations[i - 1]) / dx : (elevations[i + 1] - h) / dx
      const slopeNorth = runY ? (elevations[up * width + x] - elevations[down * width + x]) / runY : 0
      const shade = hillshadeShade(slopeEast, slopeNorth, le, ln, lu, lo, hi)
      if (ice[i] >= 1) writeShadedElevationColor(frozen, ice[i], shade, pixels, j)
      else if (ocean[i]) writeShadedElevationColor(sea, h, shade, pixels, j)
      else if (h < 0) {pixels[j] = Math.max(0, Math.min(255, basin[0] * shade)); pixels[j + 1] = Math.max(0, Math.min(255, basin[1] * shade)); pixels[j + 2] = Math.max(0, Math.min(255, basin[2] * shade)); pixels[j + 3] = 255}
      else writeShadedElevationColor(land, h, shade, pixels, j)
    }
  }
  return {pixels, width, height, oceanCells: tail}
}

const field = (W: number, H: number) => Float32Array.from({length: W * H}, (_, i) => 3000 * Math.sin(i % W * .031) * Math.cos(Math.floor(i / W) * .047) + 800 * Math.sin(i * .0007))
for (const [W, H] of [[721, 361], [2049, 1025]]) {
  const values = field(W, H), grid = {width: W, height: H, bounds: [-180, -90, 180, 90] as [number, number, number, number], values}
  const options = {radiusM: 3_389_500, style: {light: hillshadeLight(315, 45), clamp: [0, Infinity] as const}, exaggeration: 12, minCosLatitude: .05}
  race(`MOLA-style hillshade ${W}×${H} (ochre)`, {
    'ochre relief-decode (site copy)': () => ochre(values, W, H),
    'hillshadeGrid ts': () => hillshadeGrid(grid, options, 'ts'),
    'hillshadeGrid wasm': () => hillshadeGrid(grid, options, 'wasm'),
  })
}
{
  const W = 1024, H = 1024, bounds = [10, 45, 12, 47] as [number, number, number, number], values = field(W, H).map(v => v + 2000)
  const style = {light: [.8, .8, 1] as const, clamp: [.35, 1.25] as const}, palette = [[0, [80, 115, 83]], [4500, [230, 230, 223]]] as const
  race(`DEM tile shading ${W}×${H} (homo)`, {
    'homo dem.worker (site copy)': () => homo(values, W, H, bounds),
    'shadeElevationGrid ts': () => shadeElevationGrid({width: W, height: H, bounds, values}, {radiusM: 6378137, registration: 'cell', style, palette}, 'ts'),
    'shadeElevationGrid wasm': () => shadeElevationGrid({width: W, height: H, bounds, values}, {radiusM: 6378137, registration: 'cell', style, palette}, 'wasm'),
  })
}
{
  const W = 2048, H = 1024, elevations = field(W, H), ice = new Float32Array(W * H), boundary = new Uint8Array(W * H).fill(1), bounds = [-180, -90, 180, 90]
  race(`detailPixels ${W}×${H}`, {
    '0.23.0 loop': () => detail023(elevations, ice, W, H, bounds, boundary),
    '0.24.0 (hillshadeGridInto)': () => detailPixels(elevations, ice, W, H, bounds as [number, number, number, number], boundary),
  })
}
{
  // sagan4: candidates tested against a region with a hole by a margin.
  const outer = Array.from({length: 400}, (_, i) => [10 * Math.cos(i / 400 * 2 * Math.PI) * (1 + .2 * Math.sin(i * .3)), 10 * Math.sin(i / 400 * 2 * Math.PI)])
  const hole = Array.from({length: 60}, (_, i) => [2 * Math.cos(-i / 60 * 2 * Math.PI), 2 * Math.sin(-i / 60 * 2 * Math.PI)])
  const rings = [outer, hole], flat = flatRingsOf(rings), points = Array.from({length: 20000}, (_, i) => [((i * 7919) % 2400) / 100 - 12, ((i * 104729) % 2400) / 100 - 12])
  race('plane: 20 000 points well inside by 0.5 (460 edges)', {
    'signedDistance >= m (flattened)': () => points.filter(p => signedDistance(flat, p[0], p[1]) >= .5).length,
    'pointInsideBy (nested rings)': () => points.filter(p => pointInsideBy(rings, p[0], p[1], .5)).length,
    'flatPointInsideBy': () => points.filter(p => flatPointInsideBy(flat, p[0], p[1], .5)).length,
  })
  const polygon = {type: 'Polygon' as const, coordinates: [[...outer, outer[0]].reverse(), [...hole, hole[0]].reverse()]}
  race('sphere: 5 000 points well inside by 50 km (460 edges)', {
    'sphereSignedDistance >= m': () => points.slice(0, 5000).filter(p => sphereSignedDistance(polygon, p as [number, number], 6371e3) >= 5e4).length,
    'sphereInsideBy': () => points.slice(0, 5000).filter(p => sphereInsideBy(polygon, p as [number, number], 5e4, 6371e3)).length,
  })
}
