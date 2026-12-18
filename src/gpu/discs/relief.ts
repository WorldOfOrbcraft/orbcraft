import {resolveHillshadeGrid,visitGridSlopes} from '../../terrain/hillshade'
import {discReliefNative,useDiscReliefNative} from '../../native/discRelief'

/** North-first whole-globe cells, 2:1. The distances and elevations are in metres. */
export interface DiscReliefInput {
  /** 'auto' streams large grids through WebAssembly. 'wasm' still permits an unavailable host to fall back. */
  readonly backend?:import('../../native/compute').KernelBackend
  readonly width:number
  readonly height:number
  readonly samples:ArrayLike<number>
  readonly radiusM:number
  /** For Int16 DEMs this defaults to -32768. Non-finite centres are always missing. */
  readonly noData?:number
  /** Optional flat water plane. Omit for an airless body with negative heights. */
  readonly waterLevelM?:number
  /** Display scale, applied before packing. Defaults to physical slopes (1). */
  readonly exaggeration?:number
}

/** Immutable two-channel signed slope field for a moving light. No albedo or baked shadows. */
export interface DiscRelief {
  readonly width:number
  readonly height:number
  /** Interleaved east and north rise/run. 128 is flat, 254 steps per unit. */
  readonly slopes:Uint8Array
}

const bounds=[-180,-90,180,90] as const
const validShape=(w:number,h:number)=>Number.isSafeInteger(h)&&h>=2&&w===2*h
const pack=(s:number)=>Number.isFinite(s)?128+Math.min(127,Math.max(-127,Math.round(254*s))):128

/** Compute once per immutable DEM level, preferably on a worker for large grids.
 * The source remains untouched. Missing cells shade with the reference sphere's normal. */
export function createDiscRelief(input:DiscReliefInput):DiscRelief {
  const {width,height,samples,radiusM,exaggeration=1,waterLevelM}=input
  if(!validShape(width,height)||samples.length!==width*height)throw RangeError('Disc relief requires a 2:1 grid of cell centres')
  if(exaggeration<0||waterLevelM!==undefined&&!Number.isFinite(waterLevelM))throw RangeError('Invalid disc relief settings')
  const settings=resolveHillshadeGrid({width,height,bounds},{registration:'cell',radiusM,exaggeration})
  const noData=input.noData??(samples instanceof Int16Array?-32768:undefined)
  const slopes=new Uint8Array(width*height*2)
  // Rust/WASM in row bands for large grids: the same bytes (docs/disc-relief-native.md).
  if(useDiscReliefNative(width*height,input.backend)&&discReliefNative({width,height,samples,radiusM,noData,waterLevelM,exaggeration,minCos:settings.minCos},slopes))
    return {width,height,slopes}
  visitGridSlopes(samples,width,height,bounds,noData,radiusM,settings,(i,e,n)=>{
    slopes[i*2]=pack(e)
    slopes[i*2+1]=pack(n)
  },waterLevelM)
  return {width,height,slopes}
}

export function checkDiscRelief(map:DiscRelief) {
  if(!validShape(map.width,map.height)||!(map.slopes instanceof Uint8Array)||map.slopes.length!==map.width*map.height*2)
    throw RangeError('Expected two slope bytes for each disc relief cell')
  return map
}
