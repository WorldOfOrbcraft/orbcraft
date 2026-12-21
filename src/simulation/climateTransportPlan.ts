import type {ClimateFlux, ClimateState, ClimateWorld, Condensable} from './planetClimate'

export interface ClimateTransportOutput {
  airEastMs: Float64Array<ArrayBuffer>
  airNorthMs: Float64Array<ArrayBuffer>
  oceanEastMs: Float64Array<ArrayBuffer>
  oceanNorthMs: Float64Array<ArrayBuffer>
  airW: Float64Array<ArrayBuffer>
  oceanW: Float64Array<ArrayBuffer>
  vapor: Float64Array<ArrayBuffer>
  ice: Float64Array<ArrayBuffer>
  limit: number
}

export interface ClimateTransportPlan {
  /** Allocate independent output for this grid. */
  createOutput(): ClimateTransportOutput
  /** Read the current state and forcing, optionally overwriting an earlier output. */
  run(
    state: ClimateState,
    drivers: readonly ClimateFlux[],
    caps: readonly number[],
    airCap: number,
    output?: ClimateTransportOutput,
  ): ClimateTransportOutput
}

/** Snapshot the world coefficients used by transport. Prepare again after editing them. */
export function prepareClimateTransport(world: ClimateWorld): ClimateTransportPlan {
  return compileClimateTransport(world)
}

