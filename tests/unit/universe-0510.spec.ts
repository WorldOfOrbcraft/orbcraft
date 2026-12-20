import {describe, expect, test} from 'bun:test'
import {readFileSync} from 'node:fs'
import {gzipSync} from 'node:zlib'
import {
  AU_M, PARSEC_M, LIGHT_YEAR_M, MEGAPARSEC_M, formatDistance, universeScale,
  splitDouble, encodeHighLow, eyeHighLow, relativeToEye, FloatingOrigin,
  perspective, windowDepth, depthStep, clipPlanes, UniverseCamera, quatFromAxisAngle, quatMatrix, quatFromMatrix, zoomPath,
  measureJitter, float32Project,
  magnitudeFlux, combineMagnitudes, apparentMagnitude, absoluteMagnitude, bvTemperature, temperatureBv, gaiaGToV, blackbodyColour, starColour,
  starColourFast, moffat, moffatVolume, moffatAlpha, starSprite, magnitudeIlluminanceLux, resolveStarDisplay, STAR_DISPLAY,
  parseStarTable, encodeStarCatalog, decodeStarCatalog, loadStarCatalog, selectStars, catalogBytes, STAR_DISTANCE_KNOWN, STAR_COLOUR_KNOWN, STAR_V_FROM_G,
  ICRS_TO_GALACTIC, equatorialDirection, icrsToGalactic, galacticToIcrs, galacticLonLat,
  kroupaSampler, imfMeanMass, mainSequence, bolometricCorrection, multiplicityFraction, generateStarSystem, sag13ExpectedPlanets, cummingExpectedGiants,
  planetMassFromRadius, planetRadiusFromMass, seededRandom,
  MILKY_WAY_LIKE, galaxyDensity, armStrength, sampleGalaxy, sampleStarfield, galactocentricOfIcrs,
  classifyDevice, resolveUniversePreset, UNIVERSE_PRESETS,
} from '../../src/universe/index.ts'
import {
  buildCubePatch, cubeFaceDirection, cubeFaceOf, cubeTileAt, cubeTileShape, cubeTileKey, selectCubeSphereTiles, boundsOverlap, CubeSphereLod,
  gridTileHeight, cubeTileChildren,
} from '../../src/terrain/cubeSphere.ts'
import {geographicTiling, TerrainStreamer, tileKey, type TerrainTileSource} from '../../src/terrain/streaming.ts'
import {planetDiscForCamera, planetLodBlend} from '../../src/gpu/universe/handoff.ts'
import {compositeGLSL, starDisplayUniforms} from '../../src/gpu/universe/shaders.ts'
import {shoulderToneMap} from '../../src/three/toneMapping.ts'

const fixture = (name: string) => readFileSync(new URL(`../fixtures/universe/${name}`, import.meta.url), 'utf8')
const R = 6_371_000

describe('units and scales', () => {
  test('exact definitions and the scale ladder', () => {
    expect(AU_M).toBe(149_597_870_700)
    expect(LIGHT_YEAR_M).toBe(9_460_730_472_580_800)
    expect(PARSEC_M / AU_M).toBeCloseTo(206_264.806_247, 5)
    expect(universeScale(1)).toBe('surface')
    expect(universeScale(4e5)).toBe('planet')
    expect(universeScale(AU_M)).toBe('system')
    expect(universeScale(PARSEC_M)).toBe('interstellar')
    expect(universeScale(MEGAPARSEC_M)).toBe('intergalactic')
    expect(formatDistance(1.5)).toBe('1.5 m')
    expect(formatDistance(AU_M)).toBe('1 au')
    expect(formatDistance(MEGAPARSEC_M * 3.2)).toBe('3.2 Mpc')
  })
})

describe('precision', () => {
  test('high + low halves keep 48 bits; inputs are not written', () => {
    for (const v of [AU_M + .123456, 1.234567890123e20, -7.5e15 + .5, 6371000.0001]) {
      const [h, l] = splitDouble(v)
      expect(Math.abs(h + l - v)).toBeLessThanOrEqual(Math.abs(v) * 2 ** -47)
    }
    const input = new Float64Array([AU_M + .25, 1, -2])
    const copy = input.slice()
    const {high, low} = encodeHighLow(input)
    expect(input).toEqual(copy)
    expect(high[0] + low[0]).toBeCloseTo(AU_M + .25, 3)
    const eye = eyeHighLow([AU_M, 0, 0])
    expect(eye[0] + eye[3]).toBe(AU_M)
    expect([...relativeToEye([AU_M + 1.5, 2, 3], [AU_M, 0, 0])]).toEqual([1.5, 2, 3])
  })

  test('the floating origin rebases only past its distance', () => {
    const origin = new FloatingOrigin({rebaseDistanceM: 100})
    expect(origin.update([50, 0, 0])).toBe(false)
    expect(origin.update([AU_M, 0, 0])).toBe(true)
    expect(origin.shift[0]).toBe(AU_M)
    expect([...origin.toLocal([AU_M + 2, 0, 0])]).toEqual([2, 0, 0])
    expect(origin.toWorld([2, 0, 0])[0]).toBe(AU_M + 2)
    expect(origin.rebases).toBe(1)
  })
})

