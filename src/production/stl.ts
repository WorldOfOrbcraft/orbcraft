import type {Production} from './scene'

/** Binary STL has no unit metadata. Default output uses the same metre coordinates as the GLB. */
export function stl(scene: Production, unitsPerMetre = 1) {
  if (!Number.isFinite(unitsPerMetre) || unitsPerMetre <= 0) throw RangeError('Invalid STL scale')
  const {positions:p,indices} = scene.mesh
  const data = new Uint8Array(84 + indices.length/3*50), view = new DataView(data.buffer)
  view.setUint32(80,indices.length/3,true)
  let at = 84
  function write(value: number) {
    if (!Number.isFinite(Math.fround(value))) throw RangeError('STL coordinate overflow')
    view.setFloat32(at,value,true)
    at += 4
  }
  for (let i = 0; i < indices.length; i += 3) {
    const a = 3*indices[i], b = 3*indices[i+1], c = 3*indices[i+2]
    const u = p[b]-p[a], v = p[b+1]-p[a+1], w = p[b+2]-p[a+2]
    const l = p[c]-p[a], m = p[c+1]-p[a+1], k = p[c+2]-p[a+2]
    const x = v*k-w*m, y = w*l-u*k, z = u*m-v*l, length = Math.hypot(x,y,z)
    write(x/length); write(y/length); write(z/length)
    for (let j = i; j < i+3; j++) {
      const v = indices[j]*3
      write(p[v]*unitsPerMetre); write(p[v+1]*unitsPerMetre); write(p[v+2]*unitsPerMetre)
    }
    at += 2
  }
  return data
}
