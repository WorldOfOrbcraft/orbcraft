import {expect, test} from 'bun:test'
import {chromium} from 'playwright'
import {discFragment} from '../../src/gpu/discs/shaders'
import {naturalFragment} from '../../src/gpu/discs/natural'
import {discFootprint} from '../../src/gpu/discs/footprint'
import {lensShader} from '../../src/gpu/discs/lens'
import {GLOBE_EXPLICIT_FOOTPRINT, globeSampler} from '../../src/gpu/globeSampler'

const runWebGL = process.env.ORBCRAFT_DISC_WEBGL === '1' ? test : test.skip
const angle = process.env.ORBCRAFT_DISC_ANGLE ?? 'swiftshader'

test('disc samplers take their footprint from re-projection, set inside coverage only when an image is bound', () => {
  const sources = [discFragment(false), discFragment(true)]
  for (const strokes of [false, true]) for (const field of [false, true]) for (const mapped of [false, true])
    sources.push(naturalFragment(strokes, field, mapped))
  for (const source of sources) {
    // The explicit switch precedes the first sampler, so no disc sampler compiles its derivative branch.
    const define = source.indexOf(GLOBE_EXPLICIT_FOOTPRINT)
    expect(define).toBeGreaterThan(0)
    expect(define).toBeLessThan(source.indexOf('vec4 surfaceImageSample('))
    // Outside the samplers' preprocessor-disabled branch there is no screen derivative at all.
    let rest = source
    for (const slot of ['surfaceImage', 'cloudImage', 'discRelief'] as const) rest = rest.replace(globeSampler(slot), '')
    expect(rest).not.toMatch(/\b(?:dFdx|dFdy|fwidth)\b/)
    expect(source).toContain(discFootprint)
    // The footprint is computed inside the coverage branch, behind a uniform image test, before any sample.
    const branch = source.indexOf('if (cover > .0) {')
    const call = source.indexOf('ocViewFootprint(', branch)
    expect(branch).toBeGreaterThan(0)
    expect(call).toBeGreaterThan(branch)
    expect(call).toBeLessThan(source.indexOf('ocSurface(', branch))
    expect(source.slice(source.lastIndexOf('if (', call), call)).toMatch(/hasSurfaceImage/)
  }
  // The field material keeps its call site and arguments.
  expect(naturalFragment(false, true)).toContain('ocFieldSurface(n, water, albedo, slope, spec, rough);')
  // Without the switch (three.js), the sampler differentiates its input in the caller's uniform control flow.
  expect(globeSampler('surfaceImage')).toContain('vec3 ex=dFdx(n),ey=dFdy(n);')
})

