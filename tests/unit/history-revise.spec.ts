import {describe,expect,test} from 'bun:test'
import {createSnapshotBuffer,type SnapshotBufferOptions} from '../../src/editor/history'

type Item={id:string,w:number}
const options=(limit:number,maxWeight=Infinity):SnapshotBufferOptions<Item>=>({limit,maxWeight,weight:v=>v.w,equal:(a,b)=>a.id===b.id&&a.w===b.w})
const state=<T>(b:ReturnType<typeof createSnapshotBuffer<T>>)=>({
  values:b.toArray(),weight:b.weight,generation:b.generation,mark:b.mark(),
  serials:Array.from({length:b.size},(_,i)=>b.serialAt(i)),
})

describe('snapshot revision',()=>{
  test('matches rebuilding the tape by clear and append, without losing serials',()=>{
    let seed=7
    const rand=(n:number)=>{seed=(seed*1103515245+12345)>>>0;return seed%n}
    for(const [limit,maxWeight] of [[1,40],[3,40],[6,25],[9,Infinity]] as const)for(let round=0;round<300;round++){
      const b=createSnapshotBuffer(options(limit,maxWeight))
      for(let i=rand(14);i>=0;i--){b.append({id:'s'+rand(4),w:1+rand(9)});if(rand(5)===0)b.truncate(rand(b.size+1))}
      const after=rand(b.mark().serial+2)
      const plan=new Map<number,Item>()
      for(let i=0;i<b.size;i++)if(rand(2))plan.set(b.serialAt(i)!,{id:'s'+rand(3),w:1+rand(9)})
      // Reference: the old path, a fresh buffer refilled in order.
      const all=b.toArray(),ids=Array.from({length:b.size},(_,i)=>b.serialAt(i)!)
      const ref=createSnapshotBuffer(options(limit,maxWeight))
      const refSerials:number[]=[]
      all.forEach((v,i)=>{const next=ids[i]>after&&plan.get(ids[i])||v;if(ref.append(next))refSerials.push(ids[i]);else if(ref.size<refSerials.length)refSerials.splice(0,refSerials.length-ref.size)})
      // append evicts from the front as it goes; keep the serials of what survived.
      const survivors=refSerials.slice(refSerials.length-ref.size)
      const generation=b.generation
      const r=b.revise((v,serial)=>serial>after&&plan.get(serial)||v,{after})!
      expect(b.toArray()).toEqual(ref.toArray())
      expect(b.weight).toBe(ref.weight)
      expect(Array.from({length:b.size},(_,i)=>b.serialAt(i))).toEqual(survivors)
      expect(b.generation).toBe(generation)
      expect(r.changed).toBe([...plan].filter(([s,v])=>s>after&&v!==all[ids.indexOf(s)]).length)
      expect(all.length-r.merged-r.evicted).toBe(b.size)
    }
  })

  test('a throwing update, a bad weight or an oversize result leaves everything as it was',()=>{
    const b=createSnapshotBuffer(options(4,20))
    for(const id of 'abcdef')b.append({id,w:3})
    const before=state(b)
    expect(()=>b.revise(v=>{if(v.id==='e')throw new Error('parse');return {...v,w:1}})).toThrow('parse')
    expect(state(b)).toEqual(before)
    expect(()=>b.revise(v=>({...v,w:NaN}))).toThrow(RangeError)
    expect(state(b)).toEqual(before)
    expect(b.revise(v=>v.id==='f'?{...v,w:21}:{...v,w:1})).toBeUndefined()
    expect(state(b)).toEqual(before)
    const throwing=createSnapshotBuffer<Item>({...options(4),equal:(x,y)=>{if(x.id==='z'||y.id==='z')throw new Error('equal');return x.id===y.id}})
    for(const id of 'abc')throwing.append({id,w:1})
    const saved=state(throwing)
    expect(()=>throwing.revise(v=>v.id==='b'?{id:'z',w:1}:v)).toThrow('equal')
    expect(state(throwing)).toEqual(saved)
  })

  test('only snapshots after the mark are offered, oldest first, with their serials',()=>{
    const b=createSnapshotBuffer(options(3))
    for(const id of 'abcde')b.append({id,w:1}) // c d e kept as serials 3 4 5
    const seen:number[]=[]
    expect(b.revise((v,s)=>{seen.push(s);return v},{after:3})).toEqual({changed:0,merged:0,evicted:0})
    expect(seen).toEqual([4,5])
    seen.length=0;b.revise((v,s)=>{seen.push(s);return v},{after:99})
    expect(seen).toEqual([])
  })

  test('adjacent duplicates merge into the older snapshot, chains included, or are kept on request',()=>{
    const fill=()=>{const b=createSnapshotBuffer(options(8));for(const id of 'abcde')b.append({id,w:1});return b}
    const b=fill()
    // b, c and d all become a: the chain collapses onto serial 1.
    expect(b.revise(v=>'bcd'.includes(v.id)?{id:'a',w:1}:v)).toEqual({changed:3,merged:3,evicted:0})
    expect(b.toArray().map(v=>v.id)).toEqual(['a','e'])
    expect([b.serialAt(0),b.serialAt(1)]).toEqual([1,5])
    expect(b.indexOf(3)).toBe(-1)
    // After a merge, the next unrevised snapshot meets an older unrevised one.
    const g=createSnapshotBuffer(options(8))
    for(const id of 'abac')g.append({id,w:1})
    expect(g.revise(v=>v.id==='b'?{id:'a',w:1}:v)).toEqual({changed:1,merged:2,evicted:0})
    expect(g.toArray().map(v=>v.id)).toEqual(['a','c'])
    expect([g.serialAt(0),g.serialAt(1)]).toEqual([1,4])
    // An unrevised neighbour that now equals a revised one is the newer, so it goes.
    const c=fill()
    expect(c.revise(v=>v.id==='c'?{id:'d',w:1}:v)).toEqual({changed:1,merged:1,evicted:0})
    expect(c.toArray().map(v=>v.id)).toEqual(['a','b','d','e'])
    expect(c.indexOf(3)).toBe(2)
    expect(c.indexOf(4)).toBe(-1)
    const k=fill()
    expect(k.revise(v=>v.id==='b'?{id:'a',w:1}:v,{duplicates:'keep'})!.merged).toBe(0)
    expect(k.toArray().map(v=>v.id)).toEqual(['a','a','c','d','e'])
    // Appends compare with the revised latest.
    const l=fill()
    l.revise(v=>v.id==='e'?{id:'x',w:1}:v)
    expect(l.append({id:'x',w:1})).toBe(false)
    expect(l.append({id:'e',w:1})).toBe(true)
  })

  test('heavier revisions evict the oldest or are rejected whole',()=>{
    const fill=()=>{const b=createSnapshotBuffer(options(6,10));for(const id of 'abcde')b.append({id,w:2});return b}
    const b=fill(),before=state(b)
    expect(b.revise(v=>v.id>='d'?{...v,w:4}:v,{overflow:'reject'})).toBeUndefined()
    expect(state(b)).toEqual(before)
    expect(b.revise(v=>v.id>='d'?{...v,w:4}:v)).toEqual({changed:2,merged:0,evicted:2})
    expect(b.toArray().map(v=>v.id)).toEqual(['c','d','e'])
    expect(b.weight).toBe(10)
    expect(b.serialAt(0)).toBe(3)
    const inf=createSnapshotBuffer<number>({limit:4,weight:v=>v})
    for(const n of [1,2,3])inf.append(n)
    expect(inf.revise(n=>n===3?Number.MAX_VALUE:n===2?Number.MAX_VALUE/2*1.5:n)!.evicted).toBe(2)
    expect(inf.toArray()).toEqual([Number.MAX_VALUE])
    expect(inf.weight).toBe(Number.MAX_VALUE)
  })

  test('works across the physical wrap and keeps rewinding and appending intact',()=>{
    const b=createSnapshotBuffer(options(4,100))
    for(const id of 'abcdefg')b.append({id,w:1}) // ring wrapped: d e f g
    b.revise(v=>v.id==='e'||v.id==='g'?{...v,w:5}:v,{after:4})
    expect(b.toArray()).toEqual([{id:'d',w:1},{id:'e',w:5},{id:'f',w:1},{id:'g',w:5}])
    expect(b.weight).toBe(12)
    const generation=b.generation
    b.truncate(2)
    expect(b.generation).toBe(generation+1)
    expect(b.weight).toBe(6)
    b.append({id:'h',w:1});b.append({id:'i',w:1});b.append({id:'j',w:1})
    expect(b.toArray().map(v=>v.id)).toEqual(['e','h','i','j'])
    expect([0,1,2,3].map(i=>b.serialAt(i))).toEqual([5,8,9,10])
    expect(b.indexOf(9)).toBe(2)
  })

  test('marks: serials never repeat, truncate and clear open a new generation',()=>{
    const b=createSnapshotBuffer<number>({limit:2})
    expect(b.mark()).toEqual({serial:0,generation:0})
    b.append(1);b.append(2);b.append(3)
    expect(b.mark()).toEqual({serial:3,generation:0})
    expect(b.append(3)).toBe(false)
    expect(b.mark().serial).toBe(3)
    b.truncate(b.size) // a rewind to the latest snapshot removes nothing and still branches
    expect(b.mark()).toEqual({serial:3,generation:1})
    b.clear();b.append(1)
    expect(b.mark()).toEqual({serial:4,generation:2})
    expect(b.serialAt(0)).toBe(4)
    expect(b.serialAt(1)).toBeUndefined()
  })
})
