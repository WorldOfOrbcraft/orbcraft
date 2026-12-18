import {expect, test} from 'bun:test'
import {createCurrentReader} from '../../src/simulation/planetForces/current'
import {createForceGrid} from '../../src/simulation/planetForces/grid'
import {createAdvectedForces, createForcePublisher, createForceReader, createPlanetForces,
  forceTransfers, formatForceProbe, readForceProbe, type ForceFrame} from '../../src/simulation/forces'
import {foamCoverage, packWaterPlane} from '../../src/gpu/waterResponse'
import {createForcePack, updateForcePack} from '../../src/gpu/discs/forcePack'

const ids = (n: number) => Int32Array.from({length:n}, (_,i) => i)
const width = 256, height = 128, columns = ids(width), rows = ids(height)
const ocean = (d: number, backend: 'ts' | 'wasm' = 'ts') => createAdvectedForces({
  width,height,backend,elevation:new Float32Array(width*height).fill(-d),
})
const vent = {kind:'volcano',lon:0,lat:0,radiusDeg:10.7,strength:2.13} as const
const push = {kind:'tsunami',lon:179,lat:0,radiusDeg:14,strength:1,bearingDeg:90} as const

test('water speed centres signed face components across the seam, reduced rows and closed poles', () => {
  const g = createForceGrid(32,16,6e6), {W,N} = g
  const u = new Float32Array(N), v = new Float32Array(N), wet = new Uint8Array(N).fill(1)
  const rev = {wave:0}, read = createCurrentReader(g,{u,v},wet,rev)
  const {speed:first,jump} = read(), k = g.stride[0]
  expect(k).toBeGreaterThan(1)
  u[W-k] = 6
  v[0] = 500 // the exterior face is closed
  v[W] = 8
  u[N-1] = -4
  u[2*W-1] = 3
  u[W] = -3 // opposing faces on the same row cancel
  wet[W-k] = 0
  expect(read().speed[0]).toBe(0)
  rev.wave++
  expect(read().speed).toBe(first)
  expect(read().jump).toBe(jump)
  // No contribution from v[0] across the zero-area polar face.
  const polarScale = Math.sin(g.dLatR/2) / Math.sin(k*Math.PI/W)
  expect(jump[0]).toBeCloseTo((6*polarScale + 8*g.faceCos[1])/g.meanCos[0],5)
  expect(jump[W-k]).toBe(0)
  expect(first[0]).toBe(5)
  expect(first[W-k]).toBe(0)
  expect(first[N-1]).toBe(2)
  expect(first.every(Number.isFinite)).toBe(true)
  const j = 8*W
  u[j+W-1] = -4
  u[j] = 4
  v[j] = -9
  v[j+W] = 9
  rev.wave++
  expect(read().speed[j]).toBe(0)
  expect(jump[j]).toBeCloseTo((9*(g.faceCos[8]+g.faceCos[9])-8)/g.meanCos[8],5)
  expect(first[j+W-1]).toBe(2)
  u.fill(6); v.fill(0); rev.wave++
  expect(read().jump.every(a => a === 0)).toBe(true)
  expect(first[j]).toBe(6)
  u[j+W-1] = -4; u[j] = 4; v[j] = 9; v[j+W] = -9; rev.wave++
  expect(read().jump[j]).toBe(0) // identical centre velocity, expanding instead
})

test('rigid rotations about arbitrary axes have no compression, including reduced polar rows', () => {
  for (const [W,H] of [[4,2],[97,47],[256,128],[512,256]]) {
    const g = createForceGrid(W,H,6371008.8), n = W*H
    const wet = new Uint8Array(n).fill(1), u = new Float32Array(n), v = new Float32Array(n)
    const rev = {wave:0}, read = createCurrentReader(g,{u,v},wet,rev)
    const wave = new Float32Array(n), water = new Float32Array(n).fill(10), data = new Float32Array(n*4)
    for (const [a,b,c] of [[0,0,6],[6,0,0],[11,-7,5]]) {
      // Project omega cross position onto the local tangent axes at each face centre.
      for (let y=0,i=0;y<H;y++) for (let x=0;x<W;x++,i++) {
        const lon = (2*(x+.5)/W-1)*Math.PI, east = lon + Math.PI*g.stride[y]/W
        const lat = Math.PI*(.5-(y+.5)/H)
        u[i] = c*Math.cos(lat) - Math.sin(lat)*(a*Math.cos(east)+b*Math.sin(east))
        v[i] = y ? a*Math.sin(lon)-b*Math.cos(lon) : 0
      }
      rev.wave++
      const {speed,jump} = read()
      expect(speed.some(s => s>1)).toBe(true)
      expect(jump.reduce((peak,j) => Math.max(peak,j),0)).toBeLessThan(5e-6)
      expect(packWaterPlane(data,ids(W),ids(H),{width:W,height:H,radiusM:g.R,wave,water,waterJumpMps:jump})).toBe(0)
    }
  }
})

