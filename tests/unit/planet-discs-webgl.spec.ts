import { chromium } from 'playwright'
import { expect, test } from 'bun:test'
import { join } from 'node:path'

const runWebGL = process.env.ORBCRAFT_DISC_WEBGL === '1' ? test : test.skip

runWebGL('WebGL2 disc pixels, material time, brush meridian, ring occlusion and restoration', async () => {
  const built = await Bun.build({entrypoints:['src/gpu/planetDiscs.ts'], format:'esm'})
  expect(built.success).toBe(true)
  const shaderModule = await built.outputs[0].text()
  const browser = await chromium.launch({headless: true, args: [
    '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  ]})
  try {
    const page = await browser.newPage({viewport: {width: 1152, height: 768}})
    await page.setContent('<body style="margin:0;background:#080c19"><canvas width="1152" height="768"></canvas></body>')
    const results = await page.evaluate(async code => {
      const url = URL.createObjectURL(new Blob([code], {type:'text/javascript'}))
      const {createPlanetDiscs} = await import(url) as typeof import('../../src/gpu/planetDiscs')
      URL.revokeObjectURL(url)
      const canvas = document.querySelector('canvas')!
      const app = createPlanetDiscs(canvas)
      if (!app) throw Error('WebGL2 disc renderer unavailable')
      const gl = canvas.getContext('webgl2')!
      const base = {
        x:305,y:360,radius:255,seed:41,angle:.18,biome:'ocean',
        color:'#277c92',accent:'#a6bf66',shadow:'#101d3d',atmosphere:.48,
      } as const
      const planets = [
        base,
        {...base,x:855,y:212,radius:168,seed:12,biome:'gas',color:'#a05d36',accent:'#f9d8a1',shadow:'#3f263b',rings:true,atmosphere:.4},
        {...base,x:715,y:566,radius:101,seed:29,biome:'magma',color:'#84422e',accent:'#ffd06b',shadow:'#211238',atmosphere:.25},
        {...base,x:936,y:521,radius:93,seed:15,biome:'ice',color:'#528dc3',accent:'#d2f6ff',shadow:'#23384f',atmosphere:.34},
        {...base,x:1030,y:676,radius:61,seed:124,biome:'crystal',color:'#6658bc',accent:'#f7aeed',shadow:'#29214d'},
      ] as const
      function sample(x: number, y: number) {
        const data = new Uint8Array(4)
        gl.readPixels(x,canvas.height-1-y,1,1,gl.RGBA,gl.UNSIGNED_BYTE,data)
        return Array.from(data)
      }
      function fullImage() {
        const data = new Uint8Array(canvas.width * canvas.height * 4)
        gl.readPixels(0,0,canvas.width,canvas.height,gl.RGBA,gl.UNSIGNED_BYTE,data)
        return data
      }
      function compare(a: Uint8Array, b: Uint8Array) {
        let sum = 0
        let max = 0
        let pixelsChanged = 0
        for (let i=0;i<a.length;i+=4) {
          const delta = Math.max(...[0,1,2,3].map(j=>Math.abs(a[i+j]-b[i+j])))
          sum += delta
          max = Math.max(max,delta)
          pixelsChanged += Number(delta > 0)
        }
        return {max,mean:sum/(a.length/4),pixelsChanged}
      }

      app.render(planets,1.3)
      const first = fullImage()
      const preview = document.createElement('canvas')
      preview.width = canvas.width
      preview.height = canvas.height
      const composite = preview.getContext('2d')!
      composite.fillStyle = '#080c19'
      composite.fillRect(0,0,preview.width,preview.height)
      composite.drawImage(canvas,0,0)
      const image = preview.toDataURL('image/png')
      const exterior = sample(10,10)
      const interior = sample(305,360)
      app.render(planets,1.3)
      const replay = compare(first,fullImage())
      const brush = {...base,angle:0,biome:'desert',atmosphere:0,seed:13} as const
      const paint = {...brush,strokes:[{lon:0,lat:0,radius:.15,color:'#ff0000',strength:1,mode:'paint'}]} as const
      app.render([paint],0)
      const center = sample(305,360)
      app.render([{...paint,angle:Math.PI}],0)
      const rotated = sample(305,360)
      app.render([brush],0)
      const staticTerrain = fullImage()
      app.render([brush],260)
      const staticTime = compare(staticTerrain,fullImage())

      const ring = planets[1]
      app.render([{...ring,rings:false}],0)
      const opposite = (d: number) => [ring.x,ring.y-d] as const
      const ringlessFront = sample(...opposite(135))
      const ringlessBack = sample(...opposite(-135))
      const gasA = fullImage()
      app.render([{...ring,rings:false}],93)
      const gasTime = compare(gasA,fullImage())
      app.render([ring],0)
      const front = sample(...opposite(135))
      const back = sample(...opposite(-135))

      const lose = gl.getExtension('WEBGL_lose_context')
      if (!lose) throw Error('Test requires WEBGL_lose_context')
      const lost = new Promise(resolve => canvas.addEventListener('webglcontextlost',resolve,{once:true}))
      lose.loseContext()
      await lost
      const restored = new Promise(resolve => canvas.addEventListener('webglcontextrestored',resolve,{once:true}))
      await new Promise(resolve => setTimeout(resolve, 100))
      lose.restoreContext()
      await restored
      app.render(planets,1.3)
      const recovery = compare(first,fullImage())
      const error = gl.getError()
      app.dispose()
      return {image, exterior, interior, center, rotated, staticTime, replay, gasTime, recovery, error, front, back, ringlessFront, ringlessBack}
    },shaderModule)
    const {image, ...measurements} = results
    console.log(measurements)
    if (process.env.ORBCRAFT_DISC_SCREENSHOT_DIR) {
      await Bun.write(join(process.env.ORBCRAFT_DISC_SCREENSHOT_DIR,'planets.png'),Buffer.from(image.split(',')[1],'base64'))
    }
    expect(results.error).toBe(0)
    expect(results.exterior[3]).toBe(0)
    expect(results.interior[3]).toBe(255)
    expect(results.center[0]).toBeGreaterThan(results.center[1]*3)
    expect(results.rotated[0]).toBeLessThan(results.center[0]*.8)
    expect(results.replay.pixelsChanged).toBe(0)
    expect(results.recovery.pixelsChanged).toBe(0)
    expect(results.staticTime.pixelsChanged).toBe(0)
    expect(results.gasTime.pixelsChanged).toBeGreaterThan(100)
    expect(results.front).not.toEqual(results.ringlessFront)
    expect(results.back).toEqual(results.ringlessBack)
  } finally {
    await browser.close()
  }
}, 30000)
