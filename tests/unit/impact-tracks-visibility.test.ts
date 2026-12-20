import {test,expect} from 'bun:test'
import {createFragmentOcclusion,emberRect,footprintStretch,layerWorthPainting,MIN_LAYER_AREA,outsideCanvas,polygonsArea} from '../../src/simulation/fragmentVisibility'
import {impactCamera} from '../../src/simulation/impactCamera'
import {orbitalFrame} from '../../src/simulation/orbitalFrame'
import {createOcclusionScene} from '../../src/simulation/impactRock'

// A recording stand-in for the effects canvas: clip calls and alpha at paint time.
function fakeCtx(){
  const log:string[]=[]
  let alpha=1
  const stack:number[]=[]
  const ctx={
    get globalAlpha(){return alpha},set globalAlpha(a:number){alpha=a},
    save(){stack.push(alpha)},restore(){alpha=stack.pop()!},
    beginPath(){log.push('begin')},moveTo(){},lineTo(){},closePath(){log.push('sub')},clip(){log.push('clip')},
  }
  return {ctx:ctx as unknown as CanvasRenderingContext2D,log,alpha:()=>alpha}
}
const frame=orbitalFrame(25,-30)
const view={frame,k:2,x:480,y:270}
const screen=(q:{x:number,y:number,z?:number})=>{const p=frame.project(q);return {x:p.x*view.k+view.x,y:p.y*view.k+view.y}}
// Viewer-facing direction of this frame: larger projected z is nearer.
const toward=frame.unproject({x:0,y:0,z:1})
const along=(d:number)=>({x:toward.x*d,y:toward.y*d,z:toward.z*d})
const planet={x:0,y:0,z:0,radius:40}

function paintAt(o:ReturnType<typeof createFragmentOcclusion>,q:{x:number,y:number,z:number},radius:number,from?:{x:number,y:number}){
  const f=fakeCtx(),p=screen(q),r=radius*view.k
  let painted=0,alpha=0
  const drawn=o.draw(f.ctx,{...q,radius},p,r,from,()=>{painted++;alpha=f.alpha()})
  expect(f.alpha()).toBe(1)
  return {drawn,painted,alpha,clipped:f.log.includes('clip')}
}

test('space view: rock behind a planet is hidden, in front is drawn unclipped, at the limb is clipped',()=>{
  const o=createFragmentOcclusion(view,true)
  o.add(planet)
  expect(paintAt(o,along(-80),3)).toEqual({drawn:false,painted:0,alpha:0,clipped:false})
  expect(paintAt(o,along(80),3)).toMatchObject({drawn:true,painted:1,clipped:false})
  const side=frame.unproject({x:40,y:0,z:-30})
  expect(paintAt(o,{x:side.x,y:side.y,z:side.z??0},5)).toMatchObject({drawn:true,painted:1,clipped:true})
})

test('flat sandboxes keep the previous order and draw every fragment',()=>{
  const o=createFragmentOcclusion(view,false)
  o.add(planet)
  expect(o.spheres).toBe(0)
  expect(paintAt(o,along(-80),3)).toMatchObject({drawn:true,painted:1,clipped:false})
})

test('a breaking shell shows rock behind its opened face and fades it through the veil',()=>{
  // Contact on the viewer-facing pole, as the fracture shader receives it (x right, y up, z toward the viewer).
  const shell=(progress:number)=>{const o=createFragmentOcclusion(view,true);o.add(planet,{direction:[0,0,1],progress});return o}
  expect(paintAt(shell(.05),along(-60),3).drawn).toBe(false)
  const opening=paintAt(shell(.24),along(-60),3)
  expect(opening.drawn).toBe(true)
  expect(opening.alpha).toBeGreaterThan(0)
  expect(opening.alpha).toBeLessThan(1)
  expect(paintAt(shell(.5),along(-60),3)).toMatchObject({drawn:true,alpha:1,clipped:false})
  // Contact on the far side: the near face is still intact, the hole cannot be seen through.
  const far=createFragmentOcclusion(view,true);far.add(planet,{direction:[0,0,-1],progress:.24})
  expect(paintAt(far,along(-60),3).drawn).toBe(false)
})

