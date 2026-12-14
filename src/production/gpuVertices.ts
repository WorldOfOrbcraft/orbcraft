// Compact vertex layout shared by the WebGL2 and WebGPU production renderers: 16 bytes a vertex instead of 27.
//   bytes 0–7   position x, y, z as snorm16 over the surface extent, w = 32767 (1.0)
//   bytes 8–11  normal as an octahedral snorm16 pair
//   bytes 12–15 albedo r, g, b as unorm8, a = 255
// Indices are uint16 when every index fits, else uint32. The source surface is not modified.
import type {Surface} from './scene'

export const COMPACT_STRIDE = 16

export interface CompactSurface {
  vertices: ArrayBuffer
  indices: Uint16Array | Uint32Array
  count: number
  /** Metres per snorm unit (1.0) of position: the surface extent. */
  extentM: number
}

const snorm = (v: number) => Math.round(Math.max(-1, Math.min(1, v)) * 32767)

/** Octahedral encoding of a unit vector into two snorm16 values, written at `out[i]`, `out[i + 1]`. */
export function octEncode(x: number, y: number, z: number, out: Int16Array, i: number) {
  const l1 = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1
  let u = x / l1, v = y / l1
  if (z < 0) {
    const t = u
    u = (1 - Math.abs(v)) * (t >= 0 ? 1 : -1)
    v = (1 - Math.abs(t)) * (v >= 0 ? 1 : -1)
  }
  out[i] = snorm(u)
  out[i + 1] = snorm(v)
}

/** The unit vector of an octahedral snorm16 pair, as the shaders decode it. */
export function octDecode(a: number, b: number): [number, number, number] {
  let x = Math.max(-1, a / 32767), y = Math.max(-1, b / 32767)
  const z = 1 - Math.abs(x) - Math.abs(y), t = Math.max(-z, 0)
  x += x >= 0 ? -t : t
  y += y >= 0 ? -t : t
  const l = Math.hypot(x, y, z)
  return [x / l, y / l, z / l]
}

export function compactSurface(mesh: Surface, extentM: number): CompactSurface {
  const {positions: p, normals: n, colors, indices} = mesh, count = p.length / 3
  if (!(extentM > 0) || !Number.isFinite(extentM)) throw RangeError('Invalid surface extent')
  const vertices = new ArrayBuffer(count * COMPACT_STRIDE)
  const s16 = new Int16Array(vertices), u8 = new Uint8Array(vertices), k = 1 / extentM
  for (let i = 0, t = 0; i < count; i++, t += 3) {
    const w = i * 8
    s16[w] = snorm(p[t] * k)
    s16[w + 1] = snorm(p[t + 1] * k)
    s16[w + 2] = snorm(p[t + 2] * k)
    s16[w + 3] = 32767
    octEncode(n[t], n[t + 1], n[t + 2], s16, w + 4)
    const c = i * 16 + 12
    u8[c] = colors[t]
    u8[c + 1] = colors[t + 1]
    u8[c + 2] = colors[t + 2]
    u8[c + 3] = 255
  }
  return {vertices, indices: count <= 65536 ? Uint16Array.from(indices) : indices, count, extentM}
}

/** GLSL of `vec3 orbcraftOctDecode(vec2 e)` for snorm-normalised attributes. */
export const glslOct = `vec3 orbcraftOctDecode(vec2 e){vec3 n=vec3(e,1.-abs(e.x)-abs(e.y));float t=max(-n.z,0.);
n.xy+=vec2(n.x>=0.?-t:t,n.y>=0.?-t:t);return normalize(n);}
`
/** WGSL of the same decoder. */
export const wgslOct = `fn orbcraftOctDecode(e:vec2f)->vec3f{var n=vec3f(e,1.-abs(e.x)-abs(e.y));let t=max(-n.z,0.);
n.x+=select(t,-t,n.x>=0.);n.y+=select(t,-t,n.y>=0.);return normalize(n);}
`
