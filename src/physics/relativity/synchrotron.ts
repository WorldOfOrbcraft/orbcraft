import {SPEED_OF_LIGHT_MS as c} from '../../core/physicalConstants'
import {integrateAdaptive} from './transferQuadrature'
import type {TransferMedium} from './transfer'

const charge=1.602176634e-19, mass=9.1093837139e-31, epsilon=8.8541878188e-12
const critical=3*charge/(4*Math.PI*mass)
const power=Math.sqrt(3)*charge**3/(4*Math.PI*epsilon*mass*c)

/** F(x)=x integral_x^infinity K_5/3(z) dz and A(x)=x² K_5/3(x).
 * Exchange the integrations in the cosh representation of K to avoid
 * nested quadrature. Factor out exp(-x) before integrating the tail. */
export function synchrotronKernel(x:number) {
  if (!(Number.isFinite(x)&&x>0)) throw new RangeError('Expected positive frequency ratio')
  if (x>750) return {emission:0,absorption:0}
  if (x<1e-18) {
    const emission=2.1495282415344786*Math.cbrt(x)
    return {emission,absorption:emission*2/3}
  }
  const upper=Math.acosh(1+64/x)
  function integrate(absorption:boolean) {
    const result=integrateAdaptive(t=>{
      const h=Math.cosh(t)
      return Math.exp(-x*(h-1))*Math.cosh(5*t/3)/(absorption?1:h)
    },0,upper,{relTol:2e-12})
    if (!result.converged) throw new RangeError('Synchrotron quadrature failed')
    return result.value
  }
  const scale=x*Math.exp(-x/2)
  return {emission:scale*integrate(false)*Math.exp(-x/2),absorption:scale*scale*integrate(true)}
}

export interface ElectronBin {
  /** Integrated electron density in this energy and pitch-angle bin, m^-3. */
  densityM3:number
  gamma:number
  /** Rest-frame magnetic field times sine of the particle pitch angle, T. */
  perpendicularFieldT:number
}

/** Optically thin losses at fixed pitch angle, no external heating.
 * Integrates d gamma/dt = -k gamma² in the local rest frame. The
 * application must choose where to leave the ultrarelativistic model. */
export function coolSynchrotron(bins:readonly ElectronBin[],seconds:number,minGamma=10) {
  if (!(Number.isFinite(seconds)&&seconds>=0&&Number.isFinite(minGamma)&&minGamma>1))
    throw new RangeError('Invalid cooling duration or cutoff')
  const coefficient=charge**4/(6*Math.PI*epsilon*mass**3*c**3)
  let radiatedJm3=0
  const populations=bins.map(bin=>{
    const {gamma,perpendicularFieldT:b,densityM3:n}=bin
    if (!(Number.isFinite(gamma)&&gamma>=minGamma&&Number.isFinite(n)&&n>=0&&Number.isFinite(b)&&b>=0))
      throw new RangeError('Invalid cooling population')
    const change=coefficient*b*b*gamma*seconds
    const next=gamma/(1+change)
    if (!(next>=minGamma)) throw new RangeError('Cooling crosses the relativistic cutoff')
    radiatedJm3+=n*mass*c*c*next*change
    return {...bin,gamma:next}
  })
  return {populations,radiatedJm3}
}

const start=-42, resolution=64, count=48*resolution+1
function buildKernelTable(){
  const f=new Float64Array(count), a=new Float64Array(count)
  for(let i=0;i<count;i++){
    const pair=synchrotronKernel(Math.exp(start+i/resolution))
    f[i]=Math.log(pair.emission)
    a[i]=Math.log(pair.absorption)
  }
  return {f,a}
}
let table:ReturnType<typeof buildKernelTable>|undefined

/** Angle-averaged classical ultra-relativistic emission in a tangled field.
 * Thermal and nonthermal populations can be supplied as independent bins.
 * The realtime table is shared and lazy, never used by default. */
export function synchrotronMedium(segments:readonly (readonly ElectronBin[])[],
  profile:'offline'|'realtime'='offline'):TransferMedium {
  if (profile!=='offline' && profile!=='realtime') throw new RangeError('Unknown profile')
  const bins=segments.map(segment=>segment.flatMap(({densityM3:n,gamma,perpendicularFieldT:b})=>{
    if (!(Number.isFinite(n)&&n>=0&&Number.isFinite(gamma)&&gamma>1&&Number.isFinite(b)&&b>=0))
      throw new RangeError('Invalid electron bin')
    if (n===0||b===0) return []
    const nu=critical*b*gamma*gamma, j=n*power*b/(4*Math.PI)
    if (!(nu>0 && Number.isFinite(nu) && Number.isFinite(j))) throw new RangeError('Electron bin outside numerical range')
    return [{nu,j,alpha:j/(mass*gamma)}]
  }))
  const lookup=profile==='realtime'?(table??=buildKernelTable()):undefined
  // Equal ratios recur across cells with different densities. Never round the
  // key or interpolate an offline result. Bound storage even for a spectral scan.
  const exact=new Map<number,ReturnType<typeof synchrotronKernel>>()
  // Transfer often revisits the same spectral grid. The segment is part of
  // the key even when two segments have the same critical frequencies.
  // Direct mapping keeps a continuous frequency sweep allocation-free on
  // table hits. Hash collisions only replace a slot, never relax equality.
  const spectrum=new Float64Array(4*256)
  const key=new Float64Array(1),words=new Uint32Array(key.buffer)
  return {coefficients(index,frequency,out){
    const row=bins[index]
    if (!row||!(frequency>0&&Number.isFinite(frequency))||out.length<2)
      throw new RangeError('Invalid synchrotron segment, frequency or output')
    key[0]=frequency
    const slot=(Math.imul(words[0]!^words[1]!^index,0x9e3779b1)>>>24)*4
    if(spectrum[slot]===frequency && spectrum[slot+1]===index){
      out[0]=spectrum[slot+2]!;out[1]=spectrum[slot+3]!
      return
    }
    let j=0,alpha=0
    for(const bin of row){
      const x=frequency/bin.nu
      if(x>750) continue
      const pos=lookup?(Math.log(x)-start)*resolution:-1
      if(lookup&&pos>=0&&pos<count-1){
        const {a,f}=lookup
        const i=Math.floor(pos), t=pos-i
        j+=bin.j*Math.exp(f[i]!+t*(f[i+1]!-f[i]!))
        alpha+=bin.alpha*Math.exp(a[i]!+t*(a[i+1]!-a[i]!))
      } else {
        let pair=exact.get(x)
        if(!pair){
          pair=synchrotronKernel(x)
          if(exact.size===4096)exact.clear()
          exact.set(x,pair)
        }
        j+=bin.j*pair.emission
        alpha+=bin.alpha*pair.absorption
      }
    }
    alpha=alpha/frequency/frequency
    spectrum[slot]=frequency;spectrum[slot+1]=index
    spectrum[slot+2]=j;spectrum[slot+3]=alpha
    out[0]=j;out[1]=alpha
  }}
}