test('the close lens uses the same perspective rays, with recoil zoom and shake',()=>{
  const a={x:0,y:0,z:0,radius:30},b={x:80,y:0,z:0,radius:12}
  const camera=impactCamera({a,b,angle:'close',width:960,height:540})
  const factor=1.15,dx=6,dy=-3
  const o=createFragmentOcclusion({camera,factor,dx,dy,frame,k:1,x:0,y:0},true)
  o.add(a)
  const eye=camera.eye,dir={x:a.x-eye.x,y:a.y-eye.y,z:(a.z??0)-(eye.z??0)}
  const behind={x:eye.x+dir.x*2,y:eye.y+dir.y*2,z:(eye.z??0)+dir.z*2}
  const shown=(q:{x:number,y:number,z:number},radius:number)=>{
    const f=fakeCtx(),c=camera.project(q)!,p={x:c.x*factor+dx,y:c.y*factor+dy}
    return o.draw(f.ctx,{...q,radius},p,camera.focal*factor*radius/c.depth,undefined,()=>{})
  }
  expect(shown(behind,2)).toBe(false)
  const front={x:eye.x+dir.x*.5,y:eye.y+dir.y*.5,z:(eye.z??0)+dir.z*.5}
  expect(shown(front,2)).toBe(true)
})

test('ember bounds follow the trail toward the contact and stay finite',()=>{
  expect(emberRect({x:0,y:0},10,undefined)).toBeUndefined()
  expect(emberRect({x:0,y:0},10,{x:0,y:0})).toBeUndefined()
  const r=emberRect({x:100,y:100},10,{x:0,y:100})!
  expect(r.left).toBeLessThan(100-10)
  expect(r.right).toBeGreaterThan(100)
  expect(r.left).toBeGreaterThanOrEqual(0-13)
})

type Op=[string,...unknown[]]
function recorder(canvas?:{width:number,height:number},transform?:{a:number,b:number,c:number,d:number,e:number,f:number}){
  const log:Op[]=[]
  let alpha=1
  const stack:number[]=[]
  const ctx:Record<string,unknown>={
    get globalAlpha(){return alpha},set globalAlpha(a:number){alpha=a},
    save(){stack.push(alpha);log.push(['save'])},restore(){alpha=stack.pop()!;log.push(['restore'])},
    beginPath(){log.push(['begin'])},moveTo(x:number,y:number){log.push(['moveTo',x,y])},lineTo(x:number,y:number){log.push(['lineTo',x,y])},
    closePath(){log.push(['close'])},clip(rule?:string){log.push(['clip',rule])},
  }
  if(canvas)ctx.canvas=canvas
  if(transform)ctx.getTransform=()=>transform
  return {ctx:ctx as unknown as CanvasRenderingContext2D,log}
}
/** Closed paths of a log, each as its points, with the rule of the clip that used it. */
function clips(log:Op[]){
  const out:{rule?:string,paths:number[][][]}[]=[]
  let paths:number[][][]=[]
  for(const [op,...a] of log){
    if(op==='begin')paths=[]
    else if(op==='moveTo')paths.push([[a[0] as number,a[1] as number]])
    else if(op==='lineTo'){if(!paths.length)paths.push([]);paths[paths.length-1].push([a[0] as number,a[1] as number])}
    else if(op==='clip')out.push({rule:a[0] as string|undefined,paths})
  }
  return out
}
const side=(()=>{const q=frame.unproject({x:40,y:0,z:-30});return {x:q.x,y:q.y,z:q.z??0}})()

test('3. an elongated fragment at a limb keeps its tips: the footprint follows aspect^(2/3), not the sphere',()=>{
  expect(footprintStretch(undefined)).toBe(1);expect(footprintStretch(1)).toBe(1);expect(footprintStretch(Number.NaN)).toBe(1)
  expect(footprintStretch(2)).toBeCloseTo(2**(2/3),12);expect(footprintStretch(9)).toBeCloseTo(2**(2/3),12)
  const extent=(aspect?:number)=>{
    const o=createFragmentOcclusion(view,true);o.add(planet)
    const f=recorder(),p=screen(side)
    o.draw(f.ctx,{...side,radius:5,aspect},p,10,undefined,()=>{})
    const xs=clips(f.log).flatMap(c=>c.paths.flat()).map(([x])=>x),ys=clips(f.log).flatMap(c=>c.paths.flat()).map(([,y])=>y)
    expect(xs.length).toBeGreaterThan(0)
    return Math.max(Math.max(...xs)-Math.min(...xs),Math.max(...ys)-Math.min(...ys))
  }
  // 1.3·r+1 = 14 each side for the sphere, 1.3·r·1.587+1 = 21.6 for the long axis of aspect 2.
  expect(extent(2)).toBeGreaterThan(extent(undefined)+6)
})

