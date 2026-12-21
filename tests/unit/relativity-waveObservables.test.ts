import {expect, test} from 'bun:test'
import {
  collectFinitePsi4, extrapolatePsi4, prepareWaveObserver, projectDetectorStrain, psi4ToNews, psi4ToStrain,
  retimePsi4, scaleWaveStrainToSI, synthesizeWave, waveAngularMomentumZFlux, waveEnergyFlux,
} from '../../src/physics/relativity/waveObservables'
import type {Psi4Sphere} from '../../src/physics/relativity/waveExtraction'

test('quadratic inverse-radius extrapolation recovers curved complex data and reports noise amplification',()=>{
  const times=Float64Array.of(0,1,2,3)
  const shells=[10,20,30,40].map(radius=>({quantity:'curvature' as const,radius,times,
    modes:[{ell:2,m:2,re:times.map(t=>t+5/radius+30/radius**2),im:times.map(t=>1-t-40/radius**2)}]}))
  const fit=extrapolatePsi4(shells,times,2)
  expect(fit.fit!.noiseGain).toBeGreaterThan(extrapolatePsi4(shells,times).fit!.noiseGain)
  for(const t of times) {
    expect(fit.modes[0]!.re[t]).toBeCloseTo(t,12)
    expect(fit.modes[0]!.im[t]).toBeCloseTo(1-t,12)
  }
  expect(()=>extrapolatePsi4(shells.slice(0,2),times,2)).toThrow()
  const plan=prepareWaveObserver(fit.modes,1,.4)
  const ref=synthesizeWave(fit,1,.4)
  expect(plan.project(fit)).toEqual(ref)
  for(const t of times) expect(plan.sample(Float64Array.of(fit.modes[0]!.re[t]!),Float64Array.of(fit.modes[0]!.im[t]!)))
    .toEqual({plus:ref.plus[t]!,cross:ref.cross[t]!})
  expect(()=>plan.sample(times,times)).toThrow()
  expect(()=>plan.project({...fit,modes:[{...fit.modes[0]!,m:-2}]})).toThrow()
})

test('FFT and direct integration agree for signed frequencies and non-power-of-two records',()=>{
  for(const n of [16,63,128,129,250,257,511]) {
    const times=Float64Array.from({length:n},(_,i)=>i/8)
    const re=times.map(t=>Math.cos(3*t)+0.1*Math.sin(4*t))
    const im=times.map(t=>Math.sin(-2*t))
    const series={quantity:'curvature' as const,radius:100,times,modes:[{ell:2,m:2,re,im}]}
    for(const integrate of [psi4ToNews,psi4ToStrain]) {
      const a=integrate(series,0.4).modes[0]!,b=integrate(series,0.4,'direct').modes[0]!
      for(const key of ['re','im'] as const)
        for(let i=0;i<n;i++) expect(a[key][i]).toBeCloseTo(b[key][i]!,12)
    }
  }
})

const sphere = (radius: number, re: number, im: number): Psi4Sphere => ({
  radius, center: [0, 0, 0], samples: [], modes: [{ell: 2, m: 2, re, im}],
})

test('snapshot collection and retarded alignment recover a complex inverse-radius intercept', () => {
  const shells = [10, 20, 40].map((radius, index) => {
    const delay = radius + 2 * Math.log(radius / 2 - 1)
    const snapshots = Array.from({length: 6}, (_, i) => {
      const u = i - index / 4
      return {time: u + delay, sphere: sphere(radius, (2 + u + 6 / radius) / radius, (-u - 8 / radius) / radius)}
    })
    const raw = collectFinitePsi4(snapshots)
    const aligned = retimePsi4(raw, radius, 1)
    expect(aligned.times[0]).toBeCloseTo(-index / 4, 12)
    expect(raw.modes[0]!.re[0]).toBe(snapshots[0]!.sphere.modes[0]!.re)
    return aligned
  })
  const result = extrapolatePsi4(shells, [0.5, 1.5, 2.5, 3.5])
  result.times.forEach((t, i) => {
    expect(result.modes[0]!.re[i]).toBeCloseTo(2 + t, 12)
    expect(result.modes[0]!.im[i]).toBeCloseTo(-t, 12)
  })
  expect(() => extrapolatePsi4(shells, [0, 1, 2, 6])).toThrow(/overlap/)
  expect(() => extrapolatePsi4([shells[0]!, shells[0]!], [0, 1, 2, 3])).toThrow(/distinct/)
  expect(() => retimePsi4(collectFinitePsi4(Array.from({length: 4}, (_, time) => ({time, sphere: sphere(2, 0, 0)}))), 2, 1)).toThrow(/2M/)
})

test('complex monochromatic curvature gives analytic news, strain, energy and signed Jz flux', () => {
  for (const omega of [-1, 1]) {
    const shifted = retimePsi4(collectFinitePsi4(Array.from({length: 15}, (_, i) => {
      const u = i * 2 * Math.PI / 15
      return {time: 4 + u, sphere: sphere(4, (3 - 2 * Math.cos(omega * u)) / 4, (-2 * Math.sin(omega * u) - 1) / 4)}
    })))
    const news = psi4ToNews(shifted, 0.4), strain = psi4ToStrain(shifted, 0.4)
    const energy = waveEnergyFlux(news), momentum = waveAngularMomentumZFlux(strain, news)
    shifted.times.forEach((u, i) => {
      expect(strain.modes[0]!.re[i]).toBeCloseTo(2 * Math.cos(omega * u), 12)
      expect(strain.modes[0]!.im[i]).toBeCloseTo(2 * Math.sin(omega * u), 12)
      expect(news.modes[0]!.re[i]).toBeCloseTo(-2 * omega * Math.sin(omega * u), 12)
      expect(news.modes[0]!.im[i]).toBeCloseTo(2 * omega * Math.cos(omega * u), 12)
      expect(energy[i]).toBeCloseTo(1 / (4 * Math.PI), 12)
      expect(momentum[i]).toBeCloseTo(-omega / (2 * Math.PI), 12)
    })
    expect(psi4ToStrain(shifted, 2).modes[0]!.re[0]).toBeCloseTo(0.5, 12)
    expect(psi4ToNews(shifted, 2).modes[0]!.im[0]).toBeCloseTo(omega, 12)
    expect(() => psi4ToNews({...shifted, times: shifted.times.map(t => t * t)}, 0.4)).toThrow(/uniform/)
    expect(() => waveAngularMomentumZFlux(strain, {...news, times: news.times.map(t => t + 1)})).toThrow(/share/)
  }
})

test('analytic quadrupole at the pole has the expected polarization, SI scale and detector response', () => {
  const field = retimePsi4(collectFinitePsi4(Array.from({length: 4}, (_, time) => ({time, sphere: sphere(2, 0.5, 1)}))))
  const strain = synthesizeWave({...field, quantity: 'strain'}, 0, Math.PI / 4)
  const normalization = Math.sqrt(5 / (4 * Math.PI))
  expect(strain.plus[0]).toBeCloseTo(-2 * normalization, 12)
  expect(strain.cross[0]).toBeCloseTo(-normalization, 12)
  const scaled = scaleWaveStrainToSI(strain, {totalMassKg: 4, distanceM: 16, G: 2, c: 2})
  expect(scaled.times[3]).toBe(1)
  expect(scaled.plus[0]).toBeCloseTo(-normalization / 4, 12)
  expect(projectDetectorStrain(scaled, 0.5, -0.25)[0]).toBeCloseTo(-3 * normalization / 32, 12)
})
