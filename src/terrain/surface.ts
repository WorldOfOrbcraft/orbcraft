import type {ImageryGrid, SurfaceLayer} from '../core/scene'
import {createProjection, invertPoint, visiblePointProjector} from '../core/projection'
import {sampleElevation} from './grid'
import type {TerrainFrame} from './render'
function color(hex: string): number[] {const value = hex.replace('#', ''); const s = value.length === 3 ? value.split('').map(c => c + c).join('') : value; return [0, 2, 4].map(i => parseInt(s.slice(i, i + 2), 16))}
function compositeImagery(output: Uint8ClampedArray, offset: number, grid: ImageryGrid, longitude: number, latitude: number, opacity: number) {
  const [west, south, east, north] = grid.bounds
  const lon = longitude >= west && longitude <= east ? longitude : longitude + 360 * Math.round(((west + east) / 2 - longitude) / 360)
  if (lon < west || lon > east || latitude < south || latitude > north) return
  const x = (lon - west) / (east - west) * (grid.width - 1), y = (north - latitude) / (north - south) * (grid.height - 1)
  const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(x0 + 1, grid.width - 1), y1 = Math.min(y0 + 1, grid.height - 1)
  const tx = x - x0, ty = y - y0
  const a = (y0 * grid.width + x0) * 4, b = (y0 * grid.width + x1) * 4
  const c = (y1 * grid.width + x0) * 4, d = (y1 * grid.width + x1) * 4
  const rgba = grid.rgba, factor = Math.min(1, opacity) / 255
  const wa = (1 - tx) * (1 - ty) * rgba[a + 3] * factor, wb = tx * (1 - ty) * rgba[b + 3] * factor
  const wc = (1 - tx) * ty * rgba[c + 3] * factor, wd = tx * ty * rgba[d + 3] * factor
  const alpha = wa + wb + wc + wd
  if (!alpha) return
  const background = output[offset + 3] / 255 * (1 - alpha), total = alpha + background
  for (let channel = 0; channel < 3; channel++) {
    output[offset + channel] = (rgba[a + channel] * wa + rgba[b + channel] * wb + rgba[c + channel] * wc + rgba[d + channel] * wd + output[offset + channel] * background) / total
  }
  output[offset + 3] = total * 255
}
export function surfacePainter(layers: readonly SurfaceLayer[]) {
  const prepared = layers.filter(layer => layer.opacity > 0).map(layer => ({
    layer,
    palette: layer.kind === 'scalar' ? layer.palette.map(color) : [],
    colors: layer.kind === 'classes' ? new Map(Object.entries(layer.colors).map(([id, hex]) => [Number(id), color(hex)])) : null,
  }))
  return (result: Uint8ClampedArray, offset: number, p: [number, number]) => {
    for (const {layer, palette, colors} of prepared) {
      if (layer.kind === 'imagery') {
        compositeImagery(result, offset, layer.grid, p[0], p[1], layer.opacity)
        continue
      }
      let value = sampleElevation(layer.grid, p[0], p[1], layer.kind === 'classes' ? 'nearest' : 'bilinear')
      if (value === null) continue
      let a: number[], b: number[], fraction = 0
      if (colors) {
        const rgb = colors.get(Math.round(value))
        if (!rgb) continue
        a = b = rgb
      } else if (layer.kind === 'scalar') {
        if (layer.blend && layer.blend.mix > 0) {
          const next = sampleElevation(layer.blend.grid, p[0], p[1])
          if (next === null) continue
          value += (next - value) * layer.blend.mix
        }
        const t = Math.max(0, Math.min(1, (value - layer.domain[0]) / (layer.domain[1] - layer.domain[0]))) * (palette.length - 1)
        const index = Math.floor(t)
        a = palette[index]; b = palette[Math.min(index + 1, palette.length - 1)]; fraction = t - index
      } else continue
      for (let c = 0; c < 3; c++) result[offset + c] = result[offset + c] * (1 - layer.opacity) + (a[c] + (b[c] - a[c]) * fraction) * layer.opacity
      result[offset + 3] = 255
    }
  }
}

export function paintSurfaceLayers(rgba: Uint8ClampedArray, layers: readonly SurfaceLayer[], frame: TerrainFrame): Uint8ClampedArray {
  const result = rgba.slice(), projection = createProjection(frame.projection, frame.camera, frame.viewport)
  const visible = visiblePointProjector(projection)
  const paint = surfacePainter(layers)
  for (let y = 0; y < frame.height; y++) for (let x = 0; x < frame.width; x++) {
    const p = invertPoint(projection, frame.projection, [(x + .5) * frame.viewport.width / frame.width, (y + .5) * frame.viewport.height / frame.height], visible); if (!p) continue
    const offset = (y * frame.width + x) * 4
    paint(result, offset, p)
  }
  return result
}
