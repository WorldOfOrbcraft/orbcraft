// Extracted from homo/shared/terrainDetail.ts; provenance in docs/extraction.json.
import type{Bounds}from'../core/types'
import{bilinearAt}from'./grid'
import{detailIcePalette,detailLandPalette,detailOceanPalette,packElevationPalette,writeShadedElevationColor,type ElevationPalette}from'./palette'
import{DETAIL_HILLSHADE,hillshadeGridInto,type HillshadeStyle}from'./hillshade'
/** A global, seam-wrapped field (bounds −180…180, −90…90) sampled with latitude
 * clamped to the poles and no no-data value; NaN propagates. The interpolation is
 * `bilinearAt`, the same kernel as `sampleElevation` (which handles any bounds and no-data). */
export function sampleTerrain(field:Float32Array,width:number,height:number,lon:number,lat:number,offset=0){
 const x=((lon+180)%360+360)%360/360*(width-1),y=Math.max(0,Math.min(height-1,(90-lat)/180*(height-1)))
 return bilinearAt(field,width,x,y,undefined,offset)
}
// Keep the fine modern bed and add only the model's relative bed change, then its ice.
export function fusedHeight(modernBed:number,surface:number,ice:number,baseSurface:number,baseIce:number,waterOffset=0){return modernBed+(surface-ice)-(baseSurface-baseIce)+Math.max(0,ice)-waterOffset}
export interface DetailPixelsOptions{
 /** Planet radius in metres (default 6 378 137, Earth's equatorial radius; pass it explicitly). */
 radiusM?:number
 hillshade?:HillshadeStyle
 /** By elevation (land), elevation below sea level (open ocean) and ice thickness. */
 palettes?:{land?:ElevationPalette;ocean?:ElevationPalette;ice?:ElevationPalette}
 /** Colour of land below sea level that is not connected to the open ocean. */
 basin?:readonly[number,number,number]
}
const DEFAULT_RADIUS_M=6378137
export function detailPixels(elevations:Float32Array,ice:Float32Array,width:number,height:number,bounds:Bounds,boundary:Uint8Array,options:DetailPixelsOptions={}){
 const radiusM=options.radiusM??DEFAULT_RADIUS_M,style=options.hillshade??DETAIL_HILLSHADE
 if(!(radiusM>0))throw RangeError('detailPixels needs a positive radiusM')
 const land=packElevationPalette(options.palettes?.land??detailLandPalette),sea=packElevationPalette(options.palettes?.ocean??detailOceanPalette),frozen=packElevationPalette(options.palettes?.ice??detailIcePalette),basin=options.basin??[91,105,104]
 const count=width*height,ocean=new Uint8Array(count),queue=new Int32Array(count);let head=0,tail=0
 const seed=(i:number)=>{if(!ocean[i]&&boundary[i]&&elevations[i]<0&&ice[i]<1){ocean[i]=1;queue[tail++]=i}}
 for(let x=0;x<width;x++){seed(x);seed((height-1)*width+x)}for(let y=1;y<height-1;y++){seed(y*width);seed(y*width+width-1)}
 const visit=(i:number)=>{if(!ocean[i]&&elevations[i]<0&&ice[i]<1){ocean[i]=1;queue[tail++]=i}}
 while(head<tail){const i=queue[head++],x=i%width,y=Math.floor(i/width);if(x)visit(i-1);if(x<width-1)visit(i+1);if(y)visit(i-width);if(y<height-1)visit(i+width)}
 // The shade is hillshadeGrid's (cells, no wrap), kept in float64 as before 0.24.
 const shades=new Float64Array(count),pixels=new Uint8Array(count*4)
 hillshadeGridInto(elevations,width,height,bounds,undefined,radiusM,{style,exaggeration:1,cell:true,wrap:false,minCos:.02},shades)
 for(let i=0;i<count;i++){
  const h=elevations[i],j=i*4,shade=shades[i];if(!Number.isFinite(h))continue
  if(ice[i]>=1)writeShadedElevationColor(frozen,ice[i],shade,pixels,j)
  else if(ocean[i])writeShadedElevationColor(sea,h,shade,pixels,j)
  else if(h<0){pixels[j]=Math.max(0,Math.min(255,basin[0]*shade));pixels[j+1]=Math.max(0,Math.min(255,basin[1]*shade));pixels[j+2]=Math.max(0,Math.min(255,basin[2]*shade));pixels[j+3]=255}
  else writeShadedElevationColor(land,h,shade,pixels,j)
 }
 return{pixels,width,height,oceanCells:tail}
}
