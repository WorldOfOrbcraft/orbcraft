// Runs the GLSL inverses of `/gpu` in headless Chromium (WebGL 2, ANGLE on SwiftShader: 32-bit floats as a GPU has
// them) and holds each pixel to d3's inverse (`invertPoint` of `createProjection`, in doubles). Shared by
// gpu-inverse-0158.spec.ts and the table of docs/glsl-0158.md (`bun tests/unit/gpu-inverse-harness.ts`).
import {chromium} from 'playwright'
import {createProjection, invertPoint, fitZoom, normalizeCamera, registerProjection} from '../../src/core/projection.ts'
import {inverseShader, inverseUniforms, glslInverseIds, loadGlslInverse} from '../../src/gpu/index.ts'
import {definition as azimuthalEqualArea} from '../../src/projections/by-id/azimuthal-equal-area.ts'
import {definition as azimuthalEquidistant} from '../../src/projections/by-id/azimuthal-equidistant.ts'
import {definition as stereographic} from '../../src/projections/by-id/stereographic.ts'
import {definition as gnomonic} from '../../src/projections/by-id/gnomonic.ts'
import {definition as mollweide} from '../../src/projections/by-id/mollweide.ts'

for (const definition of [azimuthalEqualArea, azimuthalEquidistant, stereographic, gnomonic, mollweide]) registerProjection(definition)
// The maps of 0.18.0 (docs/proj-0180.md), each from its own module.
for (const id of glslInverseIds.slice(10)) registerProjection((await import(`../../src/projections/by-id/${id}.ts`)).definition)

export {glslInverseIds}
const RAD = Math.PI / 180

const page = `<!doctype html><canvas id=c></canvas><script>
const gl = document.getElementById('c').getContext('webgl2')
if (!gl.getExtension('EXT_color_buffer_float')) throw Error('No float render target')
// Whether a fragment shader of the source compiles and links in WebGL 1 (GLSL ES 1.00) or 2 (3.00); the log if not.
// One WebGL 1 context for every call: Chromium keeps 16 at most and loses the oldest, gl, beyond (seventeen maps since 0.18.0).
let gl1 = null
window.compiles = (source, version) => {
  const context = version === 1 ? gl1 ??= document.createElement('canvas').getContext('webgl') : gl
  const head = version === 1 ? 'precision highp float;\\n' : '#version 300 es\\nprecision highp float;\\nout vec4 o;\\n'
  const vertex = version === 1 ? 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}' : '#version 300 es\\nin vec2 a;void main(){gl_Position=vec4(a,0.,1.);}'
  const fragment = head + 'uniform vec3 screen;uniform vec2 origin;uniform mat3 rotation;\\n' + source.text + 'void main(){vec2 l;vec3 d;bool b=' + source.calls + ';' + (version === 1 ? 'gl_FragColor' : 'o') + '=vec4(b?1.:0.);}'
  const program = context.createProgram()
  for (const [type, text] of [[context.VERTEX_SHADER, vertex], [context.FRAGMENT_SHADER, fragment]]) {
    const s = context.createShader(type); context.shaderSource(s, text); context.compileShader(s)
    if (!context.getShaderParameter(s, context.COMPILE_STATUS)) return context.getShaderInfoLog(s) || 'not compiled'
    context.attachShader(program, s)
  }
  context.linkProgram(program)
  return context.getProgramParameter(program, context.LINK_STATUS) ? true : context.getProgramInfoLog(program)
}
window.render = (source, width, height, cases) => {
  const compile = (type, text) => {const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s) + text); return s}
  const program = gl.createProgram()
  gl.attachShader(program, compile(gl.VERTEX_SHADER, '#version 300 es\\nin vec2 a;void main(){gl_Position=vec4(a,0.,1.);}'))
  gl.attachShader(program, compile(gl.FRAGMENT_SHADER, '#version 300 es\\nprecision highp float;\\nuniform vec3 screen;uniform vec2 origin;uniform mat3 rotation;uniform vec2 size;out vec4 o;\\n' + source +
    'void main(){vec2 lonLat;vec2 pixel=vec2(gl_FragCoord.x,size.y-gl_FragCoord.y);o=orbcraftInverse(pixel,screen,origin,rotation,lonLat)?vec4(lonLat,1.,0.):vec4(0.);}'))
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program))
  gl.useProgram(program)
  const buffer = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
  const texture = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, texture)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, width, height, 0, gl.RGBA, gl.FLOAT, null)
  const framebuffer = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer)
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
  gl.viewport(0, 0, width, height)
  const at = name => gl.getUniformLocation(program, name), out = []
  for (const u of cases) {
    gl.uniform3fv(at('screen'), u.screen); gl.uniform2fv(at('origin'), u.origin); gl.uniformMatrix3fv(at('rotation'), false, u.rotation); gl.uniform2f(at('size'), width, height)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    const pixels = new Float32Array(width * height * 4)
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, pixels)
    let text = ''; const bytes = new Uint8Array(pixels.buffer)
    for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768))
    out.push(btoa(text))
  }
  return out
}
</script>`

