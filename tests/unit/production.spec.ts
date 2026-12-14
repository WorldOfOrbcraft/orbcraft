import {test,expect} from 'bun:test'
import {mkdtempSync,rmSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {prepare, recipe, inspect, glb, obj, quad, render} from '../../src/production'
import {produce} from '../../src/production/node'
import type {ElevationGrid} from '../../src/core/types'

const small = {width:128,height:96,segments:48,seconds:1,fps:4}
test('replay is deterministic and the first and last frames differ', () => {
  const scene = prepare({...small,background:'transparent'})
  const image = render(scene)
  expect(image).toEqual(render(prepare(scene.settings)))
  expect(image).not.toEqual(render(scene,3))
  expect(image[3]).toBe(0)
  expect(image[(48*128+64)*4+3]).toBe(255)
  expect(quad(scene,64)).toHaveLength(128*128*4)
  expect(() => render(scene,4)).toThrow()
  expect(render(prepare({...small,turns:0}),3)).toEqual(render(prepare(small)))
})
test('closed oriented mesh, aligned glTF buffers and one-based OBJ', () => {
  const scene = prepare(small)
  expect(inspect(scene)).toMatchObject({valid:true,badEdges:0,euler:2,inverted:0,vertices:1106,faces:2208})
  const bytes = glb(scene), header = new DataView(bytes.buffer)
  expect(header.getUint32(0,true)).toBe(0x46546c67)
  expect(header.getUint32(8,true)).toBe(bytes.length)
  const n = header.getUint32(12,true)
  const asset = JSON.parse(new TextDecoder().decode(bytes.subarray(20,20+n)))
  expect(asset.buffers[0].byteLength).toBe(bytes.length-n-28)
  expect(asset.accessors[3].count).toBe(2208*3)
  expect(obj(scene).split('\nf ')).toHaveLength(2209)
  scene.mesh.indices[0] = scene.mesh.indices[1]
  expect(inspect(scene).valid).toBe(false)
})
test('terrain overrides generation, retains holes and never mutates source samples', () => {
  const terrain: ElevationGrid = {width:3,height:2,bounds:[-180,-90,180,90],values:new Float32Array([10,10,10,10,10,10])}
  const r = {...small,radiusM:1000,exaggeration:2}
  expect(prepare(r,terrain).extentM).toBe(1020)
  const edit = {mode:'raise' as const,longitude:180,latitude:0,radiusM:450,strengthM:100}
  const lifted = prepare({...r,edits:[edit]},terrain)
  expect(lifted.extentM).toBe(1220)
  expect(inspect(lifted).valid).toBe(true)
  // Each brush application rounds the sample to Float32, including partial edge weights.
  expect(prepare({...r,edits:[edit,{...edit,mode:'flatten',targetM:10}]},terrain).extentM).toBeCloseTo(1020,5)
  expect(() => recipe({edits:[{...edit,radiusM:-1}]})).toThrow()
  expect(terrain.values[0]).toBe(10)
  expect(prepare({...r,seaLevelM:20},terrain).extentM).toBe(1000)
  terrain.values[0] = NaN
  expect(inspect(prepare(r,terrain)).missingSamples).toBeGreaterThan(0)
  expect(Number.isNaN(terrain.values[0])).toBe(true)
})
test('recipe validation rejects typos, unsafe sizes and malformed jobs',async () => {
  for (const input of [{width:3},{fps:NaN},{segments:15},{latitude:100},{width:9000},{seconds:Infinity}]) expect(() => recipe(input)).toThrow()
  expect(() => recipe(JSON.parse('{"longitdue":0}'))).toThrow()
  await expect(produce([{name:'../out'}],'.')).rejects.toThrow()
  await expect(produce([{name:'A'},{name:'a'}],'.', '.',true)).rejects.toThrow()
})
test('headless project import, inspection and model-only batch need no encoder',async () => {
  const root = mkdtempSync(join(tmpdir(),'orbcraft-output-'))
  try {
    writeFileSync(join(root,'world.json'),JSON.stringify({version:1,name:'World',planet:{id:'w',name:'W',radiusM:3000,coordinates:'body-fixed-east-north-degrees'},
      camera:{longitude:55,latitude:30,zoom:1},layers:[],terrain:{width:2,height:2,bounds:[-180,-90,180,90],values:[5,5,5,5]},notes:'',referenceUrls:[]}))
    const jobs: Parameters<typeof produce>[0] = [{name:'a',project:'world.json',settings:small,formats:['glb']},{name:'b',settings:small,formats:['obj']}]
    const info = await produce(jobs,root,root,true)
    expect(info[0].report.extentM).toBe(3005)
    expect(info[0].settings.longitude).toBe(55)
    expect(await produce(jobs,root,root)).toEqual(info)
    expect(readFileSync(join(root,'a/planet.glb')).subarray(0,4).toString()).toBe('glTF')
    expect(readFileSync(join(root,'b/planet.obj'),'utf8')).toContain('vn ')
    await expect(produce(jobs,root,root)).rejects.toThrow('already exists')
  } finally {rmSync(root,{recursive:true,force:true})}
})
