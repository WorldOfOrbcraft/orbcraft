import {readAtlasLevel, type AtlasLevel, type AtlasReadOptions} from '../data/atlasLevel'
import {isSha256Hex, safeRelativePath} from '../data/verified'
import {platformLittleEndian} from '../core/byteOrder'
import {RAD, wrapAngle} from '../core/angles'
import {floodFill} from './coastEstimate'

/** North-first, cell-centred geographic window. East can cross 180°. */
export interface BasinWindow {
  readonly width: number
  readonly height: number
  readonly bounds: readonly [west: number, south: number, east: number, north: number]
}
export type BasinPoint = readonly [lon: number, lat: number]
export interface BasinGrid extends BasinWindow {
  readonly heights: Int16Array
  /** 0 outside managed basins, 1..255 index an independent water surface. */
  readonly zones: Uint8Array
}
export interface BasinMeasure {
  readonly areaM2: number
  readonly volumeM3: number
  readonly exposedM2: number
  readonly levelM: number
}

function dimensions({width, height, bounds: [w,s,e,n]}: BasinWindow) {
  if (![w,s,e,n].every(Number.isFinite) || !Number.isSafeInteger(width) || !Number.isSafeInteger(height) ||
      width <= 0 || height <= 0 || width * height > 0x7fffffff ||
      e <= w || e - w > 360 || n <= s || n > 90 || s < -90) throw new RangeError('Invalid basin registration')
}

export function basinCell({width, height, bounds: [w,s,e,n]}: BasinWindow, lon: number, lat: number) {
  const offset = lon >= w && lon <= e ? lon - w : wrapAngle(lon - w)
  if (!(offset >= 0 && offset <= e - w && lat >= s && lat <= n)) return -1
  const x = Math.min(width - 1, Math.floor(width * offset / (e - w)))
  const y = Math.min(height - 1, Math.floor(height * (n - lat) / (n - s)))
  return y * width + x
}

/** Separate water bodies by closing specified water crossings on cell edges.
 * Each straight gate follows one meridian or parallel, and must end in land
 * (or another gate) to isolate the intended parts. No DEM values are altered.
 * A pair of seeds that remain connected is an error, never silently partitioned. */
export function basinZones(grid: BasinWindow, wet: ArrayLike<number>, seeds: readonly BasinPoint[],
    gates: readonly (readonly [BasinPoint, BasinPoint])[] = []) {
  dimensions(grid)
  const {width, height, bounds: [west,south,east,north]} = grid, count = width * height
  if (wet.length !== count || !seeds.length || seeds.length > 255) throw new RangeError('Invalid basin mask or seed count')
  const flags = new Uint8Array(count), zones = new Uint8Array(count)
  const wrapX=east-west===360
  const gridLon=(lon:number)=>lon>=west&&lon<=east?lon:wrapAngle(lon,360,(west+east)/2-180)
  const column=(x:number)=>Math.max(0,Math.min(width,Math.round((x-west)*width/(east-west))))
  const row = (y: number) => Math.max(0, Math.min(height, Math.round((north - y) * height / (north - south))))
  for (const [[x0,y0],[x1,y1]] of gates) {
    if (![x0,y0,x1,y1].every(Number.isFinite)) throw RangeError('Invalid basin gate')
    const a=gridLon(x0), b=gridLon(x1)
    if (wrapAngle(x1-x0)===0 && y0 !== y1) {
      const x = wrapX?column(a)%width:column(a)
      if (wrapX || (x > 0 && x < width)) for (let y = row(Math.max(y0,y1)); y < row(Math.min(y0,y1)); ++y) flags[y*width+x] |= 1
    } else if (y0 === y1 && x0 !== x1) {
      const y = row(y0)
      if(y===0||y===height)continue
      const left=column(Math.min(a,b)), right=column(Math.max(a,b))
      // A parallel written beyond one end of a global window may cross its seam.
      if(wrapX&&Math.abs(x0-x1)<180&&Math.abs(a-b)>180){
        for(let x=right;x<width;x++)flags[y*width+x]|=2
        for(let x=0;x<left;x++)flags[y*width+x]|=2
      }else for(let x=left;x<right;++x)flags[y*width+x]|=2
    } else throw RangeError('Basin gates must follow a meridian or parallel')
  }
  const through = (a:number,b:number) => {
    const distance=Math.abs(a-b)
    if(distance===width)return !(flags[Math.max(a,b)]&2)
    if(wrapX&&distance===width-1){
      // Two columns share *both* east and west edges. Either one can be open.
      return !(flags[Math.min(a,b)]&1)||(width===2&&!(flags[Math.max(a,b)]&1))
    }
    return !(flags[Math.max(a,b)]&1)
  }
  for (let z = 0; z < seeds.length; ++z) {
    const seed = basinCell(grid, ...seeds[z])
    if (seed < 0 || !wet[seed] || zones[seed]) throw new RangeError('Basin seed outside water or still connected to another seed')
    const {filled} = floodFill(width,height,i => !!wet[i],[seed],{through,wrapX})
    for (let i = 0; i < count; ++i) if (filled[i]) zones[i] = z + 1
  }
  return zones
}

