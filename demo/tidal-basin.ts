import {createOcean} from '../src/simulation/ocean'
import {createCirculation,type CirculationState} from '../src/simulation/circulation'
import type {OrbitVector} from '../src/simulation/orbits'

const w=15, h=9, n=w*h, dx=60000, dt=240, halfDay=43200
const depth=Float64Array.from({length:n},(_,i)=>{
  const x=i%w-7,y=Math.floor(i/w)-4
  if ((x+3)**2+(y-1)**2<=1 || (x>3 && y<-1) || (x<-4 && y>2)) return 0
  return 120+200*Math.cos(x/5)*Math.cos(y/4)
})
const wet=depth.map(d=>Math.round(d/100))

/** Integrate forward, even when the viewer scrubs backward. The basin is centred
 * on the station. Build a new history only when latitude or gravity mode changes. */
export function tidalBasin(latitudeDeg:number, radius:number, gravity:number,
  sources:(seconds:number)=>{positionM:OrbitVector,mu:number}[], layered=false) {
  const lat=latitudeDeg*Math.PI/180, tilt=23*Math.PI/180, omega=2*Math.PI/86400
  const grid={width:w,height:h,cellM:dx,gravityMps2:gravity,coriolisPerS:2*omega*Math.sin(lat)}
  const ocean=layered?null:createOcean({...grid,depthM:depth,dragPerS:1/18000})
  const volume=layered?createCirculation({...grid,layers:3,layerM:100,wetLayers:wet,
    stabilityPerS2:1e-4,viscosityM2ps:.02,bottomDragPerS:1/18000}):null
  const wind=Float64Array.from(depth,(_,i)=>.00008*Math.cos(Math.PI*Math.floor(i/w)/8))
  const normals=Array.from(depth,(_,i)=>{
    const phi=lat+(Math.floor(i/w)-4)*dx/radius, lon=(i%w-7)*dx/(radius*Math.cos(lat))
    return [Math.cos(phi)*Math.cos(lon),Math.cos(phi)*Math.sin(lon),Math.sin(phi)]
  })
  const tide=new Float64Array(n)
  const frames:(Pick<CirculationState,'levelM'|'eastMps'|'northMps'> & Partial<Pick<CirculationState,'upMps'>>)[]=[]
  for (let t=-2*halfDay;t<=halfDay;t+=dt) {
    if (t>=-halfDay) frames.push(volume?volume.snapshot():ocean!.snapshot())
    if (t===halfDay) break
    const mid=t+dt/2, angle=mid*omega
    tide.fill(0)
    for (const {positionM:p,mu} of sources(mid)) {
      // Transform each direction once, rather than rotating every cell per step.
      const d=Math.hypot(...p), amplitude=mu/d/gravity*(radius/d)**2
      const y=p[1]*Math.cos(tilt)+p[2]*Math.sin(tilt)
      const a=(p[0]*Math.cos(angle)+y*Math.sin(angle))/d
      const b=(y*Math.cos(angle)-p[0]*Math.sin(angle))/d
      const c=(p[2]*Math.cos(tilt)-p[1]*Math.sin(tilt))/d
      for (let i=0;i<n;i++) {
        const v=normals[i], cosine=v[0]*a+v[1]*b+v[2]*c
        tide[i]+=amplitude*(3*cosine*cosine-1)/2
      }
    }
    if (volume) volume.step(dt,{tideM:tide,eastStressM2ps2:wind})
    else ocean!.step(dt,tide)
  }
  return (t:number,ctx:CanvasRenderingContext2D,layer=0)=>{
    const time=(t+halfDay)/dt, lower=Math.floor(time), weight=time-lower
    const a=frames[lower], b=frames[lower+1]??a
    const mix=(x:number,y:number)=>x+(y-x)*weight
    const offset=layer*n
    const east=(i:number)=>mix(a.eastMps[offset+i],b.eastMps[offset+i])
    const north=(i:number)=>mix(a.northMps[offset+i],b.northMps[offset+i])
    const size=ctx.canvas.width/w
    let level=0, speed=0
    for (let i=0;i<n;i++) {
      const x=i%w, y=Math.floor(i/w)
      const z=mix(a.levelM[i],b.levelM[i])
      const u=(east(i)+(x?east(i-1):0))/2, v=(north(i)+(y?north(i-w):0))/2
      const strength=Math.hypot(u,v)
      if (i===(n-1)/2) { level=z; speed=strength }
      ctx.save()
      ctx.translate((x+.5)*size,(h-y-.5)*size)
      ctx.fillStyle=wet[i]>layer?`hsl(${z>0?27:199} 60% ${15+Math.min(45,Math.abs(z)*400)}%)`:'#414955'
      ctx.fillRect(-size/2,-size/2,size-1,size-1)
      if (i===(n-1)/2) {
        ctx.strokeStyle='white'
        ctx.strokeRect(-size/2+1,-size/2+1,size-3,size-3)
      }
      if (strength>1e-6) {
        ctx.rotate(Math.atan2(-v,u))
        const len=Math.min(size*.4,strength*500)
        ctx.strokeStyle='#e0faff'
        ctx.beginPath()
        ctx.moveTo(-len,0);ctx.lineTo(len,0)
        ctx.lineTo(len*.4,-len*.35);ctx.moveTo(len,0);ctx.lineTo(len*.4,len*.35)
        ctx.stroke()
      }
      ctx.restore()
    }
    const center=offset+(n-1)/2
    return {level,speed,vertical:a.upMps && b.upMps?mix(a.upMps[center],b.upMps[center]):null}
  }
}
