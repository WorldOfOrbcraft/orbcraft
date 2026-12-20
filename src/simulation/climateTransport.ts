import type {ClimateWorld,ClimateState,ClimateFlux} from './planetClimate'

/** A streamfunction on vertices gives divergence-free volume transport.
 * Coast vertices are fixed to zero. Each internal face is counted once. */
export function climateTransport(w:ClimateWorld,s:ClimateState,drivers:ClimateFlux[],caps:number[],airCap:number){
  const {width:n,height:h,planet:p,columns:c}=w,q=s.columns,N=n*h
  const area=4*Math.PI*p.radiusM**2/N
  let movingCapacity=Infinity
  for(let i=0;i<N;i++)if(c[i].ocean)movingCapacity=Math.min(movingCapacity,caps[i])
  if(!Number.isFinite(movingCapacity))movingCapacity=0
  const field=()=>new Float64Array(N)
  const airEastMs=field(),airNorthMs=field(),oceanEastMs=field(),oceanNorthMs=field()
  const airW=field(),oceanW=field(),vapor=field(),ice=field(),rate=field()
  const a=new Float64Array(N+n),b=new Float64Array(N+n)
  const sign=Math.sign(p.rotationS),speed=Math.abs(p.rotationS)/(2*Math.PI*p.radiusM)
  for(let i=n;i<N;i++){
    const j=i%n?i-1:i+n-1,y=Math.floor(i/n),mu=1-2*y/h
    const scale=sign*p.radiusM*(1-mu*mu)
    const contrast=(q[i].airK+q[j].airK-q[i-n].airK-q[j-n].airK)/(q[i].airK+q[j].airK+q[i-n].airK+q[j-n].airK)
    const jet=Math.sin(3*Math.asin(mu))+Math.tanh(contrast*h)
    a[i]=airCap?(drivers[i].airStream??scale*p.windMs*jet/(1+Math.abs(p.windMs)*speed)):0
    if(c[i].ocean&&c[j].ocean&&c[i-n].ocean&&c[j-n].ocean){
      const gradient=(q[i].temperatureK[0]-q[i-n].temperatureK[0])/q[i].temperatureK[0]
      b[i]=drivers[i].oceanStream??scale*p.currentMs*(jet+Math.tanh(gradient*h))
    }
  }
  function face(i:number,j:number,east:boolean,length:number,A:number,B:number){
    const sea=c[i].ocean&&c[j].ocean
    const ai=A/area,bi=sea?B/area:0
    const aspect=length**2/area**2
    const ka=airCap?p.airMixM2s*aspect:0,kb=sea?p.oceanMixM2s*aspect:0
    const vi=q[i],vj=q[j]
    const ha=airCap*(ai*(ai>=0?vi.airK:vj.airK)+ka*(vi.airK-vj.airK))
    const hb=bi*movingCapacity*(bi>=0?vi.temperatureK[0]:vj.temperatureK[0])+
      kb*Math.min(caps[i],caps[j])*(vi.temperatureK[0]-vj.temperatureK[0])
    airW[i]-=ha;airW[j]+=ha;oceanW[i]-=hb;oceanW[j]+=hb
    const u=east?airEastMs:airNorthMs,v=east?oceanEastMs:oceanNorthMs
    u[i]+=A/(2*length);u[j]+=A/(2*length)
    if(sea){v[i]+=B/(2*length);v[j]+=B/(2*length)}
    const x=c[i].volatile,y=c[j].volatile
    let ki=0
    if(x&&y&&x.id===y.id&&x.fusionJkg===y.fusionJkg&&x.vaporizationJkg===y.vaporizationJkg){
      const flux=ai*(ai>=0?vi.vapor:vj.vapor)+ka*(vi.vapor-vj.vapor)
      vapor[i]-=flux;vapor[j]+=flux
      const slope=c[i].elevationM-c[j].elevationM+vi.ice/x.iceDensity-vj.ice/y.iceDensity
      ki=p.iceFlowM2s*aspect
      const slide=ki*Math.max(-vj.ice,Math.min(vi.ice,slope*x.iceDensity))
      ice[i]-=slide;ice[j]+=slide
    }
    const r=ka+kb+ki+Math.abs(ai)+Math.abs(bi)
    rate[i]+=r;rate[j]+=r
  }
  let limit=Infinity
  for(let y=0;y<h;y++){
    const north=Math.asin(1-2*y/h),south=Math.asin(1-2*(y+1)/h)
    const dy=p.radiusM*(north-south),dx=2*Math.PI*p.radiusM*Math.cos(south)/n
    for(let x=0;x<n;x++){
      const i=y*n+x,j=x===n-1?i+1-n:i+1
      face(i,j,true,dy,a[j]-a[j+n],b[j]-b[j+n])
      if(y+1<h)face(i+n,i,false,dx,a[i+n]-a[j+n],b[i+n]-b[j+n])
    }
  }
  for(const r of rate)if(r>0)limit=Math.min(limit,.4/r)
  return {airEastMs,airNorthMs,oceanEastMs,oceanNorthMs,airW,oceanW,vapor,ice,limit}
}
