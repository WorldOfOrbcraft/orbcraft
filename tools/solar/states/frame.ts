const OBLIQUITY = (84381.448 / 3600) * Math.PI / 180
const c = Math.cos(OBLIQUITY), s = Math.sin(OBLIQUITY)
export const toJ2000 = (v: number[], frame: number) => {
  if (frame === 1) return v
  if (frame !== 17) throw new Error(`Unsupported SPK frame ${frame}`)
  return [v[0], c * v[1] - s * v[2], s * v[1] + c * v[2]]
}
