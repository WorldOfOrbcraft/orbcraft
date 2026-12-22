import {worldGrid} from '../render/worldGrid'
import {geoPath, type GeoPermissibleObjects} from 'd3-geo'
import {fitZoom} from '../core/projection'
import {inverse} from '../gpu/by-id/orthographic'
import {createGpuMapLayers} from '../gpu/layers'
import {basinCell} from '../terrain/basins'
import {visitProjectedPixels} from '../terrain/projectedPixels'
import {createGlobeNavigation, projectionFor, type GlobeNavigationView} from '../view/globeNavigation'
import type {EarthRaster} from './atlas'

type AtlasPixels=Pick<EarthRaster,'pixels'|'width'|'height'|'bounds'> & {filter?:'nearest'}
export interface AtlasFocus {longitude:number; latitude:number; span?:number; vertical?:number; bounds?:EarthRaster['bounds']}
export interface Shoreline {geometry: GeoPermissibleObjects; stroke:string; fill:string}

function resize(canvas:HTMLCanvasElement, view:GlobeNavigationView, scale:number) {
  const w=Math.max(1,Math.round(view.width*scale)), h=Math.max(1,Math.round(view.height*scale))
  if (canvas.width!==w || canvas.height!==h) {canvas.width=w;canvas.height=h}
}

