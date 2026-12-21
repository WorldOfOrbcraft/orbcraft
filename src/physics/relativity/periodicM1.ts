/** Uniform Cartesian periodic Minkowski transport, c=1, transparent medium.
 * Raw states use four packed Float64 blocks E, Fx, Fy, Fz with z innermost.
 */
export interface PeriodicM1Batch {
  cells: readonly [number,number,number]
  spacing: readonly [number,number,number]
  dt: number
  steps: number
}

export function validatePeriodicM1(input: Float64Array, batch: PeriodicM1Batch): number {
  const {cells,spacing,dt,steps}=batch
  const n=cells[0]*cells[1]*cells[2]
  if (cells.length!==3 || cells.some(v=>!Number.isSafeInteger(v)||v<=0) ||
      !Number.isSafeInteger(4*n) || !(input instanceof Float64Array) || input.length!==4*n)
    throw new RangeError('Invalid M1 dimensions or state length')
  if (spacing.length!==3 || spacing.some(v=>!Number.isFinite(v)||v<=0) ||
      !(dt>=0 && Number.isFinite(dt)) || !Number.isSafeInteger(steps) || steps<0 ||
      spacing.reduce((s,h)=>s+dt/h,0)>1) throw new RangeError('Invalid M1 timestep or CFL')
  pressure(input,n)
  return n
}

function pressure(u:Float64Array,n:number,P?:Float64Array) {
  for(let i=0;i<n;i++) {
    const E=u[i]!, x=u[i+n]!/E, y=u[i+2*n]!/E, z=u[i+3*n]!/E
    const f2=x*x+y*y+z*z
    if (!(Number.isFinite(E) && E>0 && f2<=1+8*Number.EPSILON))
      throw new RangeError('Non-realizable M1 cell '+i)
    if (!P) continue
    const gap=Math.max(0,1-f2), s=Math.sqrt(1+3*gap), iso=E*(gap/(1+s)), b=3/(2+s)
    P[i]=iso+b*x*x*E
    P[i+n]=b*x*y*E
    P[i+2*n]=b*x*z*E
    P[i+3*n]=iso+b*y*y*E
    P[i+4*n]=b*y*z*E
    P[i+5*n]=iso+b*z*z*E
  }
}

/** Independent result. All step buffers are reused within the batch. */
export function evolvePeriodicM1(input:Float64Array,batch:PeriodicM1Batch):Float64Array {
  const n=validatePeriodicM1(input,batch)
  let u=new Float64Array(input)
  if (!batch.steps || batch.dt===0 || n===1) return u
  let next=new Float64Array(4*n)
  const P=new Float64Array(6*n)
  const {cells,spacing,dt}=batch
  const stride=[cells[1]*cells[2],cells[2],1]
  const tensor=[[0,1,2],[1,3,4],[2,4,5]]
  const ratio=spacing.map((h,a)=>cells[a]===1?0:dt/h)
  const center=1-ratio.reduce((s,r)=>s+r,0)
  for(let step=0;step<batch.steps;step++) {
    pressure(u,n,P)
    for(let p=0;p<4*n;p++) next[p]=center*u[p]!
    for(let a=0;a<3;a++) {
      const w=ratio[a]!/2, delta=stride[a]!, span=delta*cells[a]!
      if (!w) continue
      for(let q=0;q<4;q++) {
        const flux=q===0 ? u : P
        const offset=n*(q===0 ? a+1 : tensor[a]![q-1]!)
        const block=n*q
        for(let base=0;base<n;base+=span) for(let j=0;j<span;j++) {
          const p=base+j
          const l=p-delta+(j<delta ? span : 0)
          const r=p+delta-(j>=span-delta ? span : 0)
          next[block+p]!+=(w*u[block+l]!+w*flux[offset+l]!)+(w*u[block+r]!-w*flux[offset+r]!)
        }
      }
    }
    const old=u
    u=next
    next=old
  }
  pressure(u,n)
  return u
}