export function compileClimateTransport({width, height, planet, columns}: ClimateWorld) {
  const {radiusM, rotationS, windMs, currentMs, airMixM2s, oceanMixM2s, iceFlowM2s} = planet
  const size = width * height
  const area = 4 * Math.PI * radiusM ** 2 / size
  const spin = Math.abs(rotationS) / (2 * Math.PI * radiusM)
  const rotationSign = Math.sign(rotationS)
  const windDivisor = 1 + Math.abs(windMs) * spin
  const ocean = new Uint8Array(size)
  const waterColumns: number[] = []
  const elevation = new Float64Array(size)
  const species = new Array<Condensable | null>(size)
  const speciesProperties = new Map<Condensable, Condensable>()
  for (let i = 0; i < size; i++) {
    const column = columns[i]
    ocean[i] = Number(column.ocean)
    if (column.ocean) waterColumns.push(i)
    elevation[i] = column.elevationM
    species[i] = column.volatile
    if (column.volatile && !speciesProperties.has(column.volatile)) {
      speciesProperties.set(column.volatile, {...column.volatile})
    }
  }

  // Vertices are indexed by the column to their southeast. Both polar rows stay zero.
  const westVertex = new Int32Array(size)
  const oceanVertex = new Uint8Array(size)
  const zonalJet = new Float64Array(height)
  const windScale = new Float64Array(height)
  const currentScale = new Float64Array(height)
  const count = size + width * (height - 1)
  const from = new Int32Array(count)
  const to = new Int32Array(count)
  const firstVertex = new Int32Array(count)
  const secondVertex = new Int32Array(count)
  const northward = new Uint8Array(count)
  const sea = new Uint8Array(count)
  const compatible = new Uint8Array(count)
  const airMix = new Float64Array(count)
  const oceanMix = new Float64Array(count)
  const iceMix = new Float64Array(count)
  const velocityDivisor = new Float64Array(count)
  const elevationDelta = new Float64Array(count)
  const iceDensityFrom = new Float64Array(count)
  const iceDensityTo = new Float64Array(count)
  let face = 0
  function addFace(i: number, j: number, v1: number, v2: number, north: boolean, length: number) {
    from[face] = i
    to[face] = j
    firstVertex[face] = v1
    secondVertex[face] = v2
    northward[face] = Number(north)
    const aspect = length ** 2 / area ** 2
    sea[face] = ocean[i] & ocean[j]
    velocityDivisor[face] = 2 * length
    airMix[face] = airMixM2s * aspect
    oceanMix[face] = sea[face] ? oceanMixM2s * aspect : 0
    const x = species[i]
    const y = species[j]
    if (x && y && x.id === y.id && x.fusionJkg === y.fusionJkg && x.vaporizationJkg === y.vaporizationJkg) {
      compatible[face] = 1
      elevationDelta[face] = elevation[i] - elevation[j]
      iceDensityFrom[face] = x.iceDensity
      iceDensityTo[face] = y.iceDensity
      iceMix[face] = iceFlowM2s * aspect
    }
    face++
  }
  for (let row = 0; row < height; row++) {
    const mu = 1 - 2 * row / height
    const north = Math.asin(mu)
    const south = Math.asin(1 - 2 * (row + 1) / height)
    const eastLength = radiusM * (north - south)
    const northLength = 2 * Math.PI * radiusM * Math.cos(south) / width
    const scale = rotationSign * radiusM * (1 - mu * mu)
    zonalJet[row] = Math.sin(3 * north)
    windScale[row] = scale * windMs
    currentScale[row] = scale * currentMs
    for (let col = 0; col < width; col++) {
      const i = row * width + col
      const j = col === width - 1 ? i + 1 - width : i + 1
      if (row > 0) {
        const west = col ? i - 1 : i + width - 1
        westVertex[i] = west
        oceanVertex[i] = ocean[i] & ocean[west] & ocean[i - width] & ocean[west - width]
      }
      addFace(i, j, j, j + width, false, eastLength)
      if (row + 1 < height) addFace(i + width, i, i + width, j + width, true, northLength)
    }
  }

  const field = () => new Float64Array(size)
  const airStream = new Float64Array(size + width)
  const oceanStream = new Float64Array(size + width)
  const rate = field()
  const airK = field(), surfaceK = field(), vaporMass = field(), iceMass = field()
  function createOutput(): ClimateTransportOutput {
    return {
      airEastMs: field(), airNorthMs: field(), oceanEastMs: field(), oceanNorthMs: field(),
      airW: field(), oceanW: field(), vapor: field(), ice: field(), limit: Infinity,
    }
  }

  function run(
    {columns: state}: ClimateState,
    drivers: readonly ClimateFlux[],
    caps: readonly number[],
    airCap: number,
    output?: ClimateTransportOutput,
  ): ClimateTransportOutput {
    const result = output ?? createOutput()
    const {airEastMs, airNorthMs, oceanEastMs, oceanNorthMs, airW, oceanW, vapor, ice} = result
    if (output) {
      const fields = [airEastMs, airNorthMs, oceanEastMs, oceanNorthMs, airW, oceanW, vapor, ice]
      if (fields.some(field => field.length !== size)) throw new RangeError('Invalid climate transport output size')
      for (let i = 0; i < fields.length; i++) for (let j = 0; j < i; j++) {
        const a = fields[i], b = fields[j]
        if (a.buffer === b.buffer && Math.abs(a.byteOffset - b.byteOffset) < a.byteLength) {
          throw new RangeError('Overlapping climate transport output fields')
        }
      }
      for (const field of fields) field.fill(0)
    }
    rate.fill(0)
    for (let i = 0; i < size; i++) {
      const column = state[i]
      airK[i] = column.airK
      surfaceK[i] = column.temperatureK[0]
      vaporMass[i] = column.vapor
      iceMass[i] = column.ice
    }

    let movingCapacity = Infinity
    for (let k = 0; k < waterColumns.length; k++) movingCapacity = Math.min(movingCapacity, caps[waterColumns[k]])
    if (!Number.isFinite(movingCapacity)) movingCapacity = 0

    for (let row = 1; row < height; row++) {
      const start = row * width
      for (let i = start; i < start + width; i++) {
        const airOverride = airCap ? drivers[i].airStream : 0
        const atSea = oceanVertex[i]
        const oceanOverride = atSea ? drivers[i].oceanStream : 0
        let jet = 0
        if (airOverride == null || oceanOverride == null) {
          const west = westVertex[i]
          const a = airK[i]
          const b = airK[west]
          const c = airK[i - width]
          const d = airK[west - width]
          const contrast = (a + b - c - d) / (a + b + c + d)
          jet = zonalJet[row] + Math.tanh(contrast * height)
        }
        airStream[i] = airOverride ?? (windScale[row] * jet / windDivisor)
        if (oceanOverride == null) {
          const surface = surfaceK[i]
          const gradient = (surface - surfaceK[i - width]) / surface
          oceanStream[i] = currentScale[row] * (jet + Math.tanh(gradient * height))
        } else {
          oceanStream[i] = oceanOverride
        }
      }
    }

    // Apply faces in the scalar traversal order so FP64 additions round identically.
    for (let f = 0; f < count; f++) {
      const i = from[f], j = to[f]
      const v1 = firstVertex[f], v2 = secondVertex[f]
      const A = airStream[v1] - airStream[v2]
      const B = oceanStream[v1] - oceanStream[v2]
      const atSea = sea[f]
      const ai = A / area, bi = atSea ? B / area : 0
      const ka = airCap ? airMix[f] : 0, kb = oceanMix[f]
      const ti = surfaceK[i], tj = surfaceK[j]
      const ui = airK[i], uj = airK[j]
      const ha = airCap * (ai * (ai >= 0 ? ui : uj) + ka * (ui - uj))
      const hb = bi * movingCapacity * (bi >= 0 ? ti : tj) + kb * Math.min(caps[i], caps[j]) * (ti - tj)
      airW[i] -= ha
      airW[j] += ha
      oceanW[i] -= hb
      oceanW[j] += hb
      const u = northward[f] ? airNorthMs : airEastMs
      const v = northward[f] ? oceanNorthMs : oceanEastMs
      const velocity = A / velocityDivisor[f]
      u[i] += velocity
      u[j] += velocity
      if (atSea) {
        const current = B / velocityDivisor[f]
        v[i] += current
        v[j] += current
      }
      if (compatible[f]) {
        const vi = vaporMass[i], vj = vaporMass[j]
        const flux = ai * (ai >= 0 ? vi : vj) + ka * (vi - vj)
        vapor[i] -= flux
        vapor[j] += flux
        const density = iceDensityFrom[f]
        const ii = iceMass[i], ij = iceMass[j]
        const slope = elevationDelta[f] + ii / density - ij / iceDensityTo[f]
        const slide = iceMix[f] * Math.max(-ij, Math.min(ii, slope * density))
        ice[i] -= slide
        ice[j] += slide
      }
      const r = ka + kb + iceMix[f] + Math.abs(ai) + Math.abs(bi)
      rate[i] += r
      rate[j] += r
    }
    let maxRate = 0
    for (let i = 0; i < size; i++) if (rate[i] > maxRate) maxRate = rate[i]
    result.limit = maxRate > 0 ? .4 / maxRate : Infinity
    return result
  }

  // The legacy entry point accepts mutable worlds. Compare exactly the inputs the plan snapshots.
  function matches(world: ClimateWorld): boolean {
    const p = world.planet
    if (world.width !== width || world.height !== height ||
      !Object.is(p.radiusM, radiusM) || !Object.is(p.rotationS, rotationS) ||
      !Object.is(p.windMs, windMs) || !Object.is(p.currentMs, currentMs) ||
      !Object.is(p.airMixM2s, airMixM2s) || !Object.is(p.oceanMixM2s, oceanMixM2s) ||
      !Object.is(p.iceFlowM2s, iceFlowM2s)) return false
    for (let i = 0; i < size; i++) {
      const column = world.columns[i]
      if (Number(column.ocean) !== ocean[i] || column.volatile !== species[i] ||
        !Object.is(column.elevationM, elevation[i])) return false
    }
    for (const [value, saved] of speciesProperties) {
      if (value.id !== saved.id || !Object.is(value.fusionJkg, saved.fusionJkg) ||
        !Object.is(value.vaporizationJkg, saved.vaporizationJkg) || !Object.is(value.iceDensity, saved.iceDensity)) return false
    }
    return true
  }
  return {createOutput, run, matches}
}