describe('camera and depth', () => {
  const near = .5
  test('reversed Z maps near to 1 and far to 0; standard maps them to 0 and 1', () => {
    const base = {fovY: 1, aspect: 1, near, far: 1e6}
    expect(windowDepth(near, {...base, depth: 'reversed'})).toBeCloseTo(1, 12)
    expect(windowDepth(1e6, {...base, depth: 'reversed'})).toBeCloseTo(0, 12)
    expect(windowDepth(near, {...base, depth: 'standard'})).toBeCloseTo(0, 12)
    expect(windowDepth(1e6, {...base, depth: 'standard'})).toBeCloseTo(1, 12)
    expect(windowDepth(1e6, {...base, depth: 'logarithmic'})).toBeCloseTo(1, 12)
    const inf = perspective({fovY: 1, aspect: 1, near, far: Infinity, depth: 'reversed'})
    expect(inf[10]).toBe(0); expect(inf[14]).toBe(near); expect(inf[11]).toBe(-1)
    expect(() => perspective({...base, near: 0})).toThrow()
  })

  test('depth resolution: reversed float stays relative at every scale, a fixed-point standard buffer does not', () => {
    const reversed = {fovY: 1, aspect: 1, near: 1, far: Infinity, depth: 'reversed' as const}
    for (const z of [10, 1e7, AU_M, PARSEC_M, MEGAPARSEC_M]) expect(depthStep(z, reversed) / z).toBeLessThan(3e-7)
    const standard = {fovY: 1, aspect: 1, near: 1, far: 1e22, depth: 'standard' as const}
    expect(depthStep(AU_M, standard) / AU_M).toBeGreaterThan(1)
    const log = {fovY: 1, aspect: 1, near: 1, far: 1e27, depth: 'logarithmic' as const}
    for (const z of [10, AU_M, MEGAPARSEC_M]) expect(depthStep(z, log) / z).toBeLessThan(1e-5)
    expect(clipPlanes(1, 'reversed')).toEqual({near: .5, far: Infinity})
    expect(clipPlanes(0, 'logarithmic').near).toBe(1e-3)
  })

  test('look-at, quaternion round trip and float64 projection', () => {
    const camera = new UniverseCamera({position: [AU_M, 0, 0], fovY: Math.PI / 3, aspect: 2})
    camera.lookAt([AU_M, 1000, 0])
    const f = camera.forward()
    expect(f[1]).toBeCloseTo(1, 12)
    const p = camera.project([AU_M, 1000, 0], 200, 100)!
    expect(p.x).toBeCloseTo(100, 6); expect(p.y).toBeCloseTo(50, 6); expect(p.depth).toBeCloseTo(1000, 6)
    expect(camera.project([AU_M, -1000, 0], 200, 100)).toBeUndefined()
    const q = quatFromAxisAngle([1, 2, 3], .7)
    const back = quatFromMatrix(quatMatrix(q))
    const sign = Math.sign(back[3] * q[3])
    for (let i = 0; i < 4; i++) expect(back[i] * sign).toBeCloseTo(q[i], 12)
    expect(camera.nearest([{centre: [AU_M, 0, 0], radiusM: 1}]).altitudeM).toBe(-1)
  })

  test('zoom path from 1 m above a planet to 1 Mpc and back is finite, smooth and ends exactly', () => {
    const from = {focus: [AU_M, 0, 0] as const, distanceM: 1}
    const to = {focus: [MEGAPARSEC_M, 3 * PARSEC_M, 0] as const, distanceM: 1e3 * PARSEC_M}
    const path = zoomPath(from, to)
    expect(Number.isFinite(path.length)).toBe(true)
    let previous = path.at(0)
    expect(previous.distanceM).toBeCloseTo(1, 9)
    let maxRatio = 1
    for (let i = 1; i <= 2000; i++) {
      const s = path.at(i / 2000)
      expect(Number.isFinite(s.distanceM) && s.focus.every(Number.isFinite)).toBe(true)
      maxRatio = Math.max(maxRatio, s.distanceM / previous.distanceM, previous.distanceM / s.distanceM)
      previous = s
    }
    // Steady in log distance: no frame of 2000 changes the distance by more than a few percent of a decade.
    expect(maxRatio).toBeLessThan(1.1)
    const end = path.at(1)
    expect(end.distanceM).toBe(to.distanceM)
    expect([...end.focus]).toEqual([...to.focus])
    const pure = zoomPath({focus: [0, 0, 0], distanceM: 1}, {focus: [0, 0, 0], distanceM: 1e22})
    expect(pure.at(.5).distanceM).toBeCloseTo(1e11, -2)
  })
})

