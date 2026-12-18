import {expect,test} from 'bun:test'
import {createSurfaceTiles, type SurfaceTileManifest, type SurfaceTileSource} from '../../src/gpu/surfaceTiles'

const manifest:SurfaceTileManifest={width:1024,height:512,columns:8,rows:4,tileSize:128}
const settle=()=>Bun.sleep(0)

function fakeGL() {
  const uploads:unknown[][]=[]
  const deleted:unknown[]=[]
  let serial=0,active=100
  const bound=new Map<number,unknown>()
  const pixel=new Map<number,number>()
  let buffer:unknown=null
  const gl={
    TEXTURE_2D:1,TEXTURE_BINDING_2D:2,MAX_TEXTURE_SIZE:3,UNPACK_ALIGNMENT:4,UNPACK_ROW_LENGTH:5,
    UNPACK_SKIP_PIXELS:6,UNPACK_SKIP_ROWS:7,UNPACK_FLIP_Y_WEBGL:8,UNPACK_PREMULTIPLY_ALPHA_WEBGL:9,
    UNPACK_COLORSPACE_CONVERSION_WEBGL:10,PIXEL_UNPACK_BUFFER:11,PIXEL_UNPACK_BUFFER_BINDING:12,NONE:0,
    LINEAR:13,NEAREST:14,CLAMP_TO_EDGE:15,TEXTURE_MIN_FILTER:16,TEXTURE_MAG_FILTER:17,TEXTURE_WRAP_S:18,
    TEXTURE_WRAP_T:19,RGBA8:20,RGBA:21,UNSIGNED_BYTE:22,TEXTURE0:100,ACTIVE_TEXTURE:101,
    createTexture:()=>({id:++serial}),
    deleteTexture:(texture:unknown)=>deleted.push(texture),
    bindTexture:(_target:number,texture:unknown)=>bound.set(active,texture),
    bindBuffer:(_target:number,value:unknown)=>{buffer=value},
    activeTexture:(value:number)=>{active=value},
    pixelStorei:(key:number,value:number)=>pixel.set(key,value),
    getParameter:(key:number)=>key===2?bound.get(active)??null:key===3?4096:key===12?buffer:key===101?active:pixel.get(key)??0,
    texParameteri(){},
    texImage2D(...args:unknown[]){uploads.push(args)},
    texSubImage2D(...args:unknown[]){uploads.push(args)},
  }
  return {gl:gl as unknown as WebGL2RenderingContext,uploads,deleted}
}

function delayedSource(){
  const calls:Array<{col:number;row:number;signal:AbortSignal;complete:()=>void}>=[]
  let closed=0
  const source:SurfaceTileSource={
    manifest,
    tile(col,row,signal){
      return new Promise<ImageBitmap>(resolve=>{
        const complete=()=>resolve({width:128,height:128,close(){closed++}} as ImageBitmap)
        calls.push({col,row,signal,complete})
      })
    },
  }
  return {source,calls,countClosed:()=>closed}
}

test('static atlas source respects cache budget, zoom, visibility and off-centre viewport priority',async()=>{
  const {gl,uploads}=fakeGL()
  const {source,calls,countClosed}=delayedSource()
  const cache=createSurfaceTiles(gl,{source,minRadiusPx:220,maxConcurrent:1,maxAtlasSize:256,maxSlotsPerAxis:2})
  try{
    await cache.initialize()
    expect(cache.stats()).toEqual({loaded:0,pending:0,total:32,width:1024})
    cache.update(0,0,219,400,320)
    expect(calls).toHaveLength(0)
    cache.update(0,0,900,400,320,{x:-1000,y:160})
    expect(calls).toHaveLength(0)
    cache.update(0,0,900,400,320,{x:-750,y:160})
    expect(calls).toHaveLength(1)
    expect(calls[0].col).toBeGreaterThanOrEqual(5)
    calls[0].complete()
    await settle()
    expect(cache.stats().loaded).toBe(1)
    expect(countClosed()).toBe(1)
    expect(uploads.some(args=>args[3]===256&&args[4]===256)).toBe(true)
  }finally{cache.dispose()}
})

test('obsolete requests abort without uploading their late bitmaps, and dispose is idempotent',async()=>{
  const {gl,uploads,deleted}=fakeGL()
  const {source,calls,countClosed}=delayedSource()
  const cache=createSurfaceTiles(gl,{source,maxConcurrent:1})
  await cache.initialize()
  cache.update(1,85,4300,300,240)
  const north=calls[0]
  expect(north.row).toBe(0)
  cache.update(-5,-85,4300,300,240)
  expect(north.signal.aborted).toBe(true)
  const before=uploads.length
  north.complete()
  await settle()
  expect(calls[1].row).toBe(3)
  expect(countClosed()).toBe(1)
  expect(uploads).toHaveLength(before)
  cache.dispose()
  cache.dispose()
  expect(calls[1].signal.aborted).toBe(true)
  calls[1].complete()
  await settle()
  expect(countClosed()).toBe(2)
  expect(deleted).toHaveLength(3)
  expect(cache.stats()).toEqual({loaded:0,pending:0,total:0,width:0})
})

test('concurrent initialization shares a promise and failed metadata can be retried',async()=>{
  const {gl}=fakeGL()
  let calls=0
  const cache=createSurfaceTiles(gl,{source:{
    manifest(){if(calls++===0)throw Error('missing');return manifest},
    tile(){throw Error('tiles not needed')},
  }})
  try{
    const first=cache.initialize()
    expect(cache.initialize()).toBe(first)
    await expect(first).rejects.toThrow('missing')
    await cache.initialize()
    expect(calls).toBe(2)
    expect(cache.stats().width).toBe(1024)
  }finally{cache.dispose()}
})

test('a cache retries a failed image locally without losing successful tiles',async()=>{
  const {gl}=fakeGL()
  const seen=new Set<string>()
  let closed=0
  const cache=createSurfaceTiles(gl,{maxConcurrent:1,maxSlotsPerAxis:1,retryDelayMs:15,source:{
    manifest,
    tile(col,row){
      const key=col+','+row
      if(!seen.has(key)){seen.add(key);throw Error('transient')}
      return {width:128,height:128,close(){closed++}} as ImageBitmap
    },
  }})
  try{
    await cache.initialize()
    cache.update(0,0,3800,300,240)
    expect(cache.stats().loaded).toBe(0)
    await Bun.sleep(34)
    expect(cache.stats().loaded).toBe(1)
    expect(closed).toBe(1)
    expect(seen.size).toBe(1)
  }finally{cache.dispose()}
})
