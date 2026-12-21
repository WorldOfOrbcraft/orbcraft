// Validation and RTX 5070 Ti benchmark suite for native/radiation-cuda/m1-cuda.exe.
// Compares GPU outputs directly against src/physics/relativity/radM1Closure.ts (m1PressureTensor 'levermore').
//
//   rtk proxy bun native/radiation-cuda/validate.ts
import {execFileSync} from 'node:child_process'
import {existsSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname, join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {m1PressureCoefficients, m1PressureTensor} from '../../src/physics/relativity/radM1Closure'

const here = dirname(fileURLToPath(import.meta.url))
const exePath = resolve(here, process.platform === 'win32' ? 'm1-cuda.exe' : 'm1-cuda')

interface TimingReport {
  device: string
  cc: string
  driver: number
  sms: number
  image: string
  target: string
  cells: number
  steps: number
  setupMs: number
  h2dMs: number
  kernelMs: number
  d2hMs: number
  wallMs: number
}

function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0
    return s / 4294967296
  }
}

function cpuReferenceStep(
  u: Float64Array,
  nx: number,
  ny: number,
  nz: number,
  dx: number,
  dy: number,
  dz: number,
  dt: number,
): Float64Array {
  const cells = nx * ny * nz
  const P = new Float64Array(6 * cells)
  for (let p = 0; p < cells; p++) {
    const E = u[p]!, fx = u[cells + p]!, fy = u[2 * cells + p]!, fz = u[3 * cells + p]!
    const fMag = Math.hypot(fx, fy, fz)
    let pt: {pxx: number, pxy: number, pxz: number, pyy: number, pyz: number, pzz: number}
    if (fMag <= E) {
      pt = m1PressureTensor({E, fx, fy, fz}, 'levermore')
    } else if (fMag <= E * (1 + 64 * Number.EPSILON)) {
      const [A, B] = m1PressureCoefficients(E, fx, fy, fz, 'levermore')
      const iso = A * E, k = B / E
      pt = {pxx: iso + k * fx * fx, pxy: k * fx * fy, pxz: k * fx * fz, pyy: iso + k * fy * fy, pyz: k * fy * fz, pzz: iso + k * fz * fz}
    } else {
      throw new Error(`CPU reference non-realizable at cell ${p}: E=${E}, fMag=${fMag}`)
    }
    P[p] = pt.pxx
    P[cells + p] = pt.pxy
    P[2 * cells + p] = pt.pxz
    P[3 * cells + p] = pt.pyy
    P[4 * cells + p] = pt.pyz
    P[5 * cells + p] = pt.pzz
  }

  const cx = nx > 1 ? dt / dx : 0
  const cy = ny > 1 ? dt / dy : 0
  const cz = nz > 1 ? dt / dz : 0
  const cw = 1 - (cx + cy + cz)
  const wx = 0.5 * cx
  const wy = 0.5 * cy
  const wz = 0.5 * cz

  const out = new Float64Array(4 * cells)
  const nyz = ny * nz
  for (let i = 0; i < nx; i++) {
    const im = i > 0 ? i - 1 : nx - 1
    const ip = i + 1 < nx ? i + 1 : 0
    for (let j = 0; j < ny; j++) {
      const jm = j > 0 ? j - 1 : ny - 1
      const jp = j + 1 < ny ? j + 1 : 0
      for (let k = 0; k < nz; k++) {
        const km = k > 0 ? k - 1 : nz - 1
        const kp = k + 1 < nz ? k + 1 : 0
        const p = (i * ny + j) * nz + k

        let e = cw * u[p]!
        let fx = cw * u[cells + p]!
        let fy = cw * u[2 * cells + p]!
        let fz = cw * u[3 * cells + p]!

        if (wx > 0) {
          const xm = (im * ny + j) * nz + k
          const xp = (ip * ny + j) * nz + k
          e += (wx * u[xm]! + wx * u[cells + xm]!) + (wx * u[xp]! - wx * u[cells + xp]!)
          fx += (wx * u[cells + xm]! + wx * P[xm]!) + (wx * u[cells + xp]! - wx * P[xp]!)
          fy += (wx * u[2 * cells + xm]! + wx * P[cells + xm]!) + (wx * u[2 * cells + xp]! - wx * P[cells + xp]!)
          fz += (wx * u[3 * cells + xm]! + wx * P[2 * cells + xm]!) + (wx * u[3 * cells + xp]! - wx * P[2 * cells + xp]!)
        }
        if (wy > 0) {
          const ym = (i * ny + jm) * nz + k
          const yp = (i * ny + jp) * nz + k
          e += (wy * u[ym]! + wy * u[2 * cells + ym]!) + (wy * u[yp]! - wy * u[2 * cells + yp]!)
          fx += (wy * u[cells + ym]! + wy * P[cells + ym]!) + (wy * u[cells + yp]! - wy * P[cells + yp]!)
          fy += (wy * u[2 * cells + ym]! + wy * P[3 * cells + ym]!) + (wy * u[2 * cells + yp]! - wy * P[3 * cells + yp]!)
          fz += (wy * u[3 * cells + ym]! + wy * P[4 * cells + ym]!) + (wy * u[3 * cells + yp]! - wy * P[4 * cells + yp]!)
        }
        if (wz > 0) {
          const zm = (i * ny + j) * nz + km
          const zp = (i * ny + j) * nz + kp
          e += (wz * u[zm]! + wz * u[3 * cells + zm]!) + (wz * u[zp]! - wz * u[3 * cells + zp]!)
          fx += (wz * u[cells + zm]! + wz * P[2 * cells + zm]!) + (wz * u[cells + zp]! - wz * P[2 * cells + zp]!)
          fy += (wz * u[2 * cells + zm]! + wz * P[4 * cells + zm]!) + (wz * u[2 * cells + zp]! - wz * P[4 * cells + zp]!)
          fz += (wz * u[3 * cells + zm]! + wz * P[5 * cells + zm]!) + (wz * u[3 * cells + zp]! - wz * P[5 * cells + zp]!)
        }

        out[p] = e
        out[cells + p] = fx
        out[2 * cells + p] = fy
        out[3 * cells + p] = fz
      }
    }
  }
  return out
}

