import {tetraFragments} from '../physics/impact/tetraFragments'
import {plasticMaterial} from '../physics/impact/plasticity'
import {illustrativePorousRock} from '../physics/impact/porosity'
import type {SolidLaw} from '../physics/impact/solidPath'
import {inspectTetra, releaseTetraFaces, stepTetra, tetraBlock, type TetraState} from '../physics/impact/tetra'
import {AgentFault, fields, record, type AgentData} from './contracts'
import {agentProfile} from './profile'
import {advanceFracture,type FractureState} from '../physics/impact/tetraDynamics'

const invalid = (message: string): never => { throw new AgentFault('invalid_input', message) }

function boundedNumber(value: unknown, name: string, fallback: number, min: number, max: number): number {
  if (value === undefined) return fallback
  if (typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max) return value
  return invalid(`${name} must be a finite number in [${min}, ${max}]`)
}

function summarize(state: TetraState, diagnostics: ReturnType<typeof inspectTetra>) {
  const {cells, massesKg, momentum, angularMomentum, kineticJ, elasticJ, plasticJ, compactionJ} = diagnostics
  let volumeM3 = 0
  let axialStressPaM3 = 0
  let damagedElements = 0
  let failedElements = 0
  let minRetention = 1
  let maxTemperatureK = 0
  let maxOpeningM = 0
  let minDistension = Infinity
  for (const [i, cell] of cells.entries()) {
    const {matrix, pores} = state.elements[i].point
    volumeM3 += cell.volumeM3
    axialStressPaM3 += cell.stressPa[0] * cell.volumeM3
    if (cell.retention < 1) damagedElements++
    if (pores.failed) failedElements++
    minRetention = Math.min(minRetention, cell.retention)
    maxTemperatureK = Math.max(maxTemperatureK, matrix.temperature)
    maxOpeningM = Math.max(maxOpeningM, pores.openingMax)
    minDistension = Math.min(minDistension, pores.alpha)
  }
  const summary = {
    timeS: state.timeS, nodes: state.nodes.length,
    massKg: massesKg.reduce((sum, mass) => sum + mass, 0), volumeM3,
    momentumKgMs: momentum, angularMomentumKgM2S: angularMomentum,
    meanAxialStressPa: axialStressPaM3 / volumeM3,
    damagedElements, failedElements, minRetention, maxTemperatureK, maxOpeningM, minDistension,
    kineticJ, elasticJ, plasticJ, compactionJ,
  }
  if (!Object.values(summary).flat().every(Number.isFinite)) invalid('Tetra response exceeds numeric range')
  return summary
}

/** Free 3D block with an initial affine axial velocity and no applied work thereafter. */
export function inspectTetraExperiment(input: unknown): AgentData {
  return evolveTetra(input).result
}

export interface TetraCursor extends FractureState {
  profile:'offline'|'realtime'
  loading:'tension'|'compression'
  speedMs:number
  restitution:number
  friction:number
  scope:'paired'|'all'
  sweep:boolean
  maxStepS:number
}

