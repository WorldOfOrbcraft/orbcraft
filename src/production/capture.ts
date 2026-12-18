export interface CanvasWebMClip {
  blob: Blob
  seconds: number
  width: number
  height: number
  fps: number
}

export type CanvasWebMError = 'unavailable' | 'unsupported' | 'start' | 'capture' | 'encode'
  | 'empty' | 'size' | 'timeout' | 'finalize'

export interface CanvasWebMRecorderOptions {
  frame(): HTMLCanvasElement
  onRecording?(clip: CanvasWebMClip): void
  onError?(reason: CanvasWebMError): void
}

export interface CanvasWebMStartOptions {
  fps?: number
  seconds?: number
  maxWidth?: number
  maxHeight?: number
  maxBytes?: number
  videoBitsPerSecond?: number
}

interface Recording {
  recorder: MediaRecorder
  stream: MediaStream
  chunks: Blob[]
  bytes: number
  started: number
  duration: number
  raf: number
  timer: ReturnType<typeof setTimeout> | undefined
  stopTimer: ReturnType<typeof setTimeout> | undefined
  width: number
  height: number
  fps: number
  byteLimit: number
  finished: Promise<CanvasWebMClip | undefined>
  resolve(clip?: CanvasWebMClip): void
  stopping: boolean
  discarded: boolean
}

export const canvasWebMMaximumBytes = 64 * 1024 * 1024
const maxDuration = 120
const format = 'video/webm'
const clamp = (n: number, lo: number, hi: number) => Math.min(hi,Math.max(lo,n))

function option(number: number | undefined, fallback: number, maximum: number) {
  return Number.isFinite(number) ? clamp(number!,1,maximum) : fallback
}

function limitResolution(width: number, height: number, maxWidth: number, maxHeight: number) {
  const scale = Math.min(1,maxWidth/width,maxHeight/height)
  return [Math.max(2,Math.floor(width*scale/2)*2),Math.max(2,Math.floor(height*scale/2)*2)]
}

function copyFrame(source: HTMLCanvasElement, target: HTMLCanvasElement, ctx: CanvasRenderingContext2D) {
  if (!source.width || !source.height) return
  const scale = Math.min(target.width/source.width,target.height/source.height)
  const width = source.width*scale, height = source.height*scale
  ctx.fillStyle='#080c15'
  ctx.fillRect(0,0,target.width,target.height)
  ctx.drawImage(source,(target.width-width)/2,(target.height-height)/2,width,height)
}

type Element = {id: number; position: number; start: number; end: number; unknown: boolean; sizeLength: number}

function element(bytes: Uint8Array, position: number): Element | undefined {
  function read(offset: number, preserve: boolean) {
    const first = bytes[offset]
    if (!first) return
    let mask = 128, length = 1
    while (!(mask & first)) {mask >>= 1; length++}
    if (offset+length > bytes.length || (preserve && length>4)) return
    let value = preserve ? first : first & (mask-1)
    let allOnes = !preserve && value === mask-1
    for (let i=1;i<length;i++) {
      value = value*256+bytes[offset+i]
      allOnes &&= bytes[offset+i]===255
    }
    if (!Number.isSafeInteger(value) && !allOnes) return
    return {value,length,allOnes}
  }
  const id=read(position,true)
  if (!id) return
  const size=read(position+id.length,false)
  if (!size) return
  const start=position+id.length+size.length
  return {id:id.value,position,start,end:size.allOnes ? Infinity : start+size.value,
    unknown:size.allOnes,sizeLength:size.length}
}

function encodeSize(size: number, minimum: number) {
  let width = minimum
  while (size >= 2 ** (width*7) - 1) width++
  const output = new Uint8Array(width)
  for (let i=width-1;i>=0;i--) {output[i]=size%256;size=Math.floor(size/256)}
  output[0] |= 1 << (8-width)
  return output
}

