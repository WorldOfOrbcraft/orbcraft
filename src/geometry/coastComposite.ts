// Extracted from homo/shared/coastComposite.ts; provenance in docs/extraction.json.
import type{MultiLineString,Position}from'../core/geojson'
import type{Bounds}from'../core/types'
import{wrapLongitude}from'../core/angles'
/** Clip global segments outside the regional rectangle; no synthetic edge closure. */
export function outsideRegion(shape:MultiLineString,bounds:Bounds):MultiLineString{
 const[w,s,e,n]=bounds,mid=(w+e)/2,coordinates:Position[][]=[]
 for(const line of shape.coordinates){let run:Position[]=[]
  const flush=()=>{if(run.length>1)coordinates.push(run);run=[]}
  for(let i=1;i<line.length;i++){
   const a=line[i-1],b=line[i];let ax=a[0]+360*Math.round((mid-a[0])/360),bx=b[0]+360*Math.round((mid-b[0])/360)
   if(Math.abs(bx-ax)>180){flush();coordinates.push([a,b]);continue}
   const dx=bx-ax,dy=b[1]-a[1];let lo=0,hi=1,hit=true
   for(const[p,q]of[[-dx,ax-w],[dx,e-ax],[-dy,a[1]-s],[dy,n-a[1]]]){if(p===0){if(q<0)hit=false;continue}const t=q/p;if(p<0)lo=Math.max(lo,t);else hi=Math.min(hi,t)}
   hit=hit&&lo<=hi
   const point=(t:number):Position=>[wrapLongitude(ax+dx*t),a[1]+dy*t]
   if(!hit){if(!run.length)run.push(a);run.push(b);continue}
   if(lo>0){if(!run.length)run.push(a);run.push(point(lo));flush()}else flush()
   if(hi<1)run=[point(hi),b]
  }
  flush()
 }
 return{type:'MultiLineString',coordinates}
}
