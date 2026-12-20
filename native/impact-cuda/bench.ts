// Same-input comparison of the CUDA direct-sum solver against src/physics/impact/treeGravity.ts.
//
//   bun native/impact-cuda/bench.ts [n,n,...]      default 2000,5000,10000,20000
//   ORBCRAFT_PYTHON=...                            interpreter with numpy and an NVRTC DLL reachable (see README.md)
//
// Prints JSON: setup cost, per-size timings (TS, GPU cold, GPU warmed round trip, GPU kernel only) and errors against
// `directGravity`. Timings are wall-clock on this machine; nothing here is a claim about other devices.
import {mulberry32} from '../../src/core/random'
import type {HydroState} from '../../src/physics/impact/hydro'
import {directGravity, treeBodies, type TreeBodies} from '../../src/physics/impact/treeGravity'
import {CudaDirectGravity} from './host'

const G = 6.674e-11
const ms = (since: number) => performance.now() - since

/** Same recipe as the cluster of tests/unit/impact-treeGravity.test.ts: ~1e5 m ball, 0.5-1.5e19 kg, h = 2 km. */
function cluster(n: number, seed = 7, hM = 2000): HydroState {
  const rnd = mulberry32(seed), g = () => (rnd() + rnd() + rnd() - 1.5) * 1e5
  return {timeS: 0, steps: 0, hM, gravity: G, viscosity: 1, materials: [{kind: 'ideal', gamma: 1.4}],
    particles: Array.from({length: n}, () => ({massKg: 1e19 * (.5 + rnd()), positionM: [g(), g(), g()] as [number, number, number],
      velocityMs: [0, 0, 0] as [number, number, number], energyJkg: 1, material: 0}))} as HydroState
}

/** The pair loop of `directGravity` without the tidal tensor: the like-for-like CPU cost of acceleration + potential. */
function directAccelerationPotentialTs(b: TreeBodies) {
  const n = b.count, e2 = b.softeningM ** 2, g = b.gravity, acc = new Float64Array(3 * n), phi = new Float64Array(n)
  for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) {
    const dx = b.x[i] - b.x[j], dy = b.y[i] - b.y[j], dz = b.z[i] - b.z[j], s = dx * dx + dy * dy + dz * dz + e2
    const inv = 1 / Math.sqrt(s), i3 = inv / s
    phi[i] -= g * b.m[j] * inv; phi[j] -= g * b.m[i] * inv
    const ki = g * b.m[j] * i3, kj = g * b.m[i] * i3
    acc[3 * i] -= ki * dx; acc[3 * i + 1] -= ki * dy; acc[3 * i + 2] -= ki * dz
    acc[3 * j] += kj * dx; acc[3 * j + 1] += kj * dy; acc[3 * j + 2] += kj * dz
  }
  return {acc, phi}
}

function rms3(a: Float64Array, n: number) {
  let s = 0
  for (let i = 0; i < a.length; i++) s += a[i] * a[i]
  return Math.sqrt(s / n)
}

function accelerationErrors(a: Float64Array, ref: Float64Array, n: number) {
  const scale = rms3(ref, n)
  let worst = 0, sq = 0
  for (let i = 0; i < n; i++) {
    const d = Math.hypot(a[3 * i] - ref[3 * i], a[3 * i + 1] - ref[3 * i + 1], a[3 * i + 2] - ref[3 * i + 2])
    worst = Math.max(worst, d); sq += d * d
  }
  return {worstOverRms: worst / scale, rmsOverRms: Math.sqrt(sq / n) / scale}
}

const sizes = (process.argv[2] ?? '2000,5000,10000,20000').split(',').map(Number)
const exact = process.argv.includes('--exact')

