// Axisymmetric acoustic pulse on a sphere. For pressure / (rho c) and velocity in m/s,
// dP/dt = -c div(v), dv/dt = -c grad(P). The degree-l oscillation frequency is
// c sqrt(l(l+1))/R. We start at rest, with a localised positive pressure perturbation.
// No inverse distance or normalisation of a zero-length tangent at the focus.
//
// Performance (docs/pulse-perf.md): every value below is computed with the same floating-point
// operations in the same order as the direct form, so the f32 wind is bit-identical to it.
// What is reused: the Legendre derivatives at the profile nodes (a table per footprint width,
// built on the first step from the very recurrence of radialVelocity), the longitude terms of
// each source (per column, fixed at add, shared by sources at one place), and, because a
// source never moves, the profile coordinate of every cell (its path) on grids up to PATH_CELLS.
// Overlapping pulses are still summed one after another into f32 scratch and then limited:
// a per-cell loop over pulses measured slower on V8 and no faster on JSC.
import {RAD} from '../../core/angles'
import {unitAt, type ForceGrid} from './grid'

const MAX_PULSES=12, MAX_RATIO=.6, MIN_SIGNAL=.1
// An illustrative absorption coefficient, equal for both conjugate variables. Amplitude
// halves per complete circuit. No empirical attenuation record is assumed.
const ABSORPTION=Math.LN2/(2*Math.PI)
// Cell paths (8 bytes a cell per source site and width) replace the per-cell geometry on grids
// up to PATH_CELLS, where a path stays in cache. On larger grids reading the path cost more than
// recomputing it (docs/pulse-perf.md). Paths of live pulses only: at most MAX_PULSES x 1 MiB.
const PATH_CELLS=512*256

/** Immutable spectrum of one footprint width, shared by every pulse of that width. */
interface Spectrum {
  width:number
  modes:Float64Array
  bins:number
  /** P'_l at the nodes dot = 1 - (j/bins)^2; row l - 2 holds nodes j = 0..bins. Built on first use. */
  table:Float64Array|null
}

/** Longitude terms (immutable) and cached cell paths of one source position, shared by sources at the same place. */
interface Site {
  x:number; y:number; z:number
  /** cosLon*x + sinLon*y per column, then sinLon*x - cosLon*y per column. */
  cols:Float64Array
  /** Per bins: the profile coordinate k of every cell (NaN at the focus and antipode), see pathOf. */
  paths:Map<number,Float64Array>
}

interface Pulse {
  site:Site
  spectrum:Spectrum
  phase:number; scale:number
}

/** Heat-kernel pressure footprint. Width is the local 1/e radius in radians. Mode zero
 * contributes to normalisation only. Its spatial gradient, and hence its wind, is zero. */
export function pressureModes(width:number) {
  const n=Math.ceil(8/width)
  const modes=new Float64Array(n+1)
  let peak=1
  for(let l=1;l<=n;l++) {
    const square=l*(l+1), weight=(2*l+1)*Math.exp(-square*width*width*.25)
    modes[l]=weight/Math.sqrt(square)
    peak+=weight
  }
  for(let l=1;l<=n;l++)modes[l]/=peak
  return modes
}

/** Radial velocity divided by sin(distance) on both hemispheres. Use the derivative
 * recurrence directly, even at +/-1. Opposite samples share all the polynomial work. */
export function radialVelocity(modes:Float64Array, phase:number, scale:number, bins:number,
  coeff:Float64Array, values:Float64Array) {
  const n=modes.length
  for(let l=1;l<n;l++)coeff[l]=scale*modes[l]*Math.sin(phase*Math.sqrt(l*(l+1)))
  for(let j=0;j<=bins;j++) {
    const t=j/bins, dot=1-t*t
    let even=0, odd=coeff[1], prev=0, cur=1
    for(let l=2;l<n;l++) {
      const next=((2*l-1)*dot*cur-l*prev)/(l-1)
      if(l&1)odd+=coeff[l]*next
      else even+=coeff[l]*next
      prev=cur;cur=next
    }
    values[j]=odd+even
    values[2*bins-j]=odd-even
  }
}

