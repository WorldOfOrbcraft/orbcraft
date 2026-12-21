import {BOLTZMANN_CONSTANT_JK} from './transfer'
import {
  EIGHT_PI_H_OVER_C3,
  H_OVER_K,
  PHASE_SPACE_NUMBER_FACTOR,
  PHYSICAL_KOMPANEETS_FACTOR,
  resolveOptionalPerBinArray,
  type SpectralBoundaryPair,
  type SpectralBoundarySpec,
  TWO_H_OVER_C2,
  validateFrequencyGrid,
  validateNonNegativeFinite,
  validatePositiveFinite,
} from './kompaneetsTypes'
import {
  computeMomentsOnGrid,
  type KompaneetsMoments,
  resolveOccupationFromInput,
  solveBoseEinsteinEquilibrium,
} from './kompaneetsSpectra'
import {
  buildDimensionlessOperatorCache,
  type DimensionlessOperatorCache,
  evaluateBoundaryTerm,
  evaluateKompaneetsTendency,
  type KompaneetsTendencyResult,
  solveTridiagonal,
  validateBoundarySpec,
} from './kompaneetsOperator'

export type StiffKompaneetsMethod = 'tr-bdf2' | 'backward-euler'

export interface EvolveKompaneetsStiffOptions {
  readonly frequencyEdgesHz: ArrayLike<number>
  readonly occupation?: ArrayLike<number>
  readonly intensity?: ArrayLike<number>
  readonly electronTemperatureK: number
  readonly comptonY: number
  readonly method?: StiffKompaneetsMethod
  readonly boundaries?: SpectralBoundaryPair
  readonly includeStimulated?: boolean
  readonly sourcePerComptonY?: ArrayLike<number> | number
  readonly escapeRatePerComptonY?: ArrayLike<number> | number
  readonly electronDensityM3?: number
  readonly maxStepY?: number
  readonly newtonTolerance?: number
  readonly relativeTolerance?: number
  readonly maxSteps?: number
  readonly maxNewtonIterations?: number
}

export interface EvolveKompaneetsStiffResult {
  readonly occupation: Float64Array
  readonly intensity: Float64Array
  readonly method: StiffKompaneetsMethod
  readonly steps: number
  readonly accepted: number
  readonly rejected: number
  readonly newtonIterations: number
  readonly photonNumberBefore: number
  readonly photonNumberAfter: number
  readonly radiationEnergyBefore: number
  readonly radiationEnergyAfter: number
  readonly comptonEnergyExchange: number
  readonly boundaryPhotonInward: number
  readonly boundaryEnergyInward: number
  readonly sourcePhotonIntegral: number
  readonly sourceEnergyIntegral: number
  readonly escapePhotonIntegral: number
  readonly escapeEnergyIntegral: number
  readonly photonConservationResidual: number
  readonly energyConservationResidual: number
  readonly momentsAfter: KompaneetsMoments
}

interface OperatorEval {
  readonly rate: Float64Array
  readonly lowerFlux: number
  readonly upperFlux: number
  readonly comptonEnergyRate: number
  readonly sourcePhotonRate: number
  readonly sourceEnergyRate: number
  readonly escapePhotonRate: number
  readonly escapeEnergyRate: number
}

function evaluateDimensionlessRHS(
  cache: DimensionlessOperatorCache,
  occ: Float64Array,
  lowerSpec: SpectralBoundarySpec,
  upperSpec: SpectralBoundarySpec,
  includeStimulated: boolean,
  source: Float64Array,
  escape: Float64Array,
  electronDensityM3: number | undefined,
  outRate: Float64Array,
): OperatorEval {
  const n = cache.grid.size
  const s = includeStimulated ? 1 : 0
  const lowerBnd = evaluateBoundaryTerm(
    cache.grid,
    cache.temperatureK,
    'lower',
    lowerSpec,
    occ[0]!,
    includeStimulated,
    false,
    electronDensityM3,
  )
  const upperBnd = evaluateBoundaryTerm(
    cache.grid,
    cache.temperatureK,
    'upper',
    upperSpec,
    occ[n - 1]!,
    includeStimulated,
    false,
    electronDensityM3,
  )

  let prevFlux = lowerBnd.downwardFlux
  let comptonEnergyRate = 0
  let sourcePhotonRate = 0
  let sourceEnergyRate = 0
  let escapePhotonRate = 0
  let escapeEnergyRate = 0

  for (let i = 0; i < n; i++) {
    let nextFlux: number
    if (i < n - 1) {
      const left = occ[i]!
      const right = occ[i + 1]!
      nextFlux = cache.diffusion[i]! * right - cache.upward[i]! * left + s * cache.drift[i]! * left * right
      comptonEnergyRate -= cache.dX[i]! * nextFlux
    } else {
      nextFlux = upperBnd.downwardFlux
    }
    const vol = cache.xVolumes[i]!
    const src = source[i]!
    const esc = escape[i]! * occ[i]!
    outRate[i] = (nextFlux - prevFlux) / vol + src - esc
    sourcePhotonRate += vol * src
    sourceEnergyRate += vol * cache.xCenters[i]! * src
    escapePhotonRate += vol * esc
    escapeEnergyRate += vol * cache.xCenters[i]! * esc
    prevFlux = nextFlux
  }

  return {
    rate: outRate,
    lowerFlux: lowerBnd.downwardFlux,
    upperFlux: upperBnd.downwardFlux,
    comptonEnergyRate,
    sourcePhotonRate,
    sourceEnergyRate,
    escapePhotonRate,
    escapeEnergyRate,
  }
}

interface ImplicitStageScratch {
  readonly a: Float64Array
  readonly b: Float64Array
  readonly c: Float64Array
  readonly rhs: Float64Array
  readonly delta: Float64Array
  readonly trial: Float64Array
  readonly cPrime: Float64Array
  readonly dPrime: Float64Array
  readonly rateTrial: Float64Array
}

function createStageScratch(n: number): ImplicitStageScratch {
  return {
    a: new Float64Array(n),
    b: new Float64Array(n),
    c: new Float64Array(n),
    rhs: new Float64Array(n),
    delta: new Float64Array(n),
    trial: new Float64Array(n),
    cPrime: new Float64Array(n),
    dPrime: new Float64Array(n),
    rateTrial: new Float64Array(n),
  }
}

/**
 * Solve V_i * (n_i - targetBase_i) - dtScale * V_i * L_i(n) = 0 using damped Newton-Raphson.
 * Note: rhsTerm_i = V_i * (n_i - targetBase_i - dtScale * L_i(n)).
 */