runWebGL('disc image gradients: repeatable, seam and pole safe, equal to screen derivatives in uniform flow', async () => {
  const built = await Bun.build({entrypoints: ['src/gpu/planetDiscs.ts'], format: 'esm'})
  if (!built.success) throw new AggregateError(built.logs, 'Test bundle failed')
  const code = await built.outputs[0].text()
  const browser = await chromium.launch({headless: true, args: [
    '--use-gl=angle', `--use-angle=${angle}`, '--enable-unsafe-swiftshader', '--disable-gpu-program-cache', '--disable-gpu-shader-disk-cache',
  ]})
  try {
    const page = await browser.newPage()
    await page.setContent('<body></body>')
    const result = await page.evaluate(async ({code, shaders}) => {
      const url = URL.createObjectURL(new Blob([code], {type: 'text/javascript'}))
      const {createPlanetDiscs} = await import(url) as typeof import('../../src/gpu/planetDiscs')
      URL.revokeObjectURL(url)
      type Disc = import('../../src/gpu/planetDiscs').PlanetDisc
      const W = 480, H = 360, TW = 1024, TH = 512
      // Mip-sensitive two-texel checker; caps beyond 55 degrees are solid green.
      const pattern = (shift: number) => {
        const element = document.createElement('canvas')
        element.width = TW; element.height = TH
        const paint = element.getContext('2d')!
        const data = paint.createImageData(TW, TH)
        for (let y = 0; y < TH; y++) for (let x = 0; x < TW; x++) {
          const u = (x + shift) % TW, lat = 90 - (y + .5) * 180 / TH, o = 4 * (y * TW + x)
          const cap = Math.abs(lat) > 55
          const odd = ((u >> 1) + (y >> 1)) & 1
          const ramp = Math.round(60 + 120 * u / TW)
          data.data.set(cap ? [40, 200, 60, 255] : odd ? [210, 50, ramp, 255] : [50, ramp, 210, 255], o)
        }
        paint.putImageData(data, 0, 0)
        return element
      }
      const clouds = (shift: number) => {
        const element = document.createElement('canvas')
        element.width = 512; element.height = 256
        const paint = element.getContext('2d')!
        paint.fillStyle = '#000'; paint.fillRect(0, 0, 512, 256)
        paint.fillStyle = '#fff'
        for (const x of [(30 + shift) % 512, (30 + shift) % 512 - 512]) paint.fillRect(x, 100, 40, 50)
        return element
      }
      const relief = (shift: number) => {
        const width = 256, height = 128, slopes = new Uint8Array(width * height * 2)
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
          const u = (x + shift) % width
          slopes.set([128 + Math.round(40 * Math.sin(u * .3)), 128 + Math.round(40 * Math.cos(y * .4))], 2 * (y * width + x))
        }
        return {width, height, slopes}
      }
      const images = [0, TW / 2].map(shift => ({surface: pattern(shift), cloud: clouds(shift / 2), relief: relief(shift / 4)}))
      const scene = (half: number, extra: Partial<Disc> = {}): Disc[] => {
        const {surface, cloud, relief: map} = images[half]
        const turn = half ? 0 : Math.PI
        return [
          {x: 125, y: 125, radius: 110, seed: 3, angle: turn, pitch: .5, biome: 'ocean', color: '#2776b5', accent: '#9cd7e2',
            shadow: '#183e75', natural: true, surfaceImage: surface, cloudImage: cloud, relief: map, light: [0, 0, 1], atmosphere: 0, ...extra},
          {x: 360, y: 95, radius: 80, seed: 5, angle: turn, biome: 'desert', color: '#b7593c', accent: '#e9a478', shadow: '#6f3028',
            surfaceImage: surface, light: [0, 0, 1], atmosphere: 0, ...extra},
          {x: 0, y: 0, radius: 1, seed: 7, angle: turn + .3, biome: 'ice', color: '#7fa7cc', accent: '#def6ff', shadow: '#344776',
            natural: true, surfaceImage: surface, light: [0, 0, 1], atmosphere: 0,
            lens: {center: [.15, .2, -3.6], x: 360, y: 285, focal: 260, axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]]}, ...extra},
        ]
      }
      const canvas = () => {
        const element = document.createElement('canvas')
        element.width = W; element.height = H
        document.body.append(element)
        return element
      }
      const target = canvas()
      const discs = createPlanetDiscs(target)!
      const gl = target.getContext('webgl2')!
      const debug = gl.getExtension('WEBGL_debug_renderer_info')
      const renderer = debug ? String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)) : 'unknown'
      const pixels = (context: WebGL2RenderingContext) => {
        const data = new Uint8Array(W * H * 4)
        context.readPixels(0, 0, W, H, context.RGBA, context.UNSIGNED_BYTE, data)
        return data
      }
      const draw = (bodies: Disc[], target = discs, context = gl) => {
        if (!target.render(bodies, 1.25) || target.pending()) throw Error('Disc frame did not draw with its final programs')
        return pixels(context)
      }
      // Hardware drivers finish the natural variants in the background; compare only final programs.
      const settle = async (bodies: Disc[], target = discs) => {
        for (const begin = performance.now(); !(target.render(bodies, 1.25) && !target.pending());) {
          if (performance.now() - begin > 300_000) throw Error('Disc programs did not settle')
          await new Promise(resolve => requestAnimationFrame(resolve))
        }
      }
      const compare = (a: Uint8Array, b: Uint8Array, region?: (x: number, y: number) => boolean) => {
        let bytes = 0, over2 = 0, peak = 0
        for (let i = 0; i < a.length; i++) {
          const p = i >> 2, x = p % W, y = H - 1 - Math.floor(p / W)
          if (region && !region(x, y)) continue
          const d = Math.abs(a[i] - b[i])
          if (d) bytes++
          if (d > 2) over2++
          peak = Math.max(peak, d)
        }
        return {bytes, over2, peak}
      }

      // The same frame, drawn again in this context and in a second one.
      await settle([...scene(0), ...scene(0).map(body => body.natural ? {...body, opaqueSurface: true} : body)])
      const frame = draw(scene(0))
      const repeats = [draw(scene(0)), draw(scene(0)), draw(scene(0))].map(again => compare(frame, again))
      const twinCanvas = canvas()
      const twin = createPlanetDiscs(twinCanvas)!
      await settle(scene(0), twin)
      const twinFrame = draw(scene(0), twin, twinCanvas.getContext('webgl2')!)
      twin.dispose()
      // Each body alone, so a stale footprint from a neighbour cannot hide.
      const alone = scene(0).map(body => compare(frame, draw([body]), (x, y) => {
        if (body.lens) return x >= 240 && y >= 180
        return Math.hypot(x + .5 - body.x, y + .5 - body.y) < body.radius + 2
      }))

      // Date line: seam at the centre of each disc, or behind, with the image turned half a revolution. The
      // visible surface is the same texels, so any seam footprint error shows up as a column of difference.
      const behind = draw(scene(1))
      const seam = compare(frame, behind)
      const seamColumn = compare(frame, behind, (x, y) => Math.abs(x + .5 - 360) < 3 && Math.abs(y + .5 - 95) < 75)

      // Pole: the pitched natural disc shows its north pole at (125, 125 - 110 cos .5); the cap is solid green.
      let capPixels = 0, capGreen = 0, interiorDark = 0
      const poleY = 125 - 110 * Math.cos(.5)
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const o = 4 * ((H - 1 - y) * W + x), r = frame[o], g = frame[o + 1], b = frame[o + 2]
        if (Math.hypot(x + .5 - 125, y + .5 - poleY) < 18 && Math.hypot(x + .5 - 125, y + .5 - 125) < 105) {
          capPixels++
          if (g > 1.5 * Math.max(r, b)) capGreen++
        }
        if (Math.hypot(x + .5 - 125, y + .5 - 125) < 100 && r + g + b < 30) interiorDark++
      }

      // Natural with the procedural ground under an opaque map versus the mapped program.
      const opaque = compare(frame, draw(scene(0).map(body => body.natural ? {...body, opaqueSurface: true} : body)))

      // Explicit footprint versus hardware derivatives in uniform control flow (the three.js path), same sphere.
      const probe = (explicit: boolean) => {
        const vs = gl.createShader(gl.VERTEX_SHADER)!, fs = gl.createShader(gl.FRAGMENT_SHADER)!
        gl.shaderSource(vs, shaders.vertex)
        gl.shaderSource(fs, (explicit ? shaders.explicit : shaders.derivative))
        gl.compileShader(vs); gl.compileShader(fs)
        const program = gl.createProgram()!
        gl.attachShader(program, vs); gl.attachShader(program, fs); gl.linkProgram(program)
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getShaderInfoLog(fs) || gl.getProgramInfoLog(program) || 'link')
        gl.useProgram(program)
        const texture = gl.createTexture()
        gl.activeTexture(gl.TEXTURE0)
        gl.bindTexture(gl.TEXTURE_2D, texture)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, images[0].surface)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
        gl.generateMipmap(gl.TEXTURE_2D)
        gl.uniform1i(gl.getUniformLocation(program, 'surfaceImage'), 0)
        gl.uniform1f(gl.getUniformLocation(program, 'hasSurfaceImage'), 1)
        gl.uniform3f(gl.getUniformLocation(program, 'uDisc'), 240, 180, 150)
        gl.uniform3f(gl.getUniformLocation(program, 'uLens'), 0, 0, 0)
        gl.uniform2f(gl.getUniformLocation(program, 'uTurn'), Math.PI, .6)
        gl.viewport(0, 0, W, H)
        gl.disable(gl.BLEND); gl.disable(gl.SCISSOR_TEST)
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        gl.drawArrays(gl.TRIANGLES, 0, 3)
        const data = pixels(gl)
        gl.deleteProgram(program); gl.deleteShader(vs); gl.deleteShader(fs); gl.deleteTexture(texture)
        return data
      }
      const derivative = probe(false), explicit = probe(true), explicitAgain = probe(true)
      const inside = (x: number, y: number) => Math.hypot(x + .5 - 240, H - y - .5 - 180) < 140
      const uniformFlow = {all: compare(derivative, explicit, inside), repeat: compare(explicit, explicitAgain)}
      discs.dispose()
      return {renderer, repeats, twin: compare(frame, twinFrame), alone, seam, seamColumn, cap: {capPixels, capGreen, interiorDark},
        opaque, uniformFlow}
    }, {code, shaders: probeShaders()})
    console.log(JSON.stringify(result))
    for (const repeat of result.repeats) expect(repeat.bytes).toBe(0)
    for (const body of result.alone) expect(body.bytes).toBe(0)
    // A seam error would put tens of steps into a whole column; rotation rounding stays within a few.
    expect(result.seamColumn.peak).toBeLessThanOrEqual(8)
    expect(result.seam.over2).toBeLessThan(400)
    expect(result.cap.capPixels).toBeGreaterThan(300)
    expect(result.cap.capGreen).toBe(result.cap.capPixels)
    expect(result.cap.interiorDark).toBe(0)
    // Re-projection agrees with hardware derivatives away from the limb, and repeats exactly.
    expect(result.uniformFlow.repeat.bytes).toBe(0)
    expect(result.uniformFlow.all.over2).toBeLessThan(.01 * 4 * Math.PI * 140 * 140)
    expect(result.opaque.over2).toBeLessThan(400)
  } finally {
    await browser.close()
  }
}, 600_000)