/** Exact spherical area in square metres of one cell at each row of a geographic window. */
export function rowCellAreas(grid:BasinWindow,radiusM:number) {
  dimensions(grid)
  if(!Number.isFinite(radiusM)||radiusM<=0)throw RangeError('Invalid radius')
  const {width,height,bounds:[west,south,east,north]}=grid
  const dLon=RAD*(east-west)/width,dLat=RAD*(north-south)/height
  const areas=new Float64Array(height)
  let previous=Math.sin(north*RAD)
  for(let y=0;y<height;++y){
    const next=Math.sin(north*RAD-(y+1)*dLat)
    areas[y]=(previous-next)*dLon*radiusM*radiusM
    previous=next
  }
  return areas
}

/** Area/volume curves for independently falling lakes, with exact spherical
 * latitude weights and integer-metre beds. Surface height can be fractional.
 * The initial footprint is fixed: this is a drawdown scenario, not a flow
 * solver. Water persists in all depressions below each prescribed surface. */
export function basinCurves(grid: BasinGrid, radiusM: number) {
  dimensions(grid)
  const {width,height,heights,zones} = grid
  if (heights.length !== width*height || zones.length !== heights.length || !Number.isFinite(radiusM) || !(radiusM > 0))
    throw RangeError('Invalid basin fields or radius')
  const curves: {area: Float64Array; moment: Float64Array}[] = []
  const areas = rowCellAreas(grid,radiusM)
  for (let y = 0; y < height; ++y) {
    const a = areas[y]
    for (let x = 0; x < width; ++x) {
      const i = y*width+x, z = zones[i]
      if (!z) continue
      if (heights[i] === -32768) throw RangeError('Missing elevation inside basin')
      const c = curves[z-1] ??= {area:new Float64Array(65536),moment:new Float64Array(65536)}
      c.area[heights[i]+32768] += a
    }
  }
  for (const c of curves) {
    if (!c) throw RangeError('Basin zone ids must be contiguous')
    let area = 0, moment = 0
    for (let i = 0; i < c.area.length; ++i) {
      area += c.area[i]
      moment += c.area[i]*(i-32768)
      c.area[i] = area
      c.moment[i] = moment
    }
  }
  function measure(levels: readonly number[]): BasinMeasure[] {
    if (curves.length !== levels.length) throw RangeError('Supply one level for each zone')
    return curves.map(({area,moment},i) => {
      const levelM = levels[i]
      if (!Number.isFinite(levelM) || Math.abs(levelM) > 32768) throw RangeError('Invalid local level')
      const k = Math.min(65535,Math.ceil(levelM)+32767)
      const areaM2 = k < 0 ? 0 : area[k]
      const volumeM3 = k < 0 ? 0 : Math.max(0, areaM2*levelM-moment[k])
      return {areaM2,volumeM3,exposedM2:area[65535]-areaM2,levelM}
    })
  }
  return {measure, zoneCount: curves.length}
}

export interface BasinAsset extends BasinWindow, AtlasLevel {
  readonly version: 1
  readonly registration: 'north-first-cell'
  readonly radiusM: number
}

/** Decode a checksum-pinned Int16 LE elevation + Uint8 basin atlas. */
export async function loadBasinGrid(asset: BasinAsset, options: AtlasReadOptions): Promise<BasinGrid> {
  dimensions(asset)
  if (asset.registration !== 'north-first-cell' || asset.version !== 1 ||
      !safeRelativePath(asset.file) || !isSha256Hex(asset.sha256) || !(asset.radiusM > 0) ||
      !Number.isSafeInteger(asset.bytes) || asset.bytes > 128 * 1024 * 1024 || asset.bytes < 1)
    throw new RangeError('Invalid basin atlas')
  const {width,height,bounds} = asset, size = width*height
  const bytes = await readAtlasLevel(asset, options, size*3)
  const heights = new Int16Array(bytes,0,size)
  if (!platformLittleEndian) {
    const view = new DataView(bytes)
    for (let i=0;i<size;i++) heights[i] = view.getInt16(i*2,true)
  }
  const zones = new Uint8Array(bytes,size*2,size)
  return {width,height,bounds,heights,zones}
}