describe('vertex jitter at planet-surface scale with a solar-system scene', () => {
  // Earth 1 au from the origin (the Sun), the eye 1 m above its surface, looking along the ground.
  const centre = [AU_M, 0, 0] as const
  const scene = () => {
    const camera = new UniverseCamera({fovY: Math.PI / 3, aspect: 16 / 9})
    return {camera, width: 1920, height: 1080, objectCentre: [AU_M + R, 0, 0] as const}
  }
  const points = Array.from({length: 25}, (_, i) => [centre[0] + R, (i % 5 - 2) * 2, 10 + Math.floor(i / 5) * 5] as const)
  const move = (camera: UniverseCamera, s: number) => {
    camera.position.set([centre[0] + R + 1, s * 1e-3, 0])
    camera.lookAt([centre[0] + R, s * 1e-3, 20], [1, 0, 0])
  }
  test('absolute float32 is kilometres off; floating origin, RTE and object offsets are sub-pixel', () => {
    const results = (['absolute', 'floating-origin', 'relative-to-eye', 'object-offset'] as const).map(s => measureJitter(s, scene(), points, 200, move))
    const [absolute, floating, rte, offset] = results
    // Rounded to float32 at 1 au, the eye and the ground merge: points jump kilometres or fall behind the eye.
    expect(absolute.maxErrorPx).toBeGreaterThan(100)
    expect(absolute.lost).toBeGreaterThan(0)
    for (const r of [floating, rte, offset]) {
      expect(r.maxErrorPx).toBeLessThan(.05)
      expect(r.jitterPx).toBeLessThan(.01)
      expect(r.samples).toBe(200 * 25)
      expect(r.lost).toBe(0)
    }
  })
  test('float32Project agrees with the float64 projection near the origin', () => {
    const camera = new UniverseCamera({position: [0, 0, 5]})
    camera.lookAt([0, 0, 0], [0, 1, 0])
    const exact = camera.project([1, 1, 0], 800, 600)!
    const approx = float32Project([1, 1, 0], 'absolute', {camera, width: 800, height: 600})!
    expect(Math.hypot(approx[0] - exact.x, approx[1] - exact.y)).toBeLessThan(1e-3)
  })
})

describe('photometry', () => {
  test('magnitudes', () => {
    expect(magnitudeFlux(5)).toBeCloseTo(.01, 12)
    expect(combineMagnitudes([1, 1])).toBeCloseTo(1 - 2.5 * Math.log10(2), 12)
    expect(apparentMagnitude(4.83, 10 * PARSEC_M)).toBeCloseTo(4.83, 12)
    expect(absoluteMagnitude(apparentMagnitude(-1, 123 * PARSEC_M), 123 * PARSEC_M)).toBeCloseTo(-1, 10)
    expect(magnitudeIlluminanceLux(0)).toBeCloseTo(2.54e-6, 8)
  })
  test('Ballesteros temperature, its inverse and Gaia G → V', () => {
    expect(bvTemperature(.65)).toBeCloseTo(5778, -1)
    for (const bv of [-.3, 0, .65, 1.5, 2]) expect(temperatureBv(bvTemperature(bv))).toBeCloseTo(bv, 10)
    expect(gaiaGToV(10, 0)).toBeCloseTo(10.02704, 10)
    expect(gaiaGToV(10, 1)).toBeCloseTo(10 - (-.02704 + .01424 - .2156 + .01426), 10)
    expect(gaiaGToV(10, 9)).toBe(gaiaGToV(10, 5))
  })
  test('black-body colours: D65-like near 6500 K, hot blue, cool red; luminance 1', () => {
    const white = blackbodyColour(6504)
    for (const c of white) expect(c).toBeCloseTo(1, 1)
    const hot = starColour(-.3), cool = starColour(1.8)
    expect(hot[2]).toBeGreaterThan(hot[0]); expect(cool[0]).toBeGreaterThan(cool[2])
    for (const c of [hot, cool, white]) expect(.2126 * c[0] + .7152 * c[1] + .0722 * c[2]).toBeCloseTo(1, 10)
    const fast = starColourFast(.9)
    starColour(.9).forEach((c, i) => expect(Math.abs(fast[i] - c) / c).toBeLessThan(.003))
    expect([...starColourFast(Number.NaN)]).toEqual([1, 1, 1])
  })
  test('Moffat volume and FWHM; sprites grow with brightness and vanish below the cutoff', () => {
    const a = moffatAlpha(2, 4.765)
    expect(moffat(1, a, 4.765)).toBeCloseTo(.5, 12)
    let sum = 0
    for (let x = -60; x <= 60; x += .05) for (let y = -60; y <= 60; y += .05) sum += moffat(Math.hypot(x, y), a, 4.765) * .0025
    expect(sum / moffatVolume(a, 4.765)).toBeCloseTo(1, 3)
    const sirius = starSprite(-1.46), faint = starSprite(6), invisible = starSprite(20)
    expect(sirius.radiusPx).toBeGreaterThan(faint.radiusPx)
    expect(invisible.radiusPx).toBe(0)
    expect(starSprite(6, {exposure: 100}).energy).toBeCloseTo(100 * faint.energy, 9)
    const u = starDisplayUniforms()
    expect(u.shape[1]).toBeCloseTo(moffatVolume(u.shape[0], u.beta[0]), 12)
    // A field set to undefined (as a frame passes an unset reference) keeps its default instead of turning NaN.
    expect(resolveStarDisplay({referenceMagnitude: undefined, exposure: 2})).toEqual({...STAR_DISPLAY, exposure: 2})
    expect(starDisplayUniforms({referenceMagnitude: undefined}).display[0]).toBe(STAR_DISPLAY.referenceMagnitude)
    expect(starSprite(6, {referenceMagnitude: undefined}).energy).toBe(faint.energy)
  })
  test('the composite curve is the library shoulder curve', () => {
    expect(compositeGLSL).toContain('.76')
    // CPU port of ocShoulder, compared with three/toneMapping's reference.
    const shoulder = (c: number[]) => {
      const peak = Math.max(...c)
      if (peak <= .76) return c
      const d = .24, next = 1 - d * d / (peak + d - .76), s = c.map(x => x * next / peak), blend = 1 - 1 / (.15 * (peak - next) + 1)
      return s.map(x => x + (next - x) * blend)
    }
    for (const c of [[.2, .5, .1], [3, 1, .2], [40, 39, 38]]) {
      const ref = shoulderToneMap(c)
      shoulder(c).forEach((x, i) => expect(x).toBeCloseTo(ref[i], 12))
    }
  })
})