/** Adds a duration to MediaRecorder's streaming WebM before playback. Only rewrites the bounded header. */
export async function addWebMDuration(blob: Blob, milliseconds: number): Promise<Blob> {
  if (!Number.isFinite(milliseconds) || milliseconds <= 0) return blob
  const head = new Uint8Array(await blob.slice(0,65536).arrayBuffer())
  const ebml = element(head,0)
  if (!ebml || ebml.id!==0x1a45dfa3) return blob
  const segment = element(head,ebml.end)
  // Leave indexed or finite-size WebM alone. Chromium canvas recordings have a streaming segment.
  if (!segment || segment.id!==0x18538067 || !segment.unknown) return blob
  for (let offset=segment.start; offset<head.length;) {
    const item=element(head,offset)
    if (!item || item.end>head.length || item.id===0x114d9b74) return blob
    if (item.id===0x1549a966) {
      let scale=1000000
      for (let i=item.start;i<item.end;) {
        const child=element(head,i)
        if (!child || child.end>item.end || child.id===0x4489 || child.id===0xbf) return blob
        if (child.id===0x2ad7b1) {
          scale=0
          for (let p=child.start;p<child.end;p++) scale=scale*256+head[p]
          if (!Number.isSafeInteger(scale) || scale<=0) return blob
        }
        i=child.end
      }
      const duration = new Uint8Array([0x44,0x89,0x88,0,0,0,0,0,0,0,0])
      new DataView(duration.buffer).setFloat64(3,milliseconds*1000000/scale,false)
      const length=encodeSize(item.end-item.start+duration.length,item.sizeLength)
      return new Blob([
        head.slice(0,item.start-item.sizeLength),length,head.slice(item.start,item.end),duration,blob.slice(item.end),
      ], {type:format})
    }
    offset=item.end
  }
  return blob
}

