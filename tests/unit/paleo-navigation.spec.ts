import {expect,test} from 'bun:test'
import {atlasDestinations, isAtlasMode, readAtlasTarget, nearestShelfIndex, shelfYearsBP} from '../../src/paleo/navigation'
import {waterScenes} from '../../src/paleo/scenes'
import {chronologicalHistory, mappedArea, type WaterHistory} from '../../src/paleo/shorelines'

const read=(query:string)=>readAtlasTarget(new URLSearchParams(query))

test('each localised destination is unique and opens its own series',()=>{
  const zh=atlasDestinations('zh'),en=atlasDestinations('en')
  expect(zh.map(d=>d[0])).toEqual(en.map(d=>d[0]))
  expect(new Set(zh.map(d=>d[0])).size).toBe(Object.keys(waterScenes).length+4)
  for(const [id,label] of [...zh,...en]){
    expect(label).not.toBe('')
    expect(read('atlas='+id)).toEqual({series:id})
  }
  for(const value of [null,'','__proto__','constructor','toString','/atlas',{}]){
    expect(isAtlasMode(value)).toBe(false)
    expect(read('atlas='+String(value))).toBeUndefined()
  }
})

test('links isolate regional stages, shelf ages and global epochs',()=>{
  expect(read('atlas=bonneville&stage=provo-stage&region=beringia&bp=500')).toEqual({series:'bonneville',stage:'provo-stage'})
  expect(read('atlas=shelves&region=beringia&bp=20000&stage=a')).toEqual({series:'shelves',region:'beringia',yearsBP:20000})
  expect(read('atlas=mediterranean&stage=x&bp=0')).toEqual({series:'mediterranean'})
  expect(read('atlas=scotese&stage=x&region=y&bp=0')).toEqual({series:'scotese',yearsBP:0})
  expect(read('atlas=juye&stage=..%2Ffoo')).toEqual({series:'juye'})
  for(const bp of ['-1','Infinity','1000000000','1e5','']) expect(read('atlas=paleomist&bp='+bp)).toEqual({series:'paleomist'})
})

test('the shelf index follows the source order, favours younger ties and never changes the input',()=>{
  for(let i=0;i<shelfYearsBP.length;i++){
    const age=shelfYearsBP[i]
    expect(nearestShelfIndex(age)).toBe(i)
    if(i>0)expect(nearestShelfIndex(age+250)).toBe(i)
  }
  const years=Object.freeze([0,300,800])
  expect(nearestShelfIndex(550,years)).toBe(1)
  expect(nearestShelfIndex(550.1,years)).toBe(2)
  expect(nearestShelfIndex(-10,years)).toBe(0)
  expect(()=>nearestShelfIndex(NaN)).toThrow()
  expect(()=>nearestShelfIndex(0,[])).toThrow()
})

test('initial lake stages exist, including defaults without a manifest preference',async()=>{
  for(const [id,scene] of Object.entries(waterScenes)){
    const file=Bun.file('public/packs/paleo/'+id+'/index.json')
    if(!await file.exists())continue
    const history=chronologicalHistory(await file.json() as WaterHistory)
    const preferred=history.defaultStage??('initialStage' in scene?scene.initialStage:undefined)
    const stage=preferred?history.stages.find(s=>s.id===preferred):history.stages[0]
    expect(stage).toBeDefined()
    if(id==='paratethys')expect(mappedArea(stage!)).toBe(765032)
    if(id==='messinian')expect(stage?.id).toBe('msc-first-lowstand')
  }
})