describe('host catalogues', () => {
  test('Hipparcos-style table: distances, flags, brightest first', () => {
    const catalog = parseStarTable(fixture('synthetic-hipparcos.csv'))
    expect(catalog.count).toBe(6)
    expect(catalog.source).toBe('Hipparcos (host file)')
    expect(Array.from(catalog.magnitude)).toEqual([1, 3.5, 4, 5.25, 6, 9.5])
    const first = Math.hypot(catalog.positionsPc[0], catalog.positionsPc[1], catalog.positionsPc[2])
    expect(first).toBeCloseTo(10, 6)
    expect(catalog.absoluteMagnitude[0]).toBeCloseTo(1, 5)
    expect(catalog.flags[0]).toBe(STAR_DISTANCE_KNOWN | STAR_COLOUR_KNOWN)
    // No parallax / negative parallax: the placeholder distance, flagged unknown; missing colour: NaN.
    const noPlx = Array.from(catalog.ids).indexOf(900004n), negative = Array.from(catalog.ids).indexOf(900005n)
    expect(catalog.flags[noPlx] & STAR_DISTANCE_KNOWN).toBe(0)
    expect(Number.isNaN(catalog.bv[negative])).toBe(true)
    expect(Math.hypot(catalog.positionsPc[noPlx * 3], catalog.positionsPc[noPlx * 3 + 1], catalog.positionsPc[noPlx * 3 + 2])).toBeCloseTo(1000, 3)
    expect(parseStarTable(fixture('synthetic-hipparcos.csv'), {magnitudeLimit: 4}).count).toBe(3)
    expect(parseStarTable(fixture('synthetic-hipparcos.csv'), {maxStars: 2}).count).toBe(2)
  })
  test('Gaia export: G → V, colour only with a host conversion, 64-bit ids', () => {
    const plain = parseStarTable(fixture('synthetic-gaia.csv'))
    expect(plain.source).toBe('Gaia (host file)')
    expect(plain.ids[0]).toBe(4295806720000000003n)
    expect(plain.flags[0] & STAR_V_FROM_G).toBe(0)
    const coloured = parseStarTable(fixture('synthetic-gaia.csv'), {bpRpToBv: x => .8 * x})
    const i = Array.from(coloured.ids).indexOf(4295806720000000001n)
    expect(coloured.magnitude[i]).toBeCloseTo(gaiaGToV(8, .82), 5)
    expect(coloured.bv[i]).toBeCloseTo(.656, 5)
    expect(coloured.flags[i] & STAR_V_FROM_G).toBe(STAR_V_FROM_G)
    // 0.05 mas is below the default 0.1 mas floor.
    const far = Array.from(coloured.ids).indexOf(4295806720000000002n)
    expect(coloured.flags[far] & STAR_DISTANCE_KNOWN).toBe(0)
  })
  test('headerless hip_main fields', () => {
    const catalog = parseStarTable(fixture('synthetic-hip_main.dat'), {format: 'hip_main'})
    expect(catalog.count).toBe(2)
    expect(catalog.ids[0]).toBe(900011n)
    expect(catalog.bv[0]).toBeCloseTo(.65, 6)
  })
  test('binary round trip, gzip and selection; the loader reads bytes, blobs and responses', async () => {
    const catalog = parseStarTable(fixture('synthetic-hipparcos.csv'))
    const bytes = encodeStarCatalog(catalog)
    const back = decodeStarCatalog(bytes)
    expect(back.count).toBe(catalog.count)
    expect(back.source).toBe(catalog.source)
    expect(Array.from(back.ids)).toEqual(Array.from(catalog.ids))
    for (let i = 0; i < catalog.count * 3; i++) expect(Math.abs(back.positionsPc[i] - catalog.positionsPc[i])).toBeLessThanOrEqual(Math.abs(catalog.positionsPc[i]) * 1e-7 + 1e-9)
    expect(catalogBytes(back)).toBe(6 * (8 + 24 + 12 + 1))
    const fromGzip = await loadStarCatalog(gzipSync(bytes))
    expect(Array.from(fromGzip.magnitude)).toEqual(Array.from(back.magnitude))
    const fromText = await loadStarCatalog(new Blob([fixture('synthetic-hipparcos.csv')]), {magnitudeLimit: 5})
    expect(fromText.count).toBe(3)
    const fromResponse = await loadStarCatalog('https://example.invalid/stars.bin', {fetch: (async () => new Response(bytes as BodyInit)) as unknown as typeof fetch, maxStars: 1})
    expect(fromResponse.count).toBe(1)
    await expect(loadStarCatalog(bytes, {maxBytes: 10})).rejects.toThrow()
    expect(selectStars(catalog, {magnitudeLimit: 3.5}).count).toBe(2)
  })
})

