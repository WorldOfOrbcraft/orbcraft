import {basinInstance, checkWaterField} from '../native/water'
/** Local linear shallow water over a fixed bed. Rows run south to north.
 * A zero depth cell is land. Outer edges and land faces are impermeable. */
export interface OceanBasin {
  width:number
  height:number
  cellM:number
  depthM:ArrayLike<number>
  gravityMps2:number
  coriolisPerS?:number
  dragPerS?:number
}

/** Face velocity at the east and north sides of each cell. All arrays are snapshots. */
export interface OceanState {
  levelM:Float64Array
  eastMps:Float64Array
  northMps:Float64Array
}

export function createOcean(basin:OceanBasin, initialLevelM?:ArrayLike<number>) {
  const {width:w,height:h,cellM:dx,gravityMps2:g,coriolisPerS:f=0,dragPerS:drag=0}=basin
  const n=w*h
  if (![w,h,n].every(x=>Number.isSafeInteger(x) && x>0) || basin.depthM.length!==n ||
    ![dx,g,f,drag].every(Number.isFinite) || dx<=0 || g<=0 || drag<0)
    throw new RangeError('Invalid ocean basin')
  const depth=Float64Array.from(basin.depthM)
  let deepest=0
  for (const d of depth) {
    if (!Number.isFinite(d) || d<0) throw new RangeError('Invalid ocean depth')
    deepest=Math.max(deepest,d)
  }
  if (!deepest) throw new RangeError('Basin has no water')
  const maxStepS=.8/(Math.SQRT2*Math.sqrt(g*deepest)/dx+Math.abs(f)+drag)
  if (!Number.isFinite(maxStepS) || maxStepS<=0) throw new RangeError('Invalid ocean timescale')
  const water=basinInstance(w,h,0,dx,1,g,f,0,0,drag,depth)
  if (initialLevelM) {
    checkWaterField(initialLevelM,n)
    const state=water.state()
    for (let i=0;i<n;i++) if (depth[i]) {
      if (initialLevelM[i]<=-depth[i]) throw new RangeError('Initial level dries a cell')
      state[i]=initialLevelM[i]
    }
  }
  function step(seconds:number,tideM?:ArrayLike<number>) {
    if (!(seconds>0 && seconds<=maxStepS)) throw new RangeError('Ocean step must be positive and <= maxStepS')
    water.step(seconds,tideM)
  }
  function snapshot():OceanState {
    const state=water.state()
    return {levelM:state.slice(0,n),eastMps:state.slice(n,2*n),northMps:state.slice(2*n)}
  }
  return {step,snapshot,maxStepS}
}