function probeShaders() {
  const vertex = `#version 300 es
void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(2.*p-1.,0.,1.);}`
  const body = (explicit: boolean) => `#version 300 es
precision highp float;
${explicit ? GLOBE_EXPLICIT_FOOTPRINT : ''}uniform vec3 uDisc;
uniform vec2 uTurn;
${globeSampler('surfaceImage')}
${lensShader}
${discFootprint}
out vec4 fragColor;
vec3 toBody(vec3 v){
  float c=cos(uTurn.x),s=sin(uTurn.x),cp=cos(uTurn.y),sp=sin(uTurn.y);
  vec3 t=vec3(v.x,cp*v.y+sp*v.z,cp*v.z-sp*v.y);
  return vec3(c*t.x+s*t.z,t.y,c*t.z-s*t.x);
}
void main(){
  vec2 p=ocDiscPoint();
  float depth=sqrt(max(0.,1.-dot(p,p)));
  vec3 view=ocNormal(depth),n=toBody(view);
${explicit ? '  vec3 ex,ey;ocViewFootprint(view,depth,ex,ey);ocGlobeDx=toBody(ex);ocGlobeDy=toBody(ey);\n' : ''}  fragColor=vec4(surfaceImageSample(n).rgb,1.);
}`
  return {vertex, derivative: body(false), explicit: body(true)}
}
