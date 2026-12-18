import {expect,test} from 'bun:test'
import {chromium} from 'playwright'
import type {PlanetDisc} from '../../src/gpu/planetDiscs'

const run=process.env.ORBCRAFT_DISC_WEBGL==='1'?test:test.skip
run('WebGL2 natural shadow traverses colour and cloud maps, surviving spin and clearing between frames',async()=>{
  const module=await Bun.build({entrypoints:['src/gpu/planetDiscs.ts'],format:'esm',throw:true})
  const browser=await chromium.launch({headless:true,args:['--use-gl=angle','--use-angle='+(process.env.ORBCRAFT_DISC_ANGLE??'swiftshader'),'--enable-unsafe-swiftshader']})
  try{
    const page=await browser.newPage()
    const result=await page.evaluate(async source=>{
      const url=URL.createObjectURL(new Blob([source],{type:'text/javascript'}))
      const {createPlanetDiscs,createEclipseField,eclipseVisibility}=await import(url) as typeof import('../../src/gpu/planetDiscs')
      URL.revokeObjectURL(url)
      function canvas(w:number,h:number,color?:string){
        const c=document.createElement('canvas');c.width=w;c.height=h
        if(color){const ctx=c.getContext('2d')!;ctx.fillStyle=color;ctx.fillRect(0,0,w,h)}
        return c
      }
      const c=canvas(129,129),image=canvas(16,8,'#888888'),weather=canvas(16,8,'#bfbfbf')
      const gpu=createPlanetDiscs(c)!
      const gl=c.getContext('webgl2')!,out=new Uint8Array(4)
      const d:PlanetDisc={x:64.5,y:64.5,radius:58,angle:0,seed:51,biome:'metal',light:[0,0,1],color:'#999999',
        accent:'#888888',shadow:'#222222',atmosphere:0,surfaceImage:image,cloudImage:weather}
      const render=()=>{
        gpu.render([d],0)
        gl.readPixels(64,64,1,1,gl.RGBA,gl.UNSIGNED_BYTE,out)
        return out[0]
      }
      render()
      const start=performance.now()
      while(gpu.pending()){
        if(performance.now()-start>90000)throw Error('Disc shader timeout')
        await new Promise(requestAnimationFrame);render()
      }
      const sun={x:0,y:0,z:1,angularRadius:.00465}
      const sweep:number[]=[],fractions:number[]=[]
      const bright=render()
      const heights=[0,.06,.11,.19,.24,.265,.31,.40,.47,.58,.68]
      for(const x of heights){
        d.eclipse=createEclipseField(1,sun,[{x,y:0,z:51,radius:.29}])
        sweep.push(render())
        fractions.push(eclipseVisibility(d.eclipse!,0,0,1))
      }
      d.angle=2.5;d.pitch=.8
      d.eclipse=createEclipseField(1,sun,[{x:0,y:0,z:51,radius:.29}])
      const spun=render()
      d.eclipse=undefined
      const restored=render()
      const transit=[-.5,.5].map(x=>{
        d.eclipse=createEclipseField(1,{x:0,y:0,z:1000,radius:2},[{x,y:0,z:10,radius:.165}])
        render()
        return [35,93].map(px=>{gl.readPixels(px,64,1,1,gl.RGBA,gl.UNSIGNED_BYTE,out);return out[0]})
      })
      d.eclipse=createEclipseField(1,sun,[{x:0,y:0,z:51,radius:.29}])
      d.lens={center:[0,0,-3],x:64.5,y:64.5,focal:190,axes:[[0,0,-1],[0,1,0],[1,0,0]]}
      const near=render()
      d.eclipse=undefined
      const uncovered=render()
      gpu.dispose()
      return {sweep,fractions,bright,spun,restored,transit,near,uncovered,error:gl.getError()}
    },await module.outputs[0].text())
    console.log('Solar disc transit',JSON.stringify(result))
    expect(result.error).toBe(0)
    expect(result.bright).toBeGreaterThan(105)
    expect(result.sweep[0]).toBeLessThan(result.bright*.25)
    expect(result.sweep.at(-1)).toBe(result.bright)
    expect(result.restored).toBe(result.bright)
    for(let i=1;i<result.sweep.length;i++){
      expect(result.sweep[i]).toBeGreaterThanOrEqual(result.sweep[i-1])
      if(result.fractions[i]>result.fractions[i-1]+.05)expect(result.sweep[i]).toBeGreaterThan(result.sweep[i-1]+1)
    }
    expect(new Set(result.sweep).size).toBeGreaterThan(6)
    expect(result.spun).toBe(result.sweep[0])
    expect(result.near).toBeLessThan(result.uncovered*.25)
    expect(result.transit[0][0]).toBeLessThan(result.transit[0][1]*.25)
    expect(result.transit[1][1]).toBeLessThan(result.transit[1][0]*.25)
  }finally{await browser.close()}
},180000)
