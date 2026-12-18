import type {Bounds} from '../core/types'
import {readAtlasLevel,type AtlasLevel,type AtlasReadOptions} from '../data/atlasLevel'
import {isSha256Hex, safeRelativePath} from '../data/verified'
import {atlasJson} from './atlas'

interface Locator extends AtlasLevel {id:string; bounds:Bounds; arcSeconds:number}
interface Index {version:1; kind:'modern-locator'; regions:Locator[]}

/** North-first, shaded contemporary relief for orientation only. The scalar is
 * display luminance. It never enters a water calculation or a height readout. */
export async function modernLocator(baseUrl:string,id:string,signal:AbortSignal) {
  const m=await atlasJson<Index>(baseUrl,'manifest.json',signal)
  signal.throwIfAborted()
  if(m.version!==1||m.kind!=='modern-locator'||!Array.isArray(m.regions))throw RangeError('Invalid locator pack')
  const matches=m.regions.filter(r=>r.id===id)
  if(matches.length!==1)throw RangeError('Missing locator region')
  return readLocator(matches[0],{baseUrl,signal})
}

export async function readLocator(r:Locator,options:AtlasReadOptions) {
  const {width,height,bounds:b,arcSeconds:step}=r
  if(!safeRelativePath(r.file)||r.file!==r.id+'.gray.gz'||!isSha256Hex(r.sha256)||!r.decodedSha256||!isSha256Hex(r.decodedSha256)
    || !Number.isSafeInteger(r.bytes)||r.bytes<1||r.bytes>5*1024*1024
    || ![width,height].every(n=>Number.isInteger(n)&&n>1&&n<=2048)
    || !Number.isInteger(step)||step<60||step>360||!Array.isArray(b)||b.length!==4||!b.every(Number.isFinite)
    || b[0]<-180||b[1]<-90||b[2]>180||b[3]>90
    || Math.abs((b[2]-b[0])*3600-width*step)>.0001||Math.abs((b[3]-b[1])*3600-height*step)>.0001)
    throw RangeError('Invalid locator region')
  const tint=new Uint8Array(await readAtlasLevel(r,options,width*height))
  const pixels=new Uint8Array(width*height*4)
  // Keep modern relief low-contrast and distinct from both outlines.
  for(let i=0;i<tint.length;i++){
    const v=tint[i],o=4*i
    pixels[o]=v*.73+1;pixels[o+1]=v*.76+15;pixels[o+2]=v*.75+22;pixels[o+3]=255
  }
  return {width,height,pixels,bounds:b,arcSeconds:step}
}
export type LocatorImage=Awaited<ReturnType<typeof readLocator>>