const tOpen = performance.now()
const cuda = await CudaDirectGravity.open({exact})
const openMs = ms(tOpen)
console.log(JSON.stringify({setup: {nodeToReadyMs: openMs, workerReportMs: cuda.info.setupMs, device: cuda.info.device,
  computeCapability: cuda.info.computeCapability, nvrtc: cuda.info.compile.nvrtcVersion, target: cuda.info.compile.target, exact}}))

// JIT warm-up of the TS reference so the first size is not penalised.
directGravity(cluster(300)); directAccelerationPotentialTs(treeBodies(cluster(300)))

const rows = []
for (const n of sizes) {
  const state = cluster(n), bodies = treeBodies(state)
  let t = performance.now()
  const ref = directGravity(state)
  const tsFullMs = ms(t)
  t = performance.now()
  directAccelerationPotentialTs(bodies)
  const tsAccPhiMs = ms(t)

  t = performance.now()
  const cold = await cuda.run(bodies)
  const coldMs = ms(t)
  const reps = 5
  const trips: number[] = []
  let warm = cold
  for (let k = 0; k < reps; k++) {
    t = performance.now(); warm = await cuda.run(bodies); trips.push(ms(t))
  }
  const roundTripMs = trips.sort((a,b)=>a-b)[Math.floor(trips.length/2)]
  const timed = await cuda.run(bodies, {repeat: 10})
  const err = accelerationErrors(warm.accelerationMs2, ref.accelerationMs2, n)
  let phiWorst = 0, phiMax = 0
  for (let i = 0; i < n; i++) { phiWorst = Math.max(phiWorst, Math.abs(warm.potentialJkg![i] - ref.potentialJkg[i])); phiMax = Math.max(phiMax, Math.abs(ref.potentialJkg[i])) }
  const kernelMs = timed.timing.kernelMs
  rows.push({
    n, orderedPairs: n * (n - 1),
    ts: {directGravityMs: tsFullMs, accelerationPotentialOnlyMs: tsAccPhiMs},
    gpu: {coldFirstCallMs: coldMs, warmRoundTripMs: roundTripMs, warmH2dMs: warm.timing.h2dMs, warmD2hMs: warm.timing.d2hMs,
      kernelOnlyMs: kernelMs, splits: timed.timing.splits},
    speedup: {kernelVsDirectGravity: tsFullMs / kernelMs, kernelVsAccPotOnly: tsAccPhiMs / kernelMs,
      warmRoundTripVsDirectGravity: tsFullMs / roundTripMs, warmRoundTripVsAccPotOnly: tsAccPhiMs / roundTripMs,
      coldVsAccPotOnly: tsAccPhiMs / coldMs},
    errors: {...err, potentialWorstRel: phiWorst / phiMax,
      energyRel: Math.abs(warm.potentialEnergyJ! - ref.potentialEnergyJ) / Math.abs(ref.potentialEnergyJ)}
  })
  const row = rows[rows.length - 1]
  console.log(JSON.stringify(row))
  if (Object.values(row.errors).some(v=>!Number.isFinite(v)||v>1e-9)) process.exitCode=1
}

// Rejections must match `treeBodies`: non-positive mass, ε <= 0, negative G, empty.
const rejects = async (b: Parameters<CudaDirectGravity['run']>[0]) => cuda.run(b).then(() => false, error => error instanceof RangeError)
const probe = treeBodies(cluster(16))
const rejections = {
  emptyBodies: await rejects({...probe, x: new Float64Array(0), y: new Float64Array(0), z: new Float64Array(0), m: new Float64Array(0)}),
  zeroSoftening: await rejects({...probe, softeningM: 0}),
  negativeGravity: await rejects({...probe, gravity: -1}),
  zeroMass: await (async () => cuda.run({...probe, m: new Float64Array(16)}).then(() => false, () => true))(),
  nanPosition: await (async () => cuda.run({...probe, x: new Float64Array(16).fill(NaN)}).then(() => false, () => true))()
}
console.log(JSON.stringify({rejections}))
if (!Object.values(rejections).every(Boolean)) process.exitCode=1
cuda.close()
