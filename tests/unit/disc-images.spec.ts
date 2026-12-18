import {expect,test} from 'bun:test'
import {createDiscImages} from '../../src/gpu/discs/images'
import {createPlanetDiscs} from '../../src/gpu/planetDiscs'

const map=(width:number)=>({width,height:width/2} as ImageBitmap)
function residency(bytes?:number){
  let count=0
  const released=new Set<number>()
  const gl={
    getParameter:()=>8192,getExtension:()=>null,activeTexture(){},bindTexture(){},
    texParameteri(){},texImage2D(){},generateMipmap(){},createTexture:()=>++count,
    deleteTexture(id:number){expect(released.has(id)).toBe(false);released.add(id)},
  } as unknown as WebGL2RenderingContext
  return {atlas:createDiscImages(gl,bytes),released}
}

test('a bounded recording cache can hold three 8K worlds and a cloud map across frames',()=>{
  const {atlas,released}=residency(688*1024*1024)
  const system=[map(8192),map(8192),map(8192)],cloud=map(2048)
  for(let i=0;i<60;i++){
    for(const ground of system){
      expect(atlas.bind(ground)).toBe(true)
      if(ground===system[0])expect(atlas.bind(cloud,atlas.cloud,ground)).toBe(true)
    }
  }
  expect(atlas.uploads).toBe(4)
  expect(released.size).toBe(0)
  atlas.release(cloud)
  expect(atlas.bind(cloud)).toBe(true)
  expect(atlas.uploads).toBe(5)
  atlas.dispose();atlas.dispose()
  expect(released.size).toBe(5)
})

test('the default live budget stays at 256 MiB including mipmaps',()=>{
  const {atlas,released}=residency()
  const a=map(8192),b=map(8192)
  expect(atlas.bind(a)).toBe(true)
  expect(atlas.bind(b)).toBe(true)
  expect(released.has(1)).toBe(true)
  expect(atlas.bind(a)).toBe(true)
  expect(atlas.uploads).toBe(3)
  expect(atlas.bind(map(16384))).toBe(false)
  atlas.dispose()
})

test('rejecting an extra cloud layer leaves the ground bound and reusable',()=>{
  // 6x3 + 3x1 + 1x1 = 22 pixels, or 88 bytes.
  const {atlas,released}=residency(88)
  const a=map(6),b=map(2)
  expect(atlas.bind(a)).toBe(true)
  expect(atlas.bind(b,atlas.cloud,a)).toBe(false)
  expect(atlas.bind(a,atlas.cloud,a)).toBe(true)
  expect(atlas.bind(a)).toBe(true)
  expect(atlas.uploads).toBe(1)
  expect(released.size).toBe(0)
  atlas.dispose()
  expect(residency(87).atlas.bind(a)).toBe(false)
  expect(residency(0).atlas.bind(b)).toBe(false)
})

test('invalid byte limits are rejected before acquiring any GPU resources',()=>{
  for(const n of [-1,1.1,NaN,Infinity]){
    expect(()=>createPlanetDiscs({} as HTMLCanvasElement,{imageCacheBytes:n})).toThrow(RangeError)
  }
})
