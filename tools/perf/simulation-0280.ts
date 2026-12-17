import {multipleScattering} from '../../src/simulation/multiple'
import type {AtmosphereProfile} from '../../src/simulation/scattering'

const atmosphere: AtmosphereProfile = {
  radiusM: 6400000, heightM: 80000, rayleighScaleM: 8000, aerosolScaleM: 1500,
  rayleighRGB: [5.8e-6, 13.5e-6, 33.1e-6], aerosolPerM: 1.4e-5, asymmetry: .76,
}

function measure(orders: number, samples: number) {
  function renderSky() {
    return Array.from({length: 96}, (_, i) =>
      multipleScattering(atmosphere, 2 + (i % 8) * 8, 1 + Math.floor(i / 8) * 7, i * 47 % 360, orders, samples))
  }
  let results = renderSky()
  for (let i = 0; i < 6; i++) results = renderSky()
  const times = Array.from({length: 15}, () => {
    const start = performance.now()
    results = renderSky()
    return performance.now() - start
  }).sort((a, b) => a - b)
  const values = Float64Array.from(results.flatMap(result => [...result.radiance, ...result.transmittance, ...result.byOrder.flat()]))
  let hash = 2166136261
  for (const byte of new Uint8Array(values.buffer)) hash = Math.imul(hash ^ byte, 16777619)
  console.log(`${orders} orders, ${samples} samples: ${times[7].toFixed(2)} ms median; checksum ${hash >>> 0}`)
}

measure(4, 24)
measure(12, 48)
