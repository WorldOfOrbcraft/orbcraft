import {test,expect} from 'bun:test'
import {EditHistory,createSnapshotBuffer} from '../../src/editor/history'
import {EditHistory as Original} from '../../src/editor/project'

test('editor reuses its lightweight history leaf and keeps the undo contract',()=>{
  expect(EditHistory).toBe(Original)
  const h=new EditHistory(1,2)
  h.commit(3,{apply:n=>n-2,reverse:n=>n+2});h.commit(8)
  expect([h.undo(),h.undo(),h.redo(),h.redo()]).toEqual([3,1,3,8])
})
test('weighted snapshots can branch at the physical wrap, invalid appends leave the tape untouched',()=>{
  const history=createSnapshotBuffer<string>({limit:4,maxWeight:10,weight:s=>s.length})
  for(const value of ['a','b','c','d','e','f'])history.append(value)
  expect(history.toArray()).toEqual(['c','d','e','f'])
  history.truncate(3)
  expect(history.append('e')).toBe(false)
  expect(history.append('over capacity')).toBe(false)
  expect(history.toArray()).toEqual(['c','d','e'])
  history.append('abcdefgh')
  expect(history.toArray()).toEqual(['d','e','abcdefgh'])
  expect(history.weight).toBe(10)
  expect(history.at(1)).toBe('e')
  expect(history.at(-1)).toBeUndefined()
  expect(history.at(3)).toBeUndefined()
  expect(history.at(.5)).toBeUndefined()
  history.clear()
  expect(history.latest).toBeUndefined()
  expect(history.weight).toBe(0)
  expect(history.append('abcdefg')).toBe(true)
  expect(history.latest).toBe('abcdefg')
})
test('snapshot size and weight agree with a reference queue',()=>{
  for(const limit of [1,2,5,14]){
    const h=createSnapshotBuffer<number>({limit,maxWeight:80,weight:n=>n})
    const reference:number[]=[]
    for(let i=0;i<1024;i++){
      if(i%7===0){h.truncate(Math.floor(reference.length/2));reference.length=Math.floor(reference.length/2)}
      const n=(i*i+32)%47
      h.append(n)
      if(reference.at(-1)!==n)reference.push(n)
      while(reference.length>limit||reference.reduce((a,b)=>a+b,0)>80)reference.shift()
      expect(h.toArray()).toEqual(reference)
      expect(h.weight).toBe(reference.reduce((a,b)=>a+b,0))
    }
  }
})
test('snapshot buffer input validation is atomic',()=>{
  for(const limit of [0,1.1,NaN,-1,Infinity,2**32])expect(()=>createSnapshotBuffer({limit})).toThrow()
  const b=createSnapshotBuffer<number>({limit:1,weight:v=>v})
  b.append(1)
  for(const n of [-1,NaN,Infinity])expect(()=>b.append(n)).toThrow()
  expect(()=>b.truncate(2)).toThrow()
  expect(b.latest).toBe(1)
})