function solveImplicitStage(
  cache: DimensionlessOperatorCache,
  initialGuess: Float64Array,
  targetBase: Float64Array,
  dtScale: number,
  lowerSpec: SpectralBoundarySpec,
  upperSpec: SpectralBoundarySpec,
  includeStimulated: boolean,
  source: Float64Array,
  escape: Float64Array,
  electronDensityM3: number | undefined,
  newtonTol: number,
  maxNewtonIterations: number,
  scratch: ImplicitStageScratch,
  outOcc: Float64Array,
): {converged: boolean; iterations: number; evalAfter: OperatorEval} {
  const n = cache.grid.size
  const s = includeStimulated ? 1 : 0
  outOcc.set(initialGuess)

  const assembleResidualAndNorm = (occ: Float64Array, outRate: Float64Array, outRhs: Float64Array) => {
    const ev = evaluateDimensionlessRHS(
      cache,
      occ,
      lowerSpec,
      upperSpec,
      includeStimulated,
      source,
      escape,
      electronDensityM3,
      outRate,
    )
    let maxNorm = 0
    let sumSq = 0
    for (let i = 0; i < n; i++) {
      const vol = cache.xVolumes[i]!
      const res = vol * (occ[i]! - targetBase[i]! - dtScale * outRate[i]!)
      outRhs[i] = -res
      const scale = vol * Math.max(1, occ[i]!, targetBase[i]!)
      const rel = Math.abs(res) / scale
      if (rel > maxNorm) maxNorm = rel
      sumSq += rel * rel
    }
    return {ev, maxNorm, l2Norm: Math.sqrt(sumSq)}
  }

  let state = assembleResidualAndNorm(outOcc, scratch.rateTrial, scratch.rhs)
  let iterations = 0

  for (let k = 0; k < maxNewtonIterations; k++) {
    if (state.maxNorm <= newtonTol) {
      return {converged: true, iterations, evalAfter: state.ev}
    }
    iterations++

    const lowerBnd = evaluateBoundaryTerm(
      cache.grid,
      cache.temperatureK,
      'lower',
      lowerSpec,
      outOcc[0]!,
      includeStimulated,
      false,
      electronDensityM3,
    )
    const upperBnd = evaluateBoundaryTerm(
      cache.grid,
      cache.temperatureK,
      'upper',
      upperSpec,
      outOcc[n - 1]!,
      includeStimulated,
      false,
      electronDensityM3,
    )

    scratch.a.fill(0)
    scratch.c.fill(0)
    for (let i = 0; i < n; i++) {
      scratch.b[i] = cache.xVolumes[i]! * (1 + dtScale * escape[i]!)
    }
    scratch.b[0] = scratch.b[0]! + dtScale * lowerBnd.dDownwardFluxDAdj
    scratch.b[n - 1] = scratch.b[n - 1]! - dtScale * upperBnd.dDownwardFluxDAdj

    for (let i = 0; i < n - 1; i++) {
      const dFdL = s * cache.drift[i]! * outOcc[i + 1]! - cache.upward[i]!
      const dFdR = cache.diffusion[i]! + s * cache.drift[i]! * outOcc[i]!
      // Row i has -dtScale * F_{i+1}; Row i+1 has +dtScale * F_{i+1}
      scratch.b[i] = scratch.b[i]! - dtScale * dFdL
      scratch.c[i] = -dtScale * dFdR
      scratch.a[i + 1] = dtScale * dFdL
      scratch.b[i + 1] = scratch.b[i + 1]! + dtScale * dFdR
    }

    const ok = solveTridiagonal(
      scratch.a,
      scratch.b,
      scratch.c,
      scratch.rhs,
      scratch.delta,
      scratch.cPrime,
      scratch.dPrime,
    )
    if (!ok) return {converged: false, iterations, evalAfter: state.ev}

    let maxStepRel = 0
    let alpha = 1
    for (let i = 0; i < n; i++) {
      const d = scratch.delta[i]!
      const rel = Math.abs(d) / Math.max(1, outOcc[i]!)
      if (rel > maxStepRel) maxStepRel = rel
      if (d < 0) {
        const cur = outOcc[i]!
        if (cur === 0 && d < -1e-15) {
          // Cannot step negative from zero; reject step size.
          return {converged: false, iterations, evalAfter: state.ev}
        }
        if (cur + alpha * d < 0) {
          alpha = Math.min(alpha, (0.95 * cur) / -d)
        }
      }
    }

    if (!(alpha > 1e-8)) {
      return {converged: false, iterations, evalAfter: state.ev}
    }

    let acceptedLine = false
    for (let ls = 0; ls < 12; ls++) {
      for (let i = 0; i < n; i++) {
        const val = outOcc[i]! + alpha * scratch.delta[i]!
        scratch.trial[i] = val < 0 && val > -1e-15 ? 0 : val
      }
      if (scratch.trial.some(v => v < 0 || !Number.isFinite(v))) {
        alpha *= 0.5
        continue
      }
      const nextState = assembleResidualAndNorm(scratch.trial, scratch.rateTrial, scratch.rhs)
      if (nextState.l2Norm <= (1 - 1e-4 * alpha) * state.l2Norm || nextState.maxNorm <= newtonTol) {
        outOcc.set(scratch.trial)
        state = nextState
        acceptedLine = true
        break
      }
      alpha *= 0.5
    }

    if (!acceptedLine) {
      return {converged: false, iterations, evalAfter: state.ev}
    }
    if (state.maxNorm <= newtonTol && maxStepRel * alpha <= newtonTol * 100) {
      return {converged: true, iterations, evalAfter: state.ev}
    }
  }

  return {converged: state.maxNorm <= newtonTol, iterations, evalAfter: state.ev}
}

/**
 * Capability 8: Evolve the conservative Kompaneets equation over arbitrary Compton time y
 * using an unconditionally stable implicit Backward-Euler or L-stable 2nd-order TR-BDF2 solver
 * with exact tridiagonal Newton-Raphson, positivity preservation, and adaptive step control.
 */
