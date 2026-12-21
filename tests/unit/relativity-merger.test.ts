// Numerical-relativity waveform modes: import, spin-weighted harmonics, scaling, polarisations, flux balance, ringdown and playback.
// Real data: decimated excerpt of the public SXS:BBH:0305 (CC-BY 4.0, Zenodo 10.5281/zenodo.13182440). Analytic checks use synthetic modes.
import {expect, test} from 'bun:test'
import {
  createNrPlayback, createNrWaveformModes, expandEquatorialSymmetry, findNrMode, importNrAsciiModes, importNrModesJson, kerrFundamentalQnm22,
  NOMINAL_SOLAR_GM, NR_PLAYBACK_CAPABILITIES, nrAngularFrequencyToHz, nrEquatorialSymmetryDeviation, nrFitRingdown, nrModeFrequency, nrModesAt,
  nrPeak, nrPhysicalScale, nrPolarizations, nrQuadrupoleChirpComparison, nrRadiatedQuantities, nrRemnantFromBalance, nrStrainAt,
  parseNrAsciiSeries, shiftNrTimes, spinWeightedHarmonic, spinWeightedPolar,
} from '../../src/physics/relativity/merger'
import {SXS_BBH_0305_EXCERPT, SXS_BBH_0305_FULL_DATA_REFERENCE as FULL, SXS_BBH_0305_METADATA as META} from '../fixtures/mergerSxsSample'
import {binaryCircularMergerTime} from '../../src/physics/relativity/binary'
import {GRAVITATIONAL_CONSTANT, SPEED_OF_LIGHT_MS} from '../../src/core/physicalConstants'

const raw = importNrModesJson(SXS_BBH_0305_EXCERPT)
const wave = expandEquatorialSymmetry(raw)
const relErr = (a: number, b: number) => Math.abs(a - b) / Math.abs(b)
const m1 = META.reference_mass1, m2 = META.reference_mass2, Mtot = m1 + m2

/** Synthetic non-uniform grid with a single (l, m) mode h = A e^{-i m omega t / 2... } supplied by callbacks. */
function synthetic(modes: readonly {ell: number; m: number; f: (t: number) => [number, number]}[], t0 = 0, t1 = 100, n = 401) {
  const times = Float64Array.from({length: n}, (_, i) => t0 + (t1 - t0) * (i / (n - 1) + 0.15 * Math.sin(2 * Math.PI * i / (n - 1)) / (n - 1) * 3))
  return createNrWaveformModes({times, modes: modes.map(md => ({ell: md.ell, m: md.m, re: Array.from(times, t => md.f(t)[0]), im: Array.from(times, t => md.f(t)[1])}))})
}

