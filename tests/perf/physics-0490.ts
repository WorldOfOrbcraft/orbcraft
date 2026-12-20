// Benchmark of the 0.49 impact and planetary-body physics (docs/release-notes/0.49-physics.md).
//   rtk proxy bun tests/perf/physics-0490.ts [--json]
// Each row: median and p95 wall time over repeated calls in one process, after a warm-up, with a checksum of the
// result so a row that silently changes output is visible. Pure TypeScript, no GPU or native code.
import {requireMedian, spread} from '../../src/perf/stats'
import {blastOverpressurePa, overpressureRangeM, thermalRangeM} from '../../src/physics/blast'
import {craterScaling} from '../../src/physics/crater'
import {ejectaDistribution} from '../../src/physics/ejecta'
import {atmosphericEntry, entryTrajectory} from '../../src/physics/entry'
import {magmaOceanCooling, meltSheetCooling} from '../../src/physics/thermalEvolution'
import {maxwellLoveNumber, tidalHeating} from '../../src/physics/tidalHeating'
import {impactEffects} from '../../src/simulation/impactEffects'

const chelyabinsk = {diameterM: 19, densityKgM3: 3300, speedMs: 19000, angleDeg: 18}
const ries = {impactorDiameterM: 1750, impactorDensityKgM3: 2700, speedMs: 20000, gravityMs2: 9.81, targetDensityKgM3: 2750}
const riesCrater = craterScaling(ries)

const rows: [string, number, () => number][] = [
  ['atmosphericEntry (closed form)', 20000, () => atmosphericEntry(chelyabinsk).burstAltitudeM!],
  ['entryTrajectory (25 m steps)', 30, () => entryTrajectory(chelyabinsk).peakDepositionAltitudeM],
  ['entryTrajectory + error estimate', 20, () => entryTrajectory(chelyabinsk, {errorEstimate: true}).error!.depositedJ],
  ['blastOverpressurePa', 200000, () => blastOverpressurePa(1e18, 5e4, 2e4)],
  ['overpressureRangeM', 2000, () => overpressureRangeM(1e18, 2e4)],
  ['thermalRangeM (third-degree burns)', 2000, () => thermalRangeM(1e21, 'thirdDegreeBurns')],
  ['craterScaling (pi-group)', 100000, () => craterScaling(ries).finalDiameterM],
  ['craterScaling (collins)', 100000, () => craterScaling({...ries, model: 'collins'}).finalDiameterM],
  ['ejectaDistribution (512 launches, sphere)', 200, () => ejectaDistribution(riesCrater, ries, {planetRadiusM: 6.371e6}).thicknessAt(5e4)],
  ['meltSheetCooling 100 m (60 cells + error run)', 10, () => meltSheetCooling({thicknessM: 100, temperatureK: 2000}).solidifiedS],
  ['meltSheetCooling 100 m (60 cells, no error run)', 10, () => meltSheetCooling({thicknessM: 100, temperatureK: 2000, skipErrorEstimate: true}).solidifiedS],
  ['magmaOceanCooling (Earth, 1000 km)', 200, () => magmaOceanCooling({depthM: 1e6, planetRadiusM: 6.371e6, gravityMs2: 9.81, temperatureK: 3000}).rheologicalTransitionS],
  ['tidalHeating (Io)', 200000, () => tidalHeating({primaryMassKg: 1.898e27, massKg: 8.93e22, radiusM: 1.8216e6, semiMajorAxisM: 4.217e8, eccentricity: .0041, k2OverQ: .015}).powerW],
  ['maxwellLoveNumber', 200000, () => maxwellLoveNumber(6e10, 1e14, 3500, 1.8216e6, 4.11e-5).k2OverQ],
  ['impactEffects (Ries, full chain)', 100, () => impactEffects({impactor: {diameterM: 1750, densityKgM3: 2700, speedMs: 20000, angleDeg: 45}, targetDensityKgM3: 2750}).crater!.finalDiameterM],
  ['impactEffects (Chelyabinsk, airburst)', 200, () => impactEffects({impactor: chelyabinsk}).burstAltitudeM],
]

const json = process.argv.includes('--json'), out: {name: string, medianUs: number, p95Us: number, checksum: number}[] = []
for (const [name, calls, run] of rows) {
  // Batches so each timing spans at least a few milliseconds; the warm-up batch is not counted.
  const batch = Math.max(1, Math.floor(calls / 20)), times: number[] = []
  let checksum = 0
  for (let i = 0; i < batch; i++) checksum = run()
  for (let r = 0; r < 20; r++) {
    const t0 = performance.now()
    for (let i = 0; i < batch; i++) checksum = run()
    times.push((performance.now() - t0) * 1000 / batch)
  }
  const s = spread(times)!
  out.push({name, medianUs: requireMedian(times), p95Us: s.p95, checksum})
}
if (json) console.log(JSON.stringify({runtime: `bun ${Bun.version}`, platform: `${process.platform} ${process.arch}`, rows: out}))
else for (const r of out) console.log(`${r.name.padEnd(48)} ${r.medianUs.toFixed(2).padStart(12)} µs  p95 ${r.p95Us.toFixed(2).padStart(12)} µs  ${r.checksum.toPrecision(8)}`)
