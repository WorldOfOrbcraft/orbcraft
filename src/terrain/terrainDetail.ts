// Extracted from homo/shared/terrainDetail.ts; provenance in docs/extraction.json.
import type{Bounds}from'../core/types'
export function sampleTerrain(field:Float32Array,width:number,height:number,lon:number,lat:number,offset=0){
 const x=((lon+180)%360+360)%360/360*(width-1),y=Math.max(0,Math.min(height-1,(90-lat)/180*(height-1))),x0=Math.floor(x),y0=Math.floor(y),x1=Math.min(width-1,x0+1),y1=Math.min(height-1,y0+1),fx=x-x0,fy=y-y0
 const top=field[offset+y0*width+x0]*(1-fx)+field[offset+y0*width+x1]*fx,bottom=field[offset+y1*width+x0]*(1-fx)+field[offset+y1*width+x1]*fx
 return top*(1-fy)+bottom*fy
}
// Keep the fine modern bed and add only the model's relative bed change, then its ice.
export function fusedHeight(modernBed:number,surface:number,ice:number,baseSurface:number,baseIce:number,waterOffset=0){return modernBed+(surface-ice)-(baseSurface-baseIce)+Math.max(0,ice)-waterOffset}
export function detailPixels(elevations:Float32Array,ice:Float32Array,width:number,height:number,bounds:Bounds,boundary:Uint8Array){
 const count=width*height,ocean=new Uint8Array(count),queue=new Int32Array(count);let head=0,tail=0
 const seed=(i:number)=>{if(!ocean[i]&&boundary[i]&&elevations[i]<0&&ice[i]<1){ocean[i]=1;queue[tail++]=i}}
 for(let x=0;x<width;x++){seed(x);seed((height-1)*width+x)}for(let y=1;y<height-1;y++){seed(y*width);seed(y*width+width-1)}
 const visit=(i:number)=>{if(!ocean[i]&&elevations[i]<0&&ice[i]<1){ocean[i]=1;queue[tail++]=i}}
 while(head<tail){const i=queue[head++],x=i%width,y=Math.floor(i/width);if(x)visit(i-1);if(x<width-1)visit(i+1);if(y)visit(i-width);if(y<height-1)visit(i+width)}
 const pixels=new Uint8Array(count*4),dy=(bounds[3]-bounds[1])*111320/height
 for(let y=0;y<height;y++){
  const lat=bounds[3]-(y+.5)/height*(bounds[3]-bounds[1]),dx=(bounds[2]-bounds[0])*111320*Math.max(.02,Math.cos(lat*Math.PI/180))/width
  for(let x=0;x<width;x++){
   const i=y*width+x,h=elevations[i],j=i*4;if(!Number.isFinite(h))continue
   let r:number,g:number,b:number
   if(ice[i]>=1){const v=Math.min(1,ice[i]/3500);r=202+25*v;g=218+19*v;b=227+17*v}
   else if(ocean[i]){const v=Math.min(1,-h/5000);r=40-26*v;g=104-65*v;b=125-64*v}
   else if(h<0){r=91;g=105;b=104}
   else{const v=Math.min(1,h/3500),s=Math.min(1,Math.max(0,(h-3500)/4000));r=91+95*v+45*s;g=122+43*v+62*s;b=80+62*v+80*s}
   const sx=(elevations[y*width+Math.min(width-1,x+1)]-elevations[y*width+Math.max(0,x-1)])/(2*dx),sy=(elevations[Math.min(height-1,y+1)*width+x]-elevations[Math.max(0,y-1)*width+x])/(2*dy)
   const shade=Math.max(.55,Math.min(1.2,(1+(-sx+sy)*1.5)/Math.sqrt(1+sx*sx+sy*sy)))
   pixels[j]=Math.max(0,Math.min(255,r*shade));pixels[j+1]=Math.max(0,Math.min(255,g*shade));pixels[j+2]=Math.max(0,Math.min(255,b*shade));pixels[j+3]=255
  }
 }
 return{pixels,width,height,oceanCells:tail}
}
