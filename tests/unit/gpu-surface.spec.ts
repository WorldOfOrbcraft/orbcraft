import {test} from 'bun:test'
import assert from 'node:assert/strict'
import {Vector3} from 'three'
import {createSurfaceMaterial} from '../../src/three/material.ts'
import {PlanetObject} from '../../src/three/PlanetObject.ts'
import {recordGridEdit} from '../../src/terrain/grid.ts'

const grid = {width:65,height:49,bounds:[-180,-90,180,90] as [number, number, number, number],values:new Float32Array(65*49)}

test('terrain GPU patches combine rows, preserve gaps, clip edge tiles and handle multiple renderers', () => {
  const surface = createSurfaceMaterial(), calls: (string | number[])[] = []
  const renderer = () => ({
    initTexture() {calls.push('full')},
    copyTextureToTexture(_a: unknown,_b: unknown,rect: import('three').Box2) {calls.push([...rect.min.toArray(), ...rect.max.toArray()])},
  })
  const a = renderer(), b = renderer()
  const draw = (r: ReturnType<typeof renderer>) => Reflect.apply(surface.material.onBeforeRender, surface.material, [r])
  try {
    surface.setTerrain(grid,1000)
    draw(a); draw(b)
    const change = (base: import('../../src/core/types').ElevationGrid,runs: readonly import('../../src/core/types').GridRun[]) => {
      const next = recordGridEdit({...base,values:base.values.slice()},base,runs)
      for (const {start,count} of runs) next.values.fill(12,start,start+count)
      surface.setTerrain(next,1000)
      return next
    }
    const next = change(grid,Array.from({length:48},(_,y)=>({start:y*65+2,count:20})))
    const edge = change(next,[{start:48*65+64,count:1}])
    draw(a); draw(a)
    assert.deepEqual(calls,['full','full',[0,0,32,48],[64,48,65,49]])
    calls.length = 0
    change(edge,[{start:16*65-1,count:2}])
    draw(a); draw(b)
    assert.deepEqual(calls,[[64,0,65,16],[0,16,16,32],'full'])
  } finally {surface.dispose()}
})

test('transparent overlays skip preparation and scalar palettes use only 256 entries', () => {
  const surface = createSurfaceMaterial(), u = surface.material.uniforms
  const layer = {id:'scalar',kind:'scalar' as const,grid,domain:[0,10] as [number, number],palette:['#000','#fff'],opacity:1}
  try {
    surface.setLayers([{...layer,opacity:0}])
    assert.equal(u.overlay0.value,u.terrain.value)
    surface.setLayers([layer])
    // Slot 0 of the shared 64 x 256 atlas: a scalar palette fills its first 256 entries.
    const data = u.ocPalettes.value.image.data
    assert.equal(data.length,64*256*4)
    assert.deepEqual([...data.slice(255*4,256*4)],[255,255,255,255])
    assert.deepEqual([...data.slice(256*4,257*4)],[0,0,0,0])
    const texture = u.overlay0.value
    surface.setLayers([{...layer,opacity:.4}])
    assert.equal(u.overlay0.value,texture)
    surface.setLayers([{id:'classes',kind:'classes',grid,colors:{4095:'#fff'},opacity:1}])
    assert.deepEqual([...u.ocPalettes.value.image.data.slice(4095*4,4096*4)],[255,255,255,255])
  } finally {surface.dispose()}
})

test('quadtree reuses connectivity and invalidates on view, mode and quality changes', () => {
  const p = new PlanetObject({id:'p',name:'p',radiusM:10000,coordinates:'body-fixed-east-north-degrees'}), camera = new Vector3(0,0,1.2)
  const chunks = () => p.children.filter((c): c is import('three').Mesh => 'isMesh' in c && !!c.isMesh && c.visible)
  try {
    p.setLod('quadtree')
    p.updateLod(camera,800)
    const first = chunks()
    assert.ok(first.length>6)
    const g = first[0].geometry
    assert.equal(g.index!.array,first[1].geometry.index!.array)
    assert.notEqual(g.index,first[1].geometry.index)
    assert.equal(g.index!.count,1920)
    assert.equal(g.attributes.position.count,357)
    p.updateLod(camera,800)
    assert.deepEqual(chunks().map(c=>c.id),first.map(c=>c.id))
    p.setLod('sphere'); p.setLod('quadtree'); p.updateLod(camera,800)
    assert.equal(chunks().length,first.length)
    p.setQuality({lodMaxChunks:6}); p.updateLod(camera,800)
    assert.equal(chunks().length,6)
    p.setQuality(); p.updateLod(camera,800)
    camera.z=200
    p.updateLod(camera,800)
    assert.equal(chunks().length,6)
  } finally {p.dispose()}
})