function cpuReference(
  init: Float64Array,
  nx: number,
  ny: number,
  nz: number,
  dx: number,
  dy: number,
  dz: number,
  dt: number,
  steps: number,
): Float64Array {
  let cur: Float64Array = new Float64Array(init)
  for (let s = 0; s < steps; s++) {
    cur = cpuReferenceStep(cur, nx, ny, nz, dx, dy, dz, dt)
  }
  return cur
}

function runExe(
  inFile: string,
  outFile: string,
  nx: number,
  ny: number,
  nz: number,
  dx: number,
  dy: number,
  dz: number,
  dt: number,
  steps: number,
  wantTiming = false,
): {timing?: TimingReport, wallMs: number} {
  const args = [inFile, outFile, String(nx), String(ny), String(nz), String(dx), String(dy), String(dz), String(dt), String(steps)]
  const t0 = performance.now()
  const stdout = execFileSync(exePath, args, {
    encoding: 'utf8',
    env: wantTiming ? {...process.env, ORBCRAFT_M1_CUDA_TIMING: '1'} : process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const wallMs = performance.now() - t0
  if (wantTiming) {
    const line = stdout.trim().split(/\r?\n/).at(-1) ?? ''
    return {timing: JSON.parse(line) as TimingReport, wallMs}
  }
  return {wallMs}
}

function expectFailure(args: string[], label: string, outPathToCheck?: string): string {
  try {
    execFileSync(exePath, args, {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']})
  } catch (e: unknown) {
    const err = e as {status?: number, stderr?: string}
    if (outPathToCheck && existsSync(outPathToCheck)) {
      throw new Error(`${label}: executable failed as expected, but left output file ${outPathToCheck}`)
    }
    const msg = (err.stderr ?? '').trim()
    if (!msg) throw new Error(`${label}: failed with empty stderr`)
    return msg
  }
  throw new Error(`${label}: expected failure, but exited 0`)
}

function writeBin(path: string, data: Float64Array): void {
  writeFileSync(path, Buffer.from(data.buffer, data.byteOffset, data.byteLength))
}

function readBin(path: string, cells: number): Float64Array {
  const buf = readFileSync(path)
  if (buf.byteLength !== 4 * cells * 8) {
    throw new Error(`Unexpected output byte length ${buf.byteLength}, expected ${4 * cells * 8}`)
  }
  return new Float64Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))
}

function makeRandomField(nx: number, ny: number, nz: number, seed: number, maxFlux = 0.99): Float64Array {
  const rnd = lcg(seed)
  const cells = nx * ny * nz
  const u = new Float64Array(4 * cells)
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < ny; j++) {
      for (let k = 0; k < nz; k++) {
        const p = (i * ny + j) * nz + k
        const E = Math.exp(4 * (rnd() - 0.5)) * (1 + 0.5 * Math.sin(2 * Math.PI * i / nx) * Math.cos(2 * Math.PI * j / ny))
        const f = maxFlux * rnd()
        const dx = rnd() - 0.5, dy = rnd() - 0.5, dz = rnd() - 0.5
        const dn = Math.hypot(dx, dy, dz) || 1
        u[p] = E
        u[cells + p] = E * f * dx / dn
        u[2 * cells + p] = E * f * dy / dn
        u[3 * cells + p] = E * f * dz / dn
      }
    }
  }
  return u
}

