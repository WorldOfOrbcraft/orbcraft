import {writeFile} from 'node:fs/promises'
import {AgentFault, fields, record, type AgentData, type PreparedScene} from './contracts'
import type {SystemBody, SystemScene} from './systemTypes'
import {activeAt,position} from './systemMotion'
import {agentProfile} from './profile'
import {systemFiles, shotFrames} from './formats'

function invalid(message: string): never { throw new AgentFault('invalid_input', message) }
function color(value: unknown) {
  if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) invalid('Expected #rrggbb')
  return value
}
function number(value: unknown, low: number, high: number, key: string, integer = false) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < low || value > high || (integer && !Number.isInteger(value)))
    invalid(key + ' must be ' + (integer ? 'an integer ' : '') + 'in ' + low + '..' + high)
  return value
}

function normalize(input: AgentData): SystemScene {
  fields(input, ['profile','bodies','width','height','span','fps','duration','segments','background'], 'system')
  const {mode,system}=agentProfile(input.profile)
  const {width=system.width, height=system.height, span=10, fps=24, duration=4, segments=system.segments, background='#060c19'} = input
  if (!Array.isArray(input.bodies) || !input.bodies.length || input.bodies.length > 64) invalid('Provide 1..64 bodies')
  const names = new Set<string>()
  const seconds = number(duration,1/60,60,'duration')
  const bodies = input.bodies.map((b: unknown): SystemBody => {
    record(b, 'body')
    fields(b, ['name','radius','x','y','z','vx','vy','vz','color','track','startS','endS'], 'body')
    const start = b.startS === undefined ? 0 : number(b.startS,0,60,'startS')
    const end = b.endS === undefined ? seconds : number(b.endS,0,seconds,'endS')
    if ((start > 0 && Math.fround(start) === 0) || Math.fround(start) >= Math.fround(end))
      invalid('Body lifetime must be nonempty at GLB precision and within duration')
    if (typeof b.name !== 'string' || !b.name.trim() || b.name.length>96 || names.has(b.name)) invalid('Use unique body names of 1..96 characters')
    names.add(b.name)
    const component = (key: string) => number(b[key] === undefined ? 0 : b[key], -1e18, 1e18, key)
    let track:SystemBody['track']
    if (b.track !== undefined) {
      if (!Array.isArray(b.track) || b.track.length<2 || b.track.length>4096) invalid('Expected 2..4096 track samples')
      track=[]
      let previous=-1
      for (const sample of b.track) {
        if (!Array.isArray(sample) || sample.length!==4) invalid('Expected track sample [time,x,y,z]')
        const t=number(sample[0],0,60,'sample time')
        if (Math.fround(t)<=Math.fround(previous)) invalid('Track times must increase even at GLB float precision')
        previous=t
        track.push([t,number(sample[1],-1e18,1e18,'x'),number(sample[2],-1e18,1e18,'y'),number(sample[3],-1e18,1e18,'z')])
      }
      if ((track[0][0]!==0 && track[0][0]!==start) || (previous!==duration && previous!==end))
        invalid('Track must span the body lifetime or the full clip')
      if (['vx','vy','vz'].some(key=>component(key)!==0)) invalid('Use either track or velocity')
      for (const [i,key] of ['x','y','z'].entries())
        if (b[key]!==undefined && component(key)!==track[0][i+1]) invalid('Initial position disagrees with track')
    }
    return {name:b.name, radius:number(b.radius,1e-6,1e18,'radius'), color:color(b.color),
      ...(b.startS !== undefined && {startS:start}), ...(b.endS !== undefined && {endS:end}),
      ...(track ? {track,x:track[0][1],y:track[0][2],z:track[0][3]} : {x:component('x'),y:component('y'),z:component('z')}),
      vx:component('vx'),vy:component('vy'),vz:component('vz')}
  })
  const scene = {profile:mode,bodies, width:number(width,64,4096,'width',true), height:number(height,64,4096,'height',true),
    span:number(span,1e-6,1e18,'span'), segments:number(segments,8,192,'segments',true), background:color(background),
    duration:seconds, fps:number(fps,1,60,'fps',true)}
  const frames = scene.duration*scene.fps
  if (Math.round(frames)<1 || Math.abs(frames-Math.round(frames))>1e-9) invalid('duration times fps must be a whole frame count')
  return scene
}

