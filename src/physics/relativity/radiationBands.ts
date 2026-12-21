import {BOLTZMANN_CONSTANT_JK,PLANCK_CONSTANT_JS} from './transfer'
import type {RadM1ThermalModel} from './radM1Types'

export interface RadiationBand {
  lowerHz: number
  upperHz: number
  /** Source temperature in kelvin, radiationConstant in code energy density / K^4.
   * Additional emissivity must already be integrated over this band. */
  thermal: RadM1ThermalModel
}

const total = Math.PI**4/15
// Integral from zero to x of u^3/expm1(u), Bernoulli series for x <= 1.
function low(x:number) {
  const y = x*x
  return x*y*(1/3-x/8+y*(1/60+y*(-1/5040+y*(1/272160+y*(-1/13305600
    +y*(1/622702080+y*(-691/19615115520000+y*(1/1270312243200
    -y*3617/202741834014720000))))))))
}

// Exponential series for the complementary integral. All terms positive.
function high(x:number) {
  if (x<1) return total-low(x)
  if (x>760) return 0
  let sum=0
  for (let n=1;n<=48;n++) {
    const u=n*x
    const term=Math.exp(-u)*(6+u*(6+u*(3+u)))/n**4
    sum+=term
    if (term<=Number.EPSILON*sum) break
  }
  return sum
}

function validate(lo:number,hi:number) {
  if (!(lo>=0 && hi>lo)) throw new RangeError('Expected increasing non-negative band edges')
}

/** Fraction of bolometric blackbody energy in [lowerHz, upperHz). */
export function planckBandFraction(lowerHz:number,upperHz:number,temperatureK:number):number {
  validate(lowerHz,upperHz)
  if (!(temperatureK>0 && Number.isFinite(temperatureK))) throw new RangeError('Expected positive temperature in K')
  const scale=(PLANCK_CONSTANT_JS/BOLTZMANN_CONSTANT_JK)/temperatureK
  const a=lowerHz===0 ? 0 : lowerHz*scale, b=upperHz*scale
  if (a>760) return 0
  // Direct quadrature avoids subtracting two almost identical tails.
  if (b-a<1e-3 && a>0) {
    const f=(x:number)=>x**3/Math.expm1(x)
    return (upperHz-lowerHz)*scale*(f(a)+4*f((a+b)/2)+f(b))/(6*total)
  }
  return Math.min(1,Math.max(0,(b<=1 ? low(b)-low(a) : high(a)-high(b))/total))
}

export function bandThermalModel({lowerHz,upperHz,thermal}:RadiationBand):RadM1ThermalModel {
  validate(lowerHz,upperHz)
  if (lowerHz===0 && upperHz===Infinity) return thermal
  // Move LTE emission into the additive term so the implicit residual
  // evaluates the band fraction at every trial temperature.
  return {
    radiationConstant:0, temperatureScale:thermal.temperatureScale,
    opacity(rho,T) {
      const op=thermal.opacity(rho,T)
      const lte=op.kappaA===0 ? 0 : op.kappaA*thermal.radiationConstant*T**4*planckBandFraction(lowerHz,upperHz,T)
      return {...op,extraEmissivity:(op.extraEmissivity??0)+lte}
    },
  }
}