/** Records scene frames onto one bounded staging canvas without retaining the source canvases. */
export function createCanvasWebMRecorder({frame,onRecording,onError}: CanvasWebMRecorderOptions) {
  let current: Recording | undefined
  let disposed=false

  function release(recording: Recording, clip?: CanvasWebMClip) {
    cancelAnimationFrame(recording.raf)
    clearTimeout(recording.timer)
    clearTimeout(recording.stopTimer)
    for (const track of recording.stream.getTracks()) track.stop()
    recording.chunks.length=0
    if (current === recording) current=undefined
    recording.resolve(clip)
  }

  async function complete(recording: Recording) {
    if (recording.discarded || disposed) return
    clearTimeout(recording.stopTimer)
    recording.discarded=true
    cancelAnimationFrame(recording.raf)
    clearTimeout(recording.timer)
    for (const track of recording.stream.getTracks()) track.stop()
    if (recording.bytes === 0 || recording.duration < 35) {
      release(recording)
      onError?.('empty')
      return
    }
    let clip: CanvasWebMClip | undefined
    try {
      const raw = new Blob(recording.chunks,{type:format})
      recording.chunks.length=0
      const timed = raw.size < recording.byteLimit-32 ? await addWebMDuration(raw,recording.duration) : raw
      if (!disposed && current === recording) clip = {
        blob:timed,seconds:recording.duration/1000,width:recording.width,height:recording.height,fps:recording.fps,
      }
    } catch {
      if (!disposed) onError?.('finalize')
    } finally {
      release(recording,clip)
    }
    if (clip) onRecording?.(clip)
  }

  function fail(recording: Recording, reason: CanvasWebMError) {
    if (recording.discarded) return
    recording.discarded=true
    if (recording.recorder.state !== 'inactive') {
      try {recording.recorder.stop()} catch {/* Track teardown below is sufficient. */}
    }
    release(recording)
    if (!disposed) onError?.(reason)
  }

  function finish(recording: Recording) {
    if (recording.stopping || recording.discarded) return
    recording.stopping=true
    recording.duration=performance.now()-recording.started
    cancelAnimationFrame(recording.raf)
    clearTimeout(recording.timer)
    recording.stopTimer=setTimeout(()=>fail(recording,'timeout'),3500)
    try {
      if (recording.recorder.state === 'inactive') void complete(recording)
      else recording.recorder.stop()
    } catch {
      fail(recording,'finalize')
    }
  }

  return {
    start(options: CanvasWebMStartOptions = {}): boolean {
      if (disposed || current) return false
      if (typeof MediaRecorder==='undefined' || typeof HTMLCanvasElement==='undefined'
          || typeof HTMLCanvasElement.prototype.captureStream!=='function') {
        onError?.('unavailable')
        return false
      }
      const mimeType = ['video/webm;codecs=vp8','video/webm;codecs=vp9',format]
        .find(codec=>MediaRecorder.isTypeSupported(codec))
      if (!mimeType) {
        onError?.('unsupported')
        return false
      }
      const fps=Math.round(option(options.fps,30,60))
      const duration=option(options.seconds,maxDuration,maxDuration)
      const byteLimit=Math.floor(option(options.maxBytes,canvasWebMMaximumBytes,canvasWebMMaximumBytes))
      const maxWidth=clamp(Math.floor(option(options.maxWidth,1920,3840)),2,3840)
      const maxHeight=clamp(Math.floor(option(options.maxHeight,1080,2160)),2,2160)
      let recording: Recording | undefined
      let stream: MediaStream | undefined
      try {
        const first=frame()
        if (!first.width || !first.height) throw new Error('Empty scene frame')
        const target=document.createElement('canvas')
        const [width,height]=limitResolution(first.width,first.height,maxWidth,maxHeight)
        target.width=width
        target.height=height
        const ctx=target.getContext('2d',{alpha:false})
        if (!ctx) throw new Error('Canvas 2D unavailable')
        copyFrame(first,target,ctx)
        stream=target.captureStream(0)
        let track=stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack | undefined
        if (typeof track?.requestFrame!=='function') {
          stream.getTracks().forEach(item=>item.stop())
          stream=target.captureStream(fps)
          track=undefined
        }
        const bits = Math.round(option(options.videoBitsPerSecond,clamp(Math.round(width*height*fps*.075),500000,4100000),12000000))
        const recorder=new MediaRecorder(stream,{mimeType,videoBitsPerSecond:bits})
        let resolve!:(clip?: CanvasWebMClip)=>void
        const finished=new Promise<CanvasWebMClip | undefined>(done=>{resolve=done})
        const state: Recording={recorder,stream,chunks:[],bytes:0,started:performance.now(),duration:0,
          raf:0,timer:undefined,stopTimer:undefined,finished,resolve,stopping:false,discarded:false,width,height,fps,byteLimit}
        recording=state
        current=state
        recorder.addEventListener('dataavailable',event=>{
          if (state.discarded || !event.data.size) return
          if (state.bytes+event.data.size>byteLimit) {
            fail(state,'size')
            return
          }
          state.chunks.push(event.data)
          state.bytes+=event.data.size
        })
        recorder.addEventListener('stop',()=>{
          if (!state.duration) state.duration=performance.now()-state.started
          void complete(state)
        })
        recorder.addEventListener('error',()=>fail(state,'encode'))
        recorder.start(1000)
        track?.requestFrame()
        const period=1000/fps
        let next=state.started+period
        function capture(now: number) {
          if (state.stopping || state.discarded) return
          if (now>=next) {
            next+=period*(Math.floor((now-next)/period)+1)
            try {
              copyFrame(frame(),target,ctx!)
              track?.requestFrame()
            } catch {
              fail(state,'capture')
              return
            }
          }
          state.raf=requestAnimationFrame(capture)
        }
        state.raf=requestAnimationFrame(capture)
        state.timer=setTimeout(()=>finish(state),duration*1000)
        return true
      } catch {
        const message='start'
        if (recording) fail(recording,message)
        else {stream?.getTracks().forEach(track=>track.stop());onError?.(message)}
        return false
      }
    },
    stop(): Promise<CanvasWebMClip | undefined> {
      const recording=current
      if (!recording) return Promise.resolve(undefined)
      finish(recording)
      return recording.finished
    },
    get active(): boolean {return Boolean(current && !current.stopping && !current.discarded)},
    get elapsed(): number {
      return current ? (current.duration || performance.now()-current.started)/1000 : 0
    },
    dispose(): void {
      if (disposed) return
      disposed=true
      if (current?.discarded) release(current)
      else if (current) fail(current,'capture')
    },
  }
}