/**
 * A browser with the page of `render`; close it with `.close()`. Without a headless Chromium that Playwright can launch
 * this throws, and the spec fails: it is never skipped (docs/glsl-0158.md, "Without a browser").
 */
type Uniforms = ReturnType<typeof inverseUniforms>
type ProjectionId = import('../../src/core/types').ProjectionId
type Measurement = {
  id: ProjectionId; camera: import('../../src/core/types').Camera; zoom: string | number; width: number
  both: number; pixelError: number; degreeError: number; mismatches: number; mismatchReach: number
  worst: {column: number; row: number; lon: number; lat: number; expected: [number, number]} | null
}
declare global {
  interface Window {
    render(source: string, width: number, height: number, cases: Uniforms[]): string[]
    compiles(source: {text: string; calls: string}, version: number): true | string | null
  }
}
export async function openRenderer() {
  let browser
  try {
    browser = await chromium.launch()
  } catch (error) {
    throw new Error(`gpu-inverse tests need headless Chromium with WebGL 2 (Playwright's chromium-headless-shell); install it with \`bunx playwright install chromium-headless-shell\`. These tests fail rather than skip without it (docs/glsl-0158.md). Playwright said: ${String(error instanceof Error ? error.message : error).split('\n')[0]}`)
  }
  const tab = await browser.newPage()
  await tab.setContent(page)
  return {
    async render(source: string, width: number, height: number, cases: Uniforms[]) {
      const encoded = await tab.evaluate(([s, w, h, c]) => window.render(s, w, h, c), [source, width, height, cases] as const)
      return encoded.map((text: string) => new Float32Array(Uint8Array.from(Buffer.from(text, 'base64')).buffer))
    },
    compiles: (text: string, calls: string, version: number) => tab.evaluate(([t, c, v]) => window.compiles({text: t, calls: c}, v), [text, calls, version] as const),
    close: () => browser.close(),
    renderer: () => tab.evaluate(() => {const gl = document.querySelector<HTMLCanvasElement>('#c')!.getContext('webgl2')!; return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info')!.UNMASKED_RENDERER_WEBGL)}),
  }
}

const cameras = [[0, 0], [100, 35], [-150, -60], [30, 85], [179.9, -10]]

/**
 * Holds the shader of `id` to d3 at each camera and zoom in a viewport of `width` × `height` CSS pixels ('fit': the
 * zoom at which the world fills it). Pixels where one draws and the other does not are counted by their distance in
 * pixels to the nearest pixel where d3's answer differs (their distance to the outline); where both draw, the error
 * in pixels (to where d3 projects the shader's point) and in degrees (to d3's point).
 */
export async function measure(renderer: Awaited<ReturnType<typeof openRenderer>>, id: ProjectionId, zooms: (string | number)[], {width = 128, height = 96} = {}) {
  const inverse = await loadGlslInverse(id)
  const source = inverseShader(inverse!)
  const cases = [], settings: ({ camera: import("../../src/index").Camera; zoom: string | number; })[] = []
  for (const [longitude, latitude] of cameras) for (const z of zooms) {
    const zoom = z === 'fit' ? fitZoom(id, {width, height}) : Number(z)
    const camera = normalizeCamera({longitude, latitude, zoom}, id, {min: -10, max: 40})
    settings.push({camera, zoom: z})
    cases.push(inverseUniforms(inverse!, camera, {width, height}))
  }
  const outputs = await renderer.render(source, width, height, cases)
  const results: Measurement[] = []
  outputs.forEach((pixels, index: number) => {
    const {camera, zoom} = settings[index], viewport = {width, height}
    const projection = createProjection(id, camera, viewport)
    const truth = new Array(width * height)
    for (let row = 0; row < height; row++) for (let column = 0; column < width; column++) {
      const point = invertPoint(projection, id, [column + .5, row + .5])
      truth[row * width + column] = point && [point[0], point[1]]
    }
    let pixelError = 0, degreeError = 0, both = 0, mismatches = 0, mismatchReach = 0, worst = null
    for (let row = 0; row < height; row++) for (let column = 0; column < width; column++) {
      // readPixels counts rows from the bottom.
      const k = ((height - 1 - row) * width + column) * 4, drawn = pixels[k + 2] === 1, expected = truth[row * width + column]
      if (drawn !== !!expected) {
        mismatches++
        let reach = Infinity
        for (let r = 1; r < 64 && reach === Infinity; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
          const y = row + dy, x = column + dx
          if (y < 0 || y >= height || x < 0 || x >= width) continue
          if (!!truth[y * width + x] === drawn) reach = Math.min(reach, r)
        }
        mismatchReach = Math.max(mismatchReach, reach)
        continue
      }
      if (!drawn) continue
      both++
      const lon = pixels[k], lat = pixels[k + 1]
      const at = projection([lon, lat])
      const e = Math.hypot(at![0] - column - .5, at![1] - row - .5)
      const [l0, p0] = expected
      const cosine = Math.sin(lat * RAD) * Math.sin(p0 * RAD) + Math.cos(lat * RAD) * Math.cos(p0 * RAD) * Math.cos((lon - l0) * RAD)
      const sine = Math.hypot(Math.cos(lat * RAD) * Math.sin((lon - l0) * RAD), Math.cos(p0 * RAD) * Math.sin(lat * RAD) - Math.sin(p0 * RAD) * Math.cos(lat * RAD) * Math.cos((lon - l0) * RAD))
      const d = Math.atan2(sine, cosine) / RAD
      if (!(e <= pixelError)) {pixelError = e; worst = {column, row, lon, lat, expected}}
      if (d > degreeError) degreeError = d
    }
    results.push({id, camera, zoom, width, both, pixelError, degreeError, mismatches, mismatchReach, worst})
  })
  return results
}

/** The runs of docs/glsl-0158.md: every zoom of createProjection in a small viewport, and the outline in a large one. */
export const tableRuns = [{zooms: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14], width: 128, height: 96}, {zooms: ['fit', 0, 1, 2], width: 400, height: 300}]

if (import.meta.main) {
  const renderer = await openRenderer()
  console.log(await renderer.renderer())
  console.log('| id | px, zoom 0 / 4 / 8 / 12 / 14 | largest px | largest ° | pixels drawn by one only | farthest of them from the outline |')
  for (const id of process.argv.slice(2).length ? process.argv.slice(2) : glslInverseIds) {
    const started = performance.now(), results: Measurement[] = []
    for (const run of tableRuns) results.push(...await measure(renderer, id as ProjectionId, run.zooms, run))
    const small = (z: number) => Math.max(...results.filter(r => r.zoom === z && r.width === 128).map(r => r.pixelError))
    const max = (key: 'pixelError' | 'degreeError' | 'mismatchReach') => Math.max(...results.map(r => r[key]))
    console.log(`| ${id} | ${[0, 4, 8, 12, 14].map(z => small(z).toPrecision(2)).join(' / ')} | ${max('pixelError').toPrecision(3)} | ${max('degreeError').toPrecision(3)} | ${results.reduce((s, r) => s + r.mismatches, 0)} of ${results.reduce((s, r) => s + r.both + r.mismatches, 0)} | ${max('mismatchReach')} | ${((performance.now() - started) / 1000).toFixed(1)} s`)
  }
  await renderer.close()
}
