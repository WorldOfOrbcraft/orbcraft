import wasmUrl from './graph.wasm?url'

export interface GraphNode { id:number; label:string; parent?:number|null; x?:number; y?:number; group?:number }
export interface GraphScene { nodes:GraphNode[]; edges?:[number,number,number][]; tree?:boolean }
type Kernel = {memory:WebAssembly.Memory; buffer:(size:number)=>number; load_scene:()=>number; fit:(w:number,h:number)=>void; pan:(x:number,y:number)=>void; zoom:(x:number,y:number,f:number)=>void; draw:(w:number,h:number)=>void; pick:(x:number,y:number)=>number; select:(id:number)=>void; focus:(id:number,w:number,h:number)=>void}

/** One WASM instance owns each viewport's camera, selection and layout. */
export async function graphViewport(canvas:HTMLCanvasElement, onSelect:(id:number)=>void) {
  const ctx=canvas.getContext('2d')!
  const colors=['#78cbb4','#86baf1','#edb66e','#9ed38a']
  const decoder=new TextDecoder(), encoder=new TextEncoder()
  let kernel:Kernel
  const response=await fetch(wasmUrl)
  const {instance}=await WebAssembly.instantiate(await response.arrayBuffer(),{canvas:{
    node(_id:number,x:number,y:number,group:number,selected:number) {
      ctx.fillStyle=selected?'#fff':colors[group%colors.length]
      ctx.beginPath();ctx.arc(x,y,selected?6:3.5,0,2*Math.PI);ctx.fill()
    },
    edge(x:number,y:number,u:number,t:number,alternative:number,highlight:number) {
      ctx.strokeStyle=highlight?(alternative?'#eec078':'#a8ecc9'):'#436078'
      ctx.lineWidth=highlight?2:0.8;ctx.setLineDash(alternative?[4,4]:[])
      const mid=(x+u)/2
      ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(mid,y);ctx.lineTo(mid,t);ctx.lineTo(u,t);ctx.stroke()
    },
    label(x:number,y:number,ptr:number,len:number) {
      ctx.fillStyle='#edf3ef';ctx.fillText(decoder.decode(new Uint8Array(kernel.memory.buffer,ptr,len)),x,y,138)
    }
  }})
  kernel=instance.exports as unknown as Kernel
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
  canvas.addEventListener('pointerdown',e=>{if(drag||e.button!==0)return;canvas.setPointerCapture(e.pointerId);drag={id:e.pointerId,x:e.clientX,y:e.clientY,travel:0}},options)
  canvas.addEventListener('pointermove',e=>{if(drag?.id!==e.pointerId||!drag)return;const dx=e.clientX-drag.x,dy=e.clientY-drag.y;drag.travel+=Math.hypot(dx,dy);drag.x=e.clientX;drag.y=e.clientY;kernel.pan(dx,dy);schedule()},options)
  canvas.addEventListener('pointerup',e=>{if(!drag||e.pointerId!==drag.id)return;if(drag.travel<5){const id=kernel.pick(e.offsetX,e.offsetY);if(id>=0){kernel.select(id);onSelect(id);schedule()}}drag=undefined},options)
  canvas.addEventListener('lostpointercapture',()=>{drag=undefined},options)
  canvas.addEventListener('wheel',e=>{e.preventDefault();kernel.zoom(e.offsetX,e.offsetY,Math.exp(-Math.max(-500,Math.min(500,e.deltaY))*.002));schedule()},{...options,passive:false})
  return {
    setScene(scene:GraphScene){const bytes=encoder.encode(JSON.stringify(scene));const ptr=kernel.buffer(bytes.length);new Uint8Array(kernel.memory.buffer,ptr,bytes.length).set(bytes);if(!kernel.load_scene())throw Error('Invalid graph scene');schedule()},
    focus(id:number){kernel.focus(id,canvas.clientWidth,canvas.clientHeight);schedule()},
    fit(){kernel.fit(canvas.clientWidth,canvas.clientHeight);schedule()},
    zoom(factor:number){kernel.zoom(canvas.clientWidth/2,canvas.clientHeight/2,factor);schedule()},
    dispose(){events.abort();resize.disconnect();cancelAnimationFrame(frame)}
  }
}
