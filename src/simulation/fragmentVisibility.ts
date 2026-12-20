// Fragments are painted on the 2D effects canvas above the GPU sphere layer, which has no shared depth buffer. Each
// frame collects the drawn spheres (whole bodies and breaking shells) in the same camera space the sphere layer uses,
// then clips every fragment to the part of its footprint in front of them (impactVisibility). Rendering only:
// nothing here touches the simulation, the saved scene or a replay.
import {createOcclusionScene,traceVisibility,type OccludingSphere,type OcclusionProjection,type OcclusionScene,type ScreenRect} from './impactRock'
import type {OrbitalCamera} from './impactCamera'
import type {ImpactDepth} from './impactOverlay'

type Point={x:number,y:number,z?:number}
type Fracture={direction:readonly [number,number,number],progress:number}
export interface OcclusionView {
  /** Perspective lens, with the transient recoil zoom `factor` and shake offset applied to its screen output. */
  camera?:OrbitalCamera
  factor?:number
  dx?:number
  dy?:number
  /** Orthographic orbital frame: screen = project(q)·k + (x, y). Larger projected z is nearer the viewer. */
  frame:{project(q:Point):{x:number,y:number,z:number}}
  k:number
  x:number
  y:number
}

/** Ember trail bounds as drawn by drawImpactEmbers: from the fragment toward the contact, with its soft spots. */
export function emberRect(p:Point,r:number,from:Point|undefined):ScreenRect|undefined{
  if(!from)return
  const length=Math.hypot(from.x-p.x,from.y-p.y)
  if(!(length>0)||!Number.isFinite(length))return
  const size=Math.min(90,r),reach=Math.min(.69*r,.42*length)+Math.min(2.9*size,122,length),spread=1.2*size+1
  const ex=p.x+(from.x-p.x)/length*reach,ey=p.y+(from.y-p.y)/length*reach
  return {left:Math.min(p.x,ex)-spread,top:Math.min(p.y,ey)-spread,right:Math.max(p.x,ex)+spread,bottom:Math.max(p.y,ey)+spread}
}
function union(a:ScreenRect,b?:ScreenRect):ScreenRect{
  return b?{left:Math.min(a.left,b.left),top:Math.min(a.top,b.top),right:Math.max(a.right,b.right),bottom:Math.max(a.bottom,b.bottom)}:a
}

/** Reach of a fragment's drawn rock beyond its collision radius, along its long axis. A piece with `aspect` is a prolate
 * spheroid of its radius sphere's volume (engine/debrisContacts), drawn by material.ts with a long semi-axis of
 * radius·aspect^(2/3); the footprint tested for occlusion has to cover the tips or a clip cuts them off. */
export function footprintStretch(aspect?:number){
  return aspect!==undefined&&aspect>1&&Number.isFinite(aspect)?Math.min(aspect,2)**(2/3):1
}
/** Is the whole `rect` (context units) off the context's own canvas, including its transform (DPR, camera shake)?
 * False whenever the context cannot say, so a recording stand-in or an unknown surface paints as before. */
export function outsideCanvas(ctx:CanvasRenderingContext2D,rect:ScreenRect,margin=2){
  const canvas=ctx.canvas as {width?:number,height?:number}|undefined
  if(!canvas||!(canvas.width!>0)||!(canvas.height!>0))return false
  const m=typeof ctx.getTransform==='function'?ctx.getTransform():undefined
  const a=m?.a??1,b=m?.b??0,c=m?.c??0,d=m?.d??1,e=m?.e??0,f=m?.f??0
  let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity
  for(const [x,y] of [[rect.left,rect.top],[rect.right,rect.top],[rect.left,rect.bottom],[rect.right,rect.bottom]]){
    const X=a*x+c*y+e,Y=b*x+d*y+f
    if(!Number.isFinite(X)||!Number.isFinite(Y))return false
    minX=Math.min(minX,X);maxX=Math.max(maxX,X);minY=Math.min(minY,Y);maxY=Math.max(maxY,Y)
  }
  return maxX<-margin||minX>canvas.width!+margin||maxY<-margin||minY>canvas.height!+margin
}
/** Unsigned area of a visible region's polygons ([x0, y0, x1, y1, ...] each), in square pixels. */
export function polygonsArea(polygons:readonly (readonly number[])[]){
  let total=0
  for(const poly of polygons){
    let twice=0
    for(let i=0,n=poly.length;i+1<n;i+=2){
      const j=(i+2)%n
      twice+=poly[i]*poly[j+1]-poly[j]*poly[i+1]
    }
    total+=Math.abs(twice)/2
  }
  return total
}
/** A layer that would change fewer than 1/255 of the colour, or a clipped sliver under a quarter pixel, is not painted:
 * it costs the rock painter and the embers a full draw for nothing the eye can see, and flickers at a grazing limb. */
export const MIN_LAYER_ALPHA=1/255,MIN_LAYER_AREA=.25
export function layerWorthPainting(layer:{alpha:number,polygons:readonly (readonly number[])[]|null}){
  if(!(layer.alpha>=MIN_LAYER_ALPHA))return false
  return !layer.polygons||polygonsArea(layer.polygons)>=MIN_LAYER_AREA
}

/** The part of a drawn fragment that is certainly rock: the inscribed core. Every vertex of the rock lies at 0.52 of its
 * radius or more, so half of the radius (of the short semi-axis for an elongated piece) is covered whatever its shape. */
