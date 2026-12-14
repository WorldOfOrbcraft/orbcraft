import assert from 'node:assert/strict'
import {test} from 'bun:test'
import {annualMeanInsolation, dailyInsolation, illustrativeClimate, periodInsolation, solarLongitudeAt} from '../../src/simulation/climate.ts'
import {koppenLayer, koppenType, KOPPEN_TYPES, whittakerBiome, whittakerLayer, WHITTAKER_BIOMES} from '../../src/simulation/biomes.ts'
import {surfacePainter} from '../../src/terrain/surface.ts'

const rad = Math.PI / 180
const S0 = 1200 // an authored stellar flux, not Earth's
const near = (a: number, b: number, rel: number) => assert.ok(Math.abs(a - b) <= rel * Math.abs(b), `${a} vs ${b}`)

/** Independent check of the daily-mean formula: average max(0, cos zenith) over the hour angle numerically. */
function numericDaily(latDeg: number, lambdaDeg: number, orbit: { solarConstantWm2: number; obliquityDeg: number; eccentricity: number; perihelionLongitudeDeg: number; }) {
  const phi = latDeg * rad, lambda = lambdaDeg * rad, e = orbit.eccentricity
  const delta = Math.asin(Math.sin(orbit.obliquityDeg * rad) * Math.sin(lambda))
  const factor = ((1 + e * Math.cos(lambda - orbit.perihelionLongitudeDeg * rad)) / (1 - e * e)) ** 2
  let sum = 0
  const steps = 200000
  for (let k = 0; k < steps; k++) {
    const h = -Math.PI + (k + .5) * 2 * Math.PI / steps
    sum += Math.max(0, Math.sin(phi) * Math.sin(delta) + Math.cos(phi) * Math.cos(delta) * Math.cos(h))
  }
  return orbit.solarConstantWm2 * factor * sum / steps
}

test('daily insolation matches closed forms (Berger 1978) and a numerical hour-angle integral', () => {
  const circular = {solarConstantWm2: S0, obliquityDeg: 30, eccentricity: 0, perihelionLongitudeDeg: 0}
  near(dailyInsolation(0, 0, circular), S0 / Math.PI, 1e-12) // equator at equinox
  near(dailyInsolation(90, 90, circular), S0 * Math.sin(30 * rad), 1e-12) // pole at solstice
  assert.equal(dailyInsolation(80, 270, circular), 0) // polar night
  const eccentric = {solarConstantWm2: S0, obliquityDeg: 0, eccentricity: .2, perihelionLongitudeDeg: 40}
  near(dailyInsolation(0, 40, eccentric), S0 / Math.PI / (1 - .2) ** 2, 1e-12) // at perihelion a/r = 1/(1-e)
  const orbit = {solarConstantWm2: S0, obliquityDeg: 25, eccentricity: .1, perihelionLongitudeDeg: 250}
  for (const lat of [-85, -60, -30, -5, 0, 12, 45, 66, 72, 89]) for (const lambda of [0, 35, 90, 150, 200, 270, 330]) {
    const exact = dailyInsolation(lat, lambda, orbit), check = numericDaily(lat, lambda, orbit)
    assert.ok(Math.abs(exact - check) < 1e-6 * S0, `${lat} ${lambda}: ${exact} vs ${check}`)
  }
})

test('annual means match closed forms: S0/pi at a tilt-free equator, S0 sin(eps)/pi at a pole, S0/(4 sqrt(1-e^2)) globally', () => {
  near(annualMeanInsolation(0, {solarConstantWm2: S0, obliquityDeg: 0, eccentricity: 0, perihelionLongitudeDeg: 0}), S0 / Math.PI, 1e-12)
  near(annualMeanInsolation(90, {solarConstantWm2: S0, obliquityDeg: 40, eccentricity: 0, perihelionLongitudeDeg: 0}), S0 * Math.sin(40 * rad) / Math.PI, 1e-5)
  const orbit = {solarConstantWm2: S0, obliquityDeg: 35, eccentricity: .3, perihelionLongitudeDeg: 100}
  let sum = 0
  const bands = 360
  for (let k = 0; k < bands; k++) {const lat = -90 + (k + .5) * 180 / bands; sum += annualMeanInsolation(lat, orbit, 2880) * Math.cos(lat * rad) * Math.PI / bands / 2}
  near(sum, S0 / (4 * Math.sqrt(1 - .3 * .3)), 2e-4)
  // Kepler timing: perihelion and aphelion are half an orbit apart in time.
  const e = .3, varpi = 100 * rad
  const E = 2 * Math.atan(Math.sqrt((1 - e) / (1 + e)) * Math.tan(-varpi / 2)), M0 = E - e * Math.sin(E)
  const toPerihelion = ((-M0) / (2 * Math.PI) % 1 + 1) % 1
  near(solarLongitudeAt(toPerihelion, orbit) / rad, 100, 1e-9)
  near(solarLongitudeAt((toPerihelion + .5) % 1, orbit) / rad, 280, 1e-9)
  assert.equal(periodInsolation(10, orbit).length, 12)
})