export function evolveKompaneetsStiff(options: EvolveKompaneetsStiffOptions): EvolveKompaneetsStiffResult {
  const grid = validateFrequencyGrid(options.frequencyEdgesHz)
  const T = validatePositiveFinite(options.electronTemperatureK, 'electronTemperatureK')
  const comptonY = validateNonNegativeFinite(options.comptonY, 'comptonY')
  const method: StiffKompaneetsMethod = options.method ?? 'tr-bdf2'
  if (method !== 'tr-bdf2' && method !== 'backward-euler') {
    throw new RangeError(`Unknown stiff method: ${String(method)}`)
  }
  const includeStimulated = options.includeStimulated ?? true
  const maxStepY = options.maxStepY !== undefined ? validatePositiveFinite(options.maxStepY, 'maxStepY') : comptonY || 1
  const newtonTol = options.newtonTolerance ?? 1e-11
  if (!Number.isFinite(newtonTol) || newtonTol <= 0 || newtonTol > 1e-2) {
    throw new RangeError(`newtonTolerance must be in (0, 1e-2] (got ${newtonTol})`)
  }
  const relTol = options.relativeTolerance
  if (relTol !== undefined && (!Number.isFinite(relTol) || relTol <= 0 || relTol > 1)) {
    throw new RangeError(`relativeTolerance must be in (0, 1] (got ${relTol})`)
  }
  const maxSteps = options.maxSteps ?? 100_000
  const maxNewtonIterations = options.maxNewtonIterations ?? 30
  if (!Number.isSafeInteger(maxSteps) || maxSteps < 1) {
    throw new RangeError(`maxSteps must be a positive integer (got ${maxSteps})`)
  }
  if (!Number.isSafeInteger(maxNewtonIterations) || maxNewtonIterations < 1) {
    throw new RangeError(`maxNewtonIterations must be a positive integer (got ${maxNewtonIterations})`)
  }
  if (options.electronDensityM3 !== undefined) {
    validatePositiveFinite(options.electronDensityM3, 'electronDensityM3')
  }

  const lowerSpec: SpectralBoundarySpec = options.boundaries?.lower ?? {kind: 'reflecting'}
  const upperSpec: SpectralBoundarySpec = options.boundaries?.upper ?? {kind: 'reflecting'}
  validateBoundarySpec(lowerSpec, 'lower', grid.edgesHz[0]!)
  validateBoundarySpec(upperSpec, 'upper', grid.edgesHz[grid.size]!)

  const source = resolveOptionalPerBinArray(options.sourcePerComptonY, grid.size, 'sourcePerComptonY')
  const escape = resolveOptionalPerBinArray(options.escapeRatePerComptonY, grid.size, 'escapeRatePerComptonY')
  const occ = resolveOccupationFromInput(grid, options.occupation, options.intensity)
  const cache = buildDimensionlessOperatorCache(grid, T)
  const n = grid.size

  let photonNumberBefore = 0
  let radiationEnergyBefore = 0
  for (let i = 0; i < n; i++) {
    const m = cache.xVolumes[i]! * occ[i]!
    photonNumberBefore += m
    radiationEnergyBefore += m * cache.xCenters[i]!
  }

  const scratch = createStageScratch(n)
  const rate0 = new Float64Array(n)
  const rateStar = new Float64Array(n)
  const baseVec = new Float64Array(n)
  const occStar = new Float64Array(n)
  const occNext = new Float64Array(n)
  const occHalf = new Float64Array(n)

  const gamma = 2 - Math.SQRT2
  const w0 = (-3 * gamma * gamma + 4 * gamma - 1) / (6 * gamma * (1 - gamma))
  const w1 = 1 / (6 * gamma * (1 - gamma))
  const w2 = (2 - 3 * gamma) / (6 * (1 - gamma))

  // Check if everything is static zero.
  const hasAnySource = source.some(v => v > 0)
  const hasInwardBnd =
    lowerSpec.kind === 'dirichlet' ||
    lowerSpec.kind === 'thermalBath' ||
    lowerSpec.kind === 'flux' ||
    upperSpec.kind === 'dirichlet' ||
    upperSpec.kind === 'thermalBath' ||
    upperSpec.kind === 'flux'

  let elapsed = 0
  let steps = 0
  let accepted = 0
  let rejected = 0
  let newtonIterations = 0
  let comptonEnergyExchange = 0
  let boundaryPhotonInward = 0
  let boundaryEnergyInward = 0
  let sourcePhotonIntegral = 0
  let sourceEnergyIntegral = 0
  let escapePhotonIntegral = 0
  let escapeEnergyIntegral = 0

  if (comptonY > 0 && (photonNumberBefore > 0 || hasAnySource || hasInwardBnd)) {
    let dt = Math.min(comptonY, maxStepY)
    while (elapsed < comptonY) {
      if (steps >= maxSteps) {
        throw new RangeError('Stiff Kompaneets step budget exhausted')
      }
      dt = Math.min(dt, comptonY - elapsed, maxStepY)
      if (!(elapsed + dt > elapsed)) {
        throw new RangeError('Stiff Kompaneets time step underflowed')
      }
      steps++

      if (method === 'backward-euler') {
        const res = solveImplicitStage(
          cache,
          occ,
          occ,
          dt,
          lowerSpec,
          upperSpec,
          includeStimulated,
          source,
          escape,
          options.electronDensityM3,
          newtonTol,
          maxNewtonIterations,
          scratch,
          occNext,
        )
        newtonIterations += res.iterations
        if (!res.converged) {
          dt *= 0.5
          rejected++
          continue
        }

        if (relTol !== undefined && n > 0) {
          // Step-doubling error check for Backward Euler when relativeTolerance is set.
          const resHalf1 = solveImplicitStage(
            cache,
            occ,
            occ,
            0.5 * dt,
            lowerSpec,
            upperSpec,
            includeStimulated,
            source,
            escape,
            options.electronDensityM3,
            newtonTol,
            maxNewtonIterations,
            scratch,
            occStar,
          )
          newtonIterations += resHalf1.iterations
          if (!resHalf1.converged) {
            dt *= 0.5
            rejected++
            continue
          }
          const resHalf2 = solveImplicitStage(
            cache,
            occStar,
            occStar,
            0.5 * dt,
            lowerSpec,
            upperSpec,
            includeStimulated,
            source,
            escape,
            options.electronDensityM3,
            newtonTol,
            maxNewtonIterations,
            scratch,
            occHalf,
          )
          newtonIterations += resHalf2.iterations
          if (!resHalf2.converged) {
            dt *= 0.5
            rejected++
            continue
          }
          let maxOcc = 0
          for (let i = 0; i < n; i++) {
            if (occHalf[i]! > maxOcc) maxOcc = occHalf[i]!
          }
          const absFloor = maxOcc > 0 ? 1e-6 * maxOcc : 1e-12
          let maxErr = 0
          for (let i = 0; i < n; i++) {
            const diff = Math.abs(occHalf[i]! - occNext[i]!)
            const scale = Math.max(absFloor, Math.abs(occHalf[i]!))
            const err = diff / scale
            if (err > maxErr) maxErr = err
          }
          const ratio = maxErr / relTol
          if (ratio > 1) {
            dt *= Math.max(0.2, 0.85 / Math.max(ratio, 1))
            rejected++
            continue
          }
          // Accept the 2-half-step result & accumulate its two stages cleanly!
          const ev1 = resHalf1.evalAfter
          const ev2 = resHalf2.evalAfter
          const halfDt = 0.5 * dt
          comptonEnergyExchange += halfDt * (ev1.comptonEnergyRate + ev2.comptonEnergyRate)
          boundaryPhotonInward +=
            halfDt * (ev1.upperFlux - ev1.lowerFlux + (ev2.upperFlux - ev2.lowerFlux))
          boundaryEnergyInward +=
            halfDt *
            (cache.xCenters[n - 1]! * ev1.upperFlux -
              cache.xCenters[0]! * ev1.lowerFlux +
              cache.xCenters[n - 1]! * ev2.upperFlux -
              cache.xCenters[0]! * ev2.lowerFlux)
          sourcePhotonIntegral += halfDt * (ev1.sourcePhotonRate + ev2.sourcePhotonRate)
          sourceEnergyIntegral += halfDt * (ev1.sourceEnergyRate + ev2.sourceEnergyRate)
          escapePhotonIntegral += halfDt * (ev1.escapePhotonRate + ev2.escapePhotonRate)
          escapeEnergyIntegral += halfDt * (ev1.escapeEnergyRate + ev2.escapeEnergyRate)
          occ.set(occHalf)
          elapsed += dt
          accepted++
          dt = Math.min(maxStepY, dt * Math.min(2, Math.max(1.1, 0.9 / Math.max(ratio, 1e-6))))
          continue
        }

        const ev = res.evalAfter
        comptonEnergyExchange += dt * ev.comptonEnergyRate
        boundaryPhotonInward += dt * (ev.upperFlux - ev.lowerFlux)
        boundaryEnergyInward += dt * (cache.xCenters[n - 1]! * ev.upperFlux - cache.xCenters[0]! * ev.lowerFlux)
        sourcePhotonIntegral += dt * ev.sourcePhotonRate
        sourceEnergyIntegral += dt * ev.sourceEnergyRate
        escapePhotonIntegral += dt * ev.escapePhotonRate
        escapeEnergyIntegral += dt * ev.escapeEnergyRate
        occ.set(occNext)
        elapsed += dt
        accepted++
        dt = Math.min(maxStepY, dt * 1.5)
      } else {
        // L-stable 2nd-order TR-BDF2:
        const ev0 = evaluateDimensionlessRHS(
          cache,
          occ,
          lowerSpec,
          upperSpec,
          includeStimulated,
          source,
          escape,
          options.electronDensityM3,
          rate0,
        )
        const halfGammaDt = 0.5 * gamma * dt
        let negativeBase = false
        for (let i = 0; i < n; i++) {
          const val = occ[i]! + halfGammaDt * rate0[i]!
          if (val < -1e-14) {
            negativeBase = true
          }
          baseVec[i] = val
        }

        // If explicit half-stage pushes far negative in an ultra-stiff initial jump, fall back to backward Euler for this step.
        let stage1Ok = !negativeBase
        let evStar: OperatorEval | undefined
        if (stage1Ok) {
          const res1 = solveImplicitStage(
            cache,
            occ,
            baseVec,
            halfGammaDt,
            lowerSpec,
            upperSpec,
            includeStimulated,
            source,
            escape,
            options.electronDensityM3,
            newtonTol,
            maxNewtonIterations,
            scratch,
            occStar,
          )
          newtonIterations += res1.iterations
          stage1Ok = res1.converged
          evStar = res1.evalAfter
        }

        if (!stage1Ok || !evStar) {
          // Fallback to Backward Euler on this step if TR stage is non-monotone, or halve dt if BE also fails.
          const resBE = solveImplicitStage(
            cache,
            occ,
            occ,
            dt,
            lowerSpec,
            upperSpec,
            includeStimulated,
            source,
            escape,
            options.electronDensityM3,
            newtonTol,
            maxNewtonIterations,
            scratch,
            occNext,
          )
          newtonIterations += resBE.iterations
          if (!resBE.converged) {
            dt *= 0.5
            rejected++
            continue
          }
          const ev = resBE.evalAfter
          comptonEnergyExchange += dt * ev.comptonEnergyRate
          boundaryPhotonInward += dt * (ev.upperFlux - ev.lowerFlux)
          boundaryEnergyInward += dt * (cache.xCenters[n - 1]! * ev.upperFlux - cache.xCenters[0]! * ev.lowerFlux)
          sourcePhotonIntegral += dt * ev.sourcePhotonRate
          sourceEnergyIntegral += dt * ev.sourceEnergyRate
          escapePhotonIntegral += dt * ev.escapePhotonRate
          escapeEnergyIntegral += dt * ev.escapeEnergyRate
          occ.set(occNext)
          elapsed += dt
          accepted++
          dt = Math.min(maxStepY, dt * 1.25)
          continue
        }

        rateStar.set(evStar.rate)
        const cStar = 1 / (gamma * (2 - gamma))
        const cPrev = ((1 - gamma) * (1 - gamma)) / (gamma * (2 - gamma))
        const dtStage2 = ((1 - gamma) / (2 - gamma)) * dt
        for (let i = 0; i < n; i++) {
          baseVec[i] = cStar * occStar[i]! - cPrev * occ[i]!
        }
        const res2 = solveImplicitStage(
          cache,
          occStar,
          baseVec,
          dtStage2,
          lowerSpec,
          upperSpec,
          includeStimulated,
          source,
          escape,
          options.electronDensityM3,
          newtonTol,
          maxNewtonIterations,
          scratch,
          occNext,
        )
        newtonIterations += res2.iterations
        if (!res2.converged) {
          dt *= 0.5
          rejected++
          continue
        }

        const ev2 = res2.evalAfter
        let nextGrow = 1.5
        if (relTol !== undefined) {
          let maxOcc = 0
          for (let i = 0; i < n; i++) {
            if (occNext[i]! > maxOcc) maxOcc = occNext[i]!
          }
          const absFloor = maxOcc > 0 ? 1e-6 * maxOcc : 1e-12
          let maxErr = 0
          for (let i = 0; i < n; i++) {
            const quad = dt * (w0 * rate0[i]! + w1 * rateStar[i]! + w2 * ev2.rate[i]!)
            const stepDiff = occNext[i]! - occ[i]!
            const diff = Math.abs(quad - stepDiff)
            const scale = Math.max(absFloor, Math.abs(occNext[i]!))
            const err = diff / scale
            if (err > maxErr) maxErr = err
          }
          const ratio = maxErr / relTol
          if (ratio > 1) {
            dt *= Math.max(0.2, 0.85 * Math.cbrt(1 / Math.max(ratio, 1)))
            rejected++
            continue
          }
          nextGrow = Math.min(1.5, Math.max(0.9, 0.9 * Math.cbrt(1 / Math.max(ratio, 1e-6))))
        }

        const a0 = dt / (2 * (2 - gamma))
        const a1 = a0
        const a2 = dt * ((1 - gamma) / (2 - gamma))
        comptonEnergyExchange +=
          a0 * ev0.comptonEnergyRate + a1 * evStar.comptonEnergyRate + a2 * ev2.comptonEnergyRate
        boundaryPhotonInward +=
          a0 * (ev0.upperFlux - ev0.lowerFlux) +
          a1 * (evStar.upperFlux - evStar.lowerFlux) +
          a2 * (ev2.upperFlux - ev2.lowerFlux)
        boundaryEnergyInward +=
          a0 * (cache.xCenters[n - 1]! * ev0.upperFlux - cache.xCenters[0]! * ev0.lowerFlux) +
          a1 * (cache.xCenters[n - 1]! * evStar.upperFlux - cache.xCenters[0]! * evStar.lowerFlux) +
          a2 * (cache.xCenters[n - 1]! * ev2.upperFlux - cache.xCenters[0]! * ev2.lowerFlux)
        sourcePhotonIntegral += a0 * ev0.sourcePhotonRate + a1 * evStar.sourcePhotonRate + a2 * ev2.sourcePhotonRate
        sourceEnergyIntegral += a0 * ev0.sourceEnergyRate + a1 * evStar.sourceEnergyRate + a2 * ev2.sourceEnergyRate
        escapePhotonIntegral += a0 * ev0.escapePhotonRate + a1 * evStar.escapePhotonRate + a2 * ev2.escapePhotonRate
        escapeEnergyIntegral += a0 * ev0.escapeEnergyRate + a1 * evStar.escapeEnergyRate + a2 * ev2.escapeEnergyRate

        occ.set(occNext)
        elapsed += dt
        accepted++
        dt = Math.min(maxStepY, dt * nextGrow)
      }
    }
  }

  let photonNumberAfter = 0
  let radiationEnergyAfter = 0
  for (let i = 0; i < n; i++) {
    const m = cache.xVolumes[i]! * occ[i]!
    photonNumberAfter += m
    radiationEnergyAfter += m * cache.xCenters[i]!
  }

  const intensity = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const nu = grid.centersHz[i]!
    intensity[i] = TWO_H_OVER_C2 * nu * nu * nu * occ[i]!
  }

  const photonConservationResidual =
    photonNumberAfter - photonNumberBefore - (boundaryPhotonInward + sourcePhotonIntegral - escapePhotonIntegral)
  const energyConservationResidual =
    radiationEnergyAfter -
    radiationEnergyBefore -
    (comptonEnergyExchange + boundaryEnergyInward + sourceEnergyIntegral - escapeEnergyIntegral)

  return {
    occupation: occ,
    intensity,
    method,
    steps,
    accepted,
    rejected,
    newtonIterations,
    photonNumberBefore,
    photonNumberAfter,
    radiationEnergyBefore,
    radiationEnergyAfter,
    comptonEnergyExchange,
    boundaryPhotonInward,
    boundaryEnergyInward,
    sourcePhotonIntegral,
    sourceEnergyIntegral,
    escapePhotonIntegral,
    escapeEnergyIntegral,
    photonConservationResidual,
    energyConservationResidual,
    momentsAfter: computeMomentsOnGrid(grid, occ, T),
  }
}