function maxErrors(got: Float64Array, ref: Float64Array, cells: number): {maxAbs: number, maxRel: number} {
  let maxAbs = 0, maxRel = 0
  for (let p = 0; p < cells; p++) {
    const scale = Math.max(Math.abs(ref[p]!), 1e-300)
    for (let q = 0; q < 4; q++) {
      const idx = q * cells + p
      const diff = Math.abs(got[idx]! - ref[idx]!)
      maxAbs = Math.max(maxAbs, diff)
      maxRel = Math.max(maxRel, diff / scale)
    }
  }
  return {maxAbs, maxRel}
}

function totals(u: Float64Array, cells: number): [number, number, number, number] {
  const t: [number, number, number, number] = [0, 0, 0, 0]
  for (let q = 0; q < 4; q++) {
    let s = 0
    for (let p = 0; p < cells; p++) s += u[q * cells + p]!
    t[q] = s
  }
  return t
}

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`Assertion failed: ${msg}`)
}

// ---------------------------------------------------------------------------

if (!existsSync(exePath)) {
  throw new Error(`Missing ${exePath}. Run bun native/radiation-cuda/build.ts first.`)
}

const workDir = join(tmpdir(), `orbcraft-m1-cuda-val-${process.pid}`)
mkdirSync(workDir, {recursive: true})