// Use numeric body indices, even when a user-supplied name resembles a spreadsheet formula.
function trajectory(scene: SystemScene, frames: number) {
  const rows = ['frame,time_s,body_index,x_m,y_m,z_m']
  for (let i=0;i<frames;i++) {
    const t=i/scene.fps
    scene.bodies.forEach((b,j)=>{if (activeAt(b,t)) rows.push([i,t,j,...position(b,t)].join(','))})
  }
  return rows.join('\n')+'\n'
}

async function picture(scene: SystemScene, frames: number[], preview: boolean) {
  const [{systemPixels},{contactSheet}] = await Promise.all([import('./systemRender'), import('./contactSheet')])
  return contactSheet(scene,frames,preview,(frame,width,height)=>systemPixels({...scene,width,height},frame/scene.fps))
}

export function prepareSystem(input: AgentData): PreparedScene {
  const scene=normalize(input), frames=Math.round(scene.duration*scene.fps)
  const storyboard=shotFrames(frames)
  const frameAt=(i:number)=> {
    if (!Number.isInteger(i) || i<0 || i>=frames) invalid('Frame outside 0..'+(frames-1))
    return i
  }
  return {
    kind:'system',scene,files:systemFiles,
    summary:{profile:scene.profile,segments:scene.segments,data:'illustrative',motion:scene.bodies.some(b=>b.track)?'sampled':'linear',bodies:scene.bodies.length,frames,fps:scene.fps,
      width:scene.width,height:scene.height,duration:scene.duration},
    probe([x,y]) {
      let z=-Infinity, name:string|null=null
      for (const b of scene.bodies) {
        if (!activeAt(b,0)) continue
        const d=b.radius*b.radius-(b.x-x)**2-(b.y-y)**2
        if (d>=0 && b.z+Math.sqrt(d)>z) {z=b.z+Math.sqrt(d);name=b.name}
      }
      return {frame:0,name,z:name===null?null:z}
    },
    async audio() {
      const {systemAudio}=await import('./systemAudio')
      const bytes=systemAudio({...scene,duration:Math.min(3,scene.duration)})
      return {mimeType:'audio/wav',data:Buffer.from(bytes).toString('base64')}
    },
    async model() {
      return {units:'metres',camera:'orthographic -Z, +Y up',span:scene.span,segments:scene.segments,
        nodes:scene.bodies.map(b=>({name:b.name,radius:b.radius,color:b.color,samples:b.track?.length??2,
          ...(b.startS!==undefined && {startS:b.startS}),...(b.endS!==undefined && {endS:b.endS}),
          start:position(b,0),end:position(b,scene.duration)}))}
    },
    async timeline(frame) {
      const samples=frame===undefined ? storyboard : [frameAt(frame)]
      return {frames,fps:scene.fps,duration:scene.duration,samples:samples.map(i=>({frame:i,time:i/scene.fps,
        bodies:scene.bodies.filter(b=>activeAt(b,i/scene.fps)).map(b=>({name:b.name,position:position(b,i/scene.fps)}))}))}
    },
    preview(mode,frame=0) {
      if (mode==='quad') invalid('Use single or storyboard for a system')
      return picture(scene,mode==='storyboard'?storyboard:[frameAt(frame)],true)
        .then(({bytes})=>({mimeType:'image/png' as const,data:Buffer.from(bytes).toString('base64')}))
    },
    async write(format,path,options) {
      let bytes:string|Uint8Array, metadata:AgentData={}
      switch (format) {
        case 'html': bytes=(await import('./systemHtml')).systemHtml(scene); break
        case 'mp4': case 'webm': case 'gif': case 'apng': case 'soundtrack':
          return (await import('./systemRender')).writeSystemVideo(scene,format,path,options)
        case 'glb': case 'animated':
          bytes=(await import('./systemGlb')).systemGlb(scene,format==='animated')
          break
        case 'wav':
          bytes=(await import('./systemAudio')).systemAudio(scene)
          metadata={data:'sonification',duration:scene.duration}
          break
        case 'csv': bytes=trajectory(scene,frames); break
        case 'json': bytes=JSON.stringify({kind:'system',scene},null,2)+'\n'; break
        case 'png': case 'storyboard': {
          const indices=format==='png'?[0]:storyboard
          const image=await picture(scene,indices,false)
          bytes=image.bytes
          metadata={width:image.width,height:image.height,frames:indices,...(await import('./pixels')).pixelDigest(image.pixels)}
          break
        }
        default: return invalid('Unknown system format')
      }
      await writeFile(path,bytes,{flag:'wx'})
      return metadata
    },
  }
}