test('a resting uplift is not a breaker, and suppressing it does not suppress the advancing wave', () => {
  const f = ocean(4000)
  f.apply(vent)
  const data = new Float32Array(4*width*height), ref = f.checkpoint()
  const speed = f.waterSpeedMps!
  expect(Math.max(...f.wave)).toBeGreaterThan(3800)
  expect(speed.every(v => v === 0)).toBe(true)
  // Isolate the previous height-only estimate with the exact same surface.
  expect(packWaterPlane(data,columns,rows,{...f,waterJumpMps:undefined})).toBe(1)
  const heightOnly = data.slice(), volume = f.fluidVolume()
  expect(packWaterPlane(data,columns,rows,f)).toBe(0)
  expect(data.every((v,i) => i%4===0 ? v===0 : v===heightOnly[i])).toBe(true)
  expect(f.fluidVolume()).toBe(volume)
  const advance = () => {
    for (let i=0;i<90;i++) {
      f.step(1/30)
      if (i===14) {
        expect(Math.max(...f.waterSpeedMps!)).toBeGreaterThan(10)
        expect(packWaterPlane(data,columns,rows,f)).toBe(0)
      }
    }
  }
  advance()
  expect(packWaterPlane(data,columns,rows,f)).toBeGreaterThan(.5)
  expect(f.waterSpeedMps).toBe(speed)
  expect(Math.max(...speed)).toBeGreaterThan(10)
  const after = speed.slice(), jumps = f.waterJumpMps!.slice(), broken = data.slice()
  ref()
  expect(packWaterPlane(data,columns,rows,f)).toBe(0)
  expect(speed.every(v => v === 0)).toBe(true)
  advance()
  packWaterPlane(data,columns,rows,f)
  expect(data).toEqual(broken)
  expect(speed).toEqual(after)
  expect(f.waterJumpMps).toEqual(jumps)
  f.reset()
  expect(f.waterSpeedMps).toBe(speed)
  expect(speed.every(v => v === 0)).toBe(true)
})

test('a simple wave spanning one cell matches the crest scale, unlike uniform or stationary flow', () => {
  const c = ids(4), r = ids(2), target = new Float32Array(32)
  const wave = new Float32Array(8), water = new Float32Array(8), waterJumpMps = new Float32Array(8)
  for (const gravityMps2 of [1.62,9.81,24.79]) for (const depth of [2,30,1000]) {
    const state = {width:4,height:2,radiusM:1e6,wave,water,waterJumpMps,gravityMps2}
    for (const ratio of [.25,.5,.55,.78,.9,1.2]) {
      const h = depth * (1+ratio)
      wave.fill(depth*ratio); water.fill(h)
      waterJumpMps.fill(2*(Math.sqrt(gravityMps2*h)-Math.sqrt(gravityMps2*depth)))
      expect(packWaterPlane(target,c,r,state)).toBeCloseTo(foamCoverage(depth*ratio,depth,0),5)
      waterJumpMps.fill(0)
      expect(packWaterPlane(target,c,r,state)).toBe(0)
    }
    // A convergent front can also occur over newly flooded ground, without a reference depth.
    wave.fill(depth); water.fill(depth); waterJumpMps.fill(Math.sqrt(gravityMps2*depth))
    expect(packWaterPlane(target,c,r,state)).toBe(1)
    for (const invalid of [NaN,Infinity,-100]) {
      waterJumpMps.fill(invalid)
      expect(packWaterPlane(target,c,r,state)).toBe(0)
    }
  }
})

test('the same directed wave breaks in shallow water and stays clear in deep water', () => {
  for (const d of [10,4000]) {
    const f = ocean(d)
    f.apply(push)
    const pack = createForcePack(f)
    expect(updateForcePack(pack,f).c).toBe(true)
    if (d === 10) expect(pack.foam).toBeGreaterThan(.9)
    else expect(pack.foam).toBe(0)
    expect(updateForcePack(pack,f).c).toBe(false)
    const speed = f.waterSpeedMps!, i = speed.indexOf(Math.max(...speed))
    const p = readForceProbe(f, (i%width+.5)*360/width-180, 90-(Math.floor(i/width)+.5)*180/height)
    expect(p!.waterSpeedMps).toBe(speed[i])
    expect(formatForceProbe(p,'en')).toContain('Current speed')
    expect(formatForceProbe(p,'zh')).toContain('水流速度')
  }
})

test('TS, native, recycled worker frames and all three pack layouts use the same current', () => {
  const a = ocean(10,'ts'), b = ocean(10,'wasm')
  const send = createForcePublisher(), receive = createForceReader()
  const plane = (f:ForceFrame, mode:'wave'|'level'|'coverage') => {
    const data = new Float32Array(4*width*height)
    packWaterPlane(data,columns,rows,f,mode)
    return data
  }
  const transmit = () => {
    const message = send(b,receive.recycle())
    return receive.read(structuredClone(message,{transfer:forceTransfers(message)}))
  }
  a.apply(push); b.apply(push)
  const frame = transmit()
  for (let i=0;i<7;i++) {
    a.step(1/30); b.step(1/30)
    expect(transmit()).toBe(frame)
    expect(frame.waterJumpMps).toEqual(a.waterJumpMps!)
    expect(frame.waterJumpMps).not.toBe(b.waterJumpMps!)
    expect(frame.waterSpeedMps).toEqual(a.waterSpeedMps!)
    expect(frame.waterSpeedMps).not.toBe(b.waterSpeedMps!)
  }
  const wet = plane(a,'coverage'), level = plane(frame,'level'), wave = plane(b,'wave')
  expect(wet.some((v,i) => !(i%4) && v>.1)).toBe(true)
  expect(wet.every((v,i) => i%4 !== 0 || v === level[i+1] && v === wave[i+1])).toBe(true)
  expect(forceTransfers(send(b))).toHaveLength(0)
  expect(() => plane({...frame,waterJumpMps:new Float32Array(1)},'wave')).toThrow('jump')
})

test('dry land, lava and gas do not report an ocean current', () => {
  for (const material of ['ocean','rock','magma','gas','star'] as const) {
    const f = createPlanetForces({width:32,height:16,material,elevation:new Float32Array(512).fill(1200)})
    if (material !== 'ocean') expect(f.waterSpeedMps).toBeUndefined()
    expect(readForceProbe(f,0,0)?.waterSpeedMps).toBeNull()
  }
})