test('spin-weighted harmonics match the SXS catalogue forms (Boyle 2019, App. C), the s = 0 limit, and are orthonormal', () => {
  for (const th of [0, 0.4, 1.1, Math.PI / 2, 2.6, Math.PI]) {
    const c = Math.cos(th), sn = Math.sin(th), ph = 0.7
    const cases: [number, number, number, number][] = [
      [2, 2, Math.sqrt(5 / (64 * Math.PI)) * (1 + c) ** 2, 2], [2, -2, Math.sqrt(5 / (64 * Math.PI)) * (1 - c) ** 2, -2],
      [2, 1, Math.sqrt(5 / (16 * Math.PI)) * sn * (1 + c), 1], [2, -1, Math.sqrt(5 / (16 * Math.PI)) * sn * (1 - c), -1],
      [2, 0, Math.sqrt(15 / (32 * Math.PI)) * sn * sn, 0],
      [3, 3, -Math.sqrt(21 / (2 * Math.PI)) * Math.cos(th / 2) ** 5 * Math.sin(th / 2), 3],
    ]
    for (const [l, m, amp, mm] of cases) {
      const y = spinWeightedHarmonic(-2, l, m, th, ph)
      expect(Math.abs(y.re - amp * Math.cos(mm * ph))).toBeLessThan(1e-13)
      expect(Math.abs(y.im - amp * Math.sin(mm * ph))).toBeLessThan(1e-13)
    }
    // ordinary harmonics: Y_10 = sqrt(3/4pi) cos, Y_21 = -sqrt(15/8pi) sin cos e^{i phi}
    expect(Math.abs(spinWeightedPolar(0, 1, 0, th) - Math.sqrt(3 / (4 * Math.PI)) * c)).toBeLessThan(1e-13)
    expect(Math.abs(spinWeightedPolar(0, 2, 1, th) + Math.sqrt(15 / (8 * Math.PI)) * sn * c)).toBeLessThan(1e-13)
  }
  // orthonormality, l <= 8, Gauss-Legendre x uniform-phi quadrature
  const n = 12, nodes: {x: number; w: number}[] = []
  for (let i = 0; i < n; i++) { // Newton for Legendre roots
    let z = Math.cos(Math.PI * (i + 0.75) / (n + 0.5)), dp = 1
    for (let k = 0; k < 60; k++) { let p0 = 1, p1 = z; for (let j = 2; j <= n; j++) { const p2 = ((2 * j - 1) * z * p1 - (j - 1) * p0) / j; p0 = p1; p1 = p2 } dp = n * (z * p1 - p0) / (z * z - 1); z -= p1 / dp }
    nodes.push({x: z, w: 2 / ((1 - z * z) * dp * dp)})
  }
  let worst = 0
  for (let l = 2; l <= 8; l++) for (let l2 = 2; l2 <= 8; l2++) for (const m of [-l, 0, l]) {
    if (Math.abs(m) > l2) continue
    let s = 0
    for (const nd of nodes) s += nd.w * 2 * Math.PI * spinWeightedPolar(-2, l, m, Math.acos(nd.x)) * spinWeightedPolar(-2, l2, m, Math.acos(nd.x))
    worst = Math.max(worst, Math.abs(s - (l === l2 ? 1 : 0)))
  }
  expect(worst).toBeLessThan(1e-12)
  expect(() => spinWeightedHarmonic(-2, 1, 0, 0, 0)).toThrow(RangeError)
  expect(() => spinWeightedHarmonic(-2, 3, 4, 0, 0)).toThrow(RangeError)
})

test('import validates, copies, and never mutates its inputs', () => {
  const times = [0, 1, 2, 3, 4], re = [1, 2, 3, 4, 5], im = [0, 0, 0, 0, 0]
  const w = createNrWaveformModes({times, modes: [{ell: 2, m: 2, re, im}]})
  re[0] = 99
  expect(w.modes[0].re[0]).toBe(1)
  expect(Array.from(w.times)).toEqual(times)
  const bad = (t: number[], modes = [{ell: 2, m: 2, re, im}]) => () => createNrWaveformModes({times: t, modes})
  expect(bad([0, 1, 1, 3, 4])).toThrow(/strictly increasing/)
  expect(bad([0, 1, 2, 3, Number.NaN])).toThrow(/non-finite/)
  expect(bad([0, 1, 2])).toThrow(/at least 4/)
  expect(bad(times, [{ell: 2, m: 2, re, im}, {ell: 2, m: 2, re, im}])).toThrow(/duplicate/)
  expect(bad(times, [{ell: 2, m: 3, re, im}])).toThrow(/invalid NR mode/)
  expect(bad(times, [{ell: 2, m: 2, re: [1, 2, 3], im}])).toThrow(/length/)
  expect(bad(times, [{ell: 2, m: 2, re: [1, 2, Number.POSITIVE_INFINITY, 4, 5], im}])).toThrow(/non-finite/)
  expect(() => createNrWaveformModes({times, modes: []})).toThrow(/at least one mode/)
  // quantised JSON: scale applies, original arrays are untouched
  const json = {times, modes: [{ell: 2, m: 2, scale: 0.5, re: [2, 4, 6, 8, 10], im: [0, 0, 0, 0, 2]}]}
  expect(Array.from(importNrModesJson(json).modes[0].re)).toEqual([1, 2, 3, 4, 5])
  expect(json.modes[0].re[0]).toBe(2)
  expect(() => importNrModesJson({...json, modes: [{...json.modes[0], scale: 0}]})).toThrow(/scale/)
  // shifting times copies
  const sh = shiftNrTimes(w, 10)
  expect(sh.times[0]).toBe(10); expect(w.times[0]).toBe(0)
})

test('ASCII tables: comments, amplitude/phase columns, conjugation, shared-grid import and rejection of mismatched grids', () => {
  const txt = '# t Re Im\n0 1 0\n1 0 1\n\n% note\n2 -1 0\n3 0 -1 7\n'
  const s = parseNrAsciiSeries(txt)
  expect(Array.from(s.times)).toEqual([0, 1, 2, 3]); expect(Array.from(s.im)).toEqual([0, 1, 0, -1])
  const ap = parseNrAsciiSeries('0 2 0\n1 2 1.5707963267948966\n', {format: 'amp-phase'})
  expect(ap.re[1]).toBeCloseTo(0, 14); expect(ap.im[1]).toBeCloseTo(2, 14)
  expect(Array.from(parseNrAsciiSeries(txt, {conjugate: true}).im)).toEqual([-0, -1, -0, 1])
  expect(() => parseNrAsciiSeries('0 1\n')).toThrow(/line 1/)
  expect(() => parseNrAsciiSeries('0 1 x\n')).toThrow(/line 1/)
  const a = '0 1 0\n1 1 0\n2 1 0\n3 1 0\n', b = '0 0 1\n1 0 1\n2 0 1\n3.5 0 1\n'
  expect(() => importNrAsciiModes([{ell: 2, m: 2, text: a}, {ell: 2, m: 1, text: b}])).toThrow(/time grid differs/)
  const ok = importNrAsciiModes([{ell: 2, m: 2, text: a}, {ell: 2, m: 1, text: a.replace(/ 1 0/g, ' 0 1')}], {provenance: {name: 'ascii'}})
  expect(ok.modes.map(md => `${md.ell},${md.m}`)).toEqual(['2,1', '2,2']); expect(ok.provenance.name).toBe('ascii')
})

test('Lagrange interpolation and derivative are exact at nodes, high order on a smooth mode, and refuse to extrapolate', () => {
  const om = 0.3, w = synthetic([{ell: 2, m: 2, f: t => [Math.cos(om * t) * (1 + 0.01 * t), -Math.sin(om * t) * (1 + 0.01 * t)]}])
  for (const i of [0, 7, 200, 400]) {
    const v = nrModesAt(w, w.times[i])
    expect(Math.abs(v.re[0] - w.modes[0].re[i])).toBeLessThan(1e-13)
  }
  let worstV = 0, worstD = 0
  for (let k = 0; k < 300; k++) {
    const t = 1 + 98 * k / 299
    const v = nrModesAt(w, t), d = nrModesAt(w, t, 1)
    const amp = 1 + 0.01 * t
    worstV = Math.max(worstV, Math.abs(v.re[0] - Math.cos(om * t) * amp), Math.abs(v.im[0] + Math.sin(om * t) * amp))
    worstD = Math.max(worstD, Math.abs(d.re[0] - (0.01 * Math.cos(om * t) - om * amp * Math.sin(om * t))))
  }
  expect(worstV).toBeLessThan(1e-8); expect(worstD).toBeLessThan(1e-7)
  expect(() => nrModesAt(w, -0.1)).toThrow(/does not extrapolate/)
  expect(() => nrModesAt(w, 100.1)).toThrow(RangeError)
  expect(() => nrModesAt(w, 50, 0, {points: 5})).toThrow(/even/)
})

test('real SXS data: record shape, provenance, license and mode content', () => {
  expect(raw.provenance.license).toBe('CC-BY-4.0')
  expect(raw.provenance.catalogId).toBe('SXS:BBH:0305')
  expect(raw.provenance.source).toContain('zenodo.13182440')
  expect(raw.times[0]).toBeGreaterThanOrEqual(200); expect(raw.times.length).toBeGreaterThan(400)
  expect(raw.modes.length).toBe(10); expect(raw.ellMax).toBe(4); expect(raw.symmetry).toBe('none')
  expect(wave.modes.length).toBe(19); expect(wave.symmetry).toBe('equatorial-reflection-derived')
  const m22 = findNrMode(raw, 2, 2)!, i = m22.re.reduce((b, _, k) => (Math.hypot(m22.re[k], m22.im[k]) > Math.hypot(m22.re[b], m22.im[b]) ? k : b), 0)
  expect(Math.hypot(m22.re[i], m22.im[i])).toBeGreaterThan(0.389); expect(Math.hypot(m22.re[i], m22.im[i])).toBeLessThan(0.3895) // full data max 0.38930 at node resolution
  expect(nrEquatorialSymmetryDeviation(wave)).toBe(0) // derived modes are exact partners
  expect(nrEquatorialSymmetryDeviation(raw)).toBe(0)  // no partners present
})

test('interpolation on real data: dropping every second node is recovered to a small fraction of the amplitude', () => {
  const keep = (_: number, i: number) => i % 2 === 0
  const sparse = createNrWaveformModes({times: raw.times.filter(keep), modes: raw.modes.map(md => ({ell: md.ell, m: md.m, re: md.re.filter(keep), im: md.im.filter(keep)}))})
  let worst = 0
  for (let i = 1; i < raw.times.length - 1; i += 2) {
    const v = nrModesAt(sparse, raw.times[i]), q = raw.modes.findIndex(md => md.ell === 2 && md.m === 2)
    const amp = Math.hypot(raw.modes[q].re[i], raw.modes[q].im[i])
    worst = Math.max(worst, Math.hypot(v.re[q] - raw.modes[q].re[i], v.im[q] - raw.modes[q].im[i]) / amp)
  }
  expect(worst).toBeLessThan(3e-2) // stride 2 is twice as coarse as the excerpt grid (omega dt up to 0.9): ~1.6% observed
})

test('merger time, strain peak and fixed physical scaling of a GW150914-like total mass', () => {
  const pk = nrPeak(wave)
  expect(Math.abs(pk.timeM - FULL.peakTimeM)).toBeLessThan(0.25) // full-resolution peak of sum |h_lm|^2 over 77 modes
  expect(Math.abs(pk.amplitude - 0.5538) / 0.5538).toBeLessThan(0.01) // full-data norm of all 77 modes at the peak
  const s = nrPhysicalScale({totalMassSolar: 65, distanceM: 410 * 3.0856775814913673e22})
  expect(relErr(s.timeUnitS, 65 * NOMINAL_SOLAR_GM / SPEED_OF_LIGHT_MS ** 3)).toBeLessThan(1e-14)
  expect(relErr(s.lengthUnitM, 65 * NOMINAL_SOLAR_GM / SPEED_OF_LIGHT_MS ** 2)).toBeLessThan(1e-14)
  expect(relErr(s.strainScale, s.lengthUnitM / s.distanceM)).toBeLessThan(1e-15)
  expect(s.timeUnitS).toBeGreaterThan(3.2e-4); expect(s.timeUnitS).toBeLessThan(3.21e-4)
  // kg and solar-mass inputs agree when the same GM is used
  const k = nrPhysicalScale({totalMassKg: 65 * NOMINAL_SOLAR_GM / GRAVITATIONAL_CONSTANT, distanceM: 1e25})
  expect(relErr(k.timeUnitS, s.timeUnitS)).toBeLessThan(1e-14)
  // physical frequencies: omega_22 at the peak and in the ringdown for 65 solar masses
  const fPeak = nrAngularFrequencyToHz(nrModeFrequency(wave, 2, 2, pk.timeM), s)
  expect(fPeak).toBeGreaterThan(150); expect(fPeak).toBeLessThan(220)
  // invalid scale inputs
  expect(() => nrPhysicalScale({distanceM: 1})).toThrow(/exactly one/)
  expect(() => nrPhysicalScale({totalMassKg: 1, totalMassSolar: 1, distanceM: 1})).toThrow(/exactly one/)
  expect(() => nrPhysicalScale({totalMassSolar: 65, distanceM: 0})).toThrow(/distanceM/)
  // physical strain amplitude of the order observed for GW150914 (about 1e-21 for a typical orientation)
  const p = nrPolarizations(wave, {inclination: 2.0, azimuth: 0}, {scale: s})
  const peak = Math.max(...Array.from(p.hPlus, (a, i) => Math.hypot(a, p.hCross[i])))
  expect(peak).toBeGreaterThan(5e-22); expect(peak).toBeLessThan(5e-21)
  expect(p.physical).toBe(true); expect(relErr(p.timesS![10], wave.times[10] * s.timeUnitS)).toBeLessThan(1e-14)
})

test('polarisations: face-on circular, edge-on linear, psi rotation, azimuth phase, synthetic analytic mode', () => {
  const om = 0.4, A = 0.1
  const syn = expandEquatorialSymmetry(synthetic([{ell: 2, m: 2, f: t => [A * Math.cos(om * t), -A * Math.sin(om * t)]}]))
  const face = nrPolarizations(syn, {inclination: 0, azimuth: 0})
  const c0 = Math.sqrt(5 / (4 * Math.PI))
  for (const i of [3, 120, 300]) {
    const t = syn.times[i]
    expect(Math.abs(face.hPlus[i] - c0 * A * Math.cos(om * t))).toBeLessThan(1e-14) // h+ = c A cos(2 Phi)
    expect(Math.abs(face.hCross[i] - c0 * A * Math.sin(om * t))).toBeLessThan(1e-14) // hx = c A sin(2 Phi)
  }
  // edge-on: Y_{2,+-2}(pi/2) real equal, so h = 2 sqrt(5/64pi) Re(h22 e^{2i phi}); hx = 0
  const edge = nrPolarizations(syn, {inclination: Math.PI / 2, azimuth: 0.3})
  const c90 = 2 * Math.sqrt(5 / (64 * Math.PI))
  for (const i of [5, 100, 250]) {
    const t = syn.times[i]
    expect(Math.abs(edge.hPlus[i] - c90 * A * Math.cos(om * t - 0.6))).toBeLessThan(1e-14)
    expect(Math.abs(edge.hCross[i])).toBeLessThan(1e-14)
  }
  // psi = pi/4 turns (h+, hx) into (hx, -h+); psi = pi/2 flips sign
  const a = nrPolarizations(wave, {inclination: 0.8, azimuth: 0.4}), b = nrPolarizations(wave, {inclination: 0.8, azimuth: 0.4, polarizationAngle: Math.PI / 4}), c = nrPolarizations(wave, {inclination: 0.8, azimuth: 0.4, polarizationAngle: Math.PI / 2})
  for (const i of [0, 50, 300, 500]) {
    expect(Math.abs(b.hPlus[i] - a.hCross[i])).toBeLessThan(1e-14); expect(Math.abs(b.hCross[i] + a.hPlus[i])).toBeLessThan(1e-14)
    expect(Math.abs(c.hPlus[i] + a.hPlus[i])).toBeLessThan(1e-14)
  }
  // real data, edge-on: hx = 0 because the equatorial-symmetric sum is real
  const e2 = nrPolarizations(wave, {inclination: Math.PI / 2, azimuth: 0})
  const scale = Math.max(...Array.from(e2.hPlus, Math.abs))
  expect(Math.max(...Array.from(e2.hCross, Math.abs)) / scale).toBeLessThan(1e-13)
  // real data, face-on: circularly polarised, |h| ~ sqrt(5/4pi)|h22| to the higher-mode level
  const f2 = nrPolarizations(wave, {inclination: 0, azimuth: 0}), m22 = findNrMode(wave, 2, 2)!
  const q = wave.times.findIndex(t => t > 3000)
  expect(relErr(Math.hypot(f2.hPlus[q], f2.hCross[q]), c0 * Math.hypot(m22.re[q], m22.im[q]))).toBeLessThan(0.02)
  // sampling at arbitrary times equals sampling at nodes
  const t = wave.times[300], one = nrStrainAt(wave, t, {inclination: 0.8, azimuth: 0.4})
  expect(Math.abs(one.hPlus - a.hPlus[300]) + Math.abs(one.hCross - a.hCross[300])).toBeLessThan(1e-13)
  const resampled = nrPolarizations(wave, {inclination: 0.8, azimuth: 0.4}, {timesM: [t]})
  expect(Math.abs(resampled.hPlus[0] - a.hPlus[300])).toBeLessThan(1e-13)
})

test('radiated quantities: monochromatic analytic identities E, J = m E / omega and P = 0 for a (2,+-2) pair', () => {
  const om = 0.3, A = 0.02
  const w = expandEquatorialSymmetry(synthetic([{ell: 2, m: 2, f: t => [A * Math.cos(om * t), -A * Math.sin(om * t)]}], 0, 200, 801))
  const r = nrRadiatedQuantities(w)
  const T = w.times[w.times.length - 1] - w.times[0]
  // |hdot|^2 = om^2 A^2 per mode, two modes (m = +2, -2): dE/dt = 2 om^2 A^2 / 16 pi
  const E = 2 * om * om * A * A * T / (16 * Math.PI)
  expect(relErr(r.energy, E)).toBeLessThan(1e-7)
  expect(relErr(r.angularMomentumZ, 2 * E / om)).toBeLessThan(1e-7) // dJ/dt = (m / omega) dE/dt with both modes carrying +m|m|/omega
  const pm = Math.hypot(...r.linearMomentum)
  expect(pm / E).toBeLessThan(1e-12)
  // windowing: half the record carries half the energy for a stationary signal
  const half = nrRadiatedQuantities(w, {startM: 0, endM: 100})
  expect(relErr(half.energy, E / 2)).toBeLessThan(1e-6)
  expect(() => nrRadiatedQuantities(w, {startM: 50, endM: 50})).toThrow(/empty/)
})

test('real data: energy, angular momentum and linear momentum agree with the full-resolution integrals and horizon metadata', () => {
  const r = nrRadiatedQuantities(wave, {startM: 200})
  expect(r.symmetry).toBe('equatorial-reflection-derived')
  // against the original 77-mode data: only the retained-mode fraction is missing from the excerpt
  expect(Math.abs(r.energy / FULL.fullWindowEnergy - FULL.retainedModeEnergyFraction)).toBeLessThan(5e-4)
  expect(relErr(r.angularMomentumZ, FULL.fullWindowAngularMomentumZ)).toBeLessThan(5e-3)
  const dP = Math.hypot(r.linearMomentum[0] - FULL.fullWindowLinearMomentum[0], r.linearMomentum[1] - FULL.fullWindowLinearMomentum[1], r.linearMomentum[2] - FULL.fullWindowLinearMomentum[2])
  expect(dP / Math.hypot(...FULL.fullWindowLinearMomentum)).toBeLessThan(0.03)
  // against independent horizon-derived metadata (not the waveform): ADM energy and angular momentum, remnant mass, spin and kick
  const Madm = META.initial_ADM_energy, Jadm = META.initial_ADM_angular_momentum[2]
  const Mf = META.remnant_mass, chiF = META.remnant_dimensionless_spin[2]
  const early = Madm - Mf - r.energy // radiated before t = 200 M (junk + early inspiral): small and positive
  expect(early).toBeGreaterThan(0); expect(early).toBeLessThan(5e-4)
  const rem = nrRemnantFromBalance({massM: Madm, angularMomentumZ: Jadm}, r)
  expect(Math.abs(rem.massM - Mf)).toBeLessThan(5e-4)
  expect(relErr(rem.spinZ, chiF)).toBeLessThan(0.015)
  const kickMeta = Math.hypot(META.remnant_velocity[0], META.remnant_velocity[1])
  expect(relErr(rem.kickSpeed, kickMeta)).toBeLessThan(0.03)
  const dir = Math.atan2(rem.kick[1], rem.kick[0]), dirMeta = Math.atan2(META.remnant_velocity[1], META.remnant_velocity[0])
  expect(Math.abs(Math.atan2(Math.sin(dir - dirMeta), Math.cos(dir - dirMeta)))).toBeLessThan(0.1) // within ~6 degrees
  expect(Math.abs(rem.kick[2])).toBeLessThan(1e-7) // aligned spins: no out-of-plane kick
})

test('ringdown of the remnant follows the Berti-Cardoso-Will Kerr QNM fit; the fit never uses metadata', () => {
  const fit = nrFitRingdown(wave)
  expect(fit.nSamples).toBeGreaterThan(40); expect(fit.rmsLogAmplitude).toBeLessThan(0.05)
  const q = kerrFundamentalQnm22(META.remnant_mass, META.remnant_dimensionless_spin[2])
  expect(relErr(fit.omega, q.omega)).toBeLessThan(0.015) // 0.5555 vs 0.5584 on the full data
  expect(relErr(fit.decayRate, q.decayRate)).toBeLessThan(0.03) // 0.0853 vs 0.0858
  expect(relErr(fit.omega, 0.5555)).toBeLessThan(0.01) // full-resolution fit over the same window (SciPy/NumPy on all data)
  expect(relErr(fit.decayRate, 0.08526)).toBeLessThan(0.02)
  // QNM fit endpoints (Schwarzschild: Mw = 0.3737 within the quoted 1.85%): M w_R = f1 + f2 = 0.3683, Q = 2.1187
  const s0 = kerrFundamentalQnm22(1, 0)
  expect(Math.abs(s0.omega - 0.3737) / 0.3737).toBeLessThan(0.0185); expect(Math.abs(s0.quality - 2.1187)).toBeLessThan(1e-3)
  expect(() => kerrFundamentalQnm22(1, 1)).toThrow(RangeError)
})

test('NR playback versus quadrupole (Peters) evolution: NR chirps faster, and the gap grows as the orbit shrinks', () => {
  const early = nrQuadrupoleChirpComparison(wave, 1500, {m1, m2}), late = nrQuadrupoleChirpComparison(wave, 3200, {m1, m2})
  expect(early.pnParameterX).toBeLessThan(late.pnParameterX)
  expect(early.ratio).toBeGreaterThan(1.0); expect(early.ratio).toBeLessThan(1.2) // x = 0.075: about +7% (1PN, spin-orbit; Kepler a is gauge-dependent)
  expect(late.ratio).toBeGreaterThan(early.ratio); expect(late.ratio).toBeLessThan(1.4) // x = 0.105: about +20%
  expect(() => nrQuadrupoleChirpComparison(wave, wave.times[0], {m1, m2})).toThrow(RangeError)
  // Peters circular merger time from the orbital frequency at t = 450 M against the NR time to the peak
  const o = nrQuadrupoleChirpComparison(wave, 450, {m1, m2}), a = (Mtot / o.orbitalFrequency ** 2) ** (1 / 3)
  const peters = binaryCircularMergerTime({m1Kg: m1, m2Kg: m2, semiMajorAxisM: a, G: 1, c: 1})
  const nr = nrPeak(wave).timeM - 450
  expect(Math.abs(peters / nr - 1)).toBeLessThan(0.15)
})

test('playback is replay, not evolution: flags, stages, no extrapolation and fixed capability declaration', () => {
  const pb = createNrPlayback(wave)
  expect(pb.kind).toBe('numerical-relativity-playback'); expect(pb.evolved).toBe(false)
  expect(pb.capabilities).toBe(NR_PLAYBACK_CAPABILITIES)
  expect(pb.capabilities.evolvesSpacetime).toBe(false); expect(pb.capabilities.extrapolatesBeyondRecord).toBe(false)
  expect(Object.isFrozen(NR_PLAYBACK_CAPABILITIES)).toBe(true)
  const o = {inclination: 0.5, azimuth: 0}
  const before = pb.sample(pb.startM - 1, o), after = pb.sample(pb.endM + 1, o)
  expect(before.status).toBe('before-record'); expect(Number.isNaN(before.hPlus)).toBe(true); expect(before.stage).toBeNull()
  expect(after.status).toBe('after-record'); expect(Number.isNaN(after.hCross)).toBe(true)
  expect(pb.sample(pb.startM + 100, o).stage).toBe('inspiral')
  expect(pb.sample(pb.peakM, o).stage).toBe('merger')
  expect(pb.sample(pb.peakM + 40, o).stage).toBe('ringdown')
  expect(pb.sample(pb.peakM + 40, o).status).toBe('in-record')
  expect(pb.describe()).toContain('not evolved'); expect(pb.describe()).toContain('SXS:BBH:0305')
  expect(() => pb.sample(Number.NaN, o)).toThrow(RangeError)
  expect(pb.provenance.license).toBe('CC-BY-4.0')
  expect(Math.abs(pb.peakM - FULL.peakTimeM)).toBeLessThan(0.25)
  // the same recorded number every call: no state is advanced
  expect(pb.sample(1500, o)).toEqual(pb.sample(1500, o))
})
