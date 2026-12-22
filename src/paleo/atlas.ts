import {atlasSvg,type AtlasExport} from './export'
import {EARTH_RADIUS_M as RADIUS} from '../core/physicalConstants'
/** Optional Earth model adapter. Source grids and evidence are supplied by the host. */
import {createEpochReader, loadEpochKernel, paintTerrainEpoch, type TerrainEpoch} from '../terrain/epochs'
import {loadBasinGrid, basinCurves, type BasinAsset, type BasinGrid, type BasinMeasure} from '../terrain/basins'
import {hillshadeGridInto, DETAIL_HILLSHADE} from '../terrain/hillshade'
import {packElevationPalette, writeShadedElevationColor, type ElevationPalette} from '../terrain/paletteColors'
import {fetchVerified, parseVerifiedJson} from '../data/verified'
import {WorkerRpc} from '../render/workerRpc'
import type {Bounds} from '../core/types'

export * from './navigation'
export type {TerrainEpoch} from '../terrain/epochs'
export interface EpochManifest {version: number; frames: readonly TerrainEpoch[]}
export interface EpochSettings {frame: string; waterOffset?: number}
export type EarthRequest =
 | {kind:'epoch'; base:string; frame:TerrainEpoch; targetWidth:number; waterOffset:number}
 | {kind:'basin'; base:string; asset:BasinAsset; levels:readonly number[]}

export interface EarthRaster {
  readonly pixels: Uint8Array
  readonly width: number
  readonly height: number
  readonly bounds: Bounds
  /** Original vertical datum. Sea-level change is stored separately. */
  readonly heights: Float32Array | Int16Array
  readonly water: Uint8Array
  readonly ice?: Float32Array
  readonly exposed?: Uint8Array
  readonly zones?: Uint8Array
  readonly measures?: readonly BasinMeasure[]
}

const land:ElevationPalette = [[0,[194,181,123]],[95,[154,158,94]],[400,[100,134,89]],[1100,[103,115,75]],
  [1800,[148,123,87]],[3200,[168,147,116]],[5000,[201,191,168]],[7100,[227,229,219]]]
const ocean:ElevationPalette = [[-9000,[3,14,32]],[-4800,[9,37,67]],[-2300,[12,62,97]],[-700,[19,100,127]],[-180,[36,146,159]],[-45,[77,185,177]],[0,[153,219,197]]]
const salt:ElevationPalette = [[0,[247,237,209]],[38,[233,217,181]],[120,[216,183,139]],[500,[194,139,96]],[1950,[134,79,59]]]
const ice:ElevationPalette = [[0,[183,214,222]],[1000,[211,233,237]],[3200,[246,249,247]]]
export const paleoOceanSeeds = [[-30,0],[-150,0],[-110,-40],[80,-30],[0,-60],[-150,80],[150,80]] as const

export async function atlasJson<T>(baseUrl:string, file:string, signal?:AbortSignal) {
  return parseVerifiedJson<T>(await fetchVerified({url:file},{baseUrl,maximumBytes:2*1024*1024,signal,timeoutMs:30000}))
}

export function epochCaption(frame:TerrainEpoch, lang:'zh'|'en') {
  if (frame.series === 'paleomist') return frame.yearsBP===0 ? (lang==='zh'?'现代基准':'Present baseline') :
    lang==='zh' ? '距今 '+frame.yearsBP.toLocaleString('en-US')+' 年' : frame.yearsBP/1000+' ka BP'
  return frame.yearsBP===0 ? (lang==='zh'?'全新世基准':'Holocene baseline') :
    lang==='zh' ? (frame.yearsBP<1e8 ? frame.yearsBP/1e4+' 万年前' : frame.yearsBP/1e8+' 亿年前') : frame.yearsBP/1e6+' Ma'
}

/** Regional display keeps an independent water surface in each zone. Negative relief outside
 * the study area stays blue regardless of connectivity and is excluded from the measures. */
function prepareDrawdown(grid: BasinGrid, radiusM: number) {
  const {width,height,heights,zones} = grid, count = heights.length
  const bounds: Bounds = [...grid.bounds]
  const curves = basinCurves(grid,radiusM)
  const light = new Float32Array(count)
  hillshadeGridInto(heights,width,height,bounds,-32768,radiusM,
    {cell:true,wrap:false,style:DETAIL_HILLSHADE,minCos:.02,exaggeration:2.25},light)
  const ground=packElevationPalette(land), waterColor=packElevationPalette(ocean), bed=packElevationPalette(salt)
  const background=new Uint8Array(count*4)
  for(let i=0;i<count;i++) {
    const h=heights[i]
    if (zones[i] || h===-32768) continue
    writeShadedElevationColor(h>=0?ground:waterColor,h,light[i],background,i*4)
  }
  return (levels:readonly number[]):EarthRaster => {
    if(levels.some(l=>l>0)) throw RangeError('Drawdown cannot expand the original basin')
    const measures=curves.measure(levels)
    const pixels=background.slice(),water=new Uint8Array(count),exposed=new Uint8Array(count)
    for(let i=0;i<count;i++){
      const zone=zones[i]
      if(!zone){water[i]=Number(heights[i]<0 && heights[i]!==-32768);continue}
      const above=heights[i]-levels[zone-1]
      if(above<0) water[i]=1
      else exposed[i]=1
      writeShadedElevationColor(above<0?waterColor:bed,above,light[i],pixels,4*i)
    }
    return {width,height,bounds,heights,zones,water,exposed,pixels,measures}
  }
}

