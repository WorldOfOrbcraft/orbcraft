import assert from 'node:assert/strict'
import {performance} from 'node:perf_hooks'
import {createHash} from 'node:crypto'
import {placeMapLabels} from '@dajiaohuang/orbcraft/overlays'
import {sampleElevation} from '@dajiaohuang/orbcraft/terrain'
import {diffuseTerrain} from '@dajiaohuang/orbcraft/simulation'
import {createGraphKernel} from '@dajiaohuang/orbcraft/graph/kernel'

function measure(name, run, repetitions = 1) {
  run()
  const times = []
  let result
  for (let round = 0; round < 9; round++) {
    const start = performance.now()
    for (let i = 0; i < repetitions; i++) result = run()
    times.push((performance.now() - start) / repetitions)
  }
  times.sort((a,b) => a-b)
  const hash = createHash('sha256').update(JSON.stringify(result)).digest('hex')
  console.log(JSON.stringify({name,medianMs:times[4],hash}))
}

const labels = Array.from({length:8000}, (_,id) => ({
  id:String(id), x:(id*107)%2048, y:(id*311)%1200, width:18+id%95
}))
measure('place 8000 variable-width labels', () => placeMapLabels(labels,2048,1200))

const grid = {width:512,height:256,bounds:[-180,-90,180,90],
  values:Float32Array.from({length:512*256}, (_,i) => Math.sin(i/71)*100)}
measure('65536 bilinear terrain samples', () => {
  let sum = 0
  for (let i=0;i<65536;i++) sum+=sampleElevation(grid,(i*17)%360-180,(i*31)%180-90)
  assert.ok(Number.isFinite(sum))
  return sum
})
measure('512x256 terrain diffusion, four steps', () => {
  const result=diffuseTerrain(grid,4,0.15)
  return [result.values[1024],result.values[60000]]
})

let visible = 0
const kernel = await createGraphKernel({node(){visible++},edge(){},label(){}})
kernel.setScene({tree:true,nodes:Array.from({length:40000}, (_,id) => ({
  id, label:'Node '+id, parent:id ? Math.floor((id-1)/4) : null
}))})
measure('focus 100 nodes in a 40000-node tree', () => {
  for(let i=0;i<100;i++)kernel.focus(i*199,1000,700)
  return kernel.pick(500,350)
})
measure('draw visible region of 40000-node tree', () => {
  visible=0
  kernel.draw(1000,700)
  return visible
},100)
