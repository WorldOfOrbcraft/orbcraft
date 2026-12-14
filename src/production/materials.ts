const palettes = {
  archipelago: [0x071c42, 0x075580, 0x38b0b3, 0xecd79b, 0x72a77e, 0x315f55, 0x997c63, 0xe8eff3],
  basalt: [0x180e22, 0x7e2224, 0xff782c, 0xffc35c, 0x873a2b, 0x48282d, 0x74534b, 0xc7b2a0],
  ice: [0x0b1646, 0x20539f, 0x74cbef, 0xc0fafa, 0x7bb6da, 0x607dba, 0xbac9f1, 0xffffff],
}
const stops = [-5000,-1200,-1,0,320,1450,2450,4000]
export function paint(out: Uint8Array, i: number, name: keyof typeof palettes, elevation: number) {
  const palette = palettes[name]
  let k = 1
  while (k < stops.length - 1 && elevation > stops[k]) k++
  const t = Math.max(0, Math.min(1, (elevation - stops[k-1]) / (stops[k] - stops[k-1])))
  for (let c = 0; c < 3; c++) {
    const shift = 16 - 8*c
    out[i+c] = ((palette[k-1] >> shift) & 255) * (1-t) + ((palette[k] >> shift) & 255) * t
  }
}
