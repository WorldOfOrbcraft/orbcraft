import {expect,test} from 'bun:test'
import {mkdtempSync,readFileSync,rmSync,writeFileSync,existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {inflateSync} from 'node:zlib'
import {albedo,createRenderer,heightmap,inspect,prepare,recipe,render,shotAt,stl} from '../../src/production'
import {createProducer,png,produce} from '../../src/production/node'

const settings = {width:96,height:64,segments:32,fps:5,seconds:1}
const path = [{at:0,longitude:150,latitude:0,fill:.75},{at:1,longitude:210,latitude:60,fill:1}]

test('custom sources, per-vertex colors and equirectangular samples share a seam',() => {
  const scene = prepare(settings,undefined,{
    sample:(lon,lat) => lat === 90 ? null : lat*2,
    color:h => h > 0 ? 0x123456 : 0xabcdef,
  })
  expect(scene.source).toBe('custom')
  expect(scene.missing).toBe(1)
  const map = heightmap(scene), rgb = albedo(scene)
  expect([map.width,map.height,map.minM,map.maxM]).toEqual([33,17,-180,157.5])
  expect(map.pixels[0]).toBe(0)
  expect(rgb.pixels[3]).toBe(0)
  expect(map.pixels[33]).toBe(65535)
  expect(map.pixels.at(-1)).toBe(1)
  expect([...rgb.pixels.slice(132,136)]).toEqual([18,52,86,255])
  for (let y = 0; y < map.height; y++) expect(map.pixels[y*33]).toBe(map.pixels[y*33+32])
  expect(() => prepare(settings,undefined,{sample:() => Infinity})).toThrow()
  expect(() => prepare(settings,undefined,{color:() => -1})).toThrow()
  expect(heightmap(prepare(settings,undefined,{sample:() => null})).pixels.every(v => !v)).toBe(true)
})

test('camera timeline interpolates across 180° and includes both explicit endpoints',() => {
  const scene = prepare({...settings,path})
  expect(shotAt(scene.settings,2)).toEqual({longitude:180,latitude:30,fill:.875})
  expect(shotAt(scene.settings,4)).toEqual({longitude:210,latitude:60,fill:1})
  expect(shotAt(recipe({...settings,path:[{...path[0],easing:'smooth'},path[1]]}),1).latitude).toBeCloseTo(9.375)
  expect(() => recipe({path:[]})).toThrow()
  expect(() => recipe({path:[path[0],path[0],path[1]]})).toThrow()
  expect(() => recipe({path:[path[0],{...path[1],fill:2}]})).toThrow()
  const renderer = createRenderer(scene)
  const saved = renderer.render()
  const target = new Uint8ClampedArray(saved.length)
  for (const i of [4,1,3,0]) {
    expect(renderer.renderInto(target,i)).toBe(target)
    expect(target).toEqual(render(scene,i))
  }
  expect(saved).toEqual(render(scene))
  expect(() => renderer.renderInto(new Uint8ClampedArray(4))).toThrow()
})

test('nested samplers and interleaved clips keep independent WASM buffers',() => {
  const reference = prepare(settings,undefined,{sample:() => 42})
  let nested = false
  const scene = prepare(settings,undefined,{sample() {
    if (!nested) {
      nested = true
      prepare({...settings,segments:128})
    }
    return 42
  }})
  expect(scene.mesh).toEqual(reference.mesh)
  const other = prepare({...settings,seed:91})
  const a = createRenderer(scene), b = createRenderer(other)
  for (const i of [0,2]) {
    expect(a.render(i)).toEqual(render(reference,i))
    expect(b.render(i)).toEqual(render(other,i))
  }
})

test('mesh audits reject a broken face even after a successful fast audit',() => {
  const scene = prepare(settings)
  expect(inspect(scene).valid).toBe(true)
  const {indices} = scene.mesh
  const triangle = indices.slice(0,3)
  indices.copyWithin(0,3,6)
  indices.set(triangle,3)
  expect(inspect(scene).valid).toBe(true)
  indices[0] = indices[1]
  expect(inspect(scene).badEdges).toBeGreaterThan(0)
})

test('STL writes scaled triangle coordinates and independent unit normals',() => {
  const scene = prepare(settings)
  const data = new DataView(stl(scene,2).buffer)
  const n = data.getUint32(80,true)
  expect(data.byteLength).toBe(84+n*50)
  expect(n).toBe(inspect(scene).faces)
  expect(Math.hypot(...[84,88,92].map(i => data.getFloat32(i,true)))).toBeCloseTo(1)
  expect(data.getFloat32(100,true)).toBe(2*scene.mesh.positions[scene.mesh.indices[0]*3+1])
  expect(() => stl(scene,-1)).toThrow()
})

test('PNG predictor decodes to exact 16-bit samples',() => {
  const image = png(3,1,new Uint16Array([0,1023,65535]))
  expect(image[24]).toBe(16)
  expect(image[25]).toBe(0)
  const row = inflateSync(image.subarray(41,41+image.readUInt32BE(33)))
  expect(row[0]).toBe(1)
  for (let i = 3; i < row.length; i++) row[i] += row[i-2]
  expect([1,3,5].map(i => row.readUInt16BE(i))).toEqual([0,1023,65535])
})

test('custom exporter instances are isolated and incomplete output has no manifest',async () => {
  const dir = mkdtempSync(join(tmpdir(),'orbcraft-formats-'))
  try {
    class Stats {
      filename = 'summary.txt'
      units = 'm'
      write({path,scene}: import('../../src/production/node').ExportContext) {
        writeFileSync(path,String(scene.extentM))
        return {units:this.units}
      }
    }
    const run = createProducer({
      stats:new Stats(),
      empty:{filename:'blank.txt',write() {}},
    })
    const [result] = await run([{name:'custom',settings,formats:['stats','heightmap','png','albedo','stl']}],dir)
    expect(result.metadata['summary.txt']).toEqual({units:'m'})
    expect(result.metadata['height.png']).toMatchObject({width:33,height:17,noData:0})
    expect(readFileSync(join(dir,'custom/height.png'))[24]).toBe(16)
    await expect(produce(JSON.parse('[{"name":"unknown","formats":["stats"]}]'),dir)).rejects.toThrow()
    await expect(run([{name:'incomplete',settings,formats:['empty']}],dir)).rejects.toThrow()
    expect(existsSync(join(dir,'incomplete/manifest.json'))).toBe(false)
    expect(() => createProducer({bad:{filename:'../out.txt',write() {}}})).toThrow()
    expect(() => createProducer({png:{filename:'other.png',write() {}}})).toThrow()
  } finally {rmSync(dir,{recursive:true,force:true})}
})
