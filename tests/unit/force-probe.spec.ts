import {expect, test} from 'bun:test'
import {createPlanetForces, formatForceProbe, readForceProbe, WET_DEPTH_M} from '../../src/simulation/forces'
import {globalCellIndex} from '../../src/terrain/spill'

function ocean() {
  return createPlanetForces({width: 16, height: 8, elevation: new Float32Array(128).fill(-4000)})
}

test('cell centres, poles, the antimeridian and invalid locations', () => {
  const f = ocean()
  for (const x of [-540, -180, 180, 540]) {
    expect(readForceProbe(f, x, 90)).toMatchObject({index: 0, lon: -168.75, lat: 78.75, widthDeg: 22.5, heightDeg: 22.5})
    expect(readForceProbe(f, x, -90)?.index).toBe(112)
  }
  for (let i = 0; i < 128; i++) {
    const x = (i % 16 + .5) * 22.5 - 180, y = 90 - (Math.floor(i / 16) + .5) * 22.5
    expect(readForceProbe(f, x, y)?.index).toBe(i)
    expect(globalCellIndex(x, y, f.width, f.height)).toBe(i)
  }
  for (const [x, y] of [[0, -91], [0, 91], [NaN, 0], [0, Infinity]]) expect(readForceProbe(f, x, y)).toBeNull()
  expect(formatForceProbe(null, 'en')).toBe('')
})

test('the reported cell does not mix an exposed shore with a wet neighbour', () => {
  const f = ocean(), i = 4 * f.width + 8
  const shore = f.shoreline!
  f.water[i] = WET_DEPTH_M
  f.wave[i] = 999
  f.wave[i - 1] = -.75
  shore.cells[i] = -1
  expect(readForceProbe(f, 0, 0)).toMatchObject({shore: 'exposed', levelChangeM: null})
  expect(formatForceProbe(readForceProbe(f, 0, 0), 'zh')).toBe('退水')
  expect(formatForceProbe(readForceProbe(f, -.001, 0), 'zh')).toBe('水位偏差 -0.75 m')
  f.water[i] = 1.125
  shore.cells[i] = 1
  expect(formatForceProbe(readForceProbe(f, 0, 0), 'en')).toBe('Flood depth 1.13 m')
})

test('wind magnitude, signed heat, metres and the seismic ceiling come directly from published fields', () => {
  const f = ocean()
  expect(formatForceProbe(readForceProbe(f, -180, 90), 'en')).toBe('')
  f.windEast[0] = -3; f.windNorth[0] = 4
  f.heightDelta[0] = -13.5; f.heat[0] = -2 / f.heatScaleK
  f.shake[0] = 1; f.wave[0] = .3125
  const a = readForceProbe(f, -180, 90)
  expect(a).toMatchObject({windSpeedMps: 5, windEastMps: -3, windNorthMps: 4, terrainChangeM: -13.5, depthM: 4000})
  expect(a!.temperatureChangeK).toBeCloseTo(-2, 5)
  expect(formatForceProbe(a, 'en')).toBe('Water level Δ +0.31 m · Terrain Δ -13.5 m · Wind 5 m/s · Temperature Δ -2 K · Ground speed ≥1 m/s')
  f.reset()
  expect(a!.levelChangeM).toBe(.3125)
  expect(formatForceProbe(readForceProbe(f, -180, 90), 'zh')).toBe('')
})

test('atmosphere and melt are never described as sea water', () => {
  for (const material of ['gas', 'star', 'rock', 'ice', 'magma'] as const) {
    const f = createPlanetForces({width: 16, height: 8, material, elevation: new Float32Array(128).fill(-300)})
    f.wave[0] = 2
    const p = readForceProbe(f, -180, 90)
    const label = formatForceProbe(p, 'en')
    expect(label).not.toContain('Water')
    if (material === 'rock' || material === 'ice') expect(label).toBe('')
    else expect(label).toBe(material === 'magma' ? 'Lava level Δ +2 m' : 'Layer height Δ +2 m')
  }
})

test('a real wave, its checkpoint and the quiet sea remain independent of the readout', () => {
  const f = createPlanetForces({width: 128, height: 64, elevation: new Float32Array(8192).fill(-2600)})
  const restore = f.checkpoint()
  f.apply({kind: 'tsunami', lon: 179, lat: 3, radiusDeg: 5, strength: 1})
  for (let i = 0; i < 6; i++) f.step(1 / 30)
  const idx = f.wave.indexOf(Math.max(...f.wave)), old = f.wave.slice(), rev = {...f.revision}
  const lon = ((idx % 128) + .5) * 360 / 128 - 180, lat = 90 - (Math.floor(idx / 128) + .5) * 180 / 64
  const probe = readForceProbe(f, lon, lat)
  expect(probe!.levelChangeM).toBe(old[idx])
  expect(formatForceProbe(probe, 'zh')).toContain('水位偏差 +')
  expect(f.wave).toEqual(old)
  expect(f.revision).toEqual(rev)
  restore()
  expect(formatForceProbe(readForceProbe(f, lon, lat), 'zh')).toBe('')
})
