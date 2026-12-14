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

function field(a:ArrayLike<number>, size:number) {
  if (a.length!==size) throw new RangeError('Circulation field size mismatch')
  for (let i=0;i<size;i++) if (!Number.isFinite(a[i])) throw new RangeError('Nonfinite circulation field')
}

export function createCirculation(grid:CirculationGrid, initial:Partial<Pick<CirculationState,'levelM'|'buoyancyMps2'>>={}) {
  const {width:w,height:h,layers:L,layerM:dz,cellM:dx,gravityMps2:g,coriolisPerS:f,
    stabilityPerS2:N2,viscosityM2ps:nu,bottomDragPerS:drag}=grid
  const n=w*h, size=n*L
  if (![w,h,L,size].every(v=>Number.isSafeInteger(v) && v>0) ||
      ![dx,dz,g].every(v=>Number.isFinite(v) && v>0) || !Number.isFinite(f) ||
      ![N2,nu,drag].every(v=>Number.isFinite(v) && v>=0)) throw new RangeError('Invalid grid')
  field(grid.wetLayers,n)
  const wet=Float64Array.from(grid.wetLayers)
  if (!wet.some(Boolean) || wet.some(k=>!Number.isInteger(k) || k<0 || k>L)) throw new RangeError('Invalid wet layer count')
  const H=dz*L, diffusion=nu/dz/dz
  const maxStepS=.8/(Math.SQRT2*Math.sqrt(g*H+N2*H*H)/dx+Math.abs(f)+drag+4*diffusion)
  if (!(maxStepS>0 && Number.isFinite(maxStepS))) throw new RangeError('Invalid timescale')
  // Flat RK buffers: surface height, east velocity, north velocity, buoyancy anomaly.
  const U=n,V=U+size,B=V+size
  const state=new Float64Array(B+size), temp=state.slice(), slope=state.slice(), sum=state.slice()
  const pressure=new Float64Array(size), up=pressure.slice()
  const east=new Uint8Array(size), north=east.slice()
  if (initial.levelM) field(initial.levelM,n)
  if (initial.buoyancyMps2) field(initial.buoyancyMps2,size)
  for (let i=0;i<n;i++) {
    if (!wet[i]) continue
    state[i]=initial.levelM?.[i]??0
    if (state[i]<=-dz) throw new RangeError('Dry surface layer')
    for (let k=0;k<wet[i];k++) {
      const j=k*n+i
      if (i%w<w-1 && wet[i+1]>k) east[j]=1
      if (i<n-w && wet[i+w]>k) north[j]=1
      state[B+j]=initial.buoyancyMps2?.[j]??0
    }
  }
  function continuity(q:Float64Array) {
    for (let i=0;i<n;i++) {
      let vertical=0
      for (let k=wet[i]-1;k>=0;k--) {
        const j=k*n+i
        vertical-=dz/dx*(q[U+j]-(i%w?q[U+j-1]:0)+q[V+j]-(i>=w?q[V+j-w]:0))
        up[j]=vertical
      }
    }
  }
  function mix(q:Float64Array, offset:number, mask:Uint8Array, j:number, stress?:ArrayLike<number>) {
    const speed=q[offset+j]
    const above=j<n?(stress?.[j]??0)/dz:diffusion*(q[offset+j-n]-speed)
    const below=mask[j+n]?diffusion*(q[offset+j+n]-speed):-drag*speed
    return above+below
  }
  function tendency(q:Float64Array, force:CirculationForcing) {
    continuity(q)
    slope.fill(0)
    for (let i=0;i<n;i++) {
      slope[i]=up[i]
      let head=g*(q[i]-(force.tideM?.[i]??0))
      for (let k=0;k<wet[i];k++) {
        const j=k*n+i, db=dz*q[B+j]
        pressure[j]=head-db/2
        head-=db
        slope[B+j]=-N2*(up[j]+(k+1<wet[i]?up[j+n]:0))/2
      }
    }
    for (let j=0;j<size;j++) {
      const i=j%n
      if (east[j]) {
        const v=q[V+j]+q[V+j+1]+(i<w?0:q[V+j-w]+q[V+j-w+1])
        slope[U+j]=(pressure[j]-pressure[j+1])/dx+f*v/4+mix(q,U,east,j,force.eastStressM2ps2)
      }
      if (north[j]) {
        const u=q[U+j]+q[U+j+w]+(i%w?q[U+j-1]+q[U+j+w-1]:0)
        slope[V+j]=(pressure[j]-pressure[j+w])/dx-f*u/4+mix(q,V,north,j,force.northStressM2ps2)
      }
    }
  }
  function step(seconds:number,force:CirculationForcing={}) {
    if (!(seconds>0 && seconds<=maxStepS)) throw new RangeError('Step outside circulation stability limit')
    for (const a of [force.tideM,force.eastStressM2ps2,force.northStressM2ps2]) if (a) field(a,n)
    for (let k=0;k<4;k++) {
      tendency(k?temp:state,force)
      for (let j=0;j<state.length;j++) {
        const delta=seconds*slope[j]
        sum[j]=k===0?delta:sum[j]+(k===3?delta:2*delta)
        temp[j]=state[j]+(k===3?sum[j]/6:k===2?delta:delta/2)
      }
    }
    field(temp,temp.length)
    for (let i=0;i<n;i++) if (wet[i] && temp[i]<=-dz) throw new RangeError('Dry surface layer')
    state.set(temp)
  }
  function snapshot():CirculationState {
    continuity(state)
    return {levelM:state.slice(0,n),eastMps:state.slice(U,V),northMps:state.slice(V,B),
      upMps:up.slice(),buoyancyMps2:state.slice(B)}
  }
  return {step,snapshot,maxStepS}
}
