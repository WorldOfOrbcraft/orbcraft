// Measures src/geodesy/earthLighting.ts on a pack against dense truth from verify.py, and the jumps at every
// segment seam. rtk bun tools/solar/lighting/measure.ts <earth.bin> <dense.json>
import {readFileSync} from 'node:fs'
import {createEarthLighting, readEarthLightingHeader} from '../../../src/geodesy/earthLighting'

type Rec = {utcMs:number, sun:[number, number], moon:[number, number], illuminated:number, sunDistanceKm:number, moonDistanceKm:number, eop:string}
const [binPath, densePath] = process.argv.slice(2)
if (!binPath || !densePath) throw new Error('usage: measure.ts <earth.bin> <dense.json>')
const file = readFileSync(binPath)
const data = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer
const header = readEarthLightingHeader(data)
const light = createEarthLighting(data)
const records = (JSON.parse(readFileSync(densePath, 'utf8')) as {records:Rec[]}).records

const R = Math.PI / 180
function separation([l1, p1]:[number, number], [l2, p2]:[number, number]) {
  const a = [Math.cos(p1 * R) * Math.cos(l1 * R), Math.cos(p1 * R) * Math.sin(l1 * R), Math.sin(p1 * R)]
  const b = [Math.cos(p2 * R) * Math.cos(l2 * R), Math.cos(p2 * R) * Math.sin(l2 * R), Math.sin(p2 * R)]
  const c = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
  return Math.atan2(Math.hypot(c[0], c[1], c[2]), a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / R
}
const stats:Record<string, {n:number, sun:number, moon:number, lit:number, sunKm:number, moonKm:number}> = {}
for (const r of records) {
  const s = stats[r.eop] ??= {n: 0, sun: 0, moon: 0, lit: 0, sunKm: 0, moonKm: 0}
  const v = light(r.utcMs)
  s.n++
  s.sun = Math.max(s.sun, separation(v.sun, r.sun))
  s.moon = Math.max(s.moon, separation(v.moon, r.moon))
  s.lit = Math.max(s.lit, Math.abs(v.illuminated - r.illuminated))
  s.sunKm = Math.max(s.sunKm, Math.abs(v.sunDistanceKm - r.sunDistanceKm))
  s.moonKm = Math.max(s.moonKm, Math.abs(v.moonDistanceKm - r.moonDistanceKm))
}
// Seams: at the UTC instant of each segment boundary, the step from 1 ms before to 1 ms after, less the step over
// the 2 ms before it (the real motion, mostly the Earth's rotation): what the seam adds.
const leaps = header.leapSeconds
const utcOf = (tt:number) => {
  let ms = 946728000000 + (tt - 32.184 - 37) * 1000
  for (let k = 0; k < 2; k++) {
    let dat = 0
    for (const [start, sec] of leaps) if (ms >= start) dat = sec
    ms = 946728000000 + (tt - 32.184 - dat) * 1000
  }
  return ms
}
const seams:Record<string, {count:number, maxDeg:number, maxKm:number}> = {}
for (const name of ['sun', 'moon'] as const) {
  const b = header.bodies[name]
  const out = seams[name] = {count: 0, maxDeg: 0, maxKm: 0}
  for (let i = 1; i < b.segments; i++) {
    const at = utcOf(header.ttStart + i * b.segmentSeconds)
    if (at - 1 < header.range[0] || at + 1 > header.range[1]) continue
    const p = light(at - 3)[name], a = light(at - 1)[name], c = light(at + 1)[name]
    const pd = light(at - 3)[`${name}DistanceKm`], ad = light(at - 1)[`${name}DistanceKm`], cd = light(at + 1)[`${name}DistanceKm`]
    out.count++
    out.maxDeg = Math.max(out.maxDeg, separation([2 * a[0] - p[0], 2 * a[1] - p[1]], c))
    out.maxKm = Math.max(out.maxKm, Math.abs(2 * ad - pd - cd))
  }
}
const t0 = performance.now()
let sink = 0
for (let i = 0; i < 100000; i++) sink += light(header.range[0] + i * 15e6).sun[0]
const perCallUs = (performance.now() - t0) * 1000 / 100000
console.log(JSON.stringify({bytes: data.byteLength, samples: records.length, byEop: stats, seams, perCallMicroseconds: +perCallUs.toFixed(3), sink: Number.isFinite(sink)}, null, 1))