/** One worker holds only the latest regional DEM and a bounded global snapshot cache. */
export function createEarthPainter() {
  let current: {key:string;reader:ReturnType<typeof createEpochReader>} | undefined
  let regional: {key:string;paint:ReturnType<typeof prepareDrawdown>} | undefined
  async function paint(input:EarthRequest,signal?:AbortSignal):Promise<EarthRaster> {
    signal?.throwIfAborted()
    if(input.kind==='basin') {
      const key=input.base+'/'+input.asset.sha256
      if(regional?.key!==key) {
        const grid=await loadBasinGrid(input.asset,{baseUrl:input.base,signal})
        signal?.throwIfAborted()
        regional={key,paint:prepareDrawdown(grid,input.asset.radiusM)}
      }
      return regional.paint(input.levels)
    }
    const {frame,base,waterOffset,targetWidth}=input
    const key=base+'/'+frame.id+'/'+frame.levels.map(l=>l.sha256).join('/')
    if(current?.key!==key){
      current?.reader.dispose()
      current={key,reader:createEpochReader({version:1,frames:[frame]},{baseUrl:base})}
    }
    // 0.42: the epoch kernel is a chunk of its own; it loads while the frame does (the reference paints without it).
    const kernel=loadEpochKernel().catch(()=>false)
    const grid=await current.reader.load(frame.id,targetWidth,signal)
    await kernel
    signal?.throwIfAborted()
    const data=paintTerrainEpoch(grid,{waterOffset,radiusM:RADIUS,palettes:{land,ocean,ice},
      oceanSeeds:frame.series==='paleomist'?paleoOceanSeeds:undefined,exaggeration:8})
    if(waterOffset) for(let i=0;i<data.elevations.length;++i)data.elevations[i]+=waterOffset
    return {width:data.width,height:data.height,bounds:[-180,-90,180,90],heights:data.elevations,
      pixels:data.pixels,water:data.ocean,ice:data.ice}
  }
  return {paint,dispose(){current?.reader.dispose();current=regional=undefined}}
}

export function createEarthAtlas(worker?:()=>Worker) {
  const fallback=createEarthPainter()
  let remote=worker ? new WorkerRpc<EarthRequest|AtlasExport,EarthRaster|string>({create:worker}) : undefined
  let closed=false
  return {
    async exportSvg(request:AtlasExport,signal?:AbortSignal):Promise<string> {
      if(closed)throw Error('Disposed Earth atlas')
      signal?.throwIfAborted()
      if(remote)return await remote.call(request,{signal}) as string
      return atlasSvg(request)
    },
    async paint(input:EarthRequest,signal?:AbortSignal):Promise<EarthRaster> {
      if(closed)throw Error('Disposed Earth atlas')
      if(remote){
        try{return await remote.call(input,{signal}) as EarthRaster}
        catch(error){
          if(signal?.aborted||closed)throw error
          // Do not retry failed data requests on the main thread.
          if (remote?.size || (error instanceof Error && !/worker|script|module/i.test(error.message))) throw error
          remote?.fail(error);remote=undefined
        }
      }
      return fallback.paint(input,signal)
    },
    dispose(){closed=true;remote?.fail(new Error('Disposed Earth atlas'));remote=undefined;fallback.dispose()}
  }
}

/** Ground relative to the selected water level for a shallow-water simulation.
 * Grounded ice is a solid boundary. Cells marked dry by the connected-ocean
 * reconstruction cannot become submerged merely because their bed is negative.
 * The delivered terrain, ice and water coverage remain unmodified. */
export function epochForceBed(grid: Pick<EarthRaster,'heights'|'width'|'height'|'water'|'ice'>, waterOffset=0) {
  const {heights,width,height,water,ice} = grid
  const count=width*height
  if (!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1||!Number.isFinite(waterOffset)||
      heights.length!==count||water.length!==count||(ice&&ice.length!==count)) throw RangeError('Invalid epoch bed')
  const out=new Float32Array(count)
  for(let i=0;i<count;i++){
    const ground=heights[i]
    if (!Number.isFinite(ground)||ground===-32768) {out[i]=NaN;continue}
    const thickness=ice?.[i]??0
    const h=ground-waterOffset
    out[i]=thickness>=1?Math.max(0,h+thickness):water[i]?h:Math.max(0,h)
  }
  return out
}

export function earthTexture(raster: EarthRaster) {
  const canvas = document.createElement('canvas')
  canvas.width = raster.width
  canvas.height = raster.height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('No texture canvas')
  const data = new Uint8ClampedArray(raster.pixels.buffer as ArrayBuffer,raster.pixels.byteOffset,raster.pixels.byteLength)
  ctx.putImageData(new ImageData(data,raster.width,raster.height),0,0)
  return canvas
}
