import wasmUrl from './graph.wasm?url'

export interface GraphNode { id:number; label:string; parent?:number|null; x?:number; y?:number; group?:number }
export interface GraphScene { nodes:GraphNode[]; edges?:[number,number,number][]; tree?:boolean }
export interface GraphAppearance {
  nodeRadius: number
  edgeOpacity: number
  labelDensity: number
  palette: readonly [string,string,string,string]
}
export const defaultGraphAppearance: GraphAppearance = {
  nodeRadius: 4, edgeOpacity: 0.38, labelDensity: 1,
  palette: ['#91d5bb','#83caff','#f6ba79','#a6db9b']
}
type Kernel = {label_density:(value:number)=>void;memory:WebAssembly.Memory; buffer:(size:number)=>number; load_scene:()=>number; fit:(w:number,h:number)=>void; pan:(x:number,y:number)=>void; zoom:(x:number,y:number,f:number)=>void; draw:(w:number,h:number)=>void; pick:(x:number,y:number)=>number; select:(id:number)=>void; focus:(id:number,w:number,h:number)=>void}

/** One WASM instance owns each viewport's camera, selection and layout. */
export async function graphViewport(canvas:HTMLCanvasElement, onSelect:(id:number)=>void, initial:Partial<GraphAppearance>={}) {
  const ctx=canvas.getContext('2d')!
  let appearance={...defaultGraphAppearance,...initial}
  const decoder=new TextDecoder(), encoder=new TextEncoder()
  let kernel:Kernel
  const response=await fetch(wasmUrl)
  const {instance}=await WebAssembly.instantiate(await response.arrayBuffer(),{canvas:{
    node(_id:number,x:number,y:number,group:number,selected:number) {
      ctx.fillStyle=selected?'#fff':appearance.palette[group%4]
      ctx.beginPath();ctx.arc(x,y,appearance.nodeRadius+(selected?3:0),0,2*Math.PI);ctx.fill()
    },
    edge(x:number,y:number,u:number,t:number,alternative:number,highlight:number) {
      if(!highlight && !appearance.edgeOpacity)return
      ctx.globalAlpha=highlight?1:appearance.edgeOpacity
      ctx.strokeStyle=highlight?(alternative?'#f4bc7b':'#b5f3d1'):'#86acbf'
      ctx.lineWidth=highlight?2:0.8;ctx.setLineDash(alternative?[4,4]:[])
      const mid=(x+u)/2
      ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(mid,y);ctx.lineTo(mid,t);ctx.lineTo(u,t);ctx.stroke()
      if(highlight && Math.abs(u-mid)>12){const sign=Math.sign(u-mid);ctx.setLineDash([]);ctx.beginPath();ctx.moveTo(u-sign*11,t-3);ctx.lineTo(u-sign*6,t);ctx.lineTo(u-sign*11,t+3);ctx.stroke()}
      ctx.globalAlpha=1
    },
    label(x:number,y:number,ptr:number,len:number) {
      ctx.fillStyle='#edf3ef';ctx.fillText(decoder.decode(new Uint8Array(kernel.memory.buffer,ptr,len)),x,y,138)
    }
  }})
  kernel=instance.exports as unknown as Kernel
  kernel.label_density(appearance.labelDensity)
  const events=new AbortController(), options={signal:events.signal}
  let frame=0,drag:{id:number;x:number;y:number;travel:number}|undefined
  function paint(){
    frame=0
    const w=canvas.clientWidth,h=canvas.clientHeight,dpr=devicePixelRatio
    if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr)}
    ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);ctx.font='12px system-ui'
    kernel.draw(w,h)
  }
  function schedule(){if(!frame)frame=requestAnimationFrame(paint)}
  const resize=new ResizeObserver(schedule);resize.observe(canvas)
  canvas.tabIndex=0
  canvas.addEventListener('keydown',e=>{
    const step=e.shiftKey?120:36
    const offsets:Record<string,[number,number]>={ArrowLeft:[step,0],ArrowRight:[-step,0],ArrowUp:[0,step],ArrowDown:[0,-step]}
    if(offsets[e.key])kernel.pan(...offsets[e.key])
    else if(['+','=','-'].includes(e.key))kernel.zoom(canvas.clientWidth/2,canvas.clientHeight/2,e.key==='-'?0.8:1.25)
    else if(e.key==='Home')kernel.fit(canvas.clientWidth,canvas.clientHeight)
    else return
    e.preventDefault();schedule()
  },options)
  // Pinch around the moving midpoint; retain the same world point under the fingers.
  let pinch:{x:number;y:number;distance:number}|undefined
  function touchPair(e:TouchEvent){
    const [a,b]=Array.from(e.touches),rect=canvas.getBoundingClientRect()
    return {x:(a.clientX+b.clientX)/2-rect.left,y:(a.clientY+b.clientY)/2-rect.top,distance:Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY)}
  }
  canvas.addEventListener('touchstart',e=>{if(e.touches.length===2){drag=undefined;pinch=touchPair(e);e.preventDefault()}},{...options,passive:false})
  canvas.addEventListener('touchmove',e=>{if(!pinch||e.touches.length!==2)return;e.preventDefault();const next=touchPair(e);kernel.pan(next.x-pinch.x,next.y-pinch.y);if(pinch.distance>0)kernel.zoom(next.x,next.y,next.distance/pinch.distance);pinch=next;schedule()},{...options,passive:false})
  const endPinch=()=>{pinch=undefined}
  canvas.addEventListener('touchend',endPinch,options);canvas.addEventListener('touchcancel',endPinch,options)
  canvas.addEventListener('pointerdown',e=>{if(drag||e.button!==0)return;canvas.setPointerCapture(e.pointerId);drag={id:e.pointerId,x:e.clientX,y:e.clientY,travel:0}},options)
  canvas.addEventListener('pointermove',e=>{if(drag?.id!==e.pointerId||!drag)return;const dx=e.clientX-drag.x,dy=e.clientY-drag.y;drag.travel+=Math.hypot(dx,dy);drag.x=e.clientX;drag.y=e.clientY;kernel.pan(dx,dy);schedule()},options)
  canvas.addEventListener('pointerup',e=>{if(!drag||e.pointerId!==drag.id)return;if(drag.travel<5){const id=kernel.pick(e.offsetX,e.offsetY);if(id>=0){kernel.select(id);onSelect(id);schedule()}}drag=undefined},options)
  canvas.addEventListener('lostpointercapture',()=>{drag=undefined},options)
  canvas.addEventListener('wheel',e=>{e.preventDefault();kernel.zoom(e.offsetX,e.offsetY,Math.exp(-Math.max(-500,Math.min(500,e.deltaY))*.002));schedule()},{...options,passive:false})
  return {
    setAppearance(update:Partial<GraphAppearance>){
      appearance={...appearance,...update}
      appearance.nodeRadius=Math.min(9,Math.max(2,appearance.nodeRadius))
      appearance.edgeOpacity=Math.min(1,Math.max(0,appearance.edgeOpacity))
      kernel.label_density(appearance.labelDensity);schedule()
    },
    setScene(scene:GraphScene){const bytes=encoder.encode(JSON.stringify(scene));const ptr=kernel.buffer(bytes.length);new Uint8Array(kernel.memory.buffer,ptr,bytes.length).set(bytes);if(!kernel.load_scene())throw Error('Invalid graph scene');schedule()},
    focus(id:number){kernel.focus(id,canvas.clientWidth,canvas.clientHeight);schedule()},
    fit(){kernel.fit(canvas.clientWidth,canvas.clientHeight);schedule()},
    zoom(factor:number){kernel.zoom(canvas.clientWidth/2,canvas.clientHeight/2,factor);schedule()},
    dispose(){events.abort();resize.disconnect();cancelAnimationFrame(frame)}
  }
}
