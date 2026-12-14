import {test} from 'bun:test'
import assert from 'node:assert/strict'
import {renderTerrain} from '../../src/terrain/render.ts'
import {RasterProjectionCache} from '../../src/terrain/projectedPixels.ts'
import {buildRegionTopology} from '../../src/content/topology.ts'
import {checkRegionTopology, snapRegionLayer} from '../../src/content/regions.ts'
import {rankRegionTopology} from '../../src/content/simplify.ts'

test('row inversion and repeated views match full clipping after grid and camera edits',()=>{
  const grid={width:37,height:19,bounds:[-180,-90,180,90] as [number, number, number, number],
    values:Float32Array.from({length:37*19},(_,i)=>Math.sin(i)*100)}
  const layers=[{id:'a',kind:'scalar' as const,grid,domain:[-100,100] as [number, number],palette:['#000','#ff0','#fff'],opacity:1}]
  for(const projection of ['natural-earth','equal-earth','equirectangular','mercator','orthographic'] as const){
    for(const [longitude,latitude,zoom] of [[0,0,0],[179.99,89.999,1.2],[-170,-48,2.1],[90,0,6]] as const){
      const frame={id:1,planet:{id:'earth',name:'Earth',radiusM:6371008.8,coordinates:'body-fixed-east-north-degrees' as const},style:{seaLevelM:0,exaggeration:1,hillshade:true},projection,camera:{longitude,latitude,zoom},width:137,height:87,viewport:{width:580,height:320}}
      for(let pass=0;pass<3;pass++){
        if(pass===2) grid.values.reverse()
        const expected=renderTerrain(undefined,frame,layers,new RasterProjectionCache(0))
        const actual=renderTerrain(undefined,frame,layers)
        assert.ok(Buffer.from(expected).equals(Buffer.from(actual)),[projection,latitude,pass].join(' '))
      }
    }
  }
})

test('a shared ring index tracks in-place edits, ring ownership, tolerance and independent outputs',()=>{
  const ring=Array.from({length:1200},(_,i)=>[Math.cos(i*Math.PI/600),Math.sin(i*Math.PI/600)])
  const geometry={type:'Polygon' as const,coordinates:[ring]}
  const layer={id:'layer',title:{en:'Layer'},claims:[],regions:[{id:'a',name:{en:'a'},geometry}]}
  const compare=(tolerance=1e-9)=>{
    const ref=structuredClone(layer)
    assert.deepEqual(buildRegionTopology(layer,{tolerance}),buildRegionTopology(ref,{tolerance}))
    assert.deepEqual(checkRegionTopology(layer,{tolerance}),checkRegionTopology(ref,{tolerance}))
  }
  const first=buildRegionTopology(layer)
  first.arcs[0][0]=100
  assert.deepEqual(buildRegionTopology(layer),buildRegionTopology(structuredClone(layer)))
  buildRegionTopology(layer)
  ring[225][0]+=1
  compare()
  buildRegionTopology(layer)
  ring.splice(70,0,ring[70].slice())
  compare(.001)
  buildRegionTopology(layer)
  layer.regions.unshift({id:'empty',name:{en:'empty'},geometry:{type:'Polygon',coordinates:[]}})
  compare()
})

test('snap uses the first representative in cell order even when added later',()=>{
  const ring=[[4.8,0],[4,0],[3.1,0],[3,10],[10,10],[4.8,0]]
  const layer={id:'layer',title:{en:'Layer'},claims:[],regions:[{id:'a',name:{en:'a'},geometry:{type:'Polygon' as const,coordinates:[ring]}}]}
  const out=snapRegionLayer(layer,1)
  assert.deepEqual(out.regions[0].geometry.coordinates[0].slice(0,2),[[4.8,0],[3.1,0]])
  assert.equal(ring[1][0],4)
})

test('identical detail levels preserve point counts and never repeat repairs',()=>{
  const layer={id:'layer',title:{en:'Layer'},claims:[],regions:[{id:'a',name:{en:'a'},geometry:{type:'Polygon' as const,coordinates:[[[0,0],[2,0],[4,0],[4,4],[0,4],[0,0]]]}}]}
  const detail=rankRegionTopology(buildRegionTopology(layer),[.01,.02,.03])
  assert.deepEqual(detail.stats.map(s=>[s.points,s.repairs]),[[5,0],[5,0],[5,0]])
})
