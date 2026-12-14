import type {Production, Recipe} from './scene'

export function frameCount(r: Recipe) {return Math.max(1, Math.round(r.fps*r.seconds))}

/** Orthographic software rasterizer. Frame zero is the still. The loop endpoint is excluded. */
export function render(scene: Production, frame = 0, width = scene.settings.width, height = scene.settings.height) {
  const {settings: r, mesh: {positions: p, colors, normals, indices}} = scene
  const count = frameCount(r)
  if (!Number.isInteger(frame) || frame < 0 || frame >= count) throw RangeError('Frame outside timeline')
  if (![width,height].every(v => Number.isInteger(v) && v > 0 && v <= 4096)) throw RangeError('Invalid frame dimensions')
  const out = new Uint8ClampedArray(width*height*4)
  const depth = new Float32Array(width*height).fill(-Infinity)
  const projected = new Float32Array(p.length), light = new Float32Array(p.length)
  const lon = (r.longitude + 360*r.turns*frame/count)*Math.PI/180, lat = r.latitude*Math.PI/180
  const a = Math.cos(lon), b = Math.sin(lon), c = Math.cos(lat), d = Math.sin(lat)
  const radius = Math.min(width,height)*r.fill/2, scale = radius/scene.extentM
  if (r.background === 'space') {
    let state = r.seed|0
    for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i += 4) {
      state = (Math.imul(state,1664525)+1013904223)|0
      const u = (x-width/2)/radius, v = (y-height/2)/radius
      const glow = 1/(1+18*Math.abs(u*u+v*v-1))
      const star = (state>>>0) < 6500000 ? 35+(state&127) : 0
      out[i] = 3+star+glow*10
      out[i+1] = 7+star+glow*32
      out[i+2] = 17+star+glow*64
      out[i+3] = 255
    }
  }
  for (let i = 0; i < p.length; i += 3) {
    const z = b*p[i]+a*p[i+2], nz = b*normals[i]+a*normals[i+2]
    const x = a*normals[i]-b*normals[i+2], y = c*normals[i+1]-d*nz, front = d*normals[i+1]+c*nz
    projected[i] = width/2+scale*(a*p[i]-b*p[i+2])
    projected[i+1] = height/2-scale*(c*p[i+1]-d*z)
    projected[i+2] = scale*(d*p[i+1]+c*z)
    const sun = Math.max(0,-.68*x+.44*y+.586*front)
    const shade = .13+1.03*Math.sqrt(sun)
    const rim = Math.pow(Math.max(0,1-projected[i+2]/radius),3)*(.13+.87*sun)
    const glint = colors[i+2] > colors[i]*1.5 ? 90*Math.pow(Math.max(0,-.382*x+.247*y+.89*front),60) : 0
    light[i] = colors[i]*shade+rim*85+glint
    light[i+1] = colors[i+1]*shade+rim*149+glint
    light[i+2] = colors[i+2]*shade+rim*218+glint
  }
  for (let k = 0; k < indices.length; k += 3) {
    const i = indices[k]*3, j = indices[k+1]*3, h = indices[k+2]*3
    const x0 = projected[i], y0 = projected[i+1]
    const dx = projected[j]-x0, dy = projected[j+1]-y0, ex = projected[h]-x0, ey = projected[h+1]-y0
    const area = dx*ey-dy*ex
    if (area >= 0) continue
    const left = Math.max(0,Math.floor(x0+Math.min(0,dx,ex))), right = Math.min(width,Math.ceil(x0+Math.max(0,dx,ex)))
    const top = Math.max(0,Math.floor(y0+Math.min(0,dy,ey))), bottom = Math.min(height,Math.ceil(y0+Math.max(0,dy,ey)))
    for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
      const rx = x+.5-x0, ry = y+.5-y0
      const u = (rx*ey-ry*ex)/area, v = (ry*dx-rx*dy)/area, w = 1-u-v
      if (u < -1e-7 || v < -1e-7 || w < -1e-7) continue
      const at = y*width+x
      const z = w*projected[i+2]+u*projected[j+2]+v*projected[h+2]
      if (z <= depth[at]) continue
      depth[at] = z
      for (let ch = 0; ch < 3; ch++) out[at*4+ch] = w*light[i+ch]+u*light[j+ch]+v*light[h+ch]
      out[at*4+3] = 255
    }
  }
  return out
}

export function quad(scene: Production, size = 384) {
  if (!Number.isInteger(size) || size < 16 || size > 2048) throw RangeError('Invalid tile size')
  const sheet = new Uint8ClampedArray(size*size*16)
  for (const [index, [heading, latitude]] of [[0,0],[90,0],[180,0],[0,90]].entries()) {
    const settings = {...scene.settings, longitude: scene.settings.longitude+heading, latitude}
    const tile = render({...scene,settings},0,size,size)
    for (let y = 0; y < size; y++) sheet.set(tile.subarray(y*size*4,(y+1)*size*4), ((index>>1)*size*2+2*y+index%2)*size*4)
  }
  return sheet
}
