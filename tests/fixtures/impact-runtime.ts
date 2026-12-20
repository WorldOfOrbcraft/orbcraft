import {createImpactMixBus} from '../../src/simulation/impactMix'
import {createShockField} from '../../src/simulation/shock'

async function probe(){
  const canvas=document.createElement('canvas')
  canvas.width=canvas.height=256
  const ctx=canvas.getContext('2d')!
  const field=createShockField()
  const paint=(age:number)=>{
    ctx.clearRect(0,0,256,256)
    field.draw(ctx,128,128,120,age,1,{heading:1,obliquity:.6})
    return ctx.getImageData(0,0,256,256).data
  }
  const first=paint(.35),later=paint(.65),again=paint(.35)
  const backend=field.backend
  field.dispose()
  const ac=new OfflineAudioContext(1,4800,48000)
  const bus=createImpactMixBus(ac,{volumes:[1,1,1]})
  const osc=ac.createOscillator()
  osc.connect(bus.effects)
  bus.duck('shatter',1,.025)
  osc.start(0)
  const buffer=await ac.startRendering()
  const peak=buffer.getChannelData(0).reduce((v,x)=>Math.max(v,Math.abs(x)),0)
  bus.dispose()
  document.body.textContent=JSON.stringify({backend,peak,lit:first.some(v=>v>0),
    moves:first.some((v,i)=>later[i]!==v),repeat:first.every((v,i)=>again[i]===v)})
  document.body.dataset.ready='true'
}
void probe()