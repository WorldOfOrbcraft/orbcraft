import {createNrPlayback, createNrWaveformModes, nrModeFrequency, prepareNrMode} from '../src/physics/relativity/merger'

const times = Array.from({length: 512}, (_, i) => i * .2 + i * i * .00001)
const modes = []
for (let ell = 2; ell <= 10; ell++) for (let m = -ell; m <= ell; m++) {
  modes.push({ell, m, re: times.map(t => Math.cos(t * .1 + m) / ell), im: times.map(t => Math.sin(t * .1 + m) / ell)})
}
const w = createNrWaveformModes({times, modes}), orientation = {inclination: 1.1, azimuth: .4, polarizationAngle: .2}
const playback = createNrPlayback(w), samples = Array.from({length: 2000}, (_, i) => times[0] + (times.at(-1)! - times[0]) * ((i * 139 % 2000) + .5) / 2000)
const time = <T>(f: () => T): [number, T] => { const a = performance.now(), result = f(); return [performance.now() - a, result] }
function run(label: string, reference: (t: number) => number, make: () => (t: number) => number) {
  const [coldRef, expected] = time(() => samples.map(reference))
  const [coldPrepared, preparedValues] = time(() => { const f = make(); return samples.map(f) })
  let maxError = 0
  for (let i = 0; i < samples.length; i++) maxError = Math.max(maxError, Math.abs(expected[i] - preparedValues[i]))
  if (maxError !== 0) throw new Error(`${label}: mismatch ${maxError}`)
  const f = make()
  for (let i = 0; i < 2; i++) { samples.forEach(reference); samples.forEach(f) }
  const [warmRef] = time(() => samples.map(reference)), [warmPrepared] = time(() => samples.map(f))
  console.log(JSON.stringify({label, samples: samples.length, modes: modes.length, coldRefMs: coldRef, coldPreparedMs: coldPrepared, warmRefMs: warmRef, warmPreparedMs: warmPrepared, warmSpeedup: warmRef / warmPrepared, maxError}))
}
run('playback hPlus', t => playback.sample(t, orientation).hPlus, () => { const f = playback.prepare(orientation); return t => f(t).hPlus })
run('mode frequency', t => nrModeFrequency(w, 2, 2, t), () => { const f = prepareNrMode(w, 2, 2); return t => f.frequency(t) })
