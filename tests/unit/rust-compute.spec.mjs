import {test} from 'bun:test'
import assert from 'node:assert/strict'
import Martini from '@mapbox/martini'
import {adaptiveTerrainMesh} from '../../src/terrain/martini.ts'
import {advanceGravity} from '../../src/simulation/gravity.ts'
import {hexLattice,hexPartition} from '../../src/content/hex.ts'
import {surfaceBatch,surfacePainter} from '../../src/terrain/surface.ts'
import {encodeRegionLayers} from '../../src/content/encode.ts'

test('RTIN preserves triangle winding, shared midpoint errors and vertex order',()=>{
  for(const n of [3,5,17,65,257]){
    const data=Float32Array.from({length:n*n},(_,i)=>Math.sin(i*.67)*100+Math.cos(i*.33)*12)
    const tile=new Martini(n).createTile(data)
    for(const threshold of [0,8,80,150,300]){
      const mesh=adaptiveTerrainMesh(data,n,threshold), ref=tile.getMesh(threshold)
      assert.ok(Buffer.from(mesh.vertices.buffer).equals(Buffer.from(ref.vertices.buffer)),n+' vertices '+threshold)
      assert.ok(Buffer.from(mesh.triangles.buffer).equals(Buffer.from(ref.triangles.buffer)),n+' triangles '+threshold)
    }
  }
})
test('large gravity follows the same two massive bodies with zero-mass tracers',()=>{
  const bodies=[0,1].map(i=>({mu:10,positionM:[i*10,0,0],velocityMps:[0,i,0]}))
  const many=[...bodies,...Array.from({length:30},(_,i)=>({mu:0,positionM:[i,20,0],velocityMps:[0,0,0]}))]
  for(const dt of [.01,-.01]){
    const expected=advanceGravity(bodies,dt,120),actual=advanceGravity(many,dt,120)
    for(let i=0;i<2;i++) for(const key of ['positionM','velocityMps'])
      expected[i][key].forEach((v,k)=>assert.ok(Math.abs(v-actual[i][key][k])<1e-12))
  }
  assert.throws(()=>advanceGravity([...many,bodies[0]],.1),RangeError)
})
test('native hex partitions preserve insertion order, duplicates and ties on all layouts',()=>{
  for(const offset of ['odd-r','even-r','odd-q','even-q']){
    const grid=hexLattice({offset,size:1}), seeds=[-4,2,2].map((gx,value)=>({hex:{gx,gy:-3},value}))
    assert.deepEqual([...hexPartition(grid,seeds,12)],[...hexPartition(grid,seeds,12,()=>true)])
  }
})
test('raster batch matches streaming on blended scalar, categorical and straight alpha layers',()=>{
  const grid={width:3,height:2,bounds:[160,-30,210,30],values:new Float32Array([0,2,4,3,1,5])}
  const layers=[
    {kind:'scalar',grid,blend:{grid:{...grid,values:grid.values.slice().reverse()},mix:.4},opacity:.7,domain:[0,5],palette:['#123','#0bf','#fad']},
    {kind:'classes',grid,opacity:.3,colors:{0:'#abc',2:'#7c1',5:'#050'}},
    {kind:'imagery',grid:{...grid,rgba:Uint8Array.from({length:24},(_,i)=>i*47%256)},opacity:.8},
  ]
  const a=new Uint8ClampedArray(1600).fill(75),b=a.slice()
  const reference=surfacePainter(layers),batch=surfaceBatch(b,layers)
  for(let i=0;i<400;i++){
    const p=[(i%20)*3-203,Math.floor(i/20)*4-35]
    reference(a,i*4,p);batch.paint(b,i*4,p)
  }
  batch.finish()
  assert.deepEqual(b,a)
})
test('repeated time slices preserve bytes when only the metadata changes',()=>{
  const geometry={type:'Polygon',coordinates:[[[0,0],[1,0],[1,1],[0,0]]]}
  const layers=[1,2,3].map(id=>({id:String(id),regions:[{id:'r',geometry,properties:{id}}]}))
  const copies=layers.map(l=>structuredClone(l))
  for(const version of [1,2]) assert.deepEqual(encodeRegionLayers(layers,{version}),encodeRegionLayers(copies,{version}))
})
