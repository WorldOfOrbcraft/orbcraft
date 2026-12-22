import {writeFile} from 'node:fs/promises'
import {resolveGasSettings, type GasSettings} from '../procedural/gasSettings'
import {renderGasSurface} from '../procedural/gasSurface'
import {png} from '../production/png'
import {AgentFault, fields, type AgentData, type PreparedScene} from './contracts'
import {contactSheet} from './contactSheet'
import {gasFiles, shotFrames} from './formats'
import {createGasFrameRenderer, gasFrame} from './gasFrame'

function invalid(message: string): never { throw new AgentFault('invalid_input', message) }
function encode(width: number, height: number, pixels: Uint8Array) {
  return png(width,height,new Uint8ClampedArray(pixels.buffer,pixels.byteOffset,pixels.byteLength))
}
interface Bake {key:string; pixels?:Uint8Array; encoded?:Buffer}

export function prepareGas(input: AgentData, previous?: PreparedScene): PreparedScene {
  fields(input,['profile','preset','params','time','width','height','textureWidth','segments','longitude','latitude','turns','surfaceRate','duration','fps'],'gas')
  const {profile='offline',preset='gasGiant',params:patch,time:seconds}=input
  if (profile!=='offline' && profile!=='realtime') invalid('Unknown gas profile')
  const offline=profile==='offline'
  function number(key:string, fallback:number, min:number, max:number, integer=false) {
    const n=input[key]===undefined ? fallback : input[key]
    if (typeof n!=='number'||!(n>=min && n<=max)||(integer&&!Number.isInteger(n))) invalid('Invalid gas '+key)
    return n
  }
  const settings=(() => {
    try { return resolveGasSettings({preset,params:patch,time:seconds} as GasSettings) }
    catch (e) { return invalid((e as Error).message) }
  })()
  const {params,time}=settings
  if (params.gasRingOpacity<0 || params.gasRingOpacity>1) invalid('Expected gasRingOpacity in 0..1')
  if (params.gasRingsEnabled && !(params.gasRingInner>1 && params.gasRingOuter>params.gasRingInner && params.gasRingOuter<=100))
    invalid('Ring radii must satisfy 1 < inner < outer <= 100')
  if (params.gasStormScale<0 || params.gasStormScale>8) invalid('Expected gasStormScale in 0..8')
  if (time>1e12 || Object.entries(params).some(([k,v])=>typeof v==='number' && k!=='seed' && k!=='radius' && Math.abs(v)>1e4))
    invalid('Gas parameters exceed rendering limits')
  const width=number('width',offline?1024:512,32,4096,true), height=number('height',offline?1024:512,32,4096,true)
  const textureWidth=number('textureWidth',offline?2048:512,64,4096,true), textureHeight=textureWidth/2
  if (textureWidth%2) invalid('textureWidth must be even')
  const segments=number('segments',offline?192:48,8,512,true)
  const longitude=number('longitude',0,-1e9,1e9), latitude=number('latitude',15,-90,90)
  const turns=number('turns',1,-100,100), duration=number('duration',4,1/60,60), fps=number('fps',24,1,60,true)
  const surfaceRate=number('surfaceRate',0,0,1000)
  if (time+surfaceRate*duration>1e12) invalid('Surface timeline exceeds rendering limits')
  const frames=Math.round(duration*fps)
  if (!frames || frames>1800 || Math.abs(frames-duration*fps)>1e-9) invalid('Expected 1..1800 whole frames')
  const scene={profile,...settings,width,height,textureWidth,segments,longitude,latitude,turns,surfaceRate,duration,fps}
  const key=JSON.stringify([params,time,textureWidth])
  const prior=previous?.kind==='gas' ? previous.cache as Bake|undefined : undefined
  const cache:Bake=prior?.key===key ? prior : {key}
  const texture=()=>cache.pixels??=renderGasSurface(params,time,textureWidth,textureHeight)
  const baked=()=>cache.encoded??=encode(textureWidth,textureHeight,texture())
  const angle=(t:number)=>longitude+360*turns*t/duration
  const evolving=surfaceRate!==0 && params.gasFlowSpeed!==0
  // The cached first frame belongs to the scene. Each export owns its scratch texture.
  function sampler(privateBuffer=false) {
    let scratch:Uint8Array|undefined
    return (t:number)=>{
      if (!evolving || (!privateBuffer && t===0)) return texture()
      return scratch=renderGasSurface(params,time+t*surfaceRate,textureWidth,textureHeight,scratch)
    }
  }
  // Share one extra time slice across consecutive probes and the single-frame preview.
  const sampleTexture=sampler()
  let sampledAt=-1, sampled:Uint8Array|undefined
  function inspectSurface(t:number) {
    if (!evolving || t===0) return texture()
    if (sampled && sampledAt===t) return sampled
    sampled=sampleTexture(t)
    sampledAt=t
    return sampled
  }
  const shots=shotFrames(frames)
  function sample(frame:number) {
    const seconds=at(frame)
    return {frame,seconds,longitude:angle(seconds),latitude,time:time+surfaceRate*seconds}
  }
  function picture(mode:string,preview:boolean,frame=0) {
    const surface=mode==='single'?inspectSurface:sampler()
    const indices=mode==='quad'?[0,1,2,3]:mode==='storyboard'?shots:[frame]
    return contactSheet(scene,indices,preview,(i,w,h)=>{
      const t=mode==='quad'?0:at(i)
      const lon=mode==='quad'?longitude+90*i:angle(t)
      return gasFrame(params,surface(t),textureWidth,w,h,lon,latitude)
    }).bytes
  }
  function at(frame:number) {
    if (!Number.isInteger(frame)||frame<0||frame>=frames) invalid('Gas frame outside timeline')
    return frame/fps
  }
  const summary={profile,preset,width,height,textureWidth,textureHeight,frames,fps,duration,surfaceRate,illustrative:true}
  return {
    kind:'gas',scene,summary,files:gasFiles,cache,
    probe([lon,lat],frame) {
      if (!Number.isFinite(lon)||!Number.isFinite(lat)||Math.abs(lat)>90) invalid('Invalid gas probe coordinates')
      const x=Math.floor(((lon%360+540)%360)/360*textureWidth)
      const y=Math.min(textureHeight-1,Math.floor((90-lat)/180*textureHeight))
      const i=(y*textureWidth+x)*4
      const instant=sample(frame??0)
      return {method:'nearest-texel',x,y,srgb:Array.from(inspectSurface(instant.seconds).subarray(i,i+3)),
        ...(frame!==undefined && instant)}
    },
    async model() { return {...summary,segments,geometry:'unit sphere',rings:params.gasRingsEnabled} },
    async timeline(frame) {
      return {...sample(frame??0),frames,fps,duration,surfaceRate,samples:frame===undefined?shots.map(sample):[sample(frame)]}
    },
    preview(mode,frame=0) {
      return {mimeType:'image/png',data:picture(mode,true,frame).toString('base64')}
    },
    async write(format,path,options={}) {
      const save=(bytes:Uint8Array|string)=>writeFile(path,bytes,{flag:'wx'})
      // Each encoder consumes the previous frame before requesting another.
      const surface=sampler(true)
      let buffer:Uint8Array|undefined
      let renderTurntable:ReturnType<typeof createGasFrameRenderer>|undefined
      // Avoid lookup allocation and population for short clips.
      const reuseGeometry=(evolving || turns!==0) && frames>=12
      function video(t:number):Uint8Array {
        if (buffer && turns===0 && !evolving) return buffer
        if (reuseGeometry) {
          const pixels=surface(t)
          renderTurntable??=createGasFrameRenderer(params,pixels,textureWidth,width,height,latitude)
          buffer=renderTurntable(angle(t),buffer)
        } else {
          buffer=gasFrame(params,surface(t),textureWidth,width,height,angle(t),latitude,buffer)
        }
        // GIF and the video encoders have no continuous alpha. Composite onto black.
        if (format!=='apng') for (let a=3;a<buffer.length;a+=4) {
          if (buffer[a]===255) continue
          for (let j=a-3;j<a;j++) buffer[j]=Math.round(buffer[j]*buffer[a]/255)
          buffer[a]=255
        }
        return buffer
      }
      switch (format) {
        case 'json': return save(JSON.stringify({kind:'gas',scene}))
        case 'png': case 'quad': case 'storyboard': return save(picture(format,false))
        case 'texture': return save(baked())
        case 'glb': return save((await import('./gasGlb')).gasGlb(params,baked(),segments))
        case 'gif': case 'apng':
          return (await import('../production/animation')).writeAnimation(format,path,width,height,fps,frames,i=>video(i/fps))
        case 'mp4': case 'webm':
          return (await import('./systemVideo')).encodeFrames(scene,format,path,options,()=>({render:video}))
        default: invalid('Unknown gas format')
      }
    },
  }
}
