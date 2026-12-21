import {expect,test} from 'bun:test'
import {mulberry32} from '../../src/core/random'
import {
  createSphPairSearch3,sphDensity3,sphDivergence3,sphGradient3,sphInterpolate3,sphKernel3,sphLaplacian3,sphPairs3,sphPairsPacked3,sphSlope3,sphSmooth3
} from '../../src/physics/impact/sph3'

type V3 = [number,number,number]

function cloud(n:number,span:number,seed:number) {
  const r = mulberry32(seed)
  return Array.from({length:n},() => [r()*span,r()*span*.7,r()*span*1.3] as V3)
}

function brute(positions:readonly V3[],h:number) {
  const out:[number,number][] = []
  for (let i = 0;i<positions.length;i++) for (let j = i+1;j<positions.length;j++) {
    const dx = positions[i]![0]-positions[j]![0],dy = positions[i]![1]-positions[j]![1],dz = positions[i]![2]-positions[j]![2]
    if (dx*dx+dy*dy+dz*dz<(2*h)*(2*h)) out.push([i,j])
  }
  return out
}

/** The pre-optimisation semantics, one pair at a time through the public kernel functions. */
function reference(positions:readonly V3[],mass:number,h:number,pairs:readonly [number,number][]) {
  const n = positions.length,rho = new Array<number>(n).fill(mass*sphKernel3(0,h))
  for (const [i,j] of pairs) {
    const p = positions[i]!,q = positions[j]!,r = Math.hypot(p[0]-q[0],p[1]-q[1],p[2]-q[2])
    if (!(r>0)) continue
    const dx = p[0]-q[0],dy = p[1]-q[1],dz = p[2]-q[2],rr = Math.sqrt(dx*dx+dy*dy+dz*dz),w = sphKernel3(rr,h)
    rho[i]! += mass*w; rho[j]! += mass*w
  }
  const lap = new Array<number>(n).fill(0),val = positions.map(p => p[0]*p[0]+p[1])
  for (const [i,j] of pairs) {
    const p = positions[i]!,q = positions[j]!,dx = p[0]-q[0],dy = p[1]-q[1],dz = p[2]-q[2],r = Math.sqrt(dx*dx+dy*dy+dz*dz)
    if (!(r>0)) continue
    const s = sphSlope3(r,h)
    if (s===0) continue
    const d = 2*(val[i]!-val[j]!)*s/r
    lap[i]! += mass/rho[j]!*d; lap[j]! -= mass/rho[i]!*d
  }
  return {rho,lap,val}
}

for (const [name,n,span,h] of [['dense',700,10,1],['sparse hash fallback',200,1e7,1],['clumped',500,3,1]] as const) {
  test(`pairs match brute force, order and packed form agree (${name})`, () => {
    const pos = cloud(n,span,7+n)
    if (name==='clumped') pos.push(...pos.slice(0,40).map(p => [...p] as V3),[1e9,1e9,1e9],[NaN,0,0])
    const expected = brute(pos.filter(p => Number.isFinite(p[0]) && Math.abs(p[0])<1e8),h)
    const got = sphPairs3(pos,h)
    if (name!=='clumped') expect(got).toEqual(brute(pos,h))
    else expect(got.length).toBeGreaterThan(expected.length-1)
    const packed = sphPairsPacked3(pos,h)
    expect(packed.length).toBe(got.length*2)
    for (let k = 0;k<got.length;k++) { expect(packed[2*k]).toBe(got[k]![0]); expect(packed[2*k+1]).toBe(got[k]![1]) }
    for (let k = 1;k<got.length;k++) expect(got[k]![0]*1e6+got[k]![1]).toBeGreaterThan(got[k-1]![0]*1e6+got[k-1]![1])
  })
}

test('density and Laplacian are bit-identical to the one-pair-at-a-time reference, with tuple and packed pairs', () => {
  const pos = cloud(600,9,99),h = 1.1,mass = 3,pairs = brute(pos,h),ref = reference(pos,mass,h,pairs)
  const rho = sphDensity3(pos,mass,h)
  expect(rho).toEqual(ref.rho)
  expect(sphDensity3(pos,mass,h,pairs)).toEqual(ref.rho)
  expect(sphDensity3(pos,mass,h,sphPairsPacked3(pos,h))).toEqual(ref.rho)
  expect(sphLaplacian3(pos,mass,ref.rho,ref.val,h,pairs)).toEqual(ref.lap)
  expect(sphLaplacian3(pos,mass,ref.rho,ref.val,h,sphPairsPacked3(pos,h))).toEqual(ref.lap)
})

