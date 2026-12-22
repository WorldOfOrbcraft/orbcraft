import {energyBalance, equivalentStressOf, initialPlasticState, integratePlasticPath,
  plasticMaterial, pressureOf, waveSpeeds, type PlasticMaterialSpec} from '../physics/impact/plasticity'
import {AgentFault, fields, record, type AgentData} from './contracts'
import {agentProfile} from './profile'
import {materialFields} from './spec'

function invalid(message:string):never {throw new AgentFault('invalid_input',message)}

/** One material point. Segments share stress, plastic strain and thermal history. */
export function inspectPlastic(input:unknown):AgentData {
  record(input,'plastic')
  fields(input,['profile','material','segments'],'plastic')
  const {mode:profile} = agentProfile(input.profile)
  const {material,segments} = input
  record(material,'material')
  fields(material,Object.keys(materialFields),'material')
  for (const v of Object.values(material))
    if (typeof v !== 'number' || !Number.isFinite(v)) invalid('Material values must be finite numbers')
  if (!Array.isArray(segments) || !segments.length || segments.length>64) invalid('Provide 1..64 loading segments')
  const {hardeningModulus,...spec} = material
  const maxStrainIncrement = profile==='offline' ? .0001 : .001
  const maxRotation = profile==='offline' ? .005 : .05
  try {
    const law = plasticMaterial({...spec as unknown as PlasticMaterialSpec,
      ...(hardeningModulus!==undefined && {hardening:{kind:'linear',modulus:hardeningModulus as number}})})
    const initial = initialPlasticState(law)
    let state = initial, substeps = 0
    const series = []
    for (const segment of segments) {
      record(segment,'segment')
      fields(segment,['durationS','gradient'],'segment')
      const {durationS,gradient} = segment
      if (typeof durationS!=='number' || !(durationS>0) || state.time+durationS<=state.time ||
        !Array.isArray(gradient) || gradient.length!==9 || !gradient.every(Number.isFinite))
        invalid('Expected positive durationS and a row-major 3x3 velocity gradient')
      const path = integratePlasticPath(law,state,gradient,durationS,
        {maxStrainIncrement,maxRotation,maxSubsteps:16384-substeps})
      state = path.state
      substeps += path.substeps
      series.push({timeS:state.time,pressurePa:pressureOf(state.stress),equivalentStressPa:equivalentStressOf(state.stress),
        equivalentPlasticStrain:state.equivalentPlasticStrain,temperatureK:state.temperature,
        substeps:path.substeps,yieldedSteps:path.totals.yieldedSteps})
    }
    const result = {profile,model:'Single material point, prescribed velocity gradient',substeps,
      maxStrainIncrement,maxRotation,series,state,waveSpeedsMps:waveSpeeds(law),energyJm3:energyBalance(law,initial,state)}
    for (const part of [state,result.waveSpeedsMps,result.energyJm3,...series])
      if (!Object.values(part).flat().every(Number.isFinite)) invalid('Material response exceeds numeric range')
    return {plastic:result}
  } catch (error) {
    if (error instanceof RangeError) invalid(error.message)
    throw error
  }
}
