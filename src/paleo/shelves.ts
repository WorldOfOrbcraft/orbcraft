import {shelfYearsBP} from './shelfAges'
import {EARTH_RADIUS_M} from '../core/physicalConstants'
import type {Bounds} from '../core/types'
import {readAtlasLevel, type AtlasLevel, type AtlasReadOptions} from '../data/atlasLevel'
import {platformLittleEndian} from '../core/byteOrder'
import {isSha256Hex, safeRelativePath} from '../data/verified'
import {rowCellAreas} from '../terrain/basins'
import {rasterCoast} from '../terrain/rasterCoast'

/** De Groeve et al., SLW140 v1. Categorical grids, never elevations or ice extents. */
export interface ShelfRegion extends AtlasLevel {
  id:string; zh:string; en:string; noteZh:string; noteEn:string
  bounds:Bounds; focus:[number,number]; patterns:number
}
export interface ShelfManifest {
  version:1; arcSeconds:120; yearsBP:number[]
  regions:ShelfRegion[]; sources:{yearsBP:number; member:string; sha256:string}[]
  sourceUrl:string; credit:string; license:string; licenseUrl:string; articleUrl:string
}

function checkRegion(r:ShelfRegion) {
  const {width:w,height:h,bounds:b,focus:f}=r
  if(!/^[a-z][a-z0-9-]*$/.test(r.id)||![r.zh,r.en,r.noteZh,r.noteEn].every(v=>typeof v==='string'&&v)
    ||!Number.isSafeInteger(w)||!Number.isSafeInteger(h)||w<2||h<2||w*h>2_000_000||w>8192||h>5400
    ||!Array.isArray(b)||b.length!==4||!b.every(Number.isFinite)||b[0]<-180||b[0]>=180||b[1]<-90||b[3]>90
    ||Math.abs((b[2]-b[0])*30-w)>1e-6||Math.abs((b[3]-b[1])*30-h)>1e-6
    ||!Array.isArray(f)||f.length!==2||!(f[0]>=b[0]&&f[0]<=b[2]&&f[1]>=b[1]&&f[1]<=b[3])
    ||!Number.isSafeInteger(r.patterns)||r.patterns<1||r.patterns>Math.min(65536,w*h)
    ||!safeRelativePath(r.file)||!Number.isSafeInteger(r.bytes)||r.bytes<1||r.bytes>8_000_000
    ||!isSha256Hex(r.sha256)||!r.decodedSha256||!isSha256Hex(r.decodedSha256))
    throw RangeError('Invalid regional shelf grid')
}

export function checkShelves(m:ShelfManifest) {
  if(m.version!==1||m.arcSeconds!==120||!Array.isArray(m.yearsBP)||m.yearsBP.length!==shelfYearsBP.length
    ||!Array.isArray(m.sources)||m.sources.length!==shelfYearsBP.length||!Array.isArray(m.regions)||!m.regions.length
    ||m.yearsBP.some((y,i)=>y!==shelfYearsBP[i]||m.sources[i]?.yearsBP!==y||!isSha256Hex(m.sources[i].sha256))
    ||new Set(m.regions.map(r=>r.id)).size!==m.regions.length)
    throw RangeError('Invalid shelf time series')
  m.regions.forEach(checkRegion)
  return m
}

// Byte tuples let the native 32-bit copy work in either endianness.
const colors=new Uint32Array(new Uint8Array([
  144,157,124,255, 39,106,125,255, 13,48,72,255, 0,0,0,0, 228,185,126,255,
]).buffer)

export async function loadShelf(region:ShelfRegion,options:AtlasReadOptions) {
  checkRegion(region)
  const {width,height,patterns,bounds}=region, count=width*height
  const bytes=await readAtlasLevel(region,options,2*count+shelfYearsBP.length*patterns)
  const codes=new Uint16Array(bytes,0,count), table=new Uint8Array(bytes,2*count)
  const view=platformLittleEndian?undefined:new DataView(bytes)
  for(let i=0;i<count;i++){
    if(view)codes[i]=view.getUint16(i*2,true)
    if(codes[i]>=patterns)throw RangeError('Invalid shelf pattern')
  }
  for(let i=0;i<table.length;i++)if(table[i]>3||(table[i]===3)!==(table[i%patterns]===3))
    throw RangeError('Invalid shelf class or moving coverage gap')
  const areas=rowCellAreas(region,EARTH_RADIUS_M)
  const modern=table.subarray((shelfYearsBP.length-1)*patterns)
  return {
    region,
    paint(index:number,compare:boolean) {
      if(!Number.isInteger(index)||index<0||index>=shelfYearsBP.length)throw RangeError('Invalid shelf frame')
      const pixels=new Uint8Array(count*4), words=new Uint32Array(pixels.buffer)
      const classes=new Uint8Array(count), history=table.subarray(index*patterns)
      let land=0,exposed=0
      for(let y=0,i=0;y<height;y++){
        let dry=0,changed=0
        for(let x=0;x<width;x++,i++){
          const code=codes[i],value=history[code]
          classes[i]=value
          const drowned=value===0 && (modern[code]===1||modern[code]===2)
          if(value===0)dry++
          if(drowned)changed++
          words[i]=colors[drowned&&compare?4:value]
        }
        land+=areas[y]*dry
        exposed+=areas[y]*changed
      }
      return {pixels,classes,width,height,bounds,filter:'nearest' as const,index,landKm2:land/1e6,exposedKm2:exposed/1e6}
    },
    present(cell:number){return modern[codes[cell]]},
  }
}
export type ShelfSeries=Awaited<ReturnType<typeof loadShelf>>
export type ShelfImage=ReturnType<ShelfSeries['paint']>

/** Source cell edges only. The source gap west of 180° splits the two hemispheres. */
export function shelfCoast(m:ShelfManifest,r:ShelfRegion,image:ShelfImage) {
  const {classes,width,height,bounds,index}=image
  const geometry=rasterCoast(classes,width,height,bounds,3)
  if(bounds[2]>180)for(const line of geometry.coordinates){
    if(line.every(p=>p[0]>=180))for(const p of line)p[0]-=360
    else if(line.some(p=>p[0]>180))throw RangeError('Unsplit antimeridian edge')
  }
  const provenance=m.sources[index]
  return {type:'FeatureCollection',attribution:m.credit,source:m.sourceUrl,license:m.license,licenseUrl:m.licenseUrl,
    method:'SLW140 v1 cell edges between land and water. No interpolation. Window borders and missing cells omitted.',
    features:[{type:'Feature',properties:{region:r.id,yearsBP:m.yearsBP[index],arcSeconds:m.arcSeconds,
      sourceFile:provenance.member,sourceSha256:provenance.sha256},geometry}]}
}