describe('frames', () => {
  test('the ICRS → galactic matrix is orthonormal and puts the centre at l = 0', () => {
    const m = ICRS_TO_GALACTIC
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      const dot = m[i * 3] * m[j * 3] + m[i * 3 + 1] * m[j * 3 + 1] + m[i * 3 + 2] * m[j * 3 + 2]
      expect(dot).toBeCloseTo(i === j ? 1 : 0, 9)
    }
    // Sgr A* is near RA 266.4168°, Dec −29.0078°: l ≈ 359.94°, b ≈ −0.05°.
    const [l, b] = galacticLonLat(icrsToGalactic(equatorialDirection(266.4168, -29.0078)))
    expect(Math.abs(((l + 180) % 360) - 180)).toBeLessThan(.1)
    expect(Math.abs(b)).toBeLessThan(.1)
    const v = [.3, -.4, .5]
    galacticToIcrs(icrsToGalactic(v)).forEach((x, i) => expect(x).toBeCloseTo(v[i], 9))
  })
})

describe('procedural systems (illustrative)', () => {
  test('Kroupa sampler matches its mean and slope', () => {
    const sample = kroupaSampler(), random = seededRandom(1)
    let sum = 0, above = 0
    const n = 200_000
    for (let i = 0; i < n; i++) {const m = sample(random); sum += m; if (m > 1) above++}
    expect(sum / n / imfMeanMass()).toBeCloseTo(1, 1)
    // Share of stars above 1 M☉ for 0.08–150 M☉ under Kroupa 2001: about 8 %.
    expect(above / n).toBeGreaterThan(.06); expect(above / n).toBeLessThan(.1)
  })
  test('main sequence near the Sun; Torres BC of the Sun', () => {
    const sun = mainSequence(1)
    expect(sun.luminositySun).toBe(1)
    expect(sun.absoluteMagnitudeV).toBeCloseTo(4.85, 1)
    expect(bolometricCorrection(5772)).toBeCloseTo(-.08, 2)
    expect(mainSequence(.2).temperatureK).toBeLessThan(mainSequence(2).temperatureK)
    expect(multiplicityFraction(1)).toBeCloseTo(.44, 6)
    expect(multiplicityFraction(100)).toBe(.8)
  })
  test('occurrence: SAG13 and Cumming totals; planet counts over many FGK systems match them', () => {
    const [small, large] = sag13ExpectedPlanets()
    expect(small).toBeCloseTo(2.05, 1); expect(large).toBeCloseTo(.264, 2)
    expect(cummingExpectedGiants(2, 2000)).toBeCloseTo(.105, 10)
    let planets = 0
    const n = 3000
    for (let i = 0; i < n; i++) planets += generateStarSystem(i, {massSun: 1}).planets.length
    const expected = small + large + cummingExpectedGiants(640, 3652.5)
    // Period-ratio pruning removes some drafts and close binaries drop others: between 60 % and 100 % of the draft rate.
    expect(planets / n).toBeGreaterThan(.6 * expected * (1 - .44 * .3)); expect(planets / n).toBeLessThan(expected)
  })
  test('same seed, same system; every system says it is illustrative', () => {
    expect(generateStarSystem(1234)).toEqual(generateStarSystem(1234))
    const s = generateStarSystem(99, {massSun: 1})
    expect(s.illustrative).toBe(true)
    expect(s.models.length).toBeGreaterThan(5)
    for (let i = 1; i < s.planets.length; i++) expect(s.planets[i].periodDays / s.planets[i - 1].periodDays).toBeGreaterThanOrEqual(1.2)
    expect(planetRadiusFromMass(planetMassFromRadius(1.1)!)).toBeCloseTo(1.1, 10)
    expect(planetRadiusFromMass(planetMassFromRadius(5)!)).toBeCloseTo(5, 10)
    expect(planetMassFromRadius(20)).toBeUndefined()
  })
})