test('interpolation equals the direct sum over the 2h ball for dense and sparse layouts, and misses give the fallback', () => {
  for (const span of [8,1e7]) {
    const pos = cloud(300,span,3),h = 1.2,m = 2,rho = pos.map(() => 5),val = pos.map(p => p[0]-p[2])
    const pts:V3[] = [...pos.slice(0,50),[-1e3,0,0],[span/2,span/3,span/5],[NaN,0,0] as V3]
    const out = sphInterpolate3(pos,m,rho,val,h,pts,{fallback:-7})
    pts.forEach((p,t) => {
      let sum = 0,wt = 0
      for (let j = 0;j<pos.length;j++) {
        const q = pos[j]!,w = sphKernel3(Math.sqrt((p[0]-q[0])**2+(p[1]-q[1])**2+(p[2]-q[2])**2),h)
        if (w<=0) continue
        sum += m/rho[j]!*w*val[j]!; wt += m/rho[j]!*w
      }
      if (wt>0) expect(Math.abs(out[t]!-sum/wt)).toBeLessThan(1e-9*(1+Math.abs(sum/wt)))
      else expect(out[t]).toBe(-7)
    })
  }
})

test('invalid h, empty input and stale or invalid caller pairs are tolerated', () => {
  const pos = cloud(50,3,5)
  for (const h of [0,-1,NaN,Infinity]) { expect(sphPairs3(pos,h)).toEqual([]); expect(sphPairsPacked3(pos,h).length).toBe(0) }
  expect(sphPairs3([],1)).toEqual([])
  const rho = sphDensity3(pos,1,1,[[0,0],[-1,2],[1,999],[1.5,2],[0,1]])
  expect(rho.length).toBe(50)
  expect(sphGradient3(pos,1,rho,rho,1,new Int32Array([0,1,3,3,9,100,2,4])).length).toBe(50)
  expect(sphDivergence3(pos,1,rho,pos,1).length).toBe(50)
  expect(sphSmooth3(pos,1,rho,rho,1).every(Number.isFinite)).toBe(true)
})

test('reused searches match strict support, sorted insertions and removals, and observe caller edits', () => {
  const query = createSphPairSearch3(1)
  const pos:V3[] = [[0,0,0],[1.99,0,0],[-2.01,0,0],[0,2,0],[0,0,0],[NaN,0,0]]
  const check = () => expect(query(pos)).toEqual(sphPairsPacked3(pos,1))
  const first = query(pos)
  first.fill(-1)
  check()
  pos[1]![0] = 2.01
  pos[2]![0] = -1.99
  pos[3]![1] = 1.99
  check()
  pos[1]![0] = 2
  pos[2]![0] = -2
  pos[3]![1] = 2
  check()
  pos[5]![0] = 1
  check()
  pos.reverse()
  check()
  pos.push([1e9,1e9,1e9],[1e9+1,1e9,1e9])
  check()
  pos[0]![0] = 2**42
  check()
  pos[0]![0] = NaN
  check()
  expect(query([])).toEqual(new Int32Array(0))
})

test('reused searches preserve density and the conservative volume-weighted Laplacian over moving snapshots', () => {
  const pos = cloud(380,7,18),h = 1.15, query = createSphPairSearch3(h)
  const mass = pos.map((_,i) => 1+(i%4)/5),scalar = pos.map(([x,y,z]) => Math.sin(x+y-z))
  for (let t = 0;t<19;t++) {
    const moving = pos.map(([x,y,z],i):V3 => [x+.004*t*(i%2 ? 1 : -1),y-.003*t*(i%3),z])
    const pairs = query(moving),expected = sphPairsPacked3(moving,h)
    expect(pairs).toEqual(expected)
    const rho = sphDensity3(moving,mass,h,pairs)
    expect(rho).toEqual(sphDensity3(moving,mass,h,expected))
    const lap = sphLaplacian3(moving,mass,rho,scalar,h,pairs)
    let net = 0, total = 0
    for (let i = 0;i<lap.length;i++) {
      const term = mass[i]!/rho[i]!*lap[i]!
      net += term; total += Math.abs(term)
    }
    expect(total).toBeGreaterThan(0)
    expect(Math.abs(net)/total).toBeLessThan(1e-14)
  }
})

test('the candidate shell covers opposite diagonal displacements at the reuse limit', () => {
  const h = 1,move = 1/32,axis = 1/Math.sqrt(3)
  for (const radius of [1.89,1.9,2,2.1,2.11]) for (const direction of [-1,1]) {
    const query = createSphPairSearch3(h)
    const initial:V3[] = [[0,0,0],[axis*radius,axis*radius,axis*radius]]
    const d = direction*move
    const moved:V3[] = [[d,d,d],initial[1]!.map(x => x-d) as V3]
    expect(query(initial)).toEqual(sphPairsPacked3(initial,h))
    expect(query(moved)).toEqual(sphPairsPacked3(moved,h))
  }
})

test('extreme smoothing lengths retain the stateless binary64 behaviour', () => {
  for (const h of [0,NaN,Infinity,Number.MIN_VALUE,1e-156,1e155,Number.MAX_VALUE]) {
    const pos:V3[] = [[0,0,0],[h,0,0],[h*2,0,0],[0,0,0]]
    expect(createSphPairSearch3(h)(pos)).toEqual(sphPairsPacked3(pos,h))
  }
})
