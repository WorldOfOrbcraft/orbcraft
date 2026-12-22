import {test} from 'bun:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import martiniGolden from '../fixtures/martini-golden.json'
import {adaptiveTerrainMesh} from '../../src/terrain/martini.ts'
import {advanceGravity} from '../../src/simulation/gravity.ts'
import {hexLattice,hexPartition} from '../../src/content/hex.ts'
import {surfaceBatch,surfacePainter} from '../../src/terrain/surface.ts'
import {encodeRegionLayers} from '../../src/content/encode.ts'

// SHA-256 of vertices and triangles from @mapbox/martini 0.2.0, in loop order below.
const meshHash=(data: ArrayBufferView)=>createHash('sha256').update(new Uint8Array(data.buffer,data.byteOffset,data.byteLength)).digest('hex')
test('RTIN preserves triangle winding, shared midpoint errors and vertex order',()=>{
  let caseIndex=0
  for(const n of [3,5,17,65,257]){
    const data=Float32Array.from({length:n*n},(_,i)=>Math.sin(i*.67)*100+Math.cos(i*.33)*12)
    for(const threshold of [0,8,80,150,300]){
      const mesh=adaptiveTerrainMesh(data,n,threshold), ref=martiniGolden[caseIndex++]
      assert.equal(meshHash(mesh.vertices),ref[0],n+' vertices '+threshold)
      assert.equal(meshHash(mesh.triangles),ref[1],n+' triangles '+threshold)
    }
  }
  assert.equal(caseIndex,martiniGolden.length)
})
test('large gravity follows the same two massive bodies with zero-mass tracers',()=>{
  const bodies: import('../../src/simulation/gravity').GravityBody[] = [0,1].map(i=>({mu:10,positionM:[i*10,0,0],velocityMps:[0,i,0]}))
  const many: import('../../src/simulation/gravity').GravityBody[] = [...bodies,...Array.from({length:30},(_,i): import('../../src/simulation/gravity').GravityBody=>({mu:0,positionM:[i,20,0],velocityMps:[0,0,0]}))]
  for(const dt of [.01,-.01]){
    const expected=advanceGravity(bodies,dt,120),actual=advanceGravity(many,dt,120)
    for(let i=0;i<2;i++) for(const key of ['positionM','velocityMps'] as const)
      expected[i][key].forEach((v: number,k: number)=>assert.ok(Math.abs(v-actual[i][key][k])<1e-12))
  }
  assert.throws(()=>advanceGravity([...many,bodies[0]],.1),RangeError)
})
test('native hex partitions preserve insertion order, duplicates and ties on all layouts',()=>{
  for(const offset of ['odd-r','even-r','odd-q','even-q'] as const){
    const grid=hexLattice({offset,size:1}), seeds=[-4,2,2].map((gx,value)=>({hex:{gx,gy:-3},value}))
    assert.deepEqual([...hexPartition(grid,seeds,12)],[...hexPartition(grid,seeds,12,()=>true)])
  }
})
test('raster batch matches streaming on blended scalar, categorical and straight alpha layers',()=>{
  const grid={width:3,height:2,bounds:[160,-30,210,30] as [number, number, number, number],values:new Float32Array([0,2,4,3,1,5])}
  const layers=[
    {id:'scalar',kind:'scalar' as const,grid,blend:{grid:{...grid,values:grid.values.slice().reverse()},mix:.4},opacity:.7,domain:[0,5] as [number, number],palette:['#123','#0bf','#fad']},
    {id:'classes',kind:'classes' as const,grid,opacity:.3,colors:{0:'#abc',2:'#7c1',5:'#050'}},
    {id:'imagery',kind:'imagery' as const,grid:{...grid,rgba:Uint8Array.from({length:24},(_,i)=>i*47%256)},opacity:.8},
  ]
  const a=new Uint8ClampedArray(1600).fill(75),b=a.slice()
  const reference=surfacePainter(layers),batch=surfaceBatch(b,layers)
  for(let i=0;i<400;i++){
    const p=[(i%20)*3-203,Math.floor(i/20)*4-35]
    reference(a,i*4,p as [number, number]);batch.paint(b,i*4,p as [number, number])
  }
  batch.finish()
  assert.deepEqual(b,a)
})
test('repeated time slices preserve bytes when only the metadata changes',()=>{
  const geometry={type:'Polygon' as const,coordinates:[[[0,0],[1,0],[1,1],[0,0]]]}
  const layers=[1,2,3].map(id=>({id:String(id),title:{en:String(id)},claims:[],regions:[{id:'r',name:{en:'r'},geometry,properties:{id}}]}))
  const copies=layers.map(l=>structuredClone(l))
  for(const version of [1,2] as const) assert.deepEqual(encodeRegionLayers(layers,{version}),encodeRegionLayers(copies,{version}))
})
test('the SIMD compositor (0.30) keeps the bytes of the streaming painter on odd counts, wrap, no-data and edge alpha',()=>{
  let seed=3003
  const random=()=>(seed=(seed*1103515245+12345)%2147483648)/2147483648
  for(let round=0;round<60;round++){
    const width=2+Math.floor(random()*9),height=2+Math.floor(random()*7)
    const bounds=([[-180,-90,180,90],[-30,-20,60,45],[100,-10,260,70]] as [number,number,number,number][])[round%3]
    const values=Float32Array.from({length:width*height},()=>{const r=random();return r<.06?NaN:r<.1?-9999:r<.12?0:random()*10000-5000})
    const grid={width,height,bounds,values,noData:round%2?-9999:undefined}
    const layers=[
      {id:'scalar',kind:'scalar' as const,grid,domain:(round%4?[-5000,5000]:[3000,-3000]) as [number,number],palette:['#123','#0bf','#fad','#f40'],opacity:[1,.6,.25][round%3],
        ...(round%3===1?{blend:{grid:{...grid,values:values.map(v=>v*.5+7)},mix:.4}}:{})},
      {id:'classes',kind:'classes' as const,grid:{...grid,values:values.map(v=>Math.abs(Math.round(v/3000))%3)},opacity:.3,colors:{0:'#abc',1:'#7c1',2:'#050'}},
      {id:'imagery',kind:'imagery' as const,grid:{width,height,bounds,rgba:Uint8Array.from({length:width*height*4},()=>random()<.2?0:Math.floor(random()*256))},opacity:[.8,1,.05][round%3]},
    ]
    const n=1+Math.floor(random()*240),a=new Uint8ClampedArray(n*4)
    for(let i=0;i<a.length;i++) a[i]=random()<.1?0:Math.floor(random()*256)
    const b=a.slice(),reference=surfacePainter(layers),batch=surfaceBatch(b,layers)
    for(let i=0;i<n;i++){
      const p:[number,number]=[random()<.1?bounds[0]:random()<.1?bounds[2]:random()*1080-540,random()<.1?bounds[3]:random()*200-100]
      reference(a,i*4,p);batch.paint(b,i*4,p)
    }
    batch.finish()
    assert.deepEqual(b,a)
  }
})