describe('procedural galaxy (illustrative)', () => {
  test('0.1 stars per pc³ at the Sun; arm ridges in [0, 1]', () => {
    expect(galaxyDensity(MILKY_WAY_LIKE, -8200, 0, 25)).toBeCloseTo(.1, 6)
    expect(galaxyDensity(MILKY_WAY_LIKE, -4000, 0, 0)).toBeGreaterThan(galaxyDensity(MILKY_WAY_LIKE, -12000, 0, 0))
    expect(galaxyDensity(MILKY_WAY_LIKE, 30_000, 0, 0)).toBe(0)
    for (let x = -15000; x <= 15000; x += 1500) for (let y = -15000; y <= 15000; y += 1500) {
      const a = armStrength(MILKY_WAY_LIKE, x, y)
      expect(a).toBeGreaterThanOrEqual(0); expect(a).toBeLessThanOrEqual(1)
    }
  })
  test('far-view particles: deterministic, light shares as configured, ICRS heliocentric', () => {
    const a = sampleGalaxy(MILKY_WAY_LIKE, 7, 20_000), b = sampleGalaxy(MILKY_WAY_LIKE, 7, 20_000)
    expect(Array.from(a.positionsPc.subarray(0, 30))).toEqual(Array.from(b.positionsPc.subarray(0, 30)))
    const shares = [0, 0, 0]
    for (const c of a.component) shares[c]++
    MILKY_WAY_LIKE.lightShares.forEach((s, i) => expect(shares[i] / a.count).toBeCloseTo(s, 1))
    // The Sun-centred cloud has its centre of light toward the Galactic centre, ~8 kpc away.
    let gx = 0
    for (let i = 0; i < a.count; i++) gx += galactocentricOfIcrs(a.positionsPc.subarray(i * 3, i * 3 + 3))[0]
    expect(Math.abs(gx / a.count)).toBeLessThan(1500)
    expect(a.illustrative).toBe(true)
  })
  test('local starfield: the same cells give the same stars; counts follow the density', () => {
    const centre = [0, 0, 0]
    const one = sampleStarfield(MILKY_WAY_LIKE, 3, centre, {radiusPc: 20})
    const two = sampleStarfield(MILKY_WAY_LIKE, 3, centre, {radiusPc: 20})
    expect(Array.from(one.ids)).toEqual(Array.from(two.ids))
    const expected = .1 * 4 / 3 * Math.PI * 20 ** 3
    expect(one.count / expected).toBeGreaterThan(.8); expect(one.count / expected).toBeLessThan(1.2)
    expect(one.kind).toBe('procedural')
    // A system seed reproduces the star.
    const seed = Number(one.ids[0])
    expect(generateStarSystem(seed, {noPlanets: true}).stars[0].absoluteMagnitudeV).toBeCloseTo(one.absoluteMagnitude[0], 4)
    // Excluding the catalogue's sphere and cutting by magnitude.
    const holed = sampleStarfield(MILKY_WAY_LIKE, 3, centre, {radiusPc: 20, excludeWithinPc: 10, magnitudeLimit: 8})
    for (let i = 0; i < holed.count; i++) {
      expect(Math.hypot(holed.positionsPc[i * 3], holed.positionsPc[i * 3 + 1], holed.positionsPc[i * 3 + 2])).toBeGreaterThanOrEqual(10)
      expect(holed.magnitude[i]).toBeLessThanOrEqual(8 + 1e-4)
    }
  })
})

describe('performance tiers', () => {
  test('renderer strings sort into tiers; a shell override wins', () => {
    const tier = (renderer: string, extra = {}) => classifyDevice({renderer, ...extra}).tier
    expect(tier('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)')).toBe('software')
    expect(tier('ANGLE (NVIDIA, NVIDIA GeForce RTX 5070 Ti (0x00002C05) Direct3D11 vs_5_0 ps_5_0, D3D11)')).toBe('discrete')
    expect(tier('ANGLE (Intel, Intel(R) UHD Graphics 620 (0x00005917) Direct3D11 vs_5_0 ps_5_0, D3D11)')).toBe('integrated')
    expect(tier('ANGLE (AMD, AMD Radeon(TM) Graphics (0x00001681) Direct3D11 vs_5_0 ps_5_0, D3D11)')).toBe('integrated')
    expect(tier('Adreno (TM) 740')).toBe('phone')
    expect(tier('Mali-G715')).toBe('phone')
    expect(tier('Apple GPU', {userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 0})).toBe('integrated')
    expect(tier('Apple GPU', {userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 5})).toBe('phone')
    expect(tier('', {deviceMemoryGiB: 32, hardwareConcurrency: 24})).toBe('discrete')
    const detected = classifyDevice({renderer: 'Adreno 740', clipControl: false})
    expect(resolveUniversePreset(detected).maxStars).toBe(UNIVERSE_PRESETS.phone.maxStars)
    expect(resolveUniversePreset(detected, {tier: 'discrete'}).depth).toBe('logarithmic')
    expect(resolveUniversePreset(detected, {tier: 'discrete', depth: 'reversed'}).depth).toBe('reversed')
    expect(resolveUniversePreset('integrated', {maxStars: 7}).maxStars).toBe(7)
    expect(() => resolveUniversePreset('phone', {maxStar: 3} as never)).toThrow()
    expect(() => resolveUniversePreset('phone', {renderScale: 0})).toThrow()
    expect(Object.isFrozen(resolveUniversePreset('phone'))).toBe(true)
  })
})

