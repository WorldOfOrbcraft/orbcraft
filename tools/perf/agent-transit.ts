import {strict as assert} from 'node:assert'
import {createSystemRenderer, systemPixels} from '../../src/agent/systemRender'
import {prepareSystem} from '../../src/agent/system'
import type {SystemScene} from '../../src/agent/systemTypes'

for(const profile of ['offline','realtime']) {
  const scene=prepareSystem({profile,duration:2,fps:24,bodies:[
    {name:'Planet',color:'#477abe',radius:4},
    {name:'Moon',color:'#eeba83',radius:.15,x:-5,z:5,vx:5},
  ]}).scene as SystemScene
  const renderer=createSystemRenderer(scene)
  let fullMs=0,incrementalMs=0
  const frames=scene.fps*scene.duration
  for(let i=0;i<frames;i++){
    const start=performance.now()
    const full=systemPixels(scene,i/scene.fps)
    const rendered=performance.now()
    const updated=renderer.render(i/scene.fps)
    const end=performance.now()
    assert.deepEqual(updated,full)
    fullMs+=rendered-start
    incrementalMs+=end-rendered
  }
  console.log({profile,frames,fullMs,incrementalMs,ratio:fullMs/incrementalMs})
}