export interface EvolveKompaneetsCoupledOptions {
  readonly frequencyEdgesHz: ArrayLike<number>
  readonly occupation?: ArrayLike<number>
  readonly intensity?: ArrayLike<number>
  readonly electronTemperatureK: number
  readonly electronDensityM3: number
  readonly seconds: number
  readonly boundaries?: SpectralBoundaryPair
  readonly includeStimulated?: boolean
  readonly sourcePerSecond?: ArrayLike<number> | number
  readonly escapeRatePerS?: ArrayLike<number> | number
  readonly externalElectronHeatingWm3?:
    | number
    | ((electronTemperatureK: number, elapsedSeconds: number) => number)
  readonly heatCapacityFactor?: number
  readonly maxStepSeconds?: number
  readonly newtonTolerance?: number
  readonly relativeTemperatureTolerance?: number
  readonly maxSteps?: number
  readonly maxNewtonIterations?: number
}

export interface EvolveKompaneetsCoupledResult {
  readonly occupation: Float64Array
  readonly intensity: Float64Array
  readonly electronTemperatureK: number
  readonly radiationEnergyBeforeJm3: number
  readonly radiationEnergyAfterJm3: number
  readonly radiationGainJm3: number
  readonly electronEnergyBeforeJm3: number
  readonly electronEnergyAfterJm3: number
  readonly electronGainJm3: number
  readonly comptonEnergyTransferredToPhotonsJm3: number
  readonly externalElectronHeatingJm3: number
  readonly boundaryEnergyInwardJm3: number
  readonly sourceEnergyJm3: number
  readonly escapeEnergyJm3: number
  readonly photonNumberBeforeM3: number
  readonly photonNumberAfterM3: number
  readonly boundaryPhotonInwardM3: number
  readonly sourcePhotonM3: number
  readonly escapePhotonM3: number
  readonly energyBalanceResidualJm3: number
  readonly photonBalanceResidualM3: number
  readonly steps: number
  readonly accepted: number
  readonly rejected: number
  readonly newtonIterations: number
  readonly momentsAfter: KompaneetsMoments
}

/**
 * Capability 9: Self-consistently evolve the coupled photon occupation and electron thermal reservoir
 * over physical time using an O(N) bordered-tridiagonal (Schur-complement) implicit Newton solver,
 * supporting external electron heating/cooling, open boundaries, sources, and escape.
 */
