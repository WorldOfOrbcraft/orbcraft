import {packAvailable} from './packAvailable'
const hasPack = packAvailable('solar/surfaces/manifest.json')
import {expect, test} from 'bun:test'
import {gzipSync} from 'node:zlib'
import {type AtlasLevel} from '../../src/data/atlasLevel'
import {sha256Hex} from '../../src/data/sha256'
import {createSolarSurfaces, readSolarWaterMask, type SolarSurface, type SolarSurfaceOptions} from '../../src/solar/surface'

const baseUrl = 'https://water.test/'
const raw = Uint8Array.of(0,25,129,255,250,170,8,0)
const wire = gzipSync(raw)
const layer = {description:'coverage', credit:'fixture', sourceUrl:baseUrl, downloadUrl:baseUrl, licenseUrl:baseUrl,sha256:'a'.repeat(64)}
const level: AtlasLevel = {width:4,height:2,file:'world/water-4.u8.gz',bytes:wire.length,
  sha256:await sha256Hex(wire),decodedSha256:await sha256Hex(raw)}
const body:SolarSurface = {id:'world',name:'World',naif:12,
  color:{...layer,levels:[{...level,file:'world.jpg',sha256:'d'.repeat(64),opaque:true}]},
  water:{...layer,levels:[level]}}
function setup(b:SolarSurface=body, cfg: Partial<SolarSurfaceOptions>={}) {
  let count = 0
  const reader = createSolarSurfaces({version:1,bodies:[b]}, {baseUrl,
    fetch: async url => {
      if(String(url) !== baseUrl+level.file) throw Error('Unexpected fetch')
      count++
      return new Response(Uint8Array.from(wire))
    },...cfg})
  return {reader,count:()=>count}
}

test('coverage loads lazily and shares matching levels by body name or id, independently of colour and terrain', async () => {
  const {reader,count}=setup()
  expect(await reader.waterMask('world',8)).toBeUndefined()
  expect(await reader.waterMask(99,4)).toBeUndefined()
  expect(count()).toBe(0)
  const [one,two] = await Promise.all([reader.waterMask(12,4),reader.waterMask('world',4)])
  expect(one).toBe(two)
  expect(one).toEqual({width:4,height:2,level,data:raw})
  expect(count()).toBe(1)
  expect(reader.stats.water.bytes).toBe(8)
  expect(reader.stats.images.bytes).toBe(0)
  expect(reader.stats.terrain.bytes).toBe(0)
  reader.dispose()
  expect(reader.stats.water.bytes).toBe(0)
  expect(one!.data).toEqual(raw)
  await expect(reader.waterMask('world',4)).rejects.toThrow('disposed')
  const old=setup({...body,water:undefined})
  expect(await old.reader.waterMask('world',4)).toBeUndefined()
  expect(old.count()).toBe(0)
})

test('independent cache budget, shared cancellation and retry leave published arrays intact',async () => {
  const {reader,count}=setup(body,{waterBytes:7})
  const stop=new AbortController()
  const a=reader.waterMask(12,4,stop.signal), b=reader.waterMask(12,4)
  stop.abort()
  await expect(a).rejects.toThrow()
  const image=await b
  expect(image!.data).toEqual(raw)
  expect(reader.stats.water.bytes).toBe(0)
  expect(await reader.waterMask(12,4)).not.toBe(image)
  expect(count()).toBe(2)
  expect(image!.data).toEqual(raw)
  reader.dispose()
})

test('a server may decompress a verified water layer, but both digests and the decoded size matter', async () => {
  const read = (bytes:Uint8Array, entry=level) => readSolarWaterMask(entry,{baseUrl,fetch:async()=>new Response(Uint8Array.from(bytes))})
  expect((await read(raw)).data).toEqual(raw)
  const broken = raw.slice(); broken[4]++
  await expect(read(broken)).rejects.toThrow()
  await expect(read(wire,{...level,sha256:'c'.repeat(64)})).rejects.toThrow()
  await expect(read(wire,{...level,decodedSha256:'c'.repeat(64)})).rejects.toThrow()
  await expect(read(wire,{...level,width:8,height:4})).rejects.toThrow()
  await expect(read(raw,{...level,file:'../bad'})).rejects.toThrow('atlas level')
})

test('an ambiguous level or a mask without a corresponding colour image is rejected before transfer',()=>{
  for (const levels of [[level,level],[{...level,width:8,height:4}],[{...level,height:1}]]) {
    expect(()=>setup({...body,water:{...layer,levels}})).toThrow()
  }
})

test('display corrections require a verified Earth level and never affect arbitrary worlds', async () => {
  const {reader} = setup(body, {polarWaterCorrection:true})
  const other = await reader.waterMask('world',4)
  expect(other!.displayCorrection).toBeUndefined()
  expect(other!.data).toEqual(raw)
  reader.dispose()
})

// Digests from independent re-rasterisation in tools/solar/surfaces/verify_polar_display.py.
const displayHashes: Readonly<Record<number,string>> = {
  512:'7208aeba3ac0343c23026b8f81bf2cd82cffce9bdc2f04c0eb7c3f6631f2588d',
  2048:'7c4d1fc4076d9624214bb4f5d63dfb7c59ca123f6f70d1b37b0f0ee863d0dcd5',
  4096:'23af1a24841d9c4050daea8b12b99e1926fd1721f97af3879a6734a3a612b9d5',
  8192:'d88e1ad3d9997eca46b24c3bb81bc2ac2bae261a4e0f92bcf0c02645b604cb53',
}
test.skipIf(!hasPack)('polar display is opt-in, reversible at every resolution, and keeps the original pack bytes',async()=>{
  const root='public/packs/solar/surfaces/'
  const manifest=await Bun.file(root+'manifest.json').json() as {version:1,bodies:SolarSurface[]}
  const earth=manifest.bodies.find(b=>b.id==='earth')!
  const options={baseUrl,fetch:async (url:RequestInfo|URL)=>new Response(Bun.file(root+String(url).slice(baseUrl.length)))}
  const reader=createSolarSurfaces(manifest,{...options,polarWaterCorrection:true,waterBytes:0})
  const {refinePolarCoverage}=await import('../../src/solar/polarCoverage')
  const {earthWaterDeltas}=await import('../../src/solar/earthWaterDeltas')
  expect(earth.water!.levels.map(l=>l.width)).toEqual([512,2048,4096,8192])
  for(const entry of earth.water!.levels){
    const original=await readSolarWaterMask(entry,options)
    const display=(await reader.waterMask(earth.naif,entry.width))!
    expect(display.displayCorrection).toBe('earth-polar-v1')
    expect(display.level).toBe(entry)
    expect(display.data).not.toBe(original.data)
    expect(original.displayCorrection).toBeUndefined()
    expect(await sha256Hex(original.data)).toBe(entry.decodedSha256!)
    expect(await sha256Hex(display.data)).toBe(displayHashes[entry.width])
    const recovered=display.data.slice()
    expect(await refinePolarCoverage(recovered,entry.width,earthWaterDeltas[entry.decodedSha256!])).toBe(true)
    expect(await sha256Hex(recovered)).toBe(entry.decodedSha256!)
    expect(display.data.subarray(-entry.width).every(value=>value===0)).toBe(true)
    expect(original.data.subarray(-entry.width).some(value=>value>0)).toBe(true)
  }
  reader.dispose()
},30000)
