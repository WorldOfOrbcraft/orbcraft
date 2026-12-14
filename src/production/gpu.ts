import type {Production, Recipe} from './scene'
import {shotAt} from './timeline'

const vertex = `#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=2) in vec3 color;
uniform mat3 view;
uniform vec3 scale;
out vec3 lit;
void main() {
  vec3 xyz = (view * position) * scale.z;
  gl_Position = vec4(xyz.xy * scale.xy, -0.99 * xyz.z, 1.);
  vec3 n = view * normal;
  float sun = max(0., dot(n, vec3(-.68,.44,.586)));
  float rim = pow(max(0.,1.-xyz.z),3.) * (.13+.87*sun);
  float glint = color.b > color.r*1.5 ? 90.*pow(max(0.,dot(n,vec3(-.382,.247,.89))),60.) : 0.;
  lit = color * (.13+1.03*sqrt(sun)) + (rim*vec3(85.,149.,218.)+glint)/255.;
}`
const fragment = `#version 300 es
precision highp float;
in vec3 lit;
out vec4 pixel;
void main() {pixel = vec4(lit,1.);}`
const fullscreen = `#version 300 es
void main() {
  vec2 corner = vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.);
  gl_Position = vec4(corner,0.,1.);
}`
const space = `#version 300 es
precision highp float;
precision highp int;
uniform vec3 viewport;
uniform uint seed;
out vec4 pixel;
void main() {
  vec2 p = vec2(gl_FragCoord.x, viewport.y-gl_FragCoord.y)-.5;
  vec2 uv = (p-.5*viewport.xy)/viewport.z;
  float glow = 1./(1.+18.*abs(dot(uv,uv)-1.));
  uint h = seed ^ (uint(p.x)+uint(p.y)*uint(viewport.x));
  h = (h^(h>>16))*0x7feb352du;
  h = (h^(h>>15))*0x846ca68bu;
  h ^= h>>16;
  float star = h < 6500000u ? 35.+float(h&127u) : 0.;
  pixel = vec4((vec3(3.,7.,17.)+star+glow*vec3(10.,32.,64.))/255.,1.);
}`

function link(gl: WebGL2RenderingContext, vs: string, fs: string) {
  const program = gl.createProgram()
  if (!program) throw Error('Cannot allocate shader program')
  try {
    for (const [type,source] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]] as const) {
      const shader = gl.createShader(type)
      if (!shader) throw Error('Cannot allocate shader')
      try {
        gl.shaderSource(shader,source)
        gl.compileShader(shader)
        if (!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader) ?? 'Shader compile failed')
        gl.attachShader(program,shader)
      } finally {gl.deleteShader(shader)}
    }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program) ?? 'Shader link failed')
    return program
  } catch (error) {gl.deleteProgram(program); throw error}
}

/** Owns a dedicated canvas. Upload the immutable surface once, then only change camera uniforms. */
export function createGpuRenderer(canvas: HTMLCanvasElement, scene: Production) {
  const gl = canvas.getContext('webgl2',{antialias:true,alpha:true,premultipliedAlpha:false,preserveDrawingBuffer:true})
  if (!gl) return null
  const buffers: WebGLBuffer[] = [], programs: WebGLProgram[] = []
  const vao = gl.createVertexArray()
  if (!vao) throw Error('Cannot allocate vertex array')
  let disposed = false
  function dispose() {
    if (disposed) return
    disposed = true
    gl!.useProgram(null)
    gl!.bindVertexArray(null)
    gl!.deleteVertexArray(vao)
    buffers.forEach(b => gl!.deleteBuffer(b))
    programs.forEach(p => gl!.deleteProgram(p))
  }
  try {
    const planet = link(gl,vertex,fragment)
    programs.push(planet)
    const sky = link(gl,fullscreen,space)
    programs.push(sky)
    const {positions,normals,colors,indices} = scene.mesh
    gl.bindVertexArray(vao)
    for (const [i,data] of [positions,normals,colors,indices].entries()) {
      const buffer = gl.createBuffer()
      if (!buffer) throw Error('Cannot allocate surface buffer')
      buffers.push(buffer)
      const target = i === 3 ? gl.ELEMENT_ARRAY_BUFFER : gl.ARRAY_BUFFER
      gl.bindBuffer(target,buffer)
      gl.bufferData(target,data,gl.STATIC_DRAW)
      if (i < 3) {
        gl.enableVertexAttribArray(i)
        gl.vertexAttribPointer(i,3,i === 2 ? gl.UNSIGNED_BYTE : gl.FLOAT,i === 2,0,0)
      }
    }
    if (gl.getError() !== gl.NO_ERROR) throw Error('WebGL surface upload failed')
    const view = gl.getUniformLocation(planet,'view'), scale = gl.getUniformLocation(planet,'scale')
    const viewport = gl.getUniformLocation(sky,'viewport'), seed = gl.getUniformLocation(sky,'seed')
    const draw = (frame = 0, settings: Recipe = scene.settings) => {
      if (disposed || gl.isContextLost()) throw Error('WebGL renderer unavailable')
      const shot = shotAt(settings,frame)
      const lon = shot.longitude*Math.PI/180, lat = shot.latitude*Math.PI/180
      const a = Math.cos(lon), b = Math.sin(lon), c = Math.cos(lat), d = Math.sin(lat)
      const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, radius = Math.min(w,h)*shot.fill/2
      gl.viewport(0,0,w,h)
      gl.clearColor(0,0,0,0)
      gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT)
      if (settings.background === 'space') {
        gl.disable(gl.DEPTH_TEST)
        gl.bindVertexArray(null)
        gl.useProgram(sky)
        gl.uniform3f(viewport,w,h,radius)
        gl.uniform1ui(seed,settings.seed)
        gl.drawArrays(gl.TRIANGLES,0,3)
      }
      gl.enable(gl.DEPTH_TEST)
      gl.enable(gl.CULL_FACE)
      gl.bindVertexArray(vao)
      gl.useProgram(planet)
      gl.uniformMatrix3fv(view,false,[a,-b*d,b*c,0,c,d,-b,-a*d,a*c])
      gl.uniform3f(scale,2*radius/w,2*radius/h,1/scene.extentM)
      gl.drawElements(gl.TRIANGLES,indices.length,gl.UNSIGNED_INT,0)
    }
    return {draw,dispose}
  } catch (error) {dispose(); throw error}
}