/** radialVelocity with the recurrence replaced by its stored values: the same products and sums
 * in the same order for every node. The table is l-major (row l - 2 holds the bins + 1 nodes), so
 * four nodes advance together as independent chains. The first call runs the recurrence itself,
 * four nodes at a time, and keeps every term. */
function profileOf(s:Spectrum, phase:number, scale:number, coeff:Float64Array, values:Float64Array, at:number) {
  const {modes,bins}=s, n=modes.length, stride=bins+1
  for(let l=1;l<n;l++)coeff[l]=scale*modes[l]*Math.sin(phase*Math.sqrt(l*(l+1)))
  const c1=coeff[1], table=s.table??buildTable(s)
  let j=0
  for(;j+3<=bins;j+=4) {
    let o0=c1,o1=c1,o2=c1,o3=c1,e0=0,e1=0,e2=0,e3=0
    for(let l=3,b=stride+j;l<n;l+=2,b+=2*stride) {
      const c=coeff[l]
      o0+=c*table[b];o1+=c*table[b+1];o2+=c*table[b+2];o3+=c*table[b+3]
    }
    for(let l=2,b=j;l<n;l+=2,b+=2*stride) {
      const c=coeff[l]
      e0+=c*table[b];e1+=c*table[b+1];e2+=c*table[b+2];e3+=c*table[b+3]
    }
    values[at+j]=o0+e0;values[at+2*bins-j]=o0-e0
    values[at+j+1]=o1+e1;values[at+2*bins-j-1]=o1-e1
    values[at+j+2]=o2+e2;values[at+2*bins-j-2]=o2-e2
    values[at+j+3]=o3+e3;values[at+2*bins-j-3]=o3-e3
  }
  for(;j<=bins;j++) {
    let odd=c1, even=0
    for(let l=3,b=stride+j;l<n;l+=2,b+=2*stride)odd+=coeff[l]*table[b]
    for(let l=2,b=j;l<n;l+=2,b+=2*stride)even+=coeff[l]*table[b]
    values[at+j]=odd+even
    values[at+2*bins-j]=odd-even
  }
}

/** P'_l at dot = 1 - (j/bins)^2 by the recurrence of radialVelocity, operation for operation. */
function buildTable(s:Spectrum) {
  const {bins}=s, n=s.modes.length, stride=bins+1
  const table=s.table=new Float64Array(stride*Math.max(0,n-2))
  let j=0
  for(;j+3<=bins;j+=4) {
    const t0=j/bins,t1=(j+1)/bins,t2=(j+2)/bins,t3=(j+3)/bins
    const d0=1-t0*t0,d1=1-t1*t1,d2=1-t2*t2,d3=1-t3*t3
    let p0=0,p1=0,p2=0,p3=0,c0=1,c1=1,c2=1,c3=1
    for(let l=2,b=j;l<n;l++,b+=stride) {
      const a=2*l-1, m=l-1
      const n0=(a*d0*c0-l*p0)/m, n1=(a*d1*c1-l*p1)/m, n2=(a*d2*c2-l*p2)/m, n3=(a*d3*c3-l*p3)/m
      table[b]=n0;table[b+1]=n1;table[b+2]=n2;table[b+3]=n3
      p0=c0;c0=n0;p1=c1;c1=n1;p2=c2;c2=n2;p3=c3;c3=n3
    }
  }
  for(;j<=bins;j++) {
    const t=j/bins, dot=1-t*t
    let prev=0, cur=1
    for(let l=2,b=j;l<n;l++,b+=stride) {
      const next=((2*l-1)*dot*cur-l*prev)/(l-1)
      table[b]=next
      prev=cur;cur=next
    }
  }
  return table
}

