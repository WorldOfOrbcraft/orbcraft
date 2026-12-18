import {expect,test} from 'bun:test'
import {puff} from '../../src/simulation/impactArt/plume'
import type {Quality} from '../../src/simulation/impactArt/frame'
import {softSpot,drawSpot} from '../../src/simulation/impactArt/softSpot'

const ramp=(r:number)=>[[0,[r,40,24],1],[.5,[r,40,24],.3],[1,[0,0,0],0]] as const

test('soft spots reuse their ramp across exposure and radius, release old colours and leave no opaque corners',()=>{
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,'OffscreenCanvas')
  class Target {
    constructor(readonly width:number, readonly height:number){}
    pixels?:Uint8ClampedArray
    getContext(){return {
      createImageData:(w:number,h:number)=>({data:new Uint8ClampedArray(w*h*4)}),
      putImageData:(image:{data:Uint8ClampedArray})=>{this.pixels=image.data},
    }}
  }
  const draws:number[][]=[]
  const view={globalAlpha:.8, drawImage(_source:unknown,...args:number[]){draws.push([this.globalAlpha,...args])}}
  const ctx=view as unknown as CanvasRenderingContext2D
  try {
    Object.defineProperty(globalThis,'OffscreenCanvas',{configurable:true,value:Target})
    const first=softSpot(ctx,ramp(200.5),8,.7)
    const source=first as unknown as Target
    const pixels=source.pixels!, n=source.width
    expect(pixels[3]).toBe(0)
    expect(pixels[pixels.length-1]).toBe(0)
    expect(pixels[4*(n*n/2+n/2)+3]).toBeGreaterThan(240)
    drawSpot(ctx,first,15,.5)
    expect(draws).toEqual([[.4,-15,-15,30,30]])
    expect(ctx.globalAlpha).toBe(.8)
    expect(softSpot(ctx,ramp(200.1),100,.2)).toBe(first)
    const next=softSpot(ctx,ramp(199))
    for(let i=0;i<78;i++)softSpot(ctx,ramp(i))
    expect(softSpot(ctx,ramp(200))).toBe(first)
    softSpot(ctx,ramp(90))
    expect(softSpot(ctx,ramp(200))).toBe(first)
    expect(softSpot(ctx,ramp(199))).not.toBe(next)
    expect(softSpot({...ctx},ramp(200))).not.toBe(first)
  } finally {
    if(descriptor)Object.defineProperty(globalThis,'OffscreenCanvas',descriptor)
    else Reflect.deleteProperty(globalThis,'OffscreenCanvas')
  }
})

test('the gradient fallback applies opacity once',()=>{
  const stops:string[]=[], rects:number[][]=[]
  const ctx={createRadialGradient:(...args:number[])=>{
    expect(args).toEqual([0,0,0,0,0,18])
    return {addColorStop:(_p:number,c:string)=>stops.push(c)}
  },fillRect:(...args:number[])=>rects.push(args)} as unknown as CanvasRenderingContext2D
  drawSpot(ctx,softSpot(ctx,ramp(240),18,.2),18,.2)
  expect(stops).toEqual(['rgba(240,40,24,0.200)','rgba(240,40,24,0.060)','rgba(0,0,0,0.000)'])
  expect(rects).toEqual([[-18,-18,36,36]])
})

test('the last faint shock puff does not attenuate the contact, embers or flash',()=>{
  const alpha:number[]=[]
  const recorder={
    globalAlpha:.9, setTransform(){},translate(){},rotate(){},scale(){},
    fillRect(){alpha.push(this.globalAlpha)}
  }
  const ctx=recorder as unknown as CanvasRenderingContext2D
  const q={puffsLeft:2,plumeLeft:9999} as Quality
  for(const a of [.21,.018]) {
    expect(puff(ctx,q,{} as CanvasGradient,3,5,12,.6,0,a,false,{} as DOMMatrix)).toBe(true)
    expect(ctx.globalAlpha).toBe(.9)
  }
  expect(alpha).toEqual([.21,.018])
})
