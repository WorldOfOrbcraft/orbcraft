// rtk proxy bun tools/perf/water-current.ts [path/to/1024.i16.gz]
// rtk proxy bun build tools/perf/water-current.ts --target=node --outfile=.local/water-current/probe.mjs
// rtk proxy node .local/water-current/probe.mjs
// Identical resolved water, packed with and without the optional velocity diagnostic.
// Each pair has the same bed, wave and depth. This does not benchmark simulation or upload.
import {readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {earthForceWaters} from '../../src/solar/surface'
import {createPlanetForces, reduceForceBed, type PlanetForceEvent} from '../../src/simulation/forces'
import {packWaterPlane} from '../../src/gpu/waterResponse'

const bytes=gunzipSync(readFileSync(process.argv[2] ?? 'public/packs/solar/surfaces/earth/1024.i16.gz'))
const heights=new Int16Array(bytes.buffer,bytes.byteOffset,1024*512)
const ids = (n:number) => Int32Array.from({length:n},(_,i)=>i)
const median = (a:number[]) => +a.sort((x,y)=>x-y)[a.length>>1].toFixed(4)
const vent = {kind:'volcano',lon:0,lat:0,radiusDeg:10.7,strength:2.13} as const
const impact = {kind:'impact',lon:3.2,lat:53.6,radiusDeg:2.5,strength:1} as const

function measure(width:number, event:PlanetForceEvent) {
  const height=width/2, n=width*height, columns=ids(width), rows=ids(height)
  const etopo=event.kind==='impact'
  const elevation=etopo ? reduceForceBed(heights,1024,512,1024/width) : new Float32Array(n).fill(-4000)
  const f=createPlanetForces({width,height,elevation,...(etopo ? earthForceWaters(elevation) : {})})
  const waterOnly={width,height,radiusM:f.radiusM,water:f.water,wave:f.wave,
    groundElevationM:f.groundElevationM,waterDatumM:f.waterDatumM}
  const a=new Float32Array(4*n), b=new Float32Array(4*n)
  const base:number[]=[], current:number[]=[], extra:number[]=[], total:number[]=[]
  const samples: number[][]=[]
  f.apply(event)
  for (let k=0;k<=48;k++) {
    if(k) f.step(1/60)
    const plain = () => {
      const now=performance.now()
      packWaterPlane(a,columns,rows,waterOnly)
      if(k>12) base.push(performance.now()-now)
    }
    const flow = () => {
      const start=performance.now()
      const speed=f.waterSpeedMps!, jump=f.waterJumpMps!
      const then=performance.now()
      packWaterPlane(b,columns,rows,f)
      const end=performance.now()
      if(speed!==f.waterSpeedMps || jump!==f.waterJumpMps) throw Error('Replaced the current plane')
      if(k>12) {extra.push(then-start);current.push(end-then);total.push(end-start)}
    }
    if (k%2) {plain();flow()} else {flow();plain()}
    let before=0,after=0
    for(let i=0;i<4*n;i+=4) {
      if (a[i]>.01) before++
      if (b[i]>.01) after++
      if (!(b[i]>=0 && b[i]<=1) || a[i+1]!==b[i+1] || a[i+2]!==b[i+2] || a[i+3]!==b[i+3])
        throw Error('Unexpected change in surface at '+i/4)
    }
    if(!k && event.kind==='volcano' && (!before || after)) throw Error('Stationary uplift misclassified')
    if(k%12===0) samples.push([k,before,after])
  }
  console.log(JSON.stringify({width,kind:event.kind,bytes:n*8,frames:base.length,ms:{height:median(base),
    derive:median(extra),pack:median(current),total:median(total)},samples}))
}
for (const width of [256,512,1024]) for(const event of [vent,impact]) measure(width,event)