describe('cube-sphere LOD', () => {
  test('face coordinates round-trip; tiles hold their points; bounds overlap across the antimeridian', () => {
    for (let face = 0; face < 6; face++) for (const [u, v] of [[.1, .2], [.5, .5], [.93, .07]]) {
      const back = cubeFaceOf(cubeFaceDirection(face, u, v))
      expect(back.face).toBe(face); expect(back.u).toBeCloseTo(u, 12); expect(back.v).toBeCloseTo(v, 12)
    }
    const d = cubeFaceDirection(3, .3, .8)
    expect(cubeTileKey(cubeTileAt(d, 4))).toBe('3/4/4/12')
    const shape = cubeTileShape({face: 2, level: 3, x: 3, y: 4})
    expect(shape.bounds[0]).toBeGreaterThan(shape.bounds[2]) // the −X face's middle crosses 180°
    expect(boundsOverlap(shape.bounds, [179, -1, 179.5, 1])).toBe(true)
    expect(boundsOverlap([170, 0, -170, 10], [-175, 5, -172, 6])).toBe(true)
    expect(boundsOverlap([10, 0, 20, 10], [30, 0, 40, 10])).toBe(false)
    expect(cubeTileShape({face: 4, level: 1, x: 0, y: 0}).bounds[3]).toBe(90)
  })

  test('selection: six roots from far away, deep levels 1 m above the ground, within the budget', () => {
    const far = selectCubeSphereTiles({position: [AU_M, 0, 0], viewportHeight: 1080, fovY: 1}, {radiusM: R})
    expect(far.tiles.length).toBeLessThanOrEqual(6)
    expect(far.tiles.every(t => t.tile.level === 0)).toBe(true)
    const near = selectCubeSphereTiles({position: [R + 1, 0, 0], viewportHeight: 1080, fovY: 1}, {radiusM: R, maxTiles: 300})
    expect(near.tiles.length).toBeLessThanOrEqual(300)
    expect(Math.max(...near.tiles.map(t => t.tile.level))).toBeGreaterThanOrEqual(18)
    expect(near.culled).toBeGreaterThan(0) // the far side is behind the horizon
    // Selected tiles never overlap: none is an ancestor of another.
    const keys = new Set(near.tiles.map(t => t.key))
    for (const t of near.tiles) for (let p = t.tile; p.level > 0;) {p = {face: p.face, level: p.level - 1, x: p.x >> 1, y: p.y >> 1}; expect(keys.has(cubeTileKey(p))).toBe(false)}
  })

  test('patches: edges shared with a neighbour coincide; skirts reach below the coarser neighbour', () => {
    const height = (lon: number, lat: number) => 800 * Math.sin(lon * .7) * Math.cos(lat * .9)
    const a = buildCubePatch({face: 0, level: 3, x: 3, y: 3}, {radiusM: R, segments: 8, height})
    const b = buildCubePatch({face: 0, level: 3, x: 4, y: 3}, {radiusM: R, segments: 8, height})
    for (let j = 0; j <= 8; j++) {
      const ia = j * 9 + 8, ib = j * 9
      // Float32 offsets from each patch's own centre: equal to within their spacing (0.125 m at 10⁶ m); skirts cover the rest.
      for (let k = 0; k < 3; k++) expect(Math.abs(a.positions[ia * 3 + k] + a.centre[k] - (b.positions[ib * 3 + k] + b.centre[k]))).toBeLessThan(.3)
      for (let k = 0; k < 3; k++) expect(a.normals[ia * 3 + k]).toBeCloseTo(b.normals[ib * 3 + k], 4)
    }
    expect(a.indices.length).toBe((64 + 32) * 6)
    expect(a.gridVertices).toBe(81)
    // A level-4 child of b on b's u = 0 edge: its edge vertices depart from b's coarser edge (straight segments between
    // b's edge vertices) by less than b's skirt depth, so the skirt closes the T-junction gap.
    const fine = buildCubePatch(cubeTileChildren({face: 0, level: 3, x: 4, y: 3})[0], {radiusM: R, segments: 8, height})
    const world = (patch: typeof b, v: number) => [0, 1, 2].map(k => patch.positions[v * 3 + k] + patch.centre[k])
    let gap = 0
    for (let j = 0; j <= 8; j++) {
      const f = world(fine, j * 9), c = j / 2, j0 = Math.floor(c), j1 = Math.min(8, j0 + 1), t = c - j0
      const p0 = world(b, j0 * 9), p1 = world(b, j1 * 9)
      gap = Math.max(gap, Math.hypot(...[0, 1, 2].map(k => f[k] - (p0[k] * (1 - t) + p1[k] * t))))
    }
    const skirt = Math.hypot(...[0, 1, 2].map(k => b.positions[b.gridVertices * 3 + k] - b.positions[k])) // skirt vertex under grid vertex 0
    expect(gap).toBeGreaterThan(0)
    expect(gap).toBeLessThan(skirt)
  })

  test('the streamer drives heights; patches rebuild when finer tiles arrive; the source data is untouched', async () => {
    const grids = new Map<string, {width: number; height: number; values: Float32Array}>()
    const source: TerrainTileSource<{width: number; height: number; values: Float32Array}> = {
      id: 'ramp', tiling: geographicTiling(), maxLevel: 6,
      async load(tile) {
        await new Promise(r => setTimeout(r, 1))
        const values = new Float32Array(17 * 17).fill(100 + tile.level)
        const grid = {width: 17, height: 17, values}
        grids.set(tileKey(tile), grid)
        return grid
      },
      heights: data => [data.values[0], data.values[0]],
    }
    const streamer = new TerrainStreamer({source, radiusM: R, sizeOf: d => d.values.byteLength, lod: {maxLevel: 6}})
    const lod = new CubeSphereLod({radiusM: R, segments: 8, streamer, sampleTile: gridTileHeight, maxTiles: 64, heightRange: [0, 200]})
    const view = {position: [R + 2e6, 1e5, 2e5], viewportHeight: 720, fovY: 1}
    let frame = lod.update(view)
    expect(frame.patches.length).toBeGreaterThan(0)
    expect(frame.patches.every(p => p.maxHeightM === 0)).toBe(true) // nothing loaded yet: the fallback height 0
    for (let i = 0; i < 100 && !frame.streamed!.complete; i++) {await new Promise(r => setTimeout(r, 3)); frame = lod.update(view)}
    for (let i = 0; i < 20 && frame.stale + frame.built > 0; i++) frame = lod.update(view)
    expect(frame.streamed!.complete).toBe(true)
    const near = frame.patches.filter(p => p.sources.length)
    expect(near.length).toBeGreaterThan(0)
    expect(near.every(p => p.maxHeightM >= 100)).toBe(true)
    // Same view again: nothing rebuilt.
    expect(lod.update(view).built).toBe(0)
    for (const [key, grid] of grids) expect(grid.values.every(v => v === 100 + Number(key.split('/')[0]))).toBe(true)
    expect(frame.bytes).toBeGreaterThan(0)
    streamer.dispose()
  })
})

