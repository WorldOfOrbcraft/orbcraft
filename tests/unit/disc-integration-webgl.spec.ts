import {readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {expect, test} from 'bun:test'
import {chromium} from 'playwright'
import type {PlanetDisc} from '../../src/gpu/planetDiscs'

const angle = process.env.ORBCRAFT_DISC_ANGLE || 'swiftshader'
const runWebGL = process.env.ORBCRAFT_DISC_WEBGL === '1' ? test : test.skip

runWebGL('planet discs integrate natural shading, pitch, strokes and live PlanetForces', async () => {
  const built = await Bun.build({entrypoints: ['src/gpu/planetDiscs.ts','src/simulation/forces.ts'], format: 'esm'})
  if (!built.success) throw new AggregateError(built.logs,'Test bundle failed')
  const code = await Promise.all(built.outputs.map(output=>output.text()))
  const earth = 'public/packs/solar/surfaces/earth/'
  code.push(readFileSync(earth + '512.webp').toString('base64'), gunzipSync(readFileSync(earth + 'water-512.u8.gz')).toString('base64'))
  const browser = await chromium.launch({
    headless: true, args: ['--use-gl=angle',`--use-angle=${angle}`,'--enable-unsafe-swiftshader'],
  })
  try {
    const page = await browser.newPage()
    await page.setContent('<canvas width="864" height="440"></canvas>')
    const result = await page.evaluate(async ([discs,models,webp,mask])=>{
      async function load<T>(source:string):Promise<T> {
        const url = URL.createObjectURL(new Blob([source],{type:'text/javascript'}))
        try {return await import(url) as T} finally {URL.revokeObjectURL(url)}
      }
      const {createPlanetDiscs} = await load<typeof import('../../src/gpu/planetDiscs')>(discs)
      const {createPlanetForces,createAdvectedForces} = await load<typeof import('../../src/simulation/forces')>(models)
      const canvas = document.querySelector('canvas')!
      const gl = canvas.getContext('webgl2',{
        alpha:true,premultipliedAlpha:true,antialias:false,depth:false,stencil:false,preserveDrawingBuffer:true,
      })!
      if (!gl) throw Error('Test requires WebGL2')
      // Keep the actual shaders, but control when the renderer may observe their completion.
      // This also covers browsers that compile synchronously and omit the extension.
      const extension = gl.getExtension.bind(gl), programParameter = gl.getProgramParameter.bind(gl)
      let nativeParallel = extension('KHR_parallel_shader_compile')
      const completion = nativeParallel?.COMPLETION_STATUS_KHR ?? 0x91b1
      let holdCompletion = true
      gl.getExtension = ((name:string) => {
        if (name !== 'KHR_parallel_shader_compile') return extension(name)
        // Restoration resets the enabled extensions, even on the same JS context.
        // Re-enable it before querying the real COMPLETION_STATUS_KHR again.
        nativeParallel = extension('KHR_parallel_shader_compile')
        return nativeParallel ?? {COMPLETION_STATUS_KHR:completion}
      }) as typeof gl.getExtension
      gl.getProgramParameter = (program,parameter)=>parameter === completion
        ? !holdCompletion && (!nativeParallel || programParameter(program,parameter))
        : programParameter(program,parameter)
      const liveTextures = new Set<WebGLTexture>(), livePrograms = new Set<WebGLProgram>()
      const createTexture = gl.createTexture.bind(gl), deleteTexture = gl.deleteTexture.bind(gl)
      const createProgram = gl.createProgram.bind(gl), deleteProgram = gl.deleteProgram.bind(gl)
      gl.createTexture = ()=>{const texture = createTexture(); if (texture) liveTextures.add(texture);return texture}
      gl.deleteTexture = texture=>{if (texture) liveTextures.delete(texture);deleteTexture(texture)}
      gl.createProgram = ()=>{const program = createProgram(); if (program)livePrograms.add(program);return program}
      gl.deleteProgram = program=>{if (program) livePrograms.delete(program);deleteProgram(program)}
      const drawn = new Set<string>(), programs = new WeakMap<WebGLProgram,string>()
      const drawArrays = gl.drawArrays.bind(gl)
      gl.drawArrays = (mode,first,count)=>{
        const program = gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram
        if (!programs.has(program)) programs.set(program,['uPitch','uStrokeCount','ocFieldClock']
          .filter(name=>gl.getUniformLocation(program,name)).join(','))
        drawn.add(programs.get(program)!)
        drawArrays(mode,first,count)
      }
      const app = createPlanetDiscs(canvas)
      if (!app) throw Error('Disc renderer unavailable')
      const {width,height} = canvas
      const tick = ()=>new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()))
      async function settle(scene:PlanetDisc[]) {
        // SwiftShader's synthetic completion is immediate once released. On
        // D3D11 the driver also has a real background compiler queue.
        const deadline=performance.now()+45000
        for (let i=0;nativeParallel ? performance.now()<deadline : i<120;i++) {
          app!.render(scene,1.25)
          if (!app!.pending())return
          await tick()
        }
        throw Error('Disc compilation did not settle')
      }
      async function draw(scene:PlanetDisc[]) {
        await settle(scene)
        const data = new Uint8Array(width*height*4)
        gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,data)
        return data
      }
      const DEG = Math.PI/180
      // Body-fixed lon/lat to visible pixel, undoing yaw and pitch; z<0 is below the limb.
      function position(d:PlanetDisc,lon:number,lat:number) {
        const n = {x:Math.sin(lon*DEG)*Math.cos(lat*DEG),y:Math.sin(lat*DEG),z:Math.cos(lon*DEG)*Math.cos(lat*DEG)}
        const c = Math.cos(d.angle), s = Math.sin(d.angle), cp = Math.cos(d.pitch ?? 0), sp = Math.sin(d.pitch ?? 0)
        const x = c*n.x-s*n.z, z = s*n.x+c*n.z
        return {x:d.x+d.radius*x,y:d.y-d.radius*(cp*n.y-sp*z),depth:sp*n.y+cp*z}
      }
      const pixelOffset = (x:number,y:number)=>((height-1-y)*width+x)*4
      function pixelDifference(a:Uint8Array,b:Uint8Array,x:number,y:number) {
        const i = pixelOffset(x,y)
        return Math.max(...[0,1,2,3].map(k=>Math.abs(a[i+k]-b[i+k])))
      }
      function box(a:Uint8Array,b:Uint8Array,x:number,y:number,r:number) {
        let sum = 0, changed = 0, exact = 0
        for (let j=Math.round(y)-r;j<=Math.round(y)+r;j++)for(let i=Math.round(x)-r;i<=Math.round(x)+r;i++){
          const delta = pixelDifference(a,b,i,j)
          sum+=delta
          changed+=Number(delta>3)
          exact+=Number(delta>0)
        }
        return {mean:sum/(2*r+1)**2,changed,exact}
      }
      const ice:PlanetDisc = {x:405,y:220,radius:115,seed:42,angle:.31,pitch:55*DEG,biome:'ice',natural:true,atmosphere:0,
        color:'#7fa7cc',accent:'#def6ff',shadow:'#344776',light:[0,.1,1]}
      const lon=38,lat=55
      const paint = {lon,lat,color:'#ff1e13',radius:.087,strength:1,mode:'paint'} as const
      const warm = createPlanetForces({width:256,height:128,material:'ice'})
      if (!warm.apply({kind:'heat',lon,lat,radiusDeg:8,strength:3}))throw Error('Heat event rejected')
      const field = {forces:warm,mode:'ice',seconds:1.25} as const

      // Drop a requested variant immediately; compiling work must still retire with no target.
      app.render([{...ice,field,strokes:[paint]}],1.25)
      const pendingAtDeparture = app.pending()
      app.render([],1.25)
      const pendingWithoutTarget = app.pending()
      holdCompletion = false
      await settle([])
      const pendingAfterDeparture = app.pending()
      const emptyError = gl.getError()
      const fieldAndStroke = await draw([{...ice,field,strokes:[paint]}])
      const icePlain=await draw([ice]), iceField=await draw([{...ice,field}]), icePaint=await draw([{...ice,strokes:[paint]}])
      const aimed=position(ice,lon,lat), away=position(ice,-38,-18)
      const hidden={...ice,pitch:-ice.pitch!}
      const hiddenPoint=position(hidden,lon,lat)
      const hiddenBase=await draw([hidden]), hiddenStroke=await draw([{...hidden,strokes:[paint]}])
      const hiddenField=await draw([{...hidden,field}])
      const turned={...ice,angle:ice.angle+.47}, turnedPoint=position(turned,lon,lat)
      const turnedBase=await draw([turned]), turnedPaint=await draw([{...turned,strokes:[paint]}])
      const turnedField=await draw([{...turned,field}])

      const furnace=createAdvectedForces({width:128,height:64,material:'star'})
      const wind=createAdvectedForces({width:128,height:64,material:'gas'})
      furnace.apply({kind:'heat',lon:-27,lat:8,radiusDeg:17,strength:2})
      furnace.apply({kind:'storm',lon:25,lat:-12,radiusDeg:21,strength:1})
      wind.apply({kind:'storm',lon:8,lat:16,radiusDeg:22,strength:2})
      for(let i=0;i<8;i++){wind.step(.03); furnace.step(.03)}
      const star:PlanetDisc={x:122,y:220,radius:58,seed:6,angle:0,pitch:-.2,biome:'magma',emissive:true,atmosphere:0,
        color:'#bd5522',accent:'#ffe2a9',shadow:'#7b230f'}
      const gas:PlanetDisc={x:700,y:220,radius:68,seed:19,angle:.1,pitch:.21,biome:'gas',natural:true,atmosphere:.3,rings:true,
        color:'#d8b080',accent:'#fff1bf',shadow:'#7f492c'}
      const starField:PlanetDisc={...star,field:{forces:furnace,mode:'star',seconds:1.25}}
      const gasField:PlanetDisc={...gas,field:{forces:wind,mode:'gas',seconds:1.25}}
      const starOn=await draw([starField]), starOff=await draw([star])
      const gasOn=await draw([gasField]), gasOff=await draw([gas])
      const mixed=await draw([starField,ice,gasField])
      const reversed=await draw([gasField,ice,starField])
      // A loaded Earth uses both the static water mask (gloss) and dynamic water plane
      // (slope and breakers). Drawing the field must not replace the mask, even at rest.
      const bytes=(encoded:string)=>Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))
      const image=await createImageBitmap(new Blob([bytes(webp)],{type:'image/webp'}))
      const surfaceWater={width:512,height:256,data:bytes(mask)}
      const sea=createPlanetForces({width:128,height:64,material:'ocean'})
      const earth:PlanetDisc={...ice,angle:-130*DEG,pitch:0,light:[0,0,1],biome:'ocean',radius:148,
        opaqueSurface:true,requireSurfaceImage:true,surfaceImage:image,surfaceWater,
        field:{forces:sea,mode:'ocean',seconds:0}}
      const dry:PlanetDisc={...earth,surfaceWater:{...surfaceWater,data:new Uint8Array(512*256)}}
      const calm=await draw([earth]), dryCalm=await draw([dry])
      if (!sea.apply({kind:'impact',lon:-122,lat:5,radiusDeg:8,strength:1.6}))throw Error('Impact rejected')
      sea.step(1/30)
      const wave=await draw([earth])
      const current=gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram
      const units=['surfaceImage','surfaceWater','ocFieldA','ocFieldB','ocFieldC'].map(name=>{
        const location=gl.getUniformLocation(current,name)
        if (!location) throw Error('Expected active sampler '+name)
        return gl.getUniform(current,location) as number
      })
      const dryWave=await draw([dry])
      const waveAgain=await draw([earth])
      const compareSea=(a:Uint8Array,b:Uint8Array)=>box(a,b,earth.x,earth.y,145)
      const water={units,calm:compareSea(calm,dryCalm).changed,active:compareSea(wave,dryWave).changed,
        impact:compareSea(calm,wave).changed,repeat:compareSea(wave,waveAgain).exact,fallbacks:app.waterMaskFallbacks}
      const nonFallback=[...drawn]
      const resourcesBeforeLoss={textures:liveTextures.size,programs:livePrograms.size}
      const beforeLostError=gl.getError()
      const lose=gl.getExtension('WEBGL_lose_context')
      if (!lose) throw Error('Test requires WEBGL_lose_context')
      const lost=new Promise<void>(resolve=>canvas.addEventListener('webglcontextlost',()=>resolve(),{once:true}))
      lose.loseContext()
      await lost
      // The WebGL implementation owns and discards the lost context's objects.
      liveTextures.clear()
      livePrograms.clear()
      const lostPending=app.pending()
      const restored=new Promise<void>(resolve=>canvas.addEventListener('webglcontextrestored',()=>resolve(),{once:true}))
      await new Promise(resolve=>setTimeout(resolve,60))
      lose.restoreContext()
      await restored
      const restoredPixels=await draw([starField,ice,gasField])
      const mixedDelta = (a:Uint8Array,b:Uint8Array) => [
        box(a,b,star.x,star.y,113).exact,box(a,b,ice.x,ice.y,122).exact,box(a,b,gas.x,gas.y,138).exact,
      ]
      const restoredCombined=await draw([{...ice,field,strokes:[paint]}])
      const recoveredCombined=box(restoredCombined,fieldAndStroke,ice.x,ice.y,130).exact
      const restoredWater=compareSea(wave,await draw([earth])).exact
      image.close()
      const restoreError=gl.getError()
      app.dispose()
      app.dispose()
      return {
        water,restoredWater,nativeParallel:Boolean(nativeParallel),pendingAtDeparture,pendingWithoutTarget,pendingAfterDeparture,lostPending,disposedPending:app.pending(),
        errors:[emptyError,beforeLostError,restoreError,gl.getError()],nonFallback,
        texturesAfterDispose:liveTextures.size,programsAfterDispose:livePrograms.size,resourcesBeforeLoss,
        aimedDepth:aimed.depth,hiddenDepth:hiddenPoint.depth,
        cpuHeat:warm.sample(lon,lat)?.heat,cpuAway:warm.sample(-38,-18)?.heat,
        stroke:box(icePaint,icePlain,aimed.x,aimed.y,4).mean,
        field:box(iceField,icePlain,aimed.x,aimed.y,5).mean,
        visibleField:box(iceField,icePlain,ice.x,ice.y,112).changed,
        away:box(iceField,icePlain,away.x,away.y,5).mean,
        hiddenStroke:box(hiddenStroke,hiddenBase,ice.x,ice.y,112).changed,
        hiddenField:box(hiddenField,hiddenBase,ice.x,ice.y,112).changed,
        turnedStroke:box(turnedPaint,turnedBase,turnedPoint.x,turnedPoint.y,4).mean,
        turnedField:box(turnedField,turnedBase,turnedPoint.x,turnedPoint.y,5).mean,
        starDelta:box(starOn,starOff,star.x,star.y,57).changed,
        gasDelta:box(gasOn,gasOff,gas.x,gas.y,67).changed,
        isolated:[box(mixed,starOn,star.x,star.y,113).exact,box(mixed,icePlain,ice.x,ice.y,122).exact,
          box(mixed,gasOn,gas.x,gas.y,138).exact],
        reverse:mixedDelta(reversed,mixed),recovered:mixedDelta(restoredPixels,mixed),recoveredCombined,
      }
    },code)
    console.log(JSON.stringify(result))
    expect(result.errors).toEqual([0,0,0,0])
    expect(new Set(result.water.units).size).toBe(result.water.units.length)
    expect(result.water.calm).toBeGreaterThan(100)
    expect(result.water.active).toBeGreaterThan(100)
    expect(result.water.impact).toBeGreaterThan(100)
    expect(result.water.fallbacks).toBe(0)
    expect(result.water.repeat).toBe(0)
    expect(result.restoredWater).toBe(0)
    expect(result.nonFallback).toContain('uPitch,uStrokeCount,ocFieldClock')
    expect(result.pendingAtDeparture && result.pendingWithoutTarget).toBe(true)
    expect(result.pendingAfterDeparture || result.lostPending || result.disposedPending).toBe(false)
    expect(result.resourcesBeforeLoss.textures).toBeGreaterThanOrEqual(6)
    expect(result.resourcesBeforeLoss.programs).toBeGreaterThan(1)
    expect(result.texturesAfterDispose).toBe(0)
    expect(result.programsAfterDispose).toBe(0)
    expect(result.aimedDepth).toBeGreaterThan(.75)
    expect(result.hiddenDepth).toBeLessThan(-.25)
    expect(result.cpuHeat).toBeGreaterThan(.55)
    expect(result.cpuAway).toBe(0)
    expect(result.stroke).toBeGreaterThan(18)
    expect(result.field).toBeGreaterThan(8)
    expect(result.away).toBeLessThan(1)
    expect(result.hiddenStroke).toBe(0)
    // Finite differences sample slightly past the limb. Their footprint must disappear at the pixel scale.
    expect(result.hiddenField).toBeLessThan(Math.max(3,result.visibleField*.01))
    expect(result.turnedStroke).toBeGreaterThan(18)
    expect(result.turnedField).toBeGreaterThan(8)
    expect(result.starDelta).toBeGreaterThan(100)
    expect(result.gasDelta).toBeGreaterThan(100)
    expect(result.isolated).toEqual([0,0,0])
    expect(result.reverse).toEqual([0,0,0])
    expect(result.recovered).toEqual([0,0,0])
    expect(result.recoveredCombined).toBe(0)
  } finally {
    await browser.close()
  }
},angle === 'swiftshader' ? 120000 : 240000)