export function evolveKompaneetsCoupled(
  options: EvolveKompaneetsCoupledOptions,
): EvolveKompaneetsCoupledResult {
  const grid = validateFrequencyGrid(options.frequencyEdgesHz)
  let temperature = validatePositiveFinite(options.electronTemperatureK, 'electronTemperatureK')
  const density = validatePositiveFinite(options.electronDensityM3, 'electronDensityM3')
  const seconds = validateNonNegativeFinite(options.seconds, 'seconds')
  const heatCapacityFactor = validatePositiveFinite(options.heatCapacityFactor ?? 1.5, 'heatCapacityFactor')
  const cV = heatCapacityFactor * density * BOLTZMANN_CONSTANT_JK
  const includeStimulated = options.includeStimulated ?? true
  const s = includeStimulated ? 1 : 0
  const maxStepSeconds =
    options.maxStepSeconds !== undefined
      ? validatePositiveFinite(options.maxStepSeconds, 'maxStepSeconds')
      : seconds || 1
  const newtonTol = options.newtonTolerance ?? 1e-11
  if (!Number.isFinite(newtonTol) || newtonTol <= 0 || newtonTol > 1e-2) {
    throw new RangeError(`newtonTolerance must be in (0, 1e-2] (got ${newtonTol})`)
  }
  const relTTol = options.relativeTemperatureTolerance
  if (relTTol !== undefined && (!Number.isFinite(relTTol) || relTTol <= 0 || relTTol > 1)) {
    throw new RangeError(`relativeTemperatureTolerance must be in (0, 1] (got ${relTTol})`)
  }
  const maxSteps = options.maxSteps ?? 100_000
  const maxNewtonIterations = options.maxNewtonIterations ?? 35
  if (!Number.isSafeInteger(maxSteps) || maxSteps < 1) {
    throw new RangeError(`maxSteps must be a positive integer (got ${maxSteps})`)
  }
  if (!Number.isSafeInteger(maxNewtonIterations) || maxNewtonIterations < 1) {
    throw new RangeError(`maxNewtonIterations must be a positive integer (got ${maxNewtonIterations})`)
  }

  const lowerSpec: SpectralBoundarySpec = options.boundaries?.lower ?? {kind: 'reflecting'}
  const upperSpec: SpectralBoundarySpec = options.boundaries?.upper ?? {kind: 'reflecting'}
  validateBoundarySpec(lowerSpec, 'lower', grid.edgesHz[0]!)
  validateBoundarySpec(upperSpec, 'upper', grid.edgesHz[grid.size]!)

  const source = resolveOptionalPerBinArray(options.sourcePerSecond, grid.size, 'sourcePerSecond')
  const escape = resolveOptionalPerBinArray(options.escapeRatePerS, grid.size, 'escapeRatePerS')
  const occ = resolveOccupationFromInput(grid, options.occupation, options.intensity)
  const n = grid.size

  const evalQExt = (T: number, t: number): {q: number; dq: number} => {
    const ext = options.externalElectronHeatingWm3
    if (ext === undefined) return {q: 0, dq: 0}
    if (typeof ext === 'number') {
      if (!Number.isFinite(ext)) throw new RangeError(`externalElectronHeatingWm3 must be finite (got ${ext})`)
      return {q: ext, dq: 0}
    }
    const q = ext(T, t)
    const epsT = Math.max(1e-6 * T, 1e-9)
    const qPlus = ext(T + epsT, t)
    const qMinus = ext(Math.max(1e-12, T - epsT), t)
    const dq = (qPlus - qMinus) / (T + epsT - Math.max(1e-12, T - epsT))
    if (!Number.isFinite(q) || !Number.isFinite(dq)) {
      throw new RangeError('externalElectronHeatingWm3 returned non-finite value')
    }
    return {q, dq}
  }

  // Precompute temperature-independent physical face constants A_nu,i = (h n_e sigma_T / (m_e c)) * nu_{i+1}^4
  const aPhys = new Float64Array(Math.max(0, n - 1))
  const dNuPhys = new Float64Array(Math.max(0, n - 1))
  const physScale = PHYSICAL_KOMPANEETS_FACTOR * density
  for (let i = 0; i < n - 1; i++) {
    const nuE = grid.edgesHz[i + 1]!
    aPhys[i] = physScale * nuE * nuE * nuE * nuE
    dNuPhys[i] = grid.centersHz[i + 1]! - grid.centersHz[i]!
  }

  const initMoments = computeMomentsOnGrid(grid, occ, temperature)
  const photonNumberBeforeM3 = initMoments.photonNumberDensityM3
  const radiationEnergyBeforeJm3 = initMoments.radiationEnergyDensityJm3
  const electronEnergyBeforeJm3 = cV * temperature

  const a = new Float64Array(n)
  const b = new Float64Array(n)
  const c = new Float64Array(n)
  const rhsN = new Float64Array(n)
  const vCol = new Float64Array(n)
  const uRow = new Float64Array(n)
  const ySol = new Float64Array(n)
  const zSol = new Float64Array(n)
  const deltaN = new Float64Array(n)
  const trialN = new Float64Array(n)
  const cPrime = new Float64Array(n)
  const dPrime = new Float64Array(n)
  const dPhys = new Float64Array(Math.max(0, n - 1))
  const uPhys = new Float64Array(Math.max(0, n - 1))
  const dUdTePhys = new Float64Array(Math.max(0, n - 1))

  const evalCoupledState = (
    occVec: Float64Array,
    T: number,
    dt: number,
    tNext: number,
  ) => {
    const scale = H_OVER_K / T
    for (let i = 0; i < n - 1; i++) {
      const dx = dNuPhys[i]! * scale
      const oneMinus = -Math.expm1(-dx)
      const expNeg = dx > 709 ? 0 : Math.exp(-dx)
      const d = aPhys[i]! / oneMinus
      const u = d * expNeg
      dPhys[i] = d
      uPhys[i] = u
      dUdTePhys[i] = (u / T) * (dx / oneMinus)
    }

    const lowerBnd = evaluateBoundaryTerm(grid, T, 'lower', lowerSpec, occVec[0]!, includeStimulated, true, density)
    const upperBnd = evaluateBoundaryTerm(grid, T, 'upper', upperSpec, occVec[n - 1]!, includeStimulated, true, density)

    let prevFlux = lowerBnd.downwardFlux
    let comptonEnergyRateNu = 0
    let srcPhotonNu = 0
    let srcEnergyNu = 0
    let escPhotonNu = 0
    let escEnergyNu = 0

    let maxNorm = 0
    let sumSq = 0
    for (let i = 0; i < n; i++) {
      let nextFlux: number
      if (i < n - 1) {
        const left = occVec[i]!
        const right = occVec[i + 1]!
        nextFlux = dPhys[i]! * right - uPhys[i]! * left + s * aPhys[i]! * left * right
        comptonEnergyRateNu -= dNuPhys[i]! * nextFlux
      } else {
        nextFlux = upperBnd.downwardFlux
      }
      const vol = grid.volumesHz3[i]!
      const src = source[i]!
      const esc = escape[i]! * occVec[i]!
      const rate = nextFlux - prevFlux + vol * (src - esc)
      const res = vol * (occVec[i]! - occ[i]!) - dt * rate
      rhsN[i] = -res

      const normScale = vol * Math.max(1, occVec[i]!, occ[i]!)
      const rel = Math.abs(res) / normScale
      if (rel > maxNorm) maxNorm = rel
      sumSq += rel * rel

      srcPhotonNu += vol * src
      srcEnergyNu += vol * grid.centersHz[i]! * src
      escPhotonNu += vol * esc
      escEnergyNu += vol * grid.centersHz[i]! * esc
      prevFlux = nextFlux
    }

    const comptonEnergyRateJm3S = EIGHT_PI_H_OVER_C3 * comptonEnergyRateNu
    const {q: qExt, dq: dqExt} = evalQExt(T, tNext)
    const resT = cV * (T - temperature) + dt * comptonEnergyRateJm3S - dt * qExt
    const relT = Math.abs(resT) / (cV * Math.max(T, temperature))
    if (relT > maxNorm) maxNorm = relT
    sumSq += relT * relT

    return {
      maxNorm,
      l2Norm: Math.sqrt(sumSq),
      resT,
      qExt,
      dqExt,
      lowerBnd,
      upperBnd,
      comptonEnergyRateJm3S,
      boundaryPhotonRateM3S: PHASE_SPACE_NUMBER_FACTOR * (upperBnd.downwardFlux - lowerBnd.downwardFlux),
      boundaryEnergyRateJm3S:
        EIGHT_PI_H_OVER_C3 *
        (grid.centersHz[n - 1]! * upperBnd.downwardFlux - grid.centersHz[0]! * lowerBnd.downwardFlux),
      sourcePhotonRateM3S: PHASE_SPACE_NUMBER_FACTOR * srcPhotonNu,
      sourceEnergyRateJm3S: EIGHT_PI_H_OVER_C3 * srcEnergyNu,
      escapePhotonRateM3S: PHASE_SPACE_NUMBER_FACTOR * escPhotonNu,
      escapeEnergyRateJm3S: EIGHT_PI_H_OVER_C3 * escEnergyNu,
    }
  }

  let elapsed = 0
  let steps = 0
  let accepted = 0
  let rejected = 0
  let newtonIterations = 0
  let comptonEnergyTransferredToPhotonsJm3 = 0
  let externalElectronHeatingJm3 = 0
  let boundaryEnergyInwardJm3 = 0
  let sourceEnergyJm3 = 0
  let escapeEnergyJm3 = 0
  let boundaryPhotonInwardM3 = 0
  let sourcePhotonM3 = 0
  let escapePhotonM3 = 0

  if (seconds > 0) {
    let dt = Math.min(seconds, maxStepSeconds)
    while (elapsed < seconds) {
      if (steps >= maxSteps) {
        throw new RangeError('Coupled Kompaneets step budget exhausted')
      }
      dt = Math.min(dt, seconds - elapsed, maxStepSeconds)
      if (!(elapsed + dt > elapsed)) {
        throw new RangeError('Coupled Kompaneets time step underflowed')
      }
      steps++
      const tNext = elapsed + dt

      trialN.set(occ)
      let trialT = temperature
      let state = evalCoupledState(trialN, trialT, dt, tNext)
      let converged = false

      for (let k = 0; k < maxNewtonIterations; k++) {
        if (state.maxNorm <= newtonTol) {
          converged = true
          break
        }
        newtonIterations++

        a.fill(0)
        c.fill(0)
        vCol.fill(0)
        uRow.fill(0)
        for (let i = 0; i < n; i++) {
          b[i] = grid.volumesHz3[i]! * (1 + dt * escape[i]!)
        }

        b[0] = b[0]! + dt * state.lowerBnd.dDownwardFluxDAdj
        vCol[0] = dt * state.lowerBnd.dDownwardFluxDTePhysical
        b[n - 1] = b[n - 1]! - dt * state.upperBnd.dDownwardFluxDAdj
        vCol[n - 1] = -dt * state.upperBnd.dDownwardFluxDTePhysical

        let dComptonDTeNu = 0
        for (let i = 0; i < n - 1; i++) {
          const left = trialN[i]!
          const right = trialN[i + 1]!
          const dFdL = s * aPhys[i]! * right - uPhys[i]!
          const dFdR = dPhys[i]! + s * aPhys[i]! * left
          const dFdT = dUdTePhys[i]! * (right - left)

          b[i] = b[i]! - dt * dFdL
          c[i] = -dt * dFdR
          a[i + 1] = dt * dFdL
          b[i + 1] = b[i + 1]! + dt * dFdR

          vCol[i] = vCol[i]! - dt * dFdT
          vCol[i + 1] = vCol[i + 1]! + dt * dFdT

          const wEnergy = -dt * EIGHT_PI_H_OVER_C3 * dNuPhys[i]!
          uRow[i] = uRow[i]! + wEnergy * dFdL
          uRow[i + 1] = uRow[i + 1]! + wEnergy * dFdR
          dComptonDTeNu -= dNuPhys[i]! * dFdT
        }

        const sScalar = cV + dt * EIGHT_PI_H_OVER_C3 * dComptonDTeNu - dt * state.dqExt

        if (!solveTridiagonal(a, b, c, rhsN, ySol, cPrime, dPrime)) break
        if (!solveTridiagonal(a, b, c, vCol, zSol, cPrime, dPrime)) break

        let uDotY = 0
        let uDotZ = 0
        for (let i = 0; i < n; i++) {
          uDotY += uRow[i]! * ySol[i]!
          uDotZ += uRow[i]! * zSol[i]!
        }
        const denomT = sScalar - uDotZ
        if (!Number.isFinite(denomT) || Math.abs(denomT) <= 1e-300) break
        const deltaT = (-state.resT - uDotY) / denomT
        if (!Number.isFinite(deltaT)) break

        let alpha = 1
        if (trialT + alpha * deltaT <= 0) {
          alpha = Math.min(alpha, (0.9 * trialT) / -deltaT)
        }
        let nonNegFail = false
        for (let i = 0; i < n; i++) {
          const d = ySol[i]! - zSol[i]! * deltaT
          deltaN[i] = d
          if (d < 0) {
            const cur = trialN[i]!
            if (cur === 0 && d < -1e-15) {
              nonNegFail = true
              break
            }
            if (cur + alpha * d < 0) {
              alpha = Math.min(alpha, (0.95 * cur) / -d)
            }
          }
        }
        if (nonNegFail || !(alpha > 1e-8)) break

        let lineOk = false
        for (let ls = 0; ls < 12; ls++) {
          const candT = trialT + alpha * deltaT
          if (!(candT > 0) || !Number.isFinite(candT)) {
            alpha *= 0.5
            continue
          }
          let validN = true
          const candN = new Float64Array(n)
          for (let i = 0; i < n; i++) {
            const val = trialN[i]! + alpha * deltaN[i]!
            if (!Number.isFinite(val) || val < -1e-15) {
              validN = false
              break
            }
            candN[i] = val < 0 ? 0 : val
          }
          if (!validN) {
            alpha *= 0.5
            continue
          }
          const nextState = evalCoupledState(candN, candT, dt, tNext)
          if (nextState.l2Norm <= (1 - 1e-4 * alpha) * state.l2Norm || nextState.maxNorm <= newtonTol) {
            trialN.set(candN)
            trialT = candT
            state = nextState
            lineOk = true
            break
          }
          alpha *= 0.5
        }
        if (!lineOk) break
      }

      if (!converged) {
        dt *= 0.5
        rejected++
        continue
      }

      if (relTTol !== undefined) {
        const fracT = Math.abs(trialT - temperature) / temperature
        if (fracT > relTTol) {
          dt *= Math.max(0.2, (0.85 * relTTol) / fracT)
          rejected++
          continue
        }
      }

      occ.set(trialN)
      temperature = trialT
      comptonEnergyTransferredToPhotonsJm3 += dt * state.comptonEnergyRateJm3S
      externalElectronHeatingJm3 += dt * state.qExt
      boundaryEnergyInwardJm3 += dt * state.boundaryEnergyRateJm3S
      sourceEnergyJm3 += dt * state.sourceEnergyRateJm3S
      escapeEnergyJm3 += dt * state.escapeEnergyRateJm3S
      boundaryPhotonInwardM3 += dt * state.boundaryPhotonRateM3S
      sourcePhotonM3 += dt * state.sourcePhotonRateM3S
      escapePhotonM3 += dt * state.escapePhotonRateM3S

      elapsed = tNext
      accepted++
      dt = Math.min(maxStepSeconds, dt * 1.5)
    }
  }

  const finalMoments = computeMomentsOnGrid(grid, occ, temperature)
  const intensity = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const nu = grid.centersHz[i]!
    intensity[i] = TWO_H_OVER_C2 * nu * nu * nu * occ[i]!
  }
  const electronEnergyAfterJm3 = cV * temperature
  const radiationGainJm3 = finalMoments.radiationEnergyDensityJm3 - radiationEnergyBeforeJm3
  const electronGainJm3 = electronEnergyAfterJm3 - electronEnergyBeforeJm3
  const energyBalanceResidualJm3 =
    radiationGainJm3 +
    electronGainJm3 -
    (externalElectronHeatingJm3 + boundaryEnergyInwardJm3 + sourceEnergyJm3 - escapeEnergyJm3)
  const photonBalanceResidualM3 =
    finalMoments.photonNumberDensityM3 -
    photonNumberBeforeM3 -
    (boundaryPhotonInwardM3 + sourcePhotonM3 - escapePhotonM3)

  return {
    occupation: occ,
    intensity,
    electronTemperatureK: temperature,
    radiationEnergyBeforeJm3,
    radiationEnergyAfterJm3: finalMoments.radiationEnergyDensityJm3,
    radiationGainJm3,
    electronEnergyBeforeJm3,
    electronEnergyAfterJm3,
    electronGainJm3,
    comptonEnergyTransferredToPhotonsJm3,
    externalElectronHeatingJm3,
    boundaryEnergyInwardJm3,
    sourceEnergyJm3,
    escapeEnergyJm3,
    photonNumberBeforeM3,
    photonNumberAfterM3: finalMoments.photonNumberDensityM3,
    boundaryPhotonInwardM3,
    sourcePhotonM3,
    escapePhotonM3,
    energyBalanceResidualJm3,
    photonBalanceResidualM3,
    steps,
    accepted,
    rejected,
    newtonIterations,
    momentsAfter: finalMoments,
  }
}