export function createPressurePulses(g:ForceGrid, speed:number) {
  const {W,H,N,cosLon,sinLon,cosLat,sinLat}=g
  let live:Pulse[]=[]
  // Spectra and sites are keyed by width and position. Entries no live pulse uses are dropped when it retires.
  const spectra=new Map<number,Spectrum>()
  let coeff=new Float64Array(0), profile=new Float64Array(0)
  // Per-step offsets of each live pulse's profile in `profile`.
  const offset=new Int32Array(MAX_PULSES)
  const limit=MAX_RATIO*speed
  let scratchE:Float32Array|undefined, scratchN:Float32Array|undefined
  function spectrumOf(width:number) {
    let s=spectra.get(width)
    if(!s) {
      const modes=pressureModes(width)
      s={width,modes,bins:Math.ceil(14/width),table:null}
      spectra.set(width,s)
    }
    return s
  }
  function siteOf(x:number,y:number,z:number):Site {
    for(const p of live)if(p.site.x===x&&p.site.y===y&&p.site.z===z)return p.site
    const cols=new Float64Array(2*W)
    for(let col=0;col<W;col++) {
      cols[col]=cosLon[col]*x+sinLon[col]*y
      cols[W+col]=sinLon[col]*x-cosLon[col]*y
    }
    return {x,y,z,cols,paths:new Map()}
  }
  function prune() {
    for(const [w,s] of spectra)if(!live.some(p=>p.spectrum===s))spectra.delete(w)
    for(const p of live)for(const b of p.site.paths.keys())
      if(!live.some(q=>q.site===p.site&&q.spectrum.bins===b))p.site.paths.delete(b)
  }
  /** The profile coordinate of every cell for this pulse's site and bins (NaN where it adds nothing), built on first use. */
  function pathOf(p:Pulse) {
    const {site}=p, bins=p.spectrum.bins
    let path=site.paths.get(bins)
    if(path)return path
    path=new Float64Array(N)
    const {cols,z}=site, top=2*bins
    for(let row=0,i=0;row<H;row++) {
      const sp=sinLat[row],cp=cosLat[row],spz=sp*z
      for(let col=0;col<W;col++,i++) {
        const dot=spz+cp*cols[col]
        const abs=Math.abs(dot)
        // A cell at the focus or its antipode receives nothing from this source.
        if(abs>=1-1e-15){path[i]=NaN;continue}
        const u=bins*Math.sqrt(1-abs)
        path[i]=dot>=0?u:top-u
      }
    }
    site.paths.set(bins,path)
    return path
  }
  function add(lat:number,lon:number,radius:number,strength:number) {
    if(!(speed>0&&strength>0))return
    const [x,y,z]=unitAt(lat,lon)
    const width=Math.max(2*g.dLatR,1.5*RAD,radius)
    // The input is dimensionless. Use the host atmosphere's speed, never a universal
    // wind in m/s. This is an initial condition, not a measured impact overpressure.
    const scale=speed*Math.min(MAX_RATIO,.5*strength)
    if(scale<MIN_SIGNAL)return
    if(live.length>=MAX_PULSES)live.shift()
    const spectrum=spectrumOf(width), site=siteOf(x,y,z)
    live.push({site,spectrum,phase:0,scale})
    prune()
    if(coeff.length<spectrum.modes.length)coeff=new Float64Array(spectrum.modes.length)
  }
  function step(seconds:number, outE:Float32Array, outN:Float32Array) {
    if(!live.length)return false
    // For overlapping pulses sum vectors before limiting, independently of the ambient wind.
    const many=live.length>1
    let count=0, size=0
    for(const p of live){
      p.phase+=speed*seconds/g.R
      const scale=p.scale*Math.exp(-ABSORPTION*p.phase)
      if(scale<MIN_SIGNAL)continue
      live[count++]=p
      size+=2*p.spectrum.bins+1
    }
    if(count!==live.length) {live.length=count; prune()}
    if(profile.length<size)profile=new Float64Array(size)
    for(let k=0,at=0;k<count;k++){
      const p=live[k], s=p.spectrum
      profileOf(s,p.phase,p.scale*Math.exp(-ABSORPTION*p.phase),coeff,profile,at)
      offset[k]=at; at+=2*s.bins+1
    }
    // sqrt(1-|dot|) is half-chord times sqrt(2). Uniform steps resolve both
    // endpoints without an acos per cell. The gradient is the negative projection
    // of the source onto the receiving tangent plane.
    if(!many) {
      if(count)layer(outE,outN,0)
    } else {
      layers(count,outE,outN)
    }
    return count>0
  }
  function single(outE:Float32Array, outN:Float32Array, k:number) {
    const {cols,z}=live[k].site, bins=live[k].spectrum.bins, at=offset[k], top=2*bins
    for(let row=0,i=0;row<H;row++) {
      const sp=sinLat[row],cp=cosLat[row],spz=sp*z,cpz=cp*z
      for(let col=0;col<W;col++,i++) {
        const along=cols[col]
        const dot=spz+cp*along
        const abs=Math.abs(dot)
        if(abs>=1-1e-15)continue
        const u=bins*Math.sqrt(1-abs)
        const x=dot>=0?u:top-u, j=x|0
        const pj=profile[at+j]
        const factor=pj+(x-j)*(profile[at+j+1]-pj)
        outE[i]+=factor*cols[W+col]
        outN[i]+=factor*(sp*along-cpz)
      }
    }
  }
  function singlePath(path:Float64Array, outE:Float32Array, outN:Float32Array, k:number) {
    const {cols,z}=live[k].site, at=offset[k]
    for(let row=0,i=0;row<H;row++) {
      const sp=sinLat[row],cpz=cosLat[row]*z
      for(let col=0;col<W;col++,i++) {
        const x=path[i]
        if(x!==x)continue
        const j=x|0, pj=profile[at+j]
        const factor=pj+(x-j)*(profile[at+j+1]-pj)
        outE[i]+=factor*cols[W+col]
        outN[i]+=factor*(sp*cols[col]-cpz)
      }
    }
  }
  /** Adds pulse k, from its cell path where it has one. */
  function layer(outE:Float32Array, outN:Float32Array, k:number) {
    const path=N<=PATH_CELLS?pathOf(live[k]):null
    if(path)singlePath(path,outE,outN,k)
    else single(outE,outN,k)
  }
  /** Overlapping pulses: summed one after another in f32, then limited, as in the direct form. */
  function layers(count:number, outE:Float32Array, outN:Float32Array) {
    const e=scratchE??=new Float32Array(N), n=scratchN??=new Float32Array(N)
    e.fill(0);n.fill(0)
    for(let k=0;k<count;k++)layer(e,n,k)
    const max2=limit*limit
    for(let i=0;i<N;i++){
      const a=e[i],b=n[i],v2=a*a+b*b
      const gain=v2>max2?limit/Math.sqrt(v2):1
      outE[i]+=a*gain;outN[i]+=b*gain
    }
  }
  // Only the scalar state belongs to a checkpoint. Pinning the per-site paths and
  // Legendre tables here would retain megabytes after a preview or a deep undo.
  function snapshot() {
    const saved=live.map(({site:{x,y,z},spectrum:{width},phase,scale})=>({x,y,z,width,phase,scale}))
    return ()=>{
      const current=live
      live=[]
      for(const {x,y,z,width,phase,scale} of saved){
        // Repeated restores of the same live stroke can reuse the hot caches.
        const site=current.find(p=>p.site.x===x&&p.site.y===y&&p.site.z===z)?.site??siteOf(x,y,z)
        live.push({site,spectrum:spectrumOf(width),phase,scale})
      }
      prune()
    }
  }
  /** Derived data on the active sources only. Does not include the reusable work planes. */
  function cachedBytes(){
    let bytes=0
    for(const s of spectra.values())bytes+=s.modes.byteLength+(s.table?.byteLength??0)
    for(const site of new Set(live.map(p=>p.site))){
      bytes+=site.cols.byteLength
      for(const path of site.paths.values())bytes+=path.byteLength
    }
    return bytes
  }
  return {add,step,snapshot,cachedBytes,reset(){live=[];spectra.clear();scratchE=scratchN=undefined},get active(){return live.length>0},get count(){return live.length}}
}
