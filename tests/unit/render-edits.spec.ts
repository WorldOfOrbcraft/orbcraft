import assert from 'node:assert/strict'
import {test} from 'bun:test'
import {Matrix4} from 'three'
import {PlanetObject} from '../../dist/three-planet.js'
import {EditHistory, paintTerrain, replayStroke, TerrainStroke} from '../../dist/editor.js'
import {renderTerrain} from '../../dist/terrain.js'
import {diffuseTerrain, reconstructPlateDrift} from '../../dist/simulation.js'

const body = {id:'p', name:'P', radiusM:10000, coordinates:'body-fixed-east-north-degrees' as const}
const grid = (): import("../../src/core/types").ElevationGrid => ({width: 9, height: 5, bounds: [-180,-90,180,90] as [number, number, number, number], values: new Float32Array(45).fill(1000)})
const brush = {radiusM: 16000, strengthM: 100, mode:'raise' as const}
const frame = {id: 1,width:1,height:1,viewport:{width:200,height:100},camera:{longitude:0,latitude:0,zoom:1},
  projection:'orthographic' as const,planet:body,style:{seaLevelM:0,exaggeration:1,hillshade:true}}

test('one combined scene update rebuilds radius-dependent vectors once', () => {
  const object = new PlanetObject(body)
  const vectors = [{id:'places',visible:true,features:[{id:'p',geometry:{type:'Point' as const,coordinates:[0,0]}}]}]
  const source = grid()
  const radius = () => {
    const matrix = new Matrix4()
    ;(object.vectors.children[0] as import('three').InstancedMesh).getMatrixAt(0,matrix)
    return matrix.elements[14]
  }
  try {
    object.updateFrame(body, source, vectors, null, 0, 1, true)
    assert.ok(Math.abs(radius()-1.102)<1e-6)
    object.planet = {...body,radiusM:20000}
    assert.ok(Math.abs(radius()-1.052)<1e-6)
    let rebuilds = 0
    const build = object.setVectors.bind(object)
    object.setVectors = (...args) => {rebuilds++; build(...args)}
    object.updateFrame(body, grid(), [...vectors], null, 0, 2, true)
    assert.equal(rebuilds,1)
    assert.ok(Math.abs(radius()-1.202)<1e-6)
  } finally {object.dispose()}
})

test('terrain uploads once, patches the edited cells, and reloads after simulation', () => {
  const source = grid(), original = Float32Array.prototype.set
  const edited = paintTerrain(source, body, [0,0], {...brush,radiusM:100})
  const uploads: number[] = []
  Float32Array.prototype.set = function(values, offset) {
    if (values instanceof Float32Array) uploads.push(values.length)
    return original.call(this, values, offset)
  }
  try {
    const render = (g: import('../../src/core/types').ElevationGrid | undefined) => renderTerrain(g,frame,[],undefined,true)
    const initial = render(source)
    assert.deepEqual(render(source),initial)
    const changed = render(edited)
    assert.notDeepEqual(changed,initial)
    assert.deepEqual(uploads,[45,1])
    // 0.45: diffuseTerrain is TypeScript and leaves the kernel's memory alone, so the next render uploads nothing.
    diffuseTerrain(source,2)
    uploads.length = 0
    assert.deepEqual(render(edited),changed)
    assert.deepEqual(uploads,[])
    // A kernel simulation writes over the uploaded grid, so the render after it loads the terrain again.
    reconstructPlateDrift(source,[],[{id:'p',center:[0,0],pole:[0,90],degreesPerMyr:90}],1)
    uploads.length = 0
    assert.deepEqual(render(edited),changed)
    assert.deepEqual(uploads,[45])
  } finally {Float32Array.prototype.set = original}
})

test('overlapping brush samples share one working grid and sparse history round-trips', () => {
  const source = grid(), history = new EditHistory(source), stroke = new TerrainStroke(source)
  let expected = source, buffer
  for (const point of [[0,0],[0,0],[40,0]]) {
    expected = paintTerrain(expected,body,point as [number, number],brush)
    const preview = stroke.paint(body,point as [number, number],brush)
    buffer ??= preview.values
    assert.equal(preview.values,buffer)
    assert.deepEqual(preview.values,expected.values)
  }
  const runs = stroke.finish()
  assert.ok(runs.reduce((sum,r) => sum+r.count,0)<source.values.length)
  history.commit(expected,{apply:g=>replayStroke(g,runs,'before'),reverse:g=>replayStroke(g,runs,'after')})
  for (let i=0;i<2;i++) {
    assert.deepEqual(history.undo().values,source.values)
    assert.deepEqual(history.redo().values,expected.values)
  }
  assert.ok(source.values.every(v=>v===1000))
})