describe('disc and LOD handoff', () => {
  test('blend ends and monotonic cross-fade', () => {
    expect(planetLodBlend(1, R)).toEqual({disc: 0, mesh: 1})
    expect(planetLodBlend(R, R)).toEqual({disc: 1, mesh: 0})
    let last = 0
    for (let h = .05 * R; h <= .3 * R; h *= 1.05) {const b = planetLodBlend(h, R); expect(b.disc + b.mesh).toBeCloseTo(1, 12); expect(b.disc).toBeGreaterThanOrEqual(last); last = b.disc}
  })
  test('the disc lens puts the planet where the float64 camera projects it, axes in the disc frame', () => {
    const camera = new UniverseCamera({position: [AU_M + 3 * R, 2e5, 1e6], fovY: .8, aspect: 1})
    camera.lookAt([AU_M + 1e5, 0, 0], [0, 0, 1])
    const planet = {centre: [AU_M, 0, 0] as const, radiusM: R}
    const placed = planetDiscForCamera(camera, planet, 800, 800, [1, 0, 0])
    const exact = camera.project(planet.centre, 800, 800)!
    expect(placed.visible).toBe(true)
    expect(placed.x).toBeCloseTo(exact.x, 6); expect(placed.y).toBeCloseTo(exact.y, 6)
    // Disc axes are +X 90° E, +Y north, +Z 0° E: the lens's north is the camera's view of +Z.
    const north = camera.toCamera([camera.position[0], camera.position[1], camera.position[2] + 1])
    placed.lens.axes[1].forEach((c, i) => expect(c).toBeCloseTo(north[i], 9))
    expect(placed.light![2]).toBeGreaterThan(0) // the sun (+X) is behind the camera's back, toward the viewer
  })
})
