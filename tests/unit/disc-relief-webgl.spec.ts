import {expect,test} from 'bun:test'
import {chromium} from 'playwright'
import type {PlanetDisc} from '../../src/gpu/planetDiscs'

const run=process.env.ORBCRAFT_DISC_WEBGL==='1'?test:test.skip
run('WebGL2 disc relief follows east and north across spin and pitch, honours the shared budget and releases layers',async()=>{
  const module=await Bun.build({entrypoints:['src/gpu/planetDiscs.ts'],format:'esm',throw:true})
  const browser=await chromium.launch({headless:true,args:['--use-gl=angle','--use-angle='+(process.env.ORBCRAFT_DISC_ANGLE??'swiftshader'),'--enable-unsafe-swiftshader']})
  try{
    const page=await browser.newPage()
    const result=await page.evaluate(async source=>{
      const url=URL.createObjectURL(new Blob([source],{type:'text/javascript'}))
      const {createPlanetDiscs,createDiscRelief}=await import(url) as typeof import('../../src/gpu/planetDiscs')
      URL.revokeObjectURL(url)
      function canvas(w:number,h:number,color?:string){
        const c=document.createElement('canvas');c.width=w;c.height=h
        if(color){const ctx=c.getContext('2d')!;ctx.fillStyle=color;ctx.fillRect(0,0,w,h)}
        return c
      }
      const c=canvas(129,129),image=canvas(16,8,'#888888'),weather=canvas(16,8,'#000')
      // Each RGBA8 map with mips occupies 684 B. Together they leave room
      // for a 16x8 RG8 slope field (342 B), but not one of size 32x16.
      const gpu=createPlanetDiscs(c,{imageCacheBytes:1710})!
      const gl=c.getContext('webgl2')!,out=new Uint8Array(4)
      const d:PlanetDisc={x:64.5,y:64.5,radius:58,angle:0,seed:51,biome:'metal',color:'#999999',
        accent:'#888888',shadow:'#222222',atmosphere:0,surfaceImage:image,cloudImage:weather}
      const render=()=>{
        gpu.render([d],0)
        gl.readPixels(64,64,1,1,gl.RGBA,gl.UNSIGNED_BYTE,out)
        return out[0]
      }
      function ramp(axis:number,spin:number,w=16){
        const height=w/2
        return createDiscRelief({width:w,height,radiusM:height*100/Math.PI,
          samples:Int16Array.from({length:w*height},(_,i)=>axis?-30*Math.floor(i/w):30*((i+spin)%w))})
      }
      render()
      const start=performance.now()
      while(gpu.pending()){
        if(performance.now()-start>90000)throw Error('Disc shader timeout')
        await new Promise(requestAnimationFrame);render()
      }
      const differences=[]
      for(const pitch of [0,.48]) for(const spin of [0,8]) for(const axis of [0,1]){
        d.relief=ramp(axis,spin);d.angle=spin*Math.PI/8;d.pitch=pitch
        d.light=axis?[0,-1,.54]:[-1,0,.54];const lit=render()
        d.light=axis?[0,1,.54]:[1,0,.54];const dark=render()
        differences.push(lit-dark)
      }
      const last=d.relief!,before=gpu.imageUploads
      for(let i=0;i<10;i++)render()
      const steady=gpu.imageUploads
      d.relief=undefined;const plain=render()
      d.relief=ramp(1,0,32);const refused=render()
      d.relief=last;render()
      const retained=gpu.imageUploads
      gpu.releaseImage(last);render()
      const replaced=gpu.imageUploads
      gpu.dispose()
      return {differences,plain,refused,before,steady,retained,replaced,error:gl.getError()}
    },await module.outputs[0].text())
    expect(result.error).toBe(0)
    expect(Math.min(...result.differences)).toBeGreaterThan(12)
    expect(result.before).toBe(10)
    expect(result.steady).toBe(result.before)
    expect(result.refused).toBe(result.plain)
    expect(result.retained).toBe(result.before)
    expect(result.replaced).toBe(result.before+1)
  }finally{await browser.close()}
},180000)
