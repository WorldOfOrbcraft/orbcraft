import {strict as assert} from 'node:assert'
import {execFileSync} from 'node:child_process'
import {cpus} from 'node:os'
import {lcg} from '../src/core/random'
import {createSphPairSearch3, sphDensity3, sphPairsPacked3} from '../src/physics/impact/sph3'

// The checked-in baseline source is self-contained, so no generated file or checkout is needed.
const baselineRef = process.argv[2] ?? '04404e0a'
const source = execFileSync('rtk',['proxy','git','show',`${baselineRef}:src/physics/impact/sph3.ts`],{encoding:'utf8'})
const code = new Bun.Transpiler({loader:'ts'}).transformSync(source)
const baseline:Pick<typeof import('../src/physics/impact/sph3'),'sphPairsPacked3'|'sphDensity3'> =
  await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)

type Point = [number,number,number]
const h = 1.3

function cloud(side:number, spheres:boolean) {
  const points:Point[] = [],random = lcg(12345),radius = (side-1)/2
  for (let i = 0;i<side;i++) for (let j = 0;j<side;j++) for (let k = 0;k<side;k++) {
    const x = i-radius,y = j-radius,z = k-radius
    if (spheres && x*x+y*y+z*z>radius*radius) continue
    const p:Point = [x+.2*(random()-.5),y+.2*(random()-.5),z+.2*(random()-.5)]
    if (spheres) points.push([p[0]-radius-1,p[1],p[2]])
    points.push(spheres ? [p[0]+radius+1,p[1],p[2]] : p)
  }
  return points
}

type Query = (positions:readonly Point[])=>Int32Array
const bytes = (pairs:Int32Array) => Buffer.from(pairs.buffer,pairs.byteOffset,pairs.byteLength)
const median = (values:number[]) => values.sort((a,b) => a-b)[Math.floor(values.length/2)]!
const elapsed = (fn:()=>void) => { const start = performance.now(); fn(); return performance.now()-start }

console.log(`${process.platform} ${process.arch}, Bun ${Bun.version}, ${cpus()[0]?.model}, baseline ${baselineRef}`)
for (const [side,spheres] of [[16,false],[32,true]] as const) {
  const points = cloud(side,spheres), mass = points.map((_,i) => 1+(i%5)/8)
  const count = 16
  const frames = Array.from({length:count},(_,t) => points.map(([x,y,z],i):Point => [
    x+(spheres && x>0 ? -1 : 1)*t*.004, y+t*.001*((i%3)-1), z
  ]))
  const expected = frames.map(p => baseline.sphPairsPacked3(p,h))
  const search = createSphPairSearch3(h)
  for (let i = 0;i<count;i++) {
    const p = frames[i]!,pairs = search(p)
    assert(bytes(pairs).equals(bytes(expected[i]!)))
    assert(bytes(sphPairsPacked3(p,h)).equals(bytes(pairs)))
    assert.deepEqual(sphDensity3(p,mass,h,pairs),baseline.sphDensity3(p,mass,h,expected[i]))
  }
  const run = (query:Query,start:number,end:number,density?:typeof sphDensity3) => elapsed(() => {
    for (let i=start;i<end;i++) {
      const p = frames[i]!,pairs = query(p)
      if (density) density(p,mass,h,pairs)
    }
  })
  const original:Query = p => baseline.sphPairsPacked3(p,h)
  const rows = [
    {name:'fresh first query',start:0,end:1},
    {name:'reuse within drift (10 frames)',start:1,end:11},
    {name:'sequence incl. setup and rebuild',start:0,end:count},
    {name:'sequence incl. packed density',start:0,end:count,withDensity:true},
  ]
  console.log(`${spheres ? 'approaching spheres' : 'moving lattice'}, N=${points.length}, first pairs=${expected[0]!.length/2}`)
  for (const {name,start,end,withDensity} of rows) {
    const oldDensity = withDensity ? baseline.sphDensity3 : undefined
    const newDensity = withDensity ? sphDensity3 : undefined
    const base = () => run(original,start,end,oldDensity)
    const next = () => {
      let query:Query|undefined
      if (start) {
        query = createSphPairSearch3(h)
        query(frames[0]!)
      }
      return run(p => (query ??= createSphPairSearch3(h))(p),start,end,newDensity)
    }
    base(); next()
    const before:number[] = [],after:number[] = []
    for (let r = 0;r<5;r++) {
      if (r%2) { after.push(next()); before.push(base()) }
      else { before.push(base()); after.push(next()) }
    }
    const a = median(before),b = median(after)
    console.log(`  ${name}: ${a.toFixed(2)} → ${b.toFixed(2)} ms (${(a/b).toFixed(2)}×)`)
  }
}