function world(f: (lon: number, lat: number) => number) {
  const width = 181, height = 91, values = new Float32Array(width * height)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) values[y * width + x] = f(-180 + 2 * x, 90 - 2 * y)
  return {width, height, bounds: [-180, -90, 180, 90] as [number, number, number, number], values}
}
const orbit = {solarConstantWm2: 1361, obliquityDeg: 23.44, eccentricity: .0167, perihelionLongitudeDeg: 283}

test('the illustrative climate responds as its model states: lapse rate, continentality and rain shadow', () => {
  // One continent from -60 to 60 E with a north-south ridge at 0 E in the westerly band.
  const grid = world((lon: number, lat: number) => Math.abs(lon) <= 60 && Math.abs(lat) <= 70 ? (Math.abs(lon) < 4 ? 3000 : 200) : -3000)
  const before = Float32Array.from(grid.values)
  const climate = illustrativeClimate(grid, {radiusM: 6.371e6, orbit})
  assert.equal(climate.illustrative, true)
  assert.deepEqual(grid.values, before)
  const n = grid.width * grid.height, at = (lon: number, lat: number) => ((90 - lat) / 2) * grid.width + (lon + 180) / 2
  // Lapse rate: the ridge is 2800 m above its neighbours; its annual mean is lower by about 0.0065 * 2800.
  const ridge = at(0, 44), plain = at(-6, 44)
  assert.ok(climate.meanTemperatureC[plain] - climate.meanTemperatureC[ridge] > 15)
  // Continentality: the seasonal range grows inland.
  const range = (i: number) => {let lo = Infinity, hi = -Infinity; for (let p = 0; p < 12; p++) {const t = climate.temperatureC[p * n + i]; lo = Math.min(lo, t); hi = Math.max(hi, t)} return hi - lo}
  assert.ok(range(at(-30, 50)) > range(at(-58, 50)))
  assert.ok(climate.coastDistanceKm[at(-30, 50)] > climate.coastDistanceKm[at(-58, 50)])
  // Westerlies at 44 N: the lee (east) side of the ridge is drier than the windward side.
  assert.equal(climate.windFromWest[(90 - 44) / 2], 1)
  assert.equal(climate.windFromWest[(90 - 10) / 2], -1)
  assert.ok(climate.annualPrecipitationMm[at(8, 44)] < climate.annualPrecipitationMm[at(-6, 44)])
  // Polar rows are colder than the equator, and the sea keeps its full moisture.
  assert.ok(climate.meanTemperatureC[at(-100, 80)] < climate.meanTemperatureC[at(-100, 0)] - 30)
  assert.ok(climate.precipitationMm.every(Number.isFinite) && climate.temperatureC.every(Number.isFinite))
})