test('4. a fragment wholly off its canvas is not tested or painted, through the canvas transform and its ember trail',()=>{
  const canvas={width:960,height:540},transform={a:2,b:0,c:0,d:2,e:0,f:0}
  const o=createFragmentOcclusion(view,true);o.add(planet)
  const paint=(ctx:CanvasRenderingContext2D,p:{x:number,y:number},r:number,from?:{x:number,y:number})=>{
    let n=0
    const drawn=o.draw(ctx,{x:0,y:0,z:0,radius:3},p,r,from,()=>{n++})
    return {drawn,n}
  }
  // The context is scaled 2×: user x 200 is device x 400, on the canvas; user x −300 is far off.
  const on=recorder(canvas,transform),off=recorder(canvas,transform)
  expect(paint(on.ctx,{x:200,y:100},8)).toEqual({drawn:true,n:1})
  expect(o.stats()).toBeDefined()
  const fresh=createFragmentOcclusion(view,true);fresh.add(planet)
  let n=0
  expect(fresh.draw(off.ctx,{x:0,y:0,z:0,radius:3},{x:-300,y:100},8,undefined,()=>{n++})).toBe(false)
  expect(n).toBe(0);expect(fresh.stats()).toBeUndefined()
  // Its ember trail reaches the canvas: still painted.
  expect(fresh.draw(off.ctx,{x:0,y:0,z:0,radius:3},{x:-20,y:100},8,{x:120,y:100},()=>{n++})).toBe(true)
  // Edge cases of the test itself: a transform with a shift, and a context that does not say.
  expect(outsideCanvas(recorder(canvas,{a:1,b:0,c:0,d:1,e:-2000,f:0}).ctx,{left:0,top:0,right:10,bottom:10})).toBe(true)
  expect(outsideCanvas(recorder().ctx,{left:-9e9,top:0,right:-8e9,bottom:10})).toBe(false)
  expect(outsideCanvas(recorder({width:0,height:0}).ctx,{left:-9e9,top:0,right:-8e9,bottom:10})).toBe(false)
})

test('5. a layer too faint or a clipped sliver under a quarter pixel is not painted',()=>{
  expect(layerWorthPainting({alpha:1,polygons:null})).toBe(true)
  expect(layerWorthPainting({alpha:1/255,polygons:null})).toBe(true)
  expect(layerWorthPainting({alpha:1/256,polygons:null})).toBe(false)
  expect(layerWorthPainting({alpha:0,polygons:null})).toBe(false)
  expect(layerWorthPainting({alpha:Number.NaN,polygons:null})).toBe(false)
  const square=(s:number)=>[0,0,s,0,s,s,0,s]
  expect(polygonsArea([square(2)])).toBe(4)
  expect(polygonsArea([square(2),[10,10,12,10,12,12,10,12].reverse()])).toBe(8)
  expect(layerWorthPainting({alpha:1,polygons:[square(.4)]})).toBe(false)
  expect(layerWorthPainting({alpha:.5,polygons:[square(.6)]})).toBe(true)
  // Two slivers that together reach the limit are one region.
  expect(layerWorthPainting({alpha:1,polygons:[square(.4),square(.4),square(.4)]})).toBe(true)
  // Sliding a fragment sideways over the limb: the scene does return slivers (19 of 2919 partial layers at a 0.005 step in a scratch run),
  // and none of them is painted.
  let painted=0,slivers=0
  for(let x=30;x<=60;x+=.02){
    const unit=frame.unproject({x,y:0,z:-30}),q={x:unit.x,y:unit.y,z:unit.z??0}
    const v=frame.project(q),p=screen(q),e=1.3*10+1
    const raw=createOcclusionScene({kind:'orthographic',x:view.x,y:view.y,scale:view.k},[{x:0,y:0,depth:0,radius:40}])
      .visibility({x:v.x,y:v.y,depth:-v.z,radius:5},{left:p.x-e,top:p.y-e,right:p.x+e,bottom:p.y+e})
    if(raw.layers.some(l=>l.polygons&&polygonsArea(l.polygons)<MIN_LAYER_AREA))slivers++
    const o=createFragmentOcclusion(view,true);o.add(planet)
    const f=recorder()
    if(o.draw(f.ctx,{...q,radius:5},p,10,undefined,()=>{painted++}))
      for(const c of clips(f.log))expect(polygonsArea(c.paths.map(path=>path.flat()))).toBeGreaterThanOrEqual(MIN_LAYER_AREA)
  }
  expect(slivers).toBeGreaterThan(0)
  expect(painted).toBeGreaterThan(50)
})

