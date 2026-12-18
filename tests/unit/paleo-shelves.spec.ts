import {describe,expect,test} from 'bun:test'
import {existsSync,readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {createHash} from 'node:crypto'
import {gunzipSync} from 'node:zlib'
import {RAD} from '../../src/core/angles'
import {EARTH_RADIUS_M} from '../../src/core/physicalConstants'
import {checkShelves,loadShelf,shelfCoast,type ShelfManifest,type ShelfRegion} from '../../src/paleo/shelves'
import {readLocator} from '../../src/paleo/locator'
import {rasterCoast} from '../../src/terrain/rasterCoast'

const directory=resolve(import.meta.dir,'../../public/packs/paleo/shelves')
const file=resolve(directory,'manifest.json')
const hash=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex')
const serve=(bytes:Uint8Array)=>({baseUrl:'https://atlas.invalid/',fetch:async()=>new Response(Uint8Array.from(bytes))})

test('neither gaps nor window edges are coasts',()=>{
  // A land column, deep ocean, a source gap and another land column.
  const g=rasterCoast([0,2,3,0,0,1,3,0],4,2,[-1,50,3,52],3)
  expect(g.coordinates).toEqual([[[0,52],[0,50]]])
  expect(rasterCoast([3,3,3,3],2,2,[0,0,2,2],3).coordinates).toHaveLength(0)
})

const pack=existsSync(file)?describe:describe.skip
pack('SLW140 regional histories',()=>{
  if(!existsSync(file))return
  const manifest=JSON.parse(readFileSync(file,'utf8')) as ShelfManifest
  const region=manifest.regions[0]
  const body=(r:ShelfRegion)=>readFileSync(resolve(directory,r.file))
  test('53 registered time slices and independent region identities',()=>{
    const m=checkShelves(manifest)
    expect(m.regions).toHaveLength(20)
    expect(m.yearsBP).toEqual(Array.from({length:53},(_,i)=>26000-i*500))
    const r=m.regions[0]
    for(const change of [{id:'../escape'},{width:r.width+1},{file:'../outside.gz'},{patterns:0},{patterns:65537},{focus:[0,-91]},{decodedSha256:'zz'}])
      expect(()=>checkShelves({...m,regions:[{...r,...change} as ShelfRegion]})).toThrow()
    expect(()=>checkShelves({...m,regions:[r,r]})).toThrow()
    expect(()=>checkShelves({...m,yearsBP:m.yearsBP.slice().reverse()})).toThrow()
    expect(()=>checkShelves({...m,sources:m.sources.slice(1)})).toThrow()
  })

  test('all regions decode at their original cell spacing; comparison changes only the colours',async()=>{
    for(const r of manifest.regions){
      const series=await loadShelf(r,serve(body(r)))
      const modern=series.paint(52,true)
      expect(modern.exposedKm2).toBe(0)
      expect(modern.filter).toBe('nearest')
      for(const index of [0,12]){
        const raw=series.paint(index,false),marked=series.paint(index,true)
        const {width,height,classes,pixels}=raw
        expect(classes.length).toBe(width*height)
        expect(marked.classes).toEqual(classes)
        let area=0,changed=0,bad=0
        const hi=new Uint32Array(marked.pixels.buffer),lo=new Uint32Array(pixels.buffer)
        for(let y=0,i=0;y<height;y++){
          const latitude=(r.bounds[3]-(y+.5)/30)*RAD
          // Independent equal-latitude strip identity in km².
          const cell=2*(EARTH_RADIUS_M/1000)**2*Math.sin(RAD/60)*Math.cos(latitude)*(RAD/30)
          for(let x=0;x<width;x++,i++){
            const now=modern.classes[i],past=classes[i]
            const exposed=past===0&&(now===1||now===2)
            if(series.present(i)!==now || (past===3)!==(pixels[i*4+3]===0) || (hi[i]!==lo[i])!==exposed)bad++
            if(past===0)area+=cell
            if(exposed)changed+=cell
          }
        }
        expect(bad).toBe(0)
        expect(changed).toBeGreaterThan(0)
        expect(Math.abs(raw.landKm2-area)).toBeLessThan(.001)
        expect(Math.abs(raw.exposedKm2-changed)).toBeLessThan(.001)
      }
    }
  },20000)

  test('Beringia retains the three-column source gap; exported coasts stay on the native grid',async()=>{
    const r=manifest.regions.find(r=>r.id==='beringia')!
    const series=await loadShelf(r,serve(body(r)))
    const image=series.paint(12,true)
    const gap=(180-r.bounds[0])*30
    let bad=0
    for(let i=0;i<image.classes.length;i++){
      const x=i%r.width
      if((image.classes[i]===3)!==(x>=gap-3&&x<gap))bad++
    }
    expect(bad).toBe(0)
    const vector=shelfCoast(manifest,r,image)
    const {geometry,properties}=vector.features[0]
    expect(properties.yearsBP).toBe(20000)
    expect(properties.sourceSha256).toBe(manifest.sources[12].sha256)
    expect(vector.license).toBe(manifest.license)
    const signs=new Set<number>()
    for(const line of geometry.coordinates){
      signs.add(Math.sign(line[0][0]))
      line.forEach(([lon,lat],i)=>{
        if(Math.abs(lon)>180||lat<r.bounds[1]||lat>r.bounds[3]||i&&Math.abs(lon-line[i-1][0])>180||
          Math.abs(lon*30-Math.round(lon*30))>2e-6||Math.abs(lat*30-Math.round(lat*30))>2e-6)bad++
      })
    }
    expect(signs.size).toBe(2)
    expect(bad).toBe(0)
  })

  test('rejects untrusted bytes, impossible class codes, moving gaps, invalid dates and pre-cancelled reads',async()=>{
    const packed=body(region),raw=gunzipSync(packed)
    const series=await loadShelf(region,serve(raw))
    for(const index of [NaN,-1,1.5,53])expect(()=>series.paint(index,true)).toThrow()
    const signal=AbortSignal.abort()
    await expect(loadShelf(region,{...serve(packed),signal})).rejects.toThrow()
    const changed=Uint8Array.from(raw)
    changed[0]^=1
    await expect(loadShelf(region,serve(changed))).rejects.toThrow()
    for(const [offset,v] of [[0,255],[2*region.width*region.height,4],[2*region.width*region.height+region.patterns,3]]){
      const bytes=Uint8Array.from(raw)
      bytes[offset]=v
      if(offset===0)bytes[1]=255
      await expect(loadShelf({...region,decodedSha256:hash(bytes)},serve(bytes))).rejects.toThrow(/Invalid shelf/)
    }
  })
})

const references=resolve(directory,'../reference')
const locatorTest=existsSync(resolve(references,'manifest.json'))?test:test.skip
locatorTest('modern locators verify both wire formats, have no height field and reject tampering',async()=>{
  type Entry=Parameters<typeof readLocator>[0]
  const entries:Entry[]=JSON.parse(readFileSync(resolve(references,'manifest.json'),'utf8')).regions
  expect(entries.map(e=>e.id).sort()).toEqual(['agassiz','aral','bonneville','megachad','messinian','paratethys'])
  for(const r of entries){
    const data=readFileSync(resolve(references,r.file)), plain=gunzipSync(data)
    const a=await readLocator(r,serve(data)),b=await readLocator(r,serve(plain))
    expect(hash(a.pixels)).toBe(hash(b.pixels))
    expect(a.pixels.length).toBe(r.width*r.height*4)
    expect(a.bounds).toEqual(r.bounds)
    expect(a).not.toHaveProperty('heights')
    expect(a.pixels[3]).toBe(255)
    const corrupt=Uint8Array.from(plain)
    corrupt[128]^=1
    await expect(readLocator(r,serve(corrupt))).rejects.toThrow()
    await expect(readLocator({...r,arcSeconds:r.arcSeconds+1},serve(data))).rejects.toThrow()
    await expect(readLocator({...r,file:'../'+r.file},serve(data))).rejects.toThrow()
    await expect(readLocator(r,{...serve(data),signal:AbortSignal.abort()})).rejects.toThrow()
  }
})
