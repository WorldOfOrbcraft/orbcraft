import {defineElevationGrid, sampleElevation, type ElevationGrid} from '../core/elevationGrid'
import {brushHeight} from '../editor/brushHeight'
import {recipe, type Recipe} from './recipe'
import {builtinPlugins, isBuiltinPalette, paint, type BuiltinPalette, type DataClass, type ProductionRegistry, type Sampler} from './plugins'
import {buildSurface} from './kernel'

export * from './recipe'

export interface Surface {
  positions: Float32Array
  normals: Float32Array
  colors: Uint8Array
  indices: Uint32Array
}
export interface Production {
  settings: Recipe
  mesh: Surface
  source: 'illustrative' | 'project' | 'custom'
  /** Metres above the input datum, before sea level and vertical exaggeration. */
  elevations?: Float64Array
  missing: number
  extentM: number
  /** Registered source id and data class when a source plugin produced the elevations. */
  sourceId?: string
  data?: DataClass
  /** Registry used for custom materials, cameras and checks; omitted means the built-ins. */
  plugins?: ProductionRegistry
}

export interface SurfaceOptions {
  /** A source in metres, mutually exclusive with a grid. Null means no coverage. */
  sample?: (longitude: number, latitude: number) => number | null
  /** Pack sRGB channels into a single 0xRRGGBB integer. Height is relative to sea level. */
  color?: (height: number, longitude: number, latitude: number) => number
  /** Registry resolving `palette`, `source`, `camera` and checks. Defaults to the built-ins. */
  plugins?: ProductionRegistry
}

export function prepare(input: Partial<Recipe> = {}, terrain?: ElevationGrid, options: SurfaceOptions = {}): Production {
  if (terrain && options.sample) throw Error('Choose a grid or a custom sampler')
  const r = recipe(input)
  const plugins = options.plugins ?? builtinPlugins
  let sample: Sampler | undefined = options.sample, sourceId: string | undefined, data: DataClass | undefined
  if (!terrain && !sample && r.source !== undefined && r.source !== 'value-noise') {
    const plugin = plugins.require('source',r.source)
    sample = plugin.sampler(r)
    sourceId = plugin.id
    data = plugin.data
  } else if (!terrain && !sample) {
    sourceId = 'value-noise'
    data = 'illustrative'
  }
  const material = plugins.require('material',r.palette)
  const fast = isBuiltinPalette(r.palette) && material === builtinPlugins.get('material',r.palette)
  const color = options.color ?? (fast ? undefined : material.color.bind(material))
  const edits = r.edits.map(brush => {
    const lat = brush.latitude*Math.PI/180, lon = brush.longitude*Math.PI/180
    return {brush, x: Math.cos(lat)*Math.sin(lon), y: Math.sin(lat), z: Math.cos(lat)*Math.cos(lon),
      limit: Math.cos(Math.min(Math.PI,brush.radiusM/r.radiusM))}
  })
  if (terrain) defineElevationGrid(terrain)
  const n = r.segments, rows = n/2, count = 2 + n*(rows-1)
  const colors = new Uint8Array(count*3)
  let missing = 0
  const {positions,normals,indices,elevations,extentM} = buildSurface(r,!terrain && !sample,(heights,angles) => {
    let vertex = 0
    for (let j = 0; j <= rows; j++) {
      const lat = 90-j*180/rows
      for (let i = 0; i < (j === 0 || j === rows ? 1 : n); i++) {
        const lon = i*360/n-180
        let h = terrain ? sampleElevation(terrain,lon,lat) : sample ? sample(lon,lat) : heights[vertex]
        if (h !== null && !Number.isFinite(h)) throw RangeError('Invalid elevation')
        if (h !== null) for (const e of edits) {
          const horizontal = angles[2*(n+j)+1]
          const dot = horizontal*angles[i*2]*e.x + angles[2*(n+j)]*e.y + horizontal*angles[i*2+1]*e.z
          if (dot >= e.limit) h = brushHeight(h,Math.acos(Math.min(1,Math.max(-1,dot)))*r.radiusM,e.brush)
        }
        const p = vertex*3, height = h === null ? 0 : h-r.seaLevelM
        heights[vertex++] = h ?? NaN
        if (h === null) { missing++; colors.fill(98,p,p+3) }
        else if (color) {
          const rgb = color(height,lon,lat)
          if (!Number.isInteger(rgb) || rgb < 0 || rgb > 0xffffff) throw RangeError('Invalid surface color')
          colors[p] = rgb >> 16
          colors[p+1] = rgb >> 8
          colors[p+2] = rgb
        } else paint(colors,p,r.palette as BuiltinPalette,height)
      }
    }
  })
  const scene: Production = {settings: r, mesh: {positions,normals,colors,indices}, extentM, missing, elevations,
    source: terrain ? 'project' : sample ? 'custom' : 'illustrative'}
  if (sourceId) { scene.sourceId = sourceId; scene.data = data }
  if (plugins !== builtinPlugins) scene.plugins = plugins
  return scene
}
