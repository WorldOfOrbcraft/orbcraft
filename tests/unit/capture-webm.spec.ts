import {expect,test} from 'bun:test'
import {addWebMDuration, createCanvasWebMRecorder} from '../../src/production/capture'

const prefix = Uint8Array.of(0x1a,0x45,0xdf,0xa3,0x80,0x18,0x53,0x80,0x67,0xff)
const scale = Uint8Array.of(0x2a,0xd7,0xb1,0x83,0x1e,0x84,0x80)
const info = Uint8Array.of(0x15,0x49,0xa9,0x66,0x80+scale.length)
const cluster = Uint8Array.of(0x1f,0x43,0xb6,0x75,0x83,0xe7,0x81,0x00)
const original = () => new Blob([prefix,info,scale,cluster],{type:'video/webm'})

test('bounded WebM patch retains clusters and applies duration with the declared timecode scale',async()=>{
  const blob=original()
  const timed=await addWebMDuration(blob,1450)
  const bytes=new Uint8Array(await timed.arrayBuffer())
  const field=prefix.length+info.length+scale.length
  expect(bytes[prefix.length+4]).toBe(info[4]+11)
  expect([...bytes.slice(field,field+3)]).toEqual([0x44,0x89,0x88])
  expect(new DataView(bytes.buffer).getFloat64(field+3)).toBe(725)
  expect([...bytes.slice(field+11)]).toEqual([...cluster])
  expect(await addWebMDuration(timed,2500)).toBe(timed)
})

test('duration patch leaves malformed, indexed, and unbounded media metadata alone',async()=>{
  const seekHead=Uint8Array.of(0x11,0x4d,0x9b,0x74,0x80)
  const samples=[
    new Blob([prefix.slice(0,3)]),
    new Blob([prefix,seekHead,info,scale,cluster]),
    new Blob([prefix,info,scale.slice(0,3)]),
    new Blob([prefix,new Uint8Array(70000),info,scale,cluster]),
  ]
  for (const blob of samples) expect(await addWebMDuration(blob,1234)).toBe(blob)
  const blob=original()
  expect(await addWebMDuration(blob,NaN)).toBe(blob)
})

test('one staging track, shared pending stop result, bounded chunks, and disposal',async()=>{
  const globals = globalThis as unknown as Record<string,unknown>
  const fixture = new Map<string,unknown>()
  const rAFs = new Map<number,FrameRequestCallback>()
  let serial=0
  let encoded=original()
  let stopTracks=0
  let frameCount=0
  let stagingCount=0
  let recorderCount=0

  class Canvas {
    width=3840
    height=2160
    getContext(){return {fillStyle:'',fillRect(){},drawImage(){frameCount++}}}
    captureStream(){
      const track={requestFrame(){},stop(){stopTracks++}}
      return {getTracks:()=>[track],getVideoTracks:()=>[track]}
    }
  }
  class Recorder extends EventTarget {
    state='inactive'
    static isTypeSupported(){return true}
    constructor(){super();recorderCount++}
    start(){this.state='recording'}
    stop(){
      this.state='inactive'
      queueMicrotask(()=>{
        this.dispatchEvent(Object.assign(new Event('dataavailable'),{data:encoded}))
        this.dispatchEvent(new Event('stop'))
      })
    }
  }
  const replacements: Record<string,unknown> = {
    document:{createElement(){stagingCount++;return new Canvas()}},
    MediaRecorder:Recorder,
    HTMLCanvasElement:Canvas,
    requestAnimationFrame:(callback:FrameRequestCallback)=>{rAFs.set(++serial,callback);return serial},
    cancelAnimationFrame:(id:number)=>rAFs.delete(id),
  }
  for (const [key,value] of Object.entries(replacements)) {
    fixture.set(key,globals[key])
    globals[key]=value
  }
  const errors: string[]=[]
  const clips: Blob[]=[]
  const capture=createCanvasWebMRecorder({
    frame:()=>new Canvas() as unknown as HTMLCanvasElement,
    onError:error=>errors.push(error),
    onRecording:clip=>clips.push(clip.blob),
  })
  try {
    expect(capture.start({fps:24,seconds:1})).toBe(true)
    expect(capture.start()).toBe(false)
    for (const [id,callback] of [...rAFs]) {
      rAFs.delete(id)
      callback(performance.now()+60)
    }
    await Bun.sleep(45)
    const pending=capture.stop()
    expect(capture.active).toBe(false)
    expect(capture.stop()).toBe(pending)
    const clip=await pending
    expect(clip?.width).toBe(1920)
    expect(clip?.height).toBe(1080)
    expect(clip?.fps).toBe(24)
    expect(clips).toEqual([clip!.blob])
    expect(stagingCount).toBe(1)
    expect(frameCount).toBe(2)
    expect(recorderCount).toBe(1)
    expect(rAFs.size).toBe(0)
    const afterSave=stopTracks
    encoded=new Blob([new Uint8Array(2048)])
    expect(capture.start({maxBytes:512})).toBe(true)
    expect(await capture.stop()).toBeUndefined()
    expect(errors).toEqual(['size'])
    expect(stopTracks).toBeGreaterThan(afterSave)
    expect(capture.start()).toBe(true)
    capture.dispose()
    expect(capture.active).toBe(false)
    expect(rAFs.size).toBe(0)
    expect(capture.start()).toBe(false)
  } finally {
    capture.dispose()
    for (const [key,value] of fixture) {
      if (value===undefined) delete globals[key]
      else globals[key]=value
    }
  }
})