export function createAtlasGlobe(container:HTMLElement, sample:(lonLat:[number,number]|null)=>void) {
  const create=()=>container.appendChild(document.createElement('canvas'))
  const surface=create(), overlay=create()
  const ctx=overlay.getContext('2d')!
  const view:GlobeNavigationView={width:1,height:1,longitude:0,latitude:0,zoom:0,projection:'orthographic'}
  let display:AtlasPixels|undefined, lines:readonly Shoreline[]=[], grid=false, moving=false
  let raf=0, previous=0, dirty=true, disposed=false, fallback:HTMLCanvasElement|undefined
  let focus:AtlasFocus={longitude:12,latitude:20}
  const graticule=worldGrid()
  const schedule=()=>{if(!raf&&!disposed)raf=requestAnimationFrame(frame)}
  const change=()=>{dirty=true;schedule()}
  const gpu=createGpuMapLayers(surface,inverse,{onRestored:change,onFallback:change})
  const nav=createGlobeNavigation(overlay,{
    view:()=>view, changed:change, tool:()=>'pan', strength:()=>1, radius:()=>1,
    tap:sample,hover:sample,cast(){},interacting(busy){moving=busy;change()},
  })
  function home() {
    nav.stop()
    view.longitude=focus.longitude
    view.latitude=focus.latitude
    const {width,height}=view
    view.zoom=Math.max(0,fitZoom(view.projection,view,Math.min(width,height)*.047))
    if(focus.bounds){
      const [w,s,e,n]=focus.bounds, p=projectionFor(view)
      // Sample the projected boundary. Longitude has much less screen extent at high latitude.
      let halfW=0,halfH=0
      function include(lon:number,lat:number){
        const q=p([lon,lat])
        if(q){halfW=Math.max(halfW,Math.abs(q[0]-width/2));halfH=Math.max(halfH,Math.abs(q[1]-height/2))}
      }
      for(let i=0;i<=32;i++){
        const lon=w+(e-w)*i/32,lat=s+(n-s)*i/32
        include(lon,s);include(lon,n);include(w,lat);include(e,lat)
      }
      view.zoom+=Math.log2(.465*Math.min(width/halfW,height/halfH))
    }else if(focus.span){
      const projection=projectionFor(view)
      const target=Math.min(width*.9,height*1.92)/focus.span
      const scale=projection.scale()
      // The angular spans in the catalogue use the map's own projection.
      const edge=projection([focus.longitude+focus.span/2,focus.latitude])
      const unit=edge ? Math.abs(edge[0]-width/2)*2/focus.span : scale
      const xScale=target/Math.max(unit,1e-6)
      const top=focus.vertical&&projection([focus.longitude,focus.latitude+focus.vertical/2])
      const yScale=top?height*.45/Math.max(1e-6,Math.abs(top[1]-height/2)):Infinity
      view.zoom+=Math.log2(Math.min(xScale,yScale))
    }
    change()
  }
  function size() {
    const {clientWidth:w,clientHeight:h}=container
    if(w<=1||h<=1)return
    const initial=view.width===1
    const delta=Math.log2(Math.min(w,h)/Math.min(view.width,view.height))
    view.width=w;view.height=h
    if(initial)home()
    else {view.zoom=Math.min(14,Math.max(0,view.zoom+delta));change()}
  }
  const observer=new ResizeObserver(size)
  observer.observe(container)
  size()
  function software(raster:AtlasPixels, projection:ReturnType<typeof projectionFor>) {
    if(!fallback){fallback=document.createElement('canvas');overlay.before(fallback)}
    resize(fallback,view,Math.min(1.5,Math.sqrt((moving?85000:690000)/(view.width*view.height))))
    const {width,height}=fallback, c=fallback.getContext('2d')!
    const dst=c.createImageData(width,height), source=new Uint32Array(raster.pixels.buffer,raster.pixels.byteOffset,raster.width*raster.height)
    const target=new Uint32Array(dst.data.buffer)
    visitProjectedPixels(projection,view.projection,{camera:view,viewport:view,width,height},(offset,p)=>{
      const i=basinCell(raster,p[0],p[1])
      if(i>=0)target[offset/4]=source[i]
    })
    c.putImageData(dst,0,0)
  }
  function draw() {
    const ratio=Math.min(2,globalThis.devicePixelRatio||1)
    resize(surface,view,ratio);resize(overlay,view,ratio)
    const p=projectionFor(view),{width,height}=view
    if(gpu?.status==='ready')gpu.render(view,view)
    const cpu=gpu?.status!=='ready'
    surface.hidden=cpu
    if(cpu&&display)software(display,p)
    if(fallback)fallback.hidden=!cpu||!display
    ctx.setTransform(overlay.width/width,0,0,overlay.height/height,0,0)
    ctx.clearRect(0,0,width,height)
    const path=geoPath(p,ctx)
    const r=p.scale()
    if(!display){
      ctx.beginPath();path({type:'Sphere'});ctx.fillStyle='#102638';ctx.fill()
    }
    if(grid || !display){
      ctx.beginPath();path(graticule);ctx.lineWidth=.65;ctx.strokeStyle='#c0e1ef45';ctx.stroke()
    }
    for(const line of lines) {
      ctx.beginPath();path(line.geometry)
      ctx.fillStyle=line.fill;ctx.fill('evenodd')
      ctx.strokeStyle=line.stroke;ctx.lineWidth=1.35;ctx.stroke()
    }
    if(display&&display.bounds[2]-display.bounds[0]===360&&r<Math.hypot(width,height)){
      const rim=ctx.createRadialGradient(width/2,height/2,r*.73,width/2,height/2,r*1.08)
      rim.addColorStop(0,'#00101b00');rim.addColorStop(.68,'#05244130')
      rim.addColorStop(.76,'#97dcff70');rim.addColorStop(.78,'#53bbff32');rim.addColorStop(1,'#285da000')
      ctx.fillStyle=rim;ctx.fillRect(0,0,width,height)
    }
  }
  function frame(now:number) {
    raf=0
    if(disposed)return
    const active=nav.step(previous?(now-previous)/1000:0)
    previous=now
    if(dirty){dirty=false;draw()}
    if(active||dirty)schedule()
  }
  return {
    zoom:nav.zoom, home, focus(next:AtlasFocus){focus=next;home()},
    grid(show:boolean){grid=show;change()},
    show(next?:AtlasPixels,overlays:readonly Shoreline[]=[]){
      display=next;lines=overlays
      if(gpu&&gpu.status!=='failed')gpu.setLayers(next?[{id:'surface',raster:{width:next.width,height:next.height,data:next.pixels,filter:next.filter},bounds:next.bounds}]:[])
      change()
    },
    dispose(){disposed=true;observer.disconnect();nav.dispose();gpu?.dispose();cancelAnimationFrame(raf);overlay.remove();surface.remove();fallback?.remove()},
  }
}
