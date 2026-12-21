import * as gr from '../physics/relativity'
import {AgentFault, fields, record, type AgentData} from './contracts'

function invalid(message:string):never { throw new AgentFault('invalid_input',message) }

function number(value:unknown):number {
  if (typeof value!=='number' || !Number.isFinite(value)) invalid('Expected finite numerical parameters in SI units')
  return value
}

export function inspectRelativity(args:AgentData):AgentData {
  try {
    if (args.binary!==undefined) {
      fields(args,['binary','base'],'inspect')
      record(args.binary,'binary')
      fields(args.binary,['m1Kg','m2Kg','semiMajorAxisM','eccentricity'],'binary')
      const b=args.binary
      const orbit={m1Kg:number(b.m1Kg),m2Kg:number(b.m2Kg),semiMajorAxisM:number(b.semiMajorAxisM),
        eccentricity:number(b.eccentricity)}
      const validity=gr.binaryValidity(orbit)
      if (validity.reasons.includes('invalid-input')) invalid('Invalid binary masses or orbit')
      return {binary:{model:'Peters',orbit,validity,...(validity.level==='invalid' ? {} :
        {rates:gr.binaryRadiationRates(orbit),cutoff:gr.binaryTimeToCutoff(orbit)})}}
    }
    if (args.star!==undefined) {
      fields(args,['star','base'],'inspect')
      record(args.star,'star')
      fields(args.star,['K','gamma','centralPressurePa'],'star')
      const eos={K:number(args.star.K),gamma:number(args.star.gamma)}
      const {profile:_,...solution}=gr.solveTov(gr.polytropicEos(eos),number(args.star.centralPressurePa),{record:false})
      return {star:{model:'TOV-polytrope',eos,...solution}}
    }
    fields(args, ['relativity','base'], 'inspect')
    record(args.relativity, 'relativity')
    fields(args.relativity, ['massKg','spin','impact','trajectory','profile','shadow','radiusM'], 'relativity')
    const {massKg,spin=0,impact,trajectory,shadow,radiusM,profile='offline'} = args.relativity
    if (typeof massKg!=='number' || typeof spin!=='number' || !(spin>=0 && spin<=1)
      || (profile!=='offline' && profile!=='realtime') || (impact!==undefined && typeof impact!=='number'))
      return invalid('Expected massKg, dimensionless spin magnitude in [0,1] and offline or realtime')
    if (spin!==0 && (radiusM!==undefined || trajectory!==undefined || impact!==undefined))
      return invalid('Static field, trajectory and impact currently require zero spin')
    if (trajectory!==undefined) {
      record(trajectory,'trajectory')
      fields(trajectory,['kind','radius','radialRate','angularMomentum','interval','outerRadius'],'trajectory')
    }
    if (shadow!==undefined) {
      record(shadow,'shadow')
      fields(shadow,['alpha','inclinationRad'],'shadow')
      if (typeof shadow.alpha!=='number' || typeof shadow.inclinationRad!=='number')
        return invalid('Expected shadow alpha and inclinationRad')
    }
    const scale=gr.schwarzschildScale(massKg)
    return {relativity:{massKg,spin,profile,geometry:spin===0?'Schwarzschild':'Kerr',
      ...(spin===0 ? {scale} : {hole:gr.kerrBlackHole(massKg,spin)}),
      ...(radiusM===undefined ? {} : {field:gr.schwarzschildField(massKg,number(radiusM))}),
      ...(shadow===undefined ? {} : {shadow:{...shadow,
        halfHeight:gr.kerrShadow(spin,Number(shadow.inclinationRad)).halfHeight(Number(shadow.alpha))}}),
      prograde:gr.kerrCharacteristicOrbits(massKg,spin),
      retrograde:gr.kerrCharacteristicOrbits(massKg,spin,'retrograde'),
      ...(impact===undefined ? {} : {ray:gr.bendSchwarzschild(impact,profile)}),
      ...(trajectory===undefined ? {} : {trace:gr.traceSchwarzschild({
        ...trajectory,profile} as gr.GeodesicInput)})}}
  } catch(error) {
    if (error instanceof RangeError || error instanceof gr.TovError) return invalid(error.message)
    throw error
  }
}