export interface SolveKompaneetsSteadyStateOptions {
  readonly frequencyEdgesHz: ArrayLike<number>
  readonly electronTemperatureK: number
  readonly boundaries?: SpectralBoundaryPair
  readonly includeStimulated?: boolean
  readonly sourcePerComptonY?: ArrayLike<number> | number
  readonly escapeRatePerComptonY?: ArrayLike<number> | number
  readonly electronDensityM3?: number
  readonly initialOccupation?: ArrayLike<number>
  readonly initialIntensity?: ArrayLike<number>
  readonly tolerance?: number
  readonly maxIterations?: number
}

export interface KompaneetsSteadyStateResult {
  readonly occupation: Float64Array
  readonly intensity: Float64Array
  readonly moments: KompaneetsMoments
  readonly tendency: KompaneetsTendencyResult
  readonly comptonAmplificationFactor: number | null
  readonly maxResidual: number
  readonly iterations: number
}

/**
 * Capability 10: Solve directly for the steady-state photon spectrum of an open or
 * source-escape Comptonizing medium (damping Newton / linear Thomas solve with
 * pseudo-transient continuation fallback for strongly stimulated regimes).
 */
export function solveKompaneetsSteadyState(
  options: SolveKompaneetsSteadyStateOptions,
): KompaneetsSteadyStateResult {
  const grid = validateFrequencyGrid(options.frequencyEdgesHz)
  const T = validatePositiveFinite(options.electronTemperatureK, 'electronTemperatureK')
  const includeStimulated = options.includeStimulated ?? true
  const tolerance = options.tolerance ?? 1e-12
  const maxIterations = options.maxIterations ?? 80
  if (!Number.isFinite(tolerance) || tolerance <= 0 || tolerance > 1e-2) {
    throw new RangeError(`tolerance must be in (0, 1e-2] (got ${tolerance})`)
  }
  if (!Number.isSafeInteger(maxIterations) || maxIterations < 1) {
    throw new RangeError(`maxIterations must be a positive integer (got ${maxIterations})`)
  }
  if (options.electronDensityM3 !== undefined) {
    validatePositiveFinite(options.electronDensityM3, 'electronDensityM3')
  }

  const lowerSpec: SpectralBoundarySpec = options.boundaries?.lower ?? {kind: 'reflecting'}
  const upperSpec: SpectralBoundarySpec = options.boundaries?.upper ?? {kind: 'reflecting'}
  validateBoundarySpec(lowerSpec, 'lower', grid.edgesHz[0]!)
  validateBoundarySpec(upperSpec, 'upper', grid.edgesHz[grid.size]!)

  const source = resolveOptionalPerBinArray(options.sourcePerComptonY, grid.size, 'sourcePerComptonY')
  const escape = resolveOptionalPerBinArray(options.escapeRatePerComptonY, grid.size, 'escapeRatePerComptonY')
  const hasSource = source.some(v => v > 0)
  const hasEscape = escape.some(v => v > 0)
  const hasInitial = options.initialOccupation !== undefined || options.initialIntensity !== undefined
  if (options.initialOccupation !== undefined && options.initialIntensity !== undefined) {
    throw new RangeError('Provide at most one of initialOccupation or initialIntensity')
  }

  const isZeroFlux = (spec: SpectralBoundarySpec) =>
    spec.kind === 'reflecting' ||
    (spec.kind === 'flux' && (spec.fluxPerComptonY ?? spec.photonFluxM3S ?? 0) === 0)

  const isClosed = isZeroFlux(lowerSpec) && isZeroFlux(upperSpec) && !hasEscape
  if (isClosed) {
    if (hasSource) {
      throw new RangeError('No steady state exists for nonzero photon sources in a closed reflecting domain without escape')
    }
    if (!hasInitial) {
      throw new RangeError(
        'Closed reflecting Kompaneets domain has a 1-parameter equilibrium family; supply initialOccupation/initialIntensity or open boundaries/escape',
      )
    }
    const initOcc = resolveOccupationFromInput(grid, options.initialOccupation, options.initialIntensity)
    const eq = solveBoseEinsteinEquilibrium({
      frequencyEdgesHz: options.frequencyEdgesHz,
      electronTemperatureK: T,
      distribution: includeStimulated ? 'bose-einstein' : 'wien',
      occupation: initOcc,
    })
    const tendency = evaluateKompaneetsTendency({
      frequencyEdgesHz: options.frequencyEdgesHz,
      occupation: eq.occupation,
      electronTemperatureK: T,
      boundaries: options.boundaries,
      includeStimulated,
      ...(options.electronDensityM3 !== undefined ? {electronDensityM3: options.electronDensityM3} : {}),
    })
    return {
      occupation: eq.occupation,
      intensity: eq.intensity,
      moments: eq.moments,
      tendency,
      comptonAmplificationFactor: null,
      maxResidual: tendency.maxTendencyMagnitude,
      iterations: eq.iterations,
    }
  }

  // Check for pure-inflow-no-sink traps (e.g. inward flux + reflecting/source with zero escape/outflow)
  const hasBndSink = (spec: SpectralBoundarySpec, side: 'lower' | 'upper') => {
    if (spec.kind === 'dirichlet' || spec.kind === 'thermalBath' || spec.kind === 'outflow') return true
    if (spec.kind === 'flux') {
      const f = spec.fluxPerComptonY ?? spec.photonFluxM3S ?? 0
      return side === 'lower' ? f > 0 : f < 0
    }
    return false
  }
  if (!hasEscape && !hasBndSink(lowerSpec, 'lower') && !hasBndSink(upperSpec, 'upper')) {
    throw new RangeError('Open photon injection requires escape or an absorbing/outflow boundary for a steady state')
  }

  const n = grid.size
  const cache = buildDimensionlessOperatorCache(grid, T)
  const a = new Float64Array(n)
  const b = new Float64Array(n)
  const c = new Float64Array(n)
  const rhs = new Float64Array(n)
  const delta = new Float64Array(n)
  const cPrime = new Float64Array(n)
  const dPrime = new Float64Array(n)
  const rate = new Float64Array(n)

  // Solve linear steady state exactly (single Thomas solve) as baseline / initial guess.
  const solveLinearSteady = (): Float64Array => {
    const out = new Float64Array(n)
    a.fill(0)
    c.fill(0)
    const lowerZero = evaluateBoundaryTerm(grid, T, 'lower', lowerSpec, 0, false, false, options.electronDensityM3)
    const upperZero = evaluateBoundaryTerm(grid, T, 'upper', upperSpec, 0, false, false, options.electronDensityM3)
    for (let i = 0; i < n; i++) {
      b[i] = cache.xVolumes[i]! * escape[i]!
      rhs[i] = cache.xVolumes[i]! * source[i]!
    }
    b[0] = b[0]! + lowerZero.dDownwardFluxDAdj
    rhs[0] = rhs[0]! - lowerZero.downwardFlux
    b[n - 1] = b[n - 1]! - upperZero.dDownwardFluxDAdj
    rhs[n - 1] = rhs[n - 1]! + upperZero.downwardFlux
    for (let i = 0; i < n - 1; i++) {
      const dFdL = -cache.upward[i]!
      const dFdR = cache.diffusion[i]!
      b[i] = b[i]! - dFdL
      c[i] = -dFdR
      a[i + 1] = dFdL
      b[i + 1] = b[i + 1]! + dFdR
    }
    if (!solveTridiagonal(a, b, c, rhs, out, cPrime, dPrime)) {
      throw new RangeError('Linear steady-state Kompaneets system is singular')
    }
    for (let i = 0; i < n; i++) {
      if (!Number.isFinite(out[i]!) || out[i]! < -1e-13) {
        throw new RangeError('Steady-state solution produced negative photon occupation (check boundary fluxes)')
      }
      if (out[i]! < 0) out[i] = 0
    }
    return out
  }

  let occ = hasInitial
    ? resolveOccupationFromInput(grid, options.initialOccupation, options.initialIntensity)
    : solveLinearSteady()

  let totalIterations = includeStimulated ? 0 : 1

  const runSteadyNewton = (startOcc: Float64Array, ptcInverseStep: number, maxIter: number) => {
    const cur = startOcc.slice()
    let iterCount = 0
    const evalRes = (vec: Float64Array) => {
      const ev = evaluateDimensionlessRHS(
        cache,
        vec,
        lowerSpec,
        upperSpec,
        includeStimulated,
        source,
        escape,
        options.electronDensityM3,
        rate,
      )
      let maxR = 0
      let l2 = 0
      for (let i = 0; i < n; i++) {
        const vol = cache.xVolumes[i]!
        const res = vol * rate[i]!
        rhs[i] = -res
        const scale = vol * (Math.max(1, vec[i]!) + source[i]! + escape[i]! * vec[i]!)
        const rel = Math.abs(res) / scale
        if (rel > maxR) maxR = rel
        l2 += rel * rel
      }
      return {ev, maxR, l2: Math.sqrt(l2)}
    }

    let state = evalRes(cur)
    for (let k = 0; k < maxIter; k++) {
      if (state.maxR <= tolerance) {
        return {converged: true, occ: cur, maxR: state.maxR, iterations: iterCount}
      }
      iterCount++
      const lowerBnd = evaluateBoundaryTerm(grid, T, 'lower', lowerSpec, cur[0]!, includeStimulated, false, options.electronDensityM3)
      const upperBnd = evaluateBoundaryTerm(grid, T, 'upper', upperSpec, cur[n - 1]!, includeStimulated, false, options.electronDensityM3)

      a.fill(0)
      c.fill(0)
      for (let i = 0; i < n; i++) {
        b[i] = -cache.xVolumes[i]! * (escape[i]! + ptcInverseStep)
      }
      b[0] = b[0]! - lowerBnd.dDownwardFluxDAdj
      b[n - 1] = b[n - 1]! + upperBnd.dDownwardFluxDAdj

      for (let i = 0; i < n - 1; i++) {
        const dFdL = cache.drift[i]! * cur[i + 1]! - cache.upward[i]!
        const dFdR = cache.diffusion[i]! + cache.drift[i]! * cur[i]!
        // Residual R_i = F_{i+1} - F_i + ... so J_{i,i} += dFdL, J_{i,i+1} += dFdR, J_{i+1,i} -= dFdL, J_{i+1,i+1} -= dFdR
        b[i] = b[i]! + dFdL
        c[i] = dFdR
        a[i + 1] = -dFdL
        b[i + 1] = b[i + 1]! - dFdR
      }

      if (!solveTridiagonal(a, b, c, rhs, delta, cPrime, dPrime)) {
        return {converged: false, occ: cur, maxR: state.maxR, iterations: iterCount}
      }

      let alpha = 1
      let maxStepRel = 0
      for (let i = 0; i < n; i++) {
        const d = delta[i]!
        const relStep = Math.abs(d) / Math.max(1, cur[i]!)
        if (relStep > maxStepRel) maxStepRel = relStep
        if (d < 0 && cur[i]! + alpha * d < 0) {
          if (cur[i]! === 0 && d < -1e-15) {
            return {converged: false, occ: cur, maxR: state.maxR, iterations: iterCount}
          }
          alpha = Math.min(alpha, (0.95 * cur[i]!) / -d)
        }
      }
      if (maxStepRel <= 1e-13 && state.maxR <= Math.max(tolerance, 1e-10)) {
        return {converged: true, occ: cur, maxR: state.maxR, iterations: iterCount}
      }
      if (!(alpha > 1e-8)) {
        return {converged: false, occ: cur, maxR: state.maxR, iterations: iterCount}
      }

      let lineOk = false
      const cand = new Float64Array(n)
      for (let ls = 0; ls < 12; ls++) {
        for (let i = 0; i < n; i++) {
          const val = cur[i]! + alpha * delta[i]!
          cand[i] = val < 0 && val > -1e-15 ? 0 : val
        }
        if (cand.some(v => v < 0 || !Number.isFinite(v))) {
          alpha *= 0.5
          continue
        }
        const nextState = evalRes(cand)
        if (nextState.l2 <= (1 - 1e-4 * alpha) * state.l2 || nextState.maxR <= tolerance) {
          cur.set(cand)
          state = nextState
          lineOk = true
          break
        }
        alpha *= 0.5
      }
      if (!lineOk) {
        return {converged: false, occ: cur, maxR: state.maxR, iterations: iterCount}
      }
    }
    return {converged: state.maxR <= tolerance, occ: cur, maxR: state.maxR, iterations: iterCount}
  }

  let maxResidual = 0
  if (includeStimulated) {
    const direct = runSteadyNewton(occ, 0, Math.min(maxIterations, 35))
    totalIterations += direct.iterations
    if (direct.converged) {
      occ = direct.occ
      maxResidual = direct.maxR
    } else {
      // Pseudo-transient continuation fallback from linear steady state / initial guess, then polish with pure Newton.
      const ptc = evolveKompaneetsStiff({
        frequencyEdgesHz: options.frequencyEdgesHz,
        occupation: occ,
        electronTemperatureK: T,
        comptonY: 100,
        method: 'backward-euler',
        boundaries: options.boundaries,
        includeStimulated: true,
        sourcePerComptonY: options.sourcePerComptonY,
        escapeRatePerComptonY: options.escapeRatePerComptonY,
        ...(options.electronDensityM3 !== undefined ? {electronDensityM3: options.electronDensityM3} : {}),
        maxStepY: 0.25,
      })
      totalIterations += ptc.newtonIterations
      const polish = runSteadyNewton(ptc.occupation, 0, maxIterations)
      totalIterations += polish.iterations
      if (!polish.converged) {
        throw new RangeError('Steady-state stimulated Kompaneets solver did not converge')
      }
      occ = polish.occ
      maxResidual = polish.maxR
    }
  }

  const tendency = evaluateKompaneetsTendency({
    frequencyEdgesHz: options.frequencyEdgesHz,
    occupation: occ,
    electronTemperatureK: T,
    boundaries: options.boundaries,
    includeStimulated,
    sourcePerComptonY: options.sourcePerComptonY,
    escapeRatePerComptonY: options.escapeRatePerComptonY,
    ...(options.electronDensityM3 !== undefined ? {electronDensityM3: options.electronDensityM3} : {}),
  })
  if (!includeStimulated) {
    maxResidual = 0
    for (let i = 0; i < n; i++) {
      const denom = Math.max(1, occ[i]!) + source[i]! + escape[i]! * occ[i]!
      maxResidual = Math.max(maxResidual, Math.abs(tendency.dnDy[i]!) / denom)
    }
  }

  const intensity = new Float64Array(n)
  let energyIn = 0
  let energyOut = 0
  const cacheFinal = buildDimensionlessOperatorCache(grid, T)
  for (let i = 0; i < n; i++) {
    const nu = grid.centersHz[i]!
    intensity[i] = TWO_H_OVER_C2 * nu * nu * nu * occ[i]!
    energyIn += cacheFinal.xVolumes[i]! * cacheFinal.xCenters[i]! * source[i]!
    energyOut += cacheFinal.xVolumes[i]! * cacheFinal.xCenters[i]! * escape[i]! * occ[i]!
  }
  const f0 = tendency.faceFluxesPerComptonY[0]!
  const fN = tendency.faceFluxesPerComptonY[n]!
  if (f0 < 0) energyIn += cacheFinal.xCenters[0]! * -f0
  else energyOut += cacheFinal.xCenters[0]! * f0
  if (fN > 0) energyIn += cacheFinal.xCenters[n - 1]! * fN
  else energyOut += cacheFinal.xCenters[n - 1]! * -fN

  const comptonAmplificationFactor = energyIn > 0 ? energyOut / energyIn : null

  return {
    occupation: occ,
    intensity,
    moments: computeMomentsOnGrid(grid, occ, T),
    tendency,
    comptonAmplificationFactor,
    maxResidual,
    iterations: totalIterations,
  }
}
