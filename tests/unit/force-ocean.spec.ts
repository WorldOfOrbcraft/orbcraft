import {expect, test} from 'bun:test'
import {createAdvectedForces, createPlanetForces, type OceanSeeds} from '../../src/simulation/forces'
import {paintEpochCells} from '../../src/terrain/epochs'

const width = 128, height = 64, n = width * height
const at = (x: number, y = 32) => y * width + x
const centre = (x: number, y = 32): [number, number] => [(x + .5) * 360 / width - 180, 90 - (y + .5) * 180 / height]
const options = {width, height, material:'ocean'} as const

test('an ocean follows submerged cell edges across the date line and never fills disconnected depressions', () => {
  const elevation = new Float32Array(n).fill(5)
  for (const i of [at(0), at(127), at(126), at(125, 31), at(1, 33), at(4), at(6)]) elevation[i] = -30
  elevation[at(1)] = NaN
  elevation[at(2)] = 0
  const oceanSeeds = [centre(0), centre(4), centre(4), centre(8)]
  const source = elevation.slice()
  const field = createAdvectedForces({...options, elevation, oceanSeeds})
  for (const i of [at(0), at(127), at(126), at(4)]) expect(field.water[i]).toBe(30)
  for (const i of [at(125,31), at(1,33), at(1), at(2), at(6)]) expect(field.water[i]).toBe(0)
  expect(field.groundElevationM![at(6)]).toBe(-30)
  expect(field.shoreline!.count).toBe(0)
  expect(field.active).toBe(false)
  expect(new Uint32Array(elevation.buffer)).toEqual(new Uint32Array(source.buffer))
  // The dry depression still heats as solid ground.
  field.apply({kind:'heat',lon:centre(6)[0],lat:centre(6)[1],radiusDeg:2.5,strength:3})
  expect(field.heat[at(6)]).toBeGreaterThan(.5)
  oceanSeeds.push(centre(6))
  elevation.fill(-100)
  field.reset()
  expect(field.water[at(6)]).toBe(0)
  expect(field.groundElevationM![at(6)]).toBe(-30)
  expect(field.water[at(0)]).toBe(30)
  expect(field.shoreline!.count).toBe(0)
})

test('empty, missing and invalid seeds have distinct meanings, and a gas layer is independent of the ocean', () => {
  const elevation = new Float32Array(n).fill(-50)
  expect(createPlanetForces({...options,elevation,oceanSeeds:[]}).fluidVolume()).toBe(0)
  expect(createPlanetForces({...options,elevation}).water[12]).toBe(50)
  expect(() => createPlanetForces({...options,elevation,oceanSeeds:[[0,91]]})).toThrow('coordinate')
  const gas = {...options,elevation,material:'gas'} as const
  expect(createPlanetForces({...gas,oceanSeeds:[]}).water).toEqual(createPlanetForces(gas).water)
})

test('the reference epoch painter, native painter and initial liquid agree on a common bed', () => {
  const elevations = Float32Array.from({length:n}, (_, i) => i % 23 < 3 || i % 128 === 35 ? 0 : -45)
  const oceanSeeds: OceanSeeds = [centre(1),centre(27),centre(71,1),centre(54,63)]
  const field = createPlanetForces({...options, elevation:elevations, oceanSeeds})
  const expected = Uint8Array.from(field.water, x => Number(x > 0))
  for (const backend of ['ts','wasm'] as const) {
    const result = paintEpochCells({width,height,elevations,ice:undefined}, {oceanSeeds,backend,radiusM:6371008.8})
    expect(result.ocean).toEqual(expected)
  }
})

test('a breached dry sill lets seawater into a basin with no artificial refill, on both backends', () => {
  const elevation = new Float32Array(n).fill(800)
  for (let y=25;y<40;y++) {
    for (let x=48;x<64;x++) elevation[at(x,y)]=-400
    for (let x=65;x<73;x++) elevation[at(x,y)]=-75
  }
  elevation[at(64)] = 20
  const oceanSeeds = [centre(52)]
  const run = (backend:'ts'|'wasm') => {
    const f = createPlanetForces({...options,elevation,oceanSeeds,backend})
    const volume = f.fluidVolume()
    const before = f.checkpoint()
    f.apply({kind:'storm',lon:-110,lat:30,radiusDeg:3,strength:.1})
    for(let i=0;i<20;i++) f.step(.05)
    expect(f.water[at(65)]).toBe(0)
    expect(f.shoreline!.count).toBe(0)
    before()
    const [lon,lat]=centre(64)
    f.apply({kind:'rift',lon,lat,radiusDeg:3,strength:.05,bearingDeg:0})
    expect(f.groundElevationM![at(64)]).toBeLessThan(0)
    expect(f.water[at(64)]).toBe(0)
    for(let i=0;i<80;i++) f.step(.05)
    expect(f.water[at(65)]).toBeGreaterThan(.01)
    expect(f.shoreline!.cells[at(65)]).toBe(1)
    expect(Math.abs(f.fluidVolume()/volume-1)).toBeLessThan(1e-12)
    const flooded = f.water.slice()
    before()
    expect(f.water[at(65)]).toBe(0)
    expect(f.shoreline!.count).toBe(0)
    expect(f.groundElevationM![at(64)]).toBe(20)
    expect(f.fluidVolume()).toBe(volume)
    return flooded
  }
  expect(run('wasm')).toEqual(run('ts'))
})