test('6. a nearer fragment painted first hides the farther one painted after it, only over its certain core',()=>{
  const at={x:300,y:200},r=6
  const q=(d:number)=>along(d)
  const draw=(o:ReturnType<typeof createFragmentOcclusion>,d:number,aspect?:number,alpha=1,r2=r)=>{
    const f=recorder();f.ctx.globalAlpha=alpha
    let n=0
    const drawn=o.draw(f.ctx,{...q(d),radius:3,aspect},at,r2,undefined,()=>{n++})
    return {drawn,n,f,cuts:clips(f.log).filter(c=>c.rule==='evenodd')}
  }
  // Both are space fragments with no sphere: enabled, empty scene.
  const near=createFragmentOcclusion(view,true)
  expect(draw(near,60).cuts).toHaveLength(0)
  const far=draw(near,-60)
  expect(far.n).toBe(1)
  expect(far.cuts).toHaveLength(1)
  // The cut is the rectangle and a polygon inside half the radius of the nearer rock.
  const [rectangle,core]=far.cuts[0].paths
  expect(rectangle).toHaveLength(4)
  const distances=core.map(([x,y])=>Math.hypot(x-at.x,y-at.y))
  expect(Math.max(...distances)).toBeLessThanOrEqual(.5*r+1e-9);expect(Math.min(...distances)).toBeGreaterThan(.5*r*Math.cos(Math.PI/16)-1e-9)
  // The other order: the nearer rock is painted over the farther one, nothing to cut.
  const reversed=createFragmentOcclusion(view,true)
  expect(draw(reversed,-60).cuts).toHaveLength(0)
  expect(draw(reversed,60).cuts).toHaveLength(0)
  // Flat sandboxes keep their order; a translucent or too small rock is not an occluder; an elongated one is smaller.
  const flat=createFragmentOcclusion(view,false)
  draw(flat,60);expect(draw(flat,-60).cuts).toHaveLength(0)
  const faint=createFragmentOcclusion(view,true)
  draw(faint,60,undefined,.5);expect(draw(faint,-60).cuts).toHaveLength(0)
  const tiny=createFragmentOcclusion(view,true)
  draw(tiny,60,undefined,1,2);expect(draw(tiny,-60,undefined,1,2).cuts).toHaveLength(0)
  const long=createFragmentOcclusion(view,true)
  draw(long,60,2)
  const cut=draw(long,-60).cuts[0].paths[1].map(([x,y])=>Math.hypot(x-at.x,y-at.y))
  expect(Math.max(...cut)).toBeCloseTo(.5*r/Math.sqrt(2**(2/3)),9)
  // A fragment that does not overlap the core is not cut, and one cut by many cores is cut by the nearest few.
  const apart=createFragmentOcclusion(view,true)
  draw(apart,60)
  const f=recorder()
  apart.draw(f.ctx,{...q(-60),radius:3},{x:380,y:200},r,undefined,()=>{})
  expect(clips(f.log).filter(c=>c.rule==='evenodd')).toHaveLength(0)
  const crowd=createFragmentOcclusion(view,true)
  for(let i=1;i<=9;i++)draw(crowd,10*i)
  expect(draw(crowd,-60).cuts).toHaveLength(6)
})