test('Köppen follows the rules of Peel et al. (2007) on constructed monthly series', () => {
  const flat = (v: number) => Array(12).fill(v)
  assert.equal(koppenType(flat(27), flat(200), true), 'Af')
  // Cold month >= 18, driest month 30 mm, MAP 2230 mm: 100 - 2230/25 = 10.8 <= 30 -> Am.
  assert.equal(koppenType(flat(27), [30, ...Array(11).fill(200)], true), 'Am')
  assert.equal(koppenType(flat(27), [0, 0, 0, 0, 0, 300, 300, 300, 300, 300, 300, 0], true), 'Aw')
  // MAT 25, no seasonality in rain: threshold 2*25+14 = 64; MAP 120 < 320 -> BWh.
  assert.equal(koppenType(flat(25), flat(10), true), 'BWh')
  assert.equal(koppenType(flat(25), flat(40), true), 'BSh') // 480 is between 5x and 10x the threshold
  assert.equal(koppenType(flat(5), flat(3), true), 'BWk')
  // Summer half first: hot dry summers (months 0-5), wet winters -> Csa.
  const med = [16, 20, 24, 26, 24, 20, 16, 12, 9, 8, 9, 12]
  assert.equal(koppenType(med, [20, 10, 5, 5, 10, 30, 80, 100, 110, 110, 100, 80], true), 'Csa')
  // The same series in the southern hemisphere has wet summers, so it is not Cs.
  assert.notEqual(koppenType(med, [20, 10, 5, 5, 10, 30, 80, 100, 110, 110, 100, 80], false).slice(0, 2), 'Cs')
  assert.equal(koppenType([12, 15, 17, 18, 16, 13, 9, 6, 4, 3, 5, 8], flat(80), true), 'Cfb')
  assert.equal(koppenType([5, 12, 18, 20, 17, 10, 0, -10, -18, -20, -15, -5], flat(50), true), 'Dfb')
  assert.equal(koppenType([0, 8, 14, 16, 12, 2, -20, -35, -45, -48, -40, -15], flat(30), true), 'Dfd')
  assert.equal(koppenType([-10, -2, 4, 6, 2, -6, -20, -28, -32, -30, -25, -18], flat(30), true), 'ET')
  assert.equal(koppenType(flat(-25), flat(30), true), 'EF')
  // A cool dry series (warmest month 2 C, threshold 2*2+14 = 18 mm, MAP 12 mm) is B unless polar is tested first;
  // at MAT -25 the threshold is negative, so no precipitation makes it arid.
  assert.equal(koppenType(flat(2), flat(1), true), 'BWk')
  assert.equal(koppenType(flat(2), flat(1), true, {polarFirst: true}), 'ET')
  assert.equal(koppenType(flat(-25), flat(1), true), 'EF')
  assert.throws(() => koppenType(flat(1).slice(1), flat(1), true))
})

test('biome layers are ClassLayers the existing surface painter draws, with ocean left transparent', () => {
  assert.equal(whittakerBiome(-10, 30), 'tundra')
  assert.equal(whittakerBiome(0, 60), 'boreal-forest')
  assert.equal(whittakerBiome(10, 30), 'temperate-grassland-desert')
  assert.equal(whittakerBiome(10, 300), 'temperate-rainforest')
  assert.equal(whittakerBiome(25, 20), 'subtropical-desert')
  assert.equal(whittakerBiome(25, 300), 'tropical-rainforest')
  assert.equal(whittakerBiome(25, 300, {tropicalCm: [50, 400]}), 'tropical-seasonal-forest-savanna')
  const grid = world((lon: number, lat: number) => Math.abs(lon) <= 60 && Math.abs(lat) <= 70 ? 300 : -3000)
  const climate = illustrativeClimate(grid, {radiusM: 6.371e6, orbit})
  const koppen = koppenLayer(climate, {colors: {Af: '#123456'}}), whittaker = whittakerLayer(climate)
  for (const [layer, names] of [[koppen, KOPPEN_TYPES], [whittaker, WHITTAKER_BIOMES]] as const) {
    assert.equal(layer.kind, 'classes')
    assert.equal(Object.keys(layer.colors).length, names.length)
    const at = (lon: number, lat: number) => layer.grid.values[((90 - lat) / 2) * grid.width + (lon + 180) / 2]
    assert.equal(at(-120, 0), 0)
    assert.ok(at(0, 0) >= 1 && at(0, 0) <= names.length)
    const paint = surfacePainter([layer]), land = new Uint8ClampedArray(4), sea = new Uint8ClampedArray(4)
    paint(land, 0, [0, 0]); paint(sea, 0, [-120, 0])
    assert.equal(land[3], 255)
    assert.equal(sea[3], 0)
  }
  assert.equal(koppen.colors[1], '#123456')
  const classes = new Set(koppen.grid.values)
  assert.ok(classes.size >= 5, `only ${[...classes].map(c => KOPPEN_TYPES[c - 1])}`)
})