export function evolveTetra(input:unknown,previous?:TetraCursor) {
  record(input, 'tetra')
  const prototype = Object.getPrototypeOf(input)
  if (prototype !== Object.prototype && prototype !== null) invalid('Expected a plain tetra object')
  fields(input, previous ? ['durationS','geometry','fragments'] :
    ['profile', 'loading', 'speedMs', 'durationS', 'releaseFaces','restitution','geometry','fragments','friction','scope','sweep','maxStepS'], 'tetra')
  const {mode: profile} = agentProfile(previous?.profile ?? input.profile)
  const {loading = previous?.loading ?? 'tension', releaseFaces = previous ? 'dynamic' : true,geometry=false} = input
  if (loading !== 'tension' && loading !== 'compression') return invalid('loading must be tension or compression')
  if (typeof releaseFaces !== 'boolean' && releaseFaces!=='dynamic') invalid('Invalid releaseFaces mode')
  if (typeof geometry!=='boolean') return invalid('Expected a boolean geometry flag')
  if (input.fragments!==undefined && typeof input.fragments!=='boolean') invalid('Expected a boolean fragments flag')
  if (['restitution','friction','scope','sweep'].some(k=>input[k]!==undefined) && releaseFaces!=='dynamic')
    invalid('Contact controls require dynamic release')
  const scope=previous?.scope ?? (input.scope===undefined ? 'paired' : input.scope)
  if (scope!=='paired' && scope!=='all') return invalid('Expected paired or all scope')
  const sweep=previous?.sweep ?? (input.sweep===undefined ? false : input.sweep)
  if (typeof sweep!=='boolean' || (sweep && scope!=='all')) return invalid('Sweep requires all scope')
  const friction=boundedNumber(input.friction,'friction',previous?.friction ?? 0,0,1)
  const restitution = boundedNumber(input.restitution,'restitution',previous?.restitution ?? 0,0,1)
  const speedMs = boundedNumber(input.speedMs, 'speedMs', previous?.speedMs ?? 50, 0, 60)
  const durationS = boundedNumber(input.durationS, 'durationS', 8e-5, 1e-7, 2e-4)
  const ceiling = profile === 'offline' ? 5e-7 : 2e-6
  const maxStepS = boundedNumber(input.maxStepS,'maxStepS',previous?.maxStepS ?? ceiling,1e-8,ceiling)
  const maxSteps = sweep || maxStepS<ceiling ? 1024 : profile === 'offline' ? 512 : 128
  if (durationS>maxSteps*maxStepS*(1+8*Number.EPSILON)) invalid('Tetra step budget exceeded')
  const law: SolidLaw = {
    pores: {...illustrativePorousRock(), volume: 1 / 12},
    skeleton: plasticMaterial({
      density: 2030, bulkModulus: 30e9, shearModulus: 20e9, cohesion: 80e6,
      heatCapacity: 800, taylorQuinney: .8, referenceTemperature: 293.15, meltTemperature: 1400,
    }),
  }
  const signedSpeedMs = loading === 'tension' ? speedMs : -speedMs
  try {
    const laws = [law]
    let state = previous?.state ?? tetraBlock([2, 1, 1], [.5, 1, 1], law, [1, 0, 0], ([x]) => [signedSpeedMs * (x - .5), 0, 0])
    const startSteps=state.steps
    const initial = summarize(state, inspectTetra(state, laws))
    const dynamic = releaseFaces==='dynamic' ? advanceFracture(
      {state,source:previous?.source ?? state.nodes.map((_,i)=>i)},laws,durationS,maxStepS,maxSteps,restitution,{scope,friction,sweep}) : undefined
    if (dynamic) state=dynamic.state
    // Ignore a rounding-scale remainder. Passing it to the constitutive model
    // can underflow an internal substep.
    while (!dynamic && durationS - state.timeS > (8 + state.steps) * Number.EPSILON * durationS) {
      if (state.steps >= maxSteps) invalid('Tetra step budget exceeded')
      state = stepTetra(state, laws, Math.min(maxStepS, durationS - state.timeS))
    }
    const diagnostics = inspectTetra(state,laws)
    const beforeRelease = summarize(state, diagnostics)
    const released = releaseFaces===true ? releaseTetraFaces(state, laws) : null
    const splitDiagnostics = released?.released ? inspectTetra(released.state,laws) : undefined
    const final = splitDiagnostics && released ? summarize(released.state,splitDiagnostics) : beforeRelease
    const kineticElasticPlasticChangeJ = final.kineticJ + final.elasticJ + final.plasticJ - initial.kineticJ - initial.elasticJ - initial.plasticJ
    const material = {
      preset: 'illustrative-porous-rock',
      basis: 'Illustrative SI material parameters',
      skeleton: {...law.skeleton, strengthLimit: null}, // Null denotes an unbounded strength cap.
      pores: law.pores,
    }
    const cursor:TetraCursor|undefined=dynamic ? {state,source:dynamic.source,profile,loading,speedMs,restitution,friction,scope,sweep,maxStepS} : undefined
    const output = released?.state ?? state
    const result:AgentData = {tetra: {
      profile, model: 'Free 3D tetrahedral block with an initial axial velocity gradient',
      loading, speedMs, durationS, material,
      mesh: {sizeM: [1, 1, 1], bricks: [2, 1, 1], elements: state.elements.length, flawSeed: 0},
      integration: {steps: state.steps-startSteps, maxSteps, maxStepS},
      ...(input.fragments===true && {fragments:tetraFragments(output,(splitDiagnostics ?? diagnostics).massesKg)}),
      ...(geometry && {geometry:{nodes:output.nodes,source:dynamic?.source ?? released?.source ?? state.nodes.map((_,i)=>i),
        cells:output.elements.map(e=>({nodes:e.nodes,failed:e.point.pores.failed}))}}),
      initial, final,
      energy: {
        kineticElasticPlasticChangeJ,
        compactionWorkJ: final.compactionJ-initial.compactionJ,
        interpretation: 'The change includes damage-related softening and time integration error. Compaction work is tracked separately by the material-point model.',
      },
      release: dynamic ? {enabled:true,mode:'dynamic',...dynamic.release} : {
        enabled: releaseFaces, faces: released?.released ?? 0,
        addedNodes: final.nodes - beforeRelease.nodes,
        massChangeKg: final.massKg - beforeRelease.massKg,
        kineticChangeJ: final.kineticJ - beforeRelease.kineticJ,
        momentumChangeKgMs: final.momentumKgMs.map((v, i) => v - beforeRelease.momentumKgMs[i]),
        angularMomentumChangeKgM2S: final.angularMomentumKgM2S.map((v, i) => v - beforeRelease.angularMomentumKgM2S[i]),
        contact: 'None after terminal release',
      },
    }}
    return {result,cursor}
  } catch (error) {
    if (error instanceof RangeError) invalid(error.message)
    throw error
  }
}