export const CORE_FRACTION=.5
const CORE_MIN=1.5,CORE_LIMIT=256,CORE_CLIPS=6,CORE_SIDES=16
interface Core{x:number,y:number,r:number,depth:number}
function traceExclusion(ctx:CanvasRenderingContext2D,rect:ScreenRect,core:Core){
  // A rectangle and the core's inscribed polygon, cut out by the even-odd rule: one clip per core, so overlapping cores
  // cannot give the doubly covered part back.
  ctx.beginPath()
  ctx.moveTo(rect.left,rect.top);ctx.lineTo(rect.right,rect.top);ctx.lineTo(rect.right,rect.bottom);ctx.lineTo(rect.left,rect.bottom);ctx.closePath()
  for(let i=0;i<CORE_SIDES;i++){
    const a=i*2*Math.PI/CORE_SIDES,x=core.x+core.r*Math.cos(a),y=core.y+core.r*Math.sin(a)
    if(i)ctx.lineTo(x,y);else ctx.moveTo(x,y)
  }
  ctx.closePath()
}

/** One frame's occluders. `enabled` false keeps the old order (fragments over everything), used by the flat 2D
 * sandboxes where every body and piece shares one plane and in front/behind has no meaning. */
export function createFragmentOcclusion(view:OcclusionView,enabled:boolean){
  const spheres:OccludingSphere[]=[]
  // Fragments already painted whole this frame, nearest part certainly opaque: they hide the farther fragments painted
  // after them, so the order of the pieces in the world no longer decides which rock is on top.
  const cores:Core[]=[]
  let scene:OcclusionScene|undefined
  const {camera,factor=1,dx=0,dy=0}=view
  const local=(q:Point)=>{
    if(camera)return camera.local(q)
    const v=view.frame.project(q)
    return {x:v.x,y:v.y,depth:-v.z}
  }
  const projection:OcclusionProjection=camera?{kind:'perspective',x:camera.x*factor+dx,y:camera.y*factor+dy,focal:camera.focal*factor}:
    {kind:'orthographic',x:view.x,y:view.y,scale:view.k}
  return {
    /** A sphere that was drawn opaque this frame, with its fracture front if it is a breaking shell. */
    add(body:Point&{radius:number},fracture?:Fracture){
      if(!enabled)return
      spheres.push({...local(body),radius:body.radius,fracture})
      scene=undefined
    },
    /** Paint one fragment (and its ember trail toward `from`) clipped to its unoccluded part, and faded by the veil
     * only where it is seen through a shell's opening (a fragment straddling that shell's limb is painted twice).
     * `p` and `r` are the fragment's screen centre and radius as drawn; an `aspect` on `body` widens the footprint to the
     * elongated rock. Nothing is tested or painted for a footprint wholly off the context's canvas, for a layer too faint
     * or too thin to show, or for the part behind the core of a nearer fragment painted before it.
     * Returns false when nothing was painted. */
    draw(ctx:CanvasRenderingContext2D,body:Point&{radius:number,aspect?:number},p:Point,r:number,from:Point|undefined,paint:()=>void){
      if(!enabled){paint();return true}
      const stretch=footprintStretch(body.aspect),e=1.3*r*stretch+1
      const rect=union({left:p.x-e,top:p.y-e,right:p.x+e,bottom:p.y+e},emberRect(p,r,from))
      if(outsideCanvas(ctx,rect))return false
      const at=local(body)
      const covers:Core[]=[]
      for(const c of cores){
        if(!(c.depth<at.depth))continue
        const nx=Math.max(rect.left,Math.min(c.x,rect.right)),ny=Math.max(rect.top,Math.min(c.y,rect.bottom))
        if((nx-c.x)**2+(ny-c.y)**2>=c.r*c.r)continue
        covers.push(c)
      }
      // Nearest first when there are more than can be cut out; the farther ones are dropped.
      if(covers.length>CORE_CLIPS)covers.sort((a,b)=>a.depth-b.depth).length=CORE_CLIPS
      let layers:{alpha:number,polygons:number[][]|null}[]
      if(spheres.length){scene??=createOcclusionScene(projection,spheres);layers=scene.visibility({...at,radius:body.radius},rect).layers}
      else layers=[{alpha:1,polygons:null}]
      let painted=false,whole=false
      // One paint in the clear, and one at the veil's transmittance where it is seen through an opening shell.
      for(const layer of layers){
        if(!layerWorthPainting(layer))continue
        painted=true
        const bare=layer.alpha>=1&&!layer.polygons
        if(bare&&!covers.length){paint();whole=layers.length===1;continue}
        ctx.save()
        try{
          ctx.globalAlpha*=layer.alpha
          if(layer.polygons){ctx.beginPath();traceVisibility(ctx,layer as {polygons:number[][]});ctx.clip()}
          for(const c of covers){traceExclusion(ctx,rect,c);ctx.clip('evenodd')}
          paint()
        }finally{ctx.restore()}
      }
      if(whole&&ctx.globalAlpha>=.999&&cores.length<CORE_LIMIT){
        const core=CORE_FRACTION*r/(stretch>1?(stretch**.5):1)
        // The short semi-axis is radius·aspect^(-1/3): stretch = aspect^(2/3), so it is radius/stretch^(1/2).
        if(core>=CORE_MIN)cores.push({x:p.x,y:p.y,r:core,depth:at.depth})
      }
      return painted
    },
    /** The impact overlay's view with depth against this frame's spheres (the same scene the fragments use), or the
     * view unchanged where there is no depth (flat sandboxes, nothing drawn). Call after every sphere was added. */
    impactView<V extends object>(v:V):V&{depth?:ImpactDepth}{
      if(!enabled||!spheres.length)return v
      scene??=createOcclusionScene(projection,spheres)
      return Object.assign(Object.create(v) as V,{depth:{scene,local}})
    },
    get spheres(){return spheres.length},
    stats:()=>scene?.stats,
  }
}
export type FragmentOcclusion=ReturnType<typeof createFragmentOcclusion>
