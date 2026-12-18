import {createForcePublisher, createForceReader, forceTransfers, type ForceFrame, type WaterPlanes} from '../../src/simulation/forceFrames'
import {createPlanetForces} from '../../src/simulation/planetForces'
import {packWaterPlane} from '../../src/gpu/waterResponse'

// docs/sim-0290.md, section 7: bytes and time of one water update through the worker publisher and the main-thread
// reader, for the 0.28 packet and the three proposals of docs/perf-0280.md. Same solver states for every variant.
//
//   bun tests/realism/water-planes-0290.ts [--updates 240] [--width 512]
const arg = (name: string, fallback: string) => {const at = process.argv.indexOf(name); return at > 0 ? process.argv[at + 1] : fallback}
const updates = Number(arg('--updates', '240')), W = Number(arg('--width', '512')), H = W / 2

// A 4 km ocean with a continent (so there are coasts, dry cells and shoaling), struck by a tsunami and an impact.
const elevation = new Float32Array(W * H)
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const lon = x / W * 360 - 180, lat = 90 - (y + .5) / H * 180
  elevation[y * W + x] = Math.hypot(lon - 20, lat) < 30 ? 600 - 25 * Math.hypot(lon - 20, lat) : -4000
}
function surface() {
  const forces = createPlanetForces({width: W, height: H, material: 'ocean', elevation})
  forces.apply({kind: 'tsunami', lon: -25, lat: 5, radiusDeg: 8, strength: .6})
  forces.apply({kind: 'impact', lon: 60, lat: -20, radiusDeg: 4, strength: .8})
  return forces
}
type Variant = {name: string, water?: WaterPlanes, quantize?: boolean, reuse?: boolean}
const variants: Variant[] = [
  {name: '0.28 packet (speed + jump, buffers reused)'},
  {name: 'proposal 3 off: no buffer reuse', reuse: false},
  {name: 'proposal 2: speed and jump as float16', quantize: true},
  {name: "proposal 1: jump only (foam), {speed: false}", water: {speed: false}},
  {name: 'proposal 1: neither plane', water: {speed: false, jump: false}},
]
const sorted = (t: number[]) => [...t].sort((a, b) => a - b)
const median = (t: number[]) => sorted(t)[Math.floor(t.length / 2)], p95 = (t: number[]) => sorted(t)[Math.floor(t.length * .95)]

/** Foam and slope planes as the renderer packs them, from a frame's own planes. */
function pack(frame: ForceFrame) {
  const target = new Float32Array(W * H * 4), columns = Int32Array.from({length: W}, (_, i) => i), rows = Int32Array.from({length: H}, (_, i) => i)
  packWaterPlane(target, columns, rows, frame)
  return target
}
const f16 = (a: Float32Array) => {const h = new Float16Array(a.length); h.set(a); return h}

type Run = {v: Variant, forces: ReturnType<typeof surface>, publish: ReturnType<typeof createForcePublisher>, reader: ReturnType<typeof createForceReader>,
  returned: ArrayBuffer[], bytes: number[], times: number[], allocations: number, worstSpeed: number, worstJump: number, foamCells: number, foamDiff: number}
const runs: Run[] = variants.map(v => ({v, forces: surface(), publish: createForcePublisher(), reader: createForceReader(), returned: [], bytes: [], times: [],
  allocations: 0, worstSpeed: 0, worstJump: 0, foamCells: 0, foamDiff: 0}))
const warm = 20
// Every update steps all surfaces to the same state, then runs the variants in a rotating order.
for (let k = 0; k < updates + warm; k++) {
  for (const r of runs) r.forces.step(1 / 30)
  const frames = new Map<Run, ForceFrame>()
  for (let o = 0; o < runs.length; o++) {
    const r = runs[(o + k) % runs.length], v = r.v
    const t = performance.now(), before = r.returned.length
    const packet = r.publish(r.forces, v.reuse === false ? [] : r.returned, v.water)
    let sent = forceTransfers(packet).reduce((n, b) => n + b.byteLength, 0)
    if (v.quantize) {
      // The worker converts, the reader widens back: two extra passes and half the bytes of the two planes.
      for (const key of ['waterSpeedMps', 'waterJumpMps'] as const) {
        const plane = packet.planes[key]
        if (plane) {const half = f16(plane); sent -= half.byteLength; plane.set(half)}
      }
    }
    const frame = r.reader.read(packet)
    r.returned = r.reader.recycle()
    const dt = performance.now() - t
    if (k >= warm) {r.times.push(dt); r.bytes.push(sent); r.allocations += Math.max(0, Object.keys(packet.planes).length - (v.reuse === false ? 0 : before))}
    frames.set(r, frame)
  }
  if (k % 20 !== 19) continue
  const ref = frames.get(runs[0])!, refFoam = pack(ref)
  for (const r of runs.slice(1)) {
    const frame = frames.get(r)!, foam = pack(frame)
    for (let c = 0; c < W * H; c++) {
      if (frame.wave[c] !== ref.wave[c] || frame.water[c] !== ref.water[c]) throw new Error(`${r.v.name}: surface differs`)
      if (frame.waterSpeedMps) r.worstSpeed = Math.max(r.worstSpeed, Math.abs(frame.waterSpeedMps[c] - ref.waterSpeedMps![c]))
      if (frame.waterJumpMps) r.worstJump = Math.max(r.worstJump, Math.abs(frame.waterJumpMps[c] - ref.waterJumpMps![c]))
      if (frame.waterJumpMps) {if (refFoam[4 * c] > 0) r.foamCells++; if (foam[4 * c] !== refFoam[4 * c]) r.foamDiff++}
    }
  }
}
const kib = (n: number) => (n / 1024).toFixed(0)
console.log(`# ${W} x ${H} ocean, ${updates} wave updates after ${warm} warm-up, variants interleaved`)
for (const r of runs) {
  console.log(`${r.v.name}\n  bytes per update: median ${kib(median(r.bytes))} KiB, p95 ${kib(p95(r.bytes))} KiB; publish + read: median ${median(r.times).toFixed(3)} ms, p95 ${p95(r.times).toFixed(3)} ms; new planes ${r.allocations}`)
  if (r !== runs[0]) console.log(`  vs 0.28: max |speed| diff ${r.worstSpeed} m/s, max |jump| diff ${r.worstJump} m/s, foam cells changed ${r.foamDiff} of ${r.foamCells} foaming`)
}
