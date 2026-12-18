/** Scalar counterparts of GLSL built-ins for software shading. */
export const clamp = (v: number, lo: number, hi: number) => v < lo ? lo : v > hi ? hi : v
export const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}
export const mix = (a: number, b: number, t: number) => a + (b - a) * t
