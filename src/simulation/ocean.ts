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
  const east=new Float64Array(n), north=new Float64Array(n)
  for (let i=0;i<n;i++) {
    if (!depth[i]) continue
    if (i%w<w-1 && depth[i+1]) east[i]=(depth[i]+depth[i+1])/2
    if (i<n-w && depth[i+w]) north[i]=(depth[i]+depth[i+w])/2
  }
  function check(field:ArrayLike<number>) {
    if (field.length!==n) throw new RangeError('Ocean field size mismatch')
    for (let i=0;i<n;i++) if (!Number.isFinite(field[i])) throw new RangeError('Invalid ocean field')
  }
  const state=new Float64Array(3*n), work=state.slice(), slope=state.slice(), sum=state.slice()
  if (initialLevelM) {
    check(initialLevelM)
    for (let i=0;i<n;i++) if (depth[i]) {
      if (initialLevelM[i]<=-depth[i]) throw new RangeError('Initial level dries a cell')
      state[i]=initialLevelM[i]
    }
  }
  // Rotate each east/north pair once. Using the harmonic mean of the face
  // depths makes the Coriolis terms cancel in depth-weighted kinetic energy.
  function rotate(q:Float64Array,i:number,j:number) {
    if (!north[j]) return
    const weight=f*.5/(east[i]+north[j])
    slope[n+i]+=weight*north[j]*q[2*n+j]
    slope[2*n+j]-=weight*east[i]*q[n+i]
  }
  // C grid. Apply each face flux with opposite signs to adjacent cells.
  function tendency(q:Float64Array, tide?:ArrayLike<number>) {
    slope.fill(0)
    for (let i=0;i<n;i++) {
      if (!depth[i]) continue
      const head=q[i]-(tide?.[i]??0)
      if (east[i]) {
        const u=q[n+i], flux=east[i]*u/dx
        slope[i]-=flux
        slope[i+1]+=flux
        slope[n+i]=g*(head-q[i+1]+(tide?.[i+1]??0))/dx-drag*u
        if (f) {
          rotate(q,i,i)
          rotate(q,i,i+1)
          if (i>=w) {
            rotate(q,i,i-w)
            rotate(q,i,i-w+1)
          }
        }
      }
      if (north[i]) {
        const v=q[2*n+i], flux=north[i]*v/dx
        slope[i]-=flux
        slope[i+w]+=flux
        slope[2*n+i]+=g*(head-q[i+w]+(tide?.[i+w]??0))/dx-drag*v
      }
    }
  }
  /** One RK4 step. Supply the equilibrium tide field at mid-step, in metres. */
  function step(seconds:number, tideM?:ArrayLike<number>) {
    if (!(seconds>0 && seconds<=maxStepS)) throw new RangeError('Ocean step must be positive and <= maxStepS')
    if (tideM) check(tideM)
    for (let stage=0;stage<4;stage++) {
      tendency(stage?work:state,tideM)
      for (let j=0;j<state.length;j++) {
        const delta=seconds*slope[j]
        sum[j]=stage===0?delta:sum[j]+(stage===3?delta:2*delta)
        work[j]=state[j]+(stage===3?sum[j]/6:stage===2?delta:delta/2)
      }
    }
    for (let i=0;i<n;i++) if (depth[i] && work[i]<=-depth[i]) throw new RangeError('Linear ocean cannot dry a cell')
    for (const value of work) if (!Number.isFinite(value)) throw new RangeError('Ocean overflow')
    state.set(work)
  }
  function snapshot():OceanState {
    return {levelM:state.slice(0,n),eastMps:state.slice(n,2*n),northMps:state.slice(2*n)}
  }
  return {step,snapshot,maxStepS}
}
