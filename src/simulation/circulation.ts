import {basinInstance, checkWaterField} from '../native/water'
/** Linear hydrostatic Boussinesq ocean on a local staggered grid. Layer 0 is
 * the surface. Each column has 0 (land) through layers wet cells, no gaps. */
export interface CirculationGrid {
  width:number
  height:number
  layers:number
  wetLayers:ArrayLike<number>
  cellM:number
  layerM:number
  gravityMps2:number
  coriolisPerS:number
  /** Squared buoyancy frequency of the undisturbed column. */
  stabilityPerS2:number
  /** Vertical eddy viscosity for horizontal momentum. */
  viscosityM2ps:number
  bottomDragPerS:number
}

export interface CirculationForcing {
  tideM?:ArrayLike<number>
  /** Signed surface stress divided by reference density (m²/s²), on the corresponding faces. */
  eastStressM2ps2?:ArrayLike<number>
  northStressM2ps2?:ArrayLike<number>
}

export interface CirculationState {
  levelM:Float64Array
  eastMps:Float64Array
  northMps:Float64Array
  /** Upward velocity at the top of each wet layer. The bed is impermeable. */
  upMps:Float64Array
  buoyancyMps2:Float64Array
}

export function createCirculation(grid:CirculationGrid, initial:Partial<Pick<CirculationState,'levelM'|'buoyancyMps2'>>={}) {
  const {width:w,height:h,layers:L,layerM:dz,cellM:dx,gravityMps2:g,coriolisPerS:f,
    stabilityPerS2:N2,viscosityM2ps:nu,bottomDragPerS:drag}=grid
  const n=w*h, size=n*L
  if (![w,h,L,size].every(v=>Number.isSafeInteger(v) && v>0) ||
      ![dx,dz,g].every(v=>Number.isFinite(v) && v>0) || !Number.isFinite(f) ||
      ![N2,nu,drag].every(v=>Number.isFinite(v) && v>=0)) throw new RangeError('Invalid grid')
  checkWaterField(grid.wetLayers,n)
  const wet=Float64Array.from(grid.wetLayers)
  if (!wet.some(Boolean) || wet.some(k=>!Number.isInteger(k) || k<0 || k>L)) throw new RangeError('Invalid wet layer count')
  const H=dz*L, diffusion=nu/dz/dz
  const maxStepS=.8/(Math.SQRT2*Math.sqrt(g*H+N2*H*H)/dx+Math.abs(f)+drag+4*diffusion)
  if (!(maxStepS>0 && Number.isFinite(maxStepS))) throw new RangeError('Invalid timescale')
  const water=basinInstance(w,h,L,dx,dz,g,f,N2,nu,drag,wet)
  const state=water.state()
  if (initial.levelM) checkWaterField(initial.levelM,n)
  if (initial.buoyancyMps2) checkWaterField(initial.buoyancyMps2,size)
  for (let i=0;i<n;i++) if (wet[i]) {
    state[i]=initial.levelM?.[i]??0
    if (state[i]<=-dz) throw new RangeError('Dry surface layer')
    for (let k=0;k<wet[i];k++) {
      const j=k*n+i
      state[n+2*size+j]=initial.buoyancyMps2?.[j]??0
    }
  }
  function step(seconds:number,force:CirculationForcing={}) {
    if (!(seconds>0 && seconds<=maxStepS)) throw new RangeError('Step outside circulation stability limit')
    water.step(seconds,force.tideM,force.eastStressM2ps2,force.northStressM2ps2)
  }
  function snapshot():CirculationState {
    const q=water.state()
    return {levelM:q.slice(0,n),eastMps:q.slice(n,n+size),northMps:q.slice(n+size,n+2*size),
      buoyancyMps2:q.slice(n+2*size),upMps:water.up()}
  }
  return {step,snapshot,maxStepS}
}
