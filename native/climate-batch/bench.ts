// Reproducible benchmark: scenario "airless" (climateScenario) advanced over the same grid and physical time by
//   JS   the existing stepClimate (looped like advanceClimate, final step clipped to the span)
//   wasm native/climate-batch, cold (create + advance + readState) and warm (state already resident)
//
//   bun native/climate-batch/bench.ts [--width 180] [--height 90] [--hours 48] [--reps 5] [--daily] [--json out.json]
//
// The scenario is deterministic (seed 1). Timings are wall clock, median of --reps after one warm-up of each side.
import {writeFileSync, mkdirSync} from 'node:fs'
import {dirname} from 'node:path'
import {cpus} from 'node:os'
import {stepClimate, type ClimateState} from '../../src/simulation/planetClimate'
import {climateScenario} from '../../src/simulation/climateScenarios'
import {advanceAirlessClimate, createClimateBatch} from './bridge'

const arg = (name: string, fallback: number) => {const i = process.argv.indexOf('--' + name); return i > 0 ? Number(process.argv[i + 1]) : fallback}
const width = arg('width', 180), height = arg('height', 90), hours = arg('hours', 48), reps = arg('reps', 5)
const daily = process.argv.includes('--daily')
const jsonIndex = process.argv.indexOf('--json')
const span = hours * 3600
const {world, state} = climateScenario('airless', width, height, daily ? {dailyMean: true} : {})
const N = width * height, layers = world.columns.reduce((a, c) => a + c.layers.length, 0)

const now = () => performance.now()
const median = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)]
const time = <T>(f: () => T): [T, number] => {const t = now(); const r = f(); return [r, now() - t]}

function referenceAdvance(s0: ClimateState, durationS: number) {
  let s = s0, steps = 0
  const end = s0.timeS + durationS
  while (s.timeS < end) {s = stepClimate(world, s, end - s.timeS).state; steps++}
  return {state: s, steps}
}

// Warm-up (JIT for the reference, wasm instantiation and tier-up for the kernel).
referenceAdvance(state, Math.min(span, 3600 * 4))
const [, loadMs] = time(() => createClimateBatch(world, state).dispose())

const jsMs: number[] = []
let ref!: ReturnType<typeof referenceAdvance>
for (let r = 0; r < Math.max(1, Math.min(reps, 3)); r++) {const [x, ms] = time(() => referenceAdvance(state, span)); ref = x; jsMs.push(ms)}

const coldMs: number[] = [], setupMs: number[] = [], runMs: number[] = [], readMs: number[] = [], disposeMs: number[] = [], warmMs: number[] = [], restoreMs: number[] = [], stepOnlyMs: number[] = []
let steps = 0, finalState: ClimateState | null = null
for (let r = 0; r < reps; r++) {
  const t0 = now()
  const batch = createClimateBatch(world, state)
  const t1 = now()
  const res = batch.advance(span)
  const t2 = now()
  finalState = batch.readState()
  const t3 = now()
  batch.dispose()
  const t4 = now()
  setupMs.push(t1 - t0); runMs.push(t2 - t1); readMs.push(t3 - t2); disposeMs.push(t4 - t3); coldMs.push(t4 - t0)
  steps = res.steps
}
{
  const batch = createClimateBatch(world, state)
  const snapshot = batch.temperatures.slice()
  for (let r = 0; r < reps + 1; r++) {
    const [, rm] = time(() => batch.load(snapshot, state.timeS))
    const [, wm] = time(() => batch.advance(span))
    if (r) {restoreMs.push(rm); warmMs.push(wm)} // first iteration warms the kernel
  }
  batch.dispose()
}
// The same cold path through the one-call helper, as a consumer of advanceClimate would use it.
const [, helperMs] = time(() => advanceAirlessClimate(world, state, span))

let maxAbs = 0, maxRel = 0, at = ''
ref.state.columns.forEach((q, i) => q.temperatureK.forEach((t, k) => {
  const d = Math.abs(finalState!.columns[i].temperatureK[k] - t)
  if (d > maxAbs) {maxAbs = d; at = `column ${i} layer ${k}`}
  maxRel = Math.max(maxRel, d / t)
}))

const js = median(jsMs), warm = median(warmMs), cold = median(coldMs)
const result = {
  scenario: 'airless', width, height, columns: N, layers, hours, dailyMean: world.planet.dailyMean,
  stepsReference: ref.steps, stepsKernel: steps,
  host: {runtime: process.versions.bun ? 'bun ' + process.versions.bun : 'node ' + process.version, cpu: cpus()[0]?.model, threads: 1},
  parity: {maxAbsK: maxAbs, maxRel, at},
  ms: {
    reference: js, referenceRuns: jsMs,
    wasmInstantiateAndFirstPack: loadMs,
    cold: {total: cold, setupValidatePack: median(setupMs), advance: median(runMs), readState: median(readMs), dispose: median(disposeMs), helper: helperMs},
    warm: {advance: warm, restoreSnapshot: median(restoreMs), runs: warmMs}
  },
  speedup: {warmVsReference: js / warm, coldVsReference: js / cold, advanceOnlyVsReference: js / median(runMs)}
}
const f = (x: number) => x < 10 ? x.toFixed(3) : x.toFixed(1)
console.log(`airless ${width}x${height} (${N} columns, ${layers} layers), ${hours} h physical, ${result.stepsReference} reference steps / ${steps} kernel steps`)
console.log(`  ${result.host.runtime}, ${result.host.cpu}`)
console.log(`  reference stepClimate      ${f(js)} ms`)
console.log(`  wasm cold (pack+run+read)  ${f(cold)} ms  = setup ${f(median(setupMs))} + advance ${f(median(runMs))} + readState ${f(median(readMs))} + dispose ${f(median(disposeMs))}`)
console.log(`  wasm warm (resident)       ${f(warm)} ms   (snapshot restore ${f(median(restoreMs))} ms)`)
console.log(`  speedup  warm ${(js / warm).toFixed(1)}x   cold ${(js / cold).toFixed(1)}x`)
console.log(`  parity   max |dT| ${maxAbs.toExponential(2)} K (${maxRel.toExponential(2)} relative) at ${at}`)
if (jsonIndex > 0) {
  const path = process.argv[jsonIndex + 1]
  mkdirSync(dirname(path), {recursive: true})
  writeFileSync(path, JSON.stringify(result, null, 2))
}