try {
  const inPath = join(workDir, 'in.bin')
  const outPath = join(workDir, 'out.bin')

  // 1. Parity against TS m1PressureTensor across diverse shapes & step counts
  const parityCases = [
    {name: '3d-8x10x12-10steps', nx: 8, ny: 10, nz: 12, dx: 0.4, dy: 0.5, dz: 0.6, dt: 0.12, steps: 10, seed: 101},
    {name: '3d-prime-11x7x13-15steps', nx: 11, ny: 7, nz: 13, dx: 0.3, dy: 0.5, dz: 0.7, dt: 0.08, steps: 15, seed: 202},
    {name: '1d-x-16x1x1-12steps', nx: 16, ny: 1, nz: 1, dx: 1.0, dy: 1.0, dz: 1.0, dt: 0.25, steps: 12, seed: 303},
    {name: '1d-y-1x16x1-12steps', nx: 1, ny: 16, nz: 1, dx: 1.0, dy: 1.0, dz: 1.0, dt: 0.25, steps: 12, seed: 404},
    {name: '1d-z-1x1x16-12steps', nx: 1, ny: 1, nz: 16, dx: 1.0, dy: 1.0, dz: 1.0, dt: 0.25, steps: 12, seed: 505},
    {name: '2d-xz-12x1x9-10steps', nx: 12, ny: 1, nz: 9, dx: 0.5, dy: 1.0, dz: 0.5, dt: 0.2, steps: 10, seed: 606},
    {name: 'single-cell-1x1x1-5steps', nx: 1, ny: 1, nz: 1, dx: 1.0, dy: 1.0, dz: 1.0, dt: 0.2, steps: 5, seed: 707},
    {name: 'zero-steps', nx: 6, ny: 5, nz: 4, dx: 1.0, dy: 1.0, dz: 1.0, dt: 0.2, steps: 0, seed: 808},
    {name: 'zero-dt', nx: 6, ny: 5, nz: 4, dx: 1.0, dy: 1.0, dz: 1.0, dt: 0.0, steps: 5, seed: 909},
  ]

  const parityResults = []
  for (const c of parityCases) {
    const cells = c.nx * c.ny * c.nz
    const init = makeRandomField(c.nx, c.ny, c.nz, c.seed, 0.995)
    writeBin(inPath, init)
    runExe(inPath, outPath, c.nx, c.ny, c.nz, c.dx, c.dy, c.dz, c.dt, c.steps)
    const got = readBin(outPath, cells)
    const ref = cpuReference(init, c.nx, c.ny, c.nz, c.dx, c.dy, c.dz, c.dt, c.steps)
    const err = maxErrors(got, ref, cells)
    assert(err.maxRel < 1e-13, `${c.name}: maxRel=${err.maxRel}`)
    const t0 = totals(init, cells)
    const t1 = totals(got, cells)
    for (let q = 0; q < 4; q++) {
      const consErr = Math.abs(t1[q]! - t0[q]!) / Math.max(t0[0]!, 1e-300)
      assert(consErr < 1e-14, `${c.name} conservation q=${q}: ${consErr}`)
    }
    parityResults.push({name: c.name, ...err})
  }

  // 2. Exact streaming limit (+x, -y, +z) with 1e20 contrast pulse and full periodic wrap
  for (const [axis, nx, ny, nz] of [['x', 32, 1, 1], ['y', 1, 32, 1], ['z', 1, 1, 32]] as const) {
    const cells = nx * ny * nz
    const init = new Float64Array(4 * cells)
    for (let p = 0; p < cells; p++) {
      const E = p === 5 ? 1e10 : 1e-10
      init[p] = E
      if (axis === 'x') init[cells + p] = E
      if (axis === 'y') init[2 * cells + p] = -E
      if (axis === 'z') init[3 * cells + p] = E
    }
    const dx = axis === 'x' ? 1.0 : 1e20
    const dy = axis === 'y' ? 1.0 : 1e20
    const dz = axis === 'z' ? 1.0 : 1e20
    writeBin(inPath, init)
    runExe(inPath, outPath, nx, ny, nz, dx, dy, dz, 1.0, 32)
    const got = readBin(outPath, cells)
    let bitExact = true
    for (let i = 0; i < init.length; i++) {
      if (got[i] !== init[i]) { bitExact = false; break }
    }
    assert(bitExact, `Exact streaming limit along ${axis} was not bit-exact over 32-cell periodic wrap`)
  }

  // 3. Diagonal streaming limit (|F|/E = 1 along (1, 2, 3)) over 60 steps + 3D CFL = 1.0
  {
    const nx = 10, ny = 10, nz = 10, cells = 1000
    const u = new Float64Array(4 * cells)
    const dn = Math.hypot(1, 2, 3)
    for (let p = 0; p < cells; p++) {
      const E = p === 0 ? 5.0 : 0.2
      u[p] = E
      u[cells + p] = E * (1 / dn)
      u[2 * cells + p] = E * (2 / dn)
      u[3 * cells + p] = E * (3 / dn)
    }
    writeBin(inPath, u)
    runExe(inPath, outPath, nx, ny, nz, 1.0, 1.0, 1.0, 1.0 / 3.0, 60)
    const got = readBin(outPath, cells)
    const ref = cpuReference(u, nx, ny, nz, 1.0, 1.0, 1.0, 1.0 / 3.0, 60)
    const err = maxErrors(got, ref, cells)
    assert(err.maxRel < 1e-13, `Diagonal streaming 60 steps: maxRel=${err.maxRel}`)
  }

  // 4. Extreme scales (1e-200 and 1e+200) without underflow/overflow
  for (const scale of [1e-200, 1e200]) {
    const nx = 6, ny = 6, nz = 6, cells = 216
    const uBase = makeRandomField(nx, ny, nz, 42, 0.99)
    const u = new Float64Array(uBase.length)
    for (let i = 0; i < u.length; i++) u[i] = uBase[i]! * scale
    writeBin(inPath, u)
    runExe(inPath, outPath, nx, ny, nz, 1.0, 1.0, 1.0, 0.25, 10)
    const got = readBin(outPath, cells)
    const refBase = cpuReference(uBase, nx, ny, nz, 1.0, 1.0, 1.0, 0.25, 10)
    const ref = new Float64Array(refBase.length)
    for (let i = 0; i < ref.length; i++) ref[i] = refBase[i]! * scale
    const err = maxErrors(got, ref, cells)
    assert(err.maxRel < 1e-13, `Extreme scale ${scale}: maxRel=${err.maxRel}`)
  }

  // 5. Mirror symmetry (x -> -x, Fx -> -Fx) and axis permutation symmetry
  {
    const nx = 10, ny = 8, nz = 6, cells = nx * ny * nz
    const u = makeRandomField(nx, ny, nz, 777, 0.9)
    const uMirror = new Float64Array(4 * cells)
    for (let i = 0; i < nx; i++) {
      const mi = nx - 1 - i
      for (let j = 0; j < ny; j++) {
        for (let k = 0; k < nz; k++) {
          const p = (i * ny + j) * nz + k
          const mp = (mi * ny + j) * nz + k
          uMirror[mp] = u[p]!
          uMirror[cells + mp] = -u[cells + p]!
          uMirror[2 * cells + mp] = u[2 * cells + p]!
          uMirror[3 * cells + mp] = u[3 * cells + p]!
        }
      }
    }
    writeBin(inPath, u)
    runExe(inPath, outPath, nx, ny, nz, 0.5, 0.6, 0.7, 0.15, 20)
    const g1 = readBin(outPath, cells)

    writeBin(inPath, uMirror)
    runExe(inPath, outPath, nx, ny, nz, 0.5, 0.6, 0.7, 0.15, 20)
    const g2 = readBin(outPath, cells)

    let symErr = 0
    for (let i = 0; i < nx; i++) {
      const mi = nx - 1 - i
      for (let j = 0; j < ny; j++) {
        for (let k = 0; k < nz; k++) {
          const p = (i * ny + j) * nz + k
          const mp = (mi * ny + j) * nz + k
          symErr = Math.max(
            symErr,
            Math.abs(g1[p]! - g2[mp]!),
            Math.abs(g1[cells + p]! + g2[cells + mp]!),
            Math.abs(g1[2 * cells + p]! - g2[2 * cells + mp]!),
            Math.abs(g1[3 * cells + p]! - g2[3 * cells + mp]!),
          )
        }
      }
    }
    assert(symErr < 1e-13, `Mirror symmetry error: ${symErr}`)
  }

  // 5b. Long GPU-resident run (64x64x64 x 1000 steps) + default silent stdout check
  {
    const nx = 64, ny = 64, nz = 64, cells = nx * ny * nz
    const u = makeRandomField(nx, ny, nz, 999, 0.99)
    writeBin(inPath, u)
    const stdout = execFileSync(exePath, [inPath, outPath, '64', '64', '64', '1', '1', '1', '0.25', '1000'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    assert(stdout === '', `Expected silent stdout by default, got: ${JSON.stringify(stdout)}`)
    const got = readBin(outPath, cells)
    const t0 = totals(u, cells)
    const t1 = totals(got, cells)
    for (let q = 0; q < 4; q++) {
      const consErr = Math.abs(t1[q]! - t0[q]!) / t0[0]!
      assert(consErr < 1e-13, `1000-step 64^3 conservation q=${q}: ${consErr}`)
    }
  }

  // 6. Strict error & validation checks (never create stale output on error)
  const badOut = join(workDir, 'should_not_exist.bin')
  const rmBad = () => { if (existsSync(badOut)) rmSync(badOut) }
  rmBad()

  const valid4 = makeRandomField(4, 4, 4, 1, 0.5)
  writeBin(inPath, valid4)

  const rejections: Record<string, string> = {}
  rejections.badArgc = expectFailure([inPath, badOut, '4', '4', '4'], 'badArgc', badOut)
  rejections.zeroDim = expectFailure([inPath, badOut, '0', '4', '4', '1', '1', '1', '0.1', '1'], 'zeroDim', badOut)
  rejections.negStep = expectFailure([inPath, badOut, '4', '4', '4', '1', '1', '1', '0.1', '-1'], 'negStep', badOut)
  rejections.zeroDx = expectFailure([inPath, badOut, '4', '4', '4', '0', '1', '1', '0.1', '1'], 'zeroDx', badOut)
  rejections.negDt = expectFailure([inPath, badOut, '4', '4', '4', '1', '1', '1', '-0.1', '1'], 'negDt', badOut)
  rejections.cflExceeded = expectFailure([inPath, badOut, '4', '4', '4', '1', '1', '1', '0.34', '1'], 'cflExceeded', badOut)
  rejections.cflSlightlyOver = expectFailure([inPath, badOut, '4', '4', '4', '1', '1', '1', '0.333333333334', '1'], 'cflSlightlyOver', badOut)
  rejections.missingFile = expectFailure([join(workDir, 'no_such.bin'), badOut, '4', '4', '4', '1', '1', '1', '0.1', '1'], 'missingFile', badOut)
  rejections.sizeMismatch = expectFailure([inPath, badOut, '4', '4', '5', '1', '1', '1', '0.1', '1'], 'sizeMismatch', badOut)

  const badState = new Float64Array(valid4)
  badState[10] = 0.0
  writeBin(inPath, badState)
  rejections.zeroEnergy = expectFailure([inPath, badOut, '4', '4', '4', '1', '1', '1', '0.1', '1'], 'zeroEnergy', badOut)

  badState.set(valid4)
  badState[10] = -1.0
  writeBin(inPath, badState)
  rejections.negativeEnergy = expectFailure([inPath, badOut, '4', '4', '4', '1', '1', '1', '0.1', '1'], 'negativeEnergy', badOut)

  badState.set(valid4)
  badState[10] = Number.NaN
  writeBin(inPath, badState)
  rejections.nanState = expectFailure([inPath, badOut, '4', '4', '4', '1', '1', '1', '0.1', '1'], 'nanState', badOut)

  badState.set(valid4)
  badState[64 + 10] = badState[10]! * (1 + 1e-12)
  badState[2 * 64 + 10] = 0
  badState[3 * 64 + 10] = 0
  writeBin(inPath, badState)
  rejections.superluminal = expectFailure([inPath, badOut, '4', '4', '4', '1', '1', '1', '0.1', '1'], 'superluminal', badOut)

  // 7. GPU-resident benchmarks on RTX 5070 Ti + TS CPU comparison
  const benchConfigs = [
    {nx: 32, ny: 32, nz: 32, steps: 200, cpuSteps: 10},
    {nx: 64, ny: 64, nz: 64, steps: 100, cpuSteps: 3},
    {nx: 128, ny: 128, nz: 128, steps: 50, cpuSteps: 0},
    {nx: 256, ny: 256, nz: 256, steps: 20, cpuSteps: 0},
  ]

  const benchmarks = []
  for (const b of benchConfigs) {
    const cells = b.nx * b.ny * b.nz
    const init = makeRandomField(b.nx, b.ny, b.nz, 1234, 0.95)
    writeBin(inPath, init)
    // Warmup call on smallest? First call shows cold subprocess startup too; run twice and record cold & warm.
    const cold = runExe(inPath, outPath, b.nx, b.ny, b.nz, 1.0, 1.0, 1.0, 0.25, b.steps, true)
    const warm = runExe(inPath, outPath, b.nx, b.ny, b.nz, 1.0, 1.0, 1.0, 0.25, b.steps, true)
    const t = warm.timing!
    const mcellStepsPerSecKernel = (cells * b.steps) / (t.kernelMs * 1e-3) / 1e6

    let cpuMsPerStep: number | null = null
    if (b.cpuSteps > 0) {
      const tc0 = performance.now()
      cpuReference(init, b.nx, b.ny, b.nz, 1.0, 1.0, 1.0, 0.25, b.cpuSteps)
      cpuMsPerStep = (performance.now() - tc0) / b.cpuSteps
    }
    const gpuKernelMsPerStep = t.kernelMs / b.steps
    benchmarks.push({
      grid: `${b.nx}x${b.ny}x${b.nz}`,
      cells,
      steps: b.steps,
      device: t.device,
      cc: t.cc,
      image: `${t.image} (${t.target})`,
      coldSubprocessMs: Number(cold.wallMs.toFixed(2)),
      warmSubprocessMs: Number(warm.wallMs.toFixed(2)),
      exeWallMs: Number(t.wallMs.toFixed(2)),
      setupMs: Number(t.setupMs.toFixed(2)),
      h2dMs: Number(t.h2dMs.toFixed(2)),
      kernelTotalMs: Number(t.kernelMs.toFixed(2)),
      kernelPerStepMs: Number(gpuKernelMsPerStep.toFixed(4)),
      d2hMs: Number(t.d2hMs.toFixed(2)),
      mcellStepsPerSecKernel: Number(mcellStepsPerSecKernel.toFixed(1)),
      cpuTsPerStepMs: cpuMsPerStep !== null ? Number(cpuMsPerStep.toFixed(2)) : null,
      kernelSpeedupVsTsCpu: cpuMsPerStep !== null ? Number((cpuMsPerStep / gpuKernelMsPerStep).toFixed(1)) : null,
    })
  }

  console.log(JSON.stringify({
    status: 'PASS',
    parityCases: parityResults,
    streamingExact: true,
    extremeScales: true,
    mirrorSymmetry: true,
    rejectionsCount: Object.keys(rejections).length,
    rejectionsSample: rejections,
    benchmarks,
  }, null, 2))
} finally {
  rmSync(workDir, {recursive: true, force: true})
}
