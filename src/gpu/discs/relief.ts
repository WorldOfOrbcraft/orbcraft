import {resolveHillshadeGrid,visitGridSlopes} from '../../terrain/hillshade'
import {hasWasm,preferKernel,type KernelLoadOptions} from '../../native/compute'
import {DISC_RELIEF_NATIVE_COLD_CELLS} from '../../native/cold'

/** North-first whole-globe cells, 2:1. The distances and elevations are in metres. */
export interface DiscReliefInput {
  /** 'auto' streams large grids through WebAssembly once the kernel is loaded (`loadDiscReliefKernel`). 'wasm' still
   * permits an unavailable host to fall back. Both give the same bytes. */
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

// 0.44: the kernel (native/compute/disc_relief.rs, about 17 kB of gzip) is a chunk of its own, imported on demand, so
// `./gpu/planet-discs` no longer carries it in its first load.
type DiscReliefKernel=typeof import('../../native/discRelief')
let kernel:DiscReliefKernel|undefined,loading:Promise<DiscReliefKernel>|undefined

/** Load the disc relief kernel's module (a separate chunk, compiled on its first run). Resolves to false where the realm
 * has no WebAssembly; rejects if the chunk cannot be fetched, after which a later call tries again. A page that wants
 * the kernel for its first relief awaits this once; otherwise the first large relief starts it and runs in TypeScript,
 * with the same bytes. 0.45: `{compile: true}` also compiles and instantiates the WebAssembly (asynchronously) and resolves to whether
 * it compiled; `preloadKernels` of `./view` does this in idle time. */
export function loadDiscReliefKernel(options:KernelLoadOptions={}):Promise<boolean> {
  if(!hasWasm())return Promise.resolve(false)
  loading??=import('../../native/discRelief').then(module=>kernel=module,error=>{loading=undefined;throw error})
  return loading.then(module=>options.compile?module.prepareDiscReliefKernel():true)
}
/** True once `loadDiscReliefKernel` has loaded the kernel's module. */
export const discReliefKernelLoaded=():boolean=>!!kernel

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
  // Rust/WASM in row bands for large grids: the same bytes (docs/disc-relief-native.md). A call that would use the
  // kernel before it is loaded starts loading it and runs in TypeScript.
  if(!kernel){if(preferKernel(input.backend,width*height>=DISC_RELIEF_NATIVE_COLD_CELLS))loadDiscReliefKernel().catch(()=>{})}
  else if(kernel.useDiscReliefNative(width*height,input.backend)&&kernel.discReliefNative({width,height,samples,radiusM,noData,waterLevelM,exaggeration,minCos:settings.minCos},slopes))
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
