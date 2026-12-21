import {BOLTZMANN_CONSTANT_JK, PLANCK_CONSTANT_JS} from './transfer'
import {SPEED_OF_LIGHT_MS as c} from '../../core/physicalConstants'

/** Closed, isotropic, homogeneous electron/photon cell. First-order thermal
 * splitting with rejection based on fractional electron energy change.
 * Thomson depth is accumulated over time, not the optical depth of a slab. */
export function exchangeComptonEnergy(options:{
  frequencyEdgesHz:ArrayLike<number>
  intensity:ArrayLike<number>
  electronTemperatureK:number
  electronDensityM3:number
  seconds:number
  maxFraction?:number
  maxSteps?:number
}) {
  const {frequencyEdgesHz:edges,electronDensityM3:density,seconds,maxFraction=.01,maxSteps=100000}=options
  const capacity=1.5*density*BOLTZMANN_CONSTANT_JK
  const scatteringRate=density*6.6524587051e-29*c
  const restEnergy=9.1093837139e-31*c*c
  let temperature=options.electronTemperatureK
  if (!(capacity>0 && Number.isFinite(capacity) && seconds>=0 && Number.isFinite(seconds)
    && maxFraction>0 && maxFraction<=.1 && Number.isSafeInteger(maxSteps) && maxSteps>0))
    throw new RangeError('Invalid Compton exchange inputs')
  let intensity=Float64Array.from(options.intensity)
  const probe=comptonizeIntensity({frequencyEdgesHz:edges,intensity,electronTemperatureK:temperature,comptonY:0})
  const weights=new Float64Array(intensity.length)
  for(let i=0;i<weights.length;i++) {
    const width=edges[i+1]!-edges[i]!, center=edges[i]!+width/2
    // Same x² volume times center energy used in thermalComptonize.
    weights[i]=4*Math.PI/c*width*(1+(width/center)**2/12)
  }
  let elapsed=0, dt=seconds, accepted=0, rejected=0, steps=0, radiationGainJm3=0
  let photonNumberAfterM3=probe.photonNumberBeforeM3
  while(elapsed<seconds) {
    if(steps>=maxSteps) throw new RangeError('Compton exchange step budget exhausted')
    const rate=scatteringRate*BOLTZMANN_CONSTANT_JK*temperature/restEnergy
    dt=Math.min(dt,seconds-elapsed,.01/rate)
    if(!(elapsed+dt>elapsed)) throw new RangeError('Compton exchange time resolution exhausted')
    const trial=comptonizeIntensity({frequencyEdgesHz:edges,intensity,electronTemperatureK:temperature,
      comptonY:rate*dt,maxSteps:maxSteps-steps})
    steps+=Math.max(1,trial.steps)
    let gain=0
    for(let i=0;i<intensity.length;i++) gain+=weights[i]!*(trial.intensity[i]!-intensity[i]!)
    const fraction=Math.abs(gain/capacity)/temperature
    if(!Number.isFinite(fraction)) throw new RangeError('Nonfinite Compton energy exchange')
    if(fraction>maxFraction) {
      dt*=.8*maxFraction/fraction
      rejected++
      continue
    }
    temperature-=gain/capacity
    radiationGainJm3+=gain
    intensity=trial.intensity
    photonNumberAfterM3=trial.photonNumberAfterM3
    elapsed+=dt
    accepted++
    dt*=2
  }
  return {intensity,electronTemperatureK:temperature,radiationGainJm3,
    electronGainJm3:capacity*(temperature-options.electronTemperatureK),
    photonNumberBeforeM3:probe.photonNumberBeforeM3,photonNumberAfterM3,accepted,rejected,steps}
}

/** Isotropic specific intensity at arithmetic frequency centers, W m^-2 Hz^-1 sr^-1.
 * Energy supplied by a fixed bath is positive when the photons gain energy. */
export function comptonizeIntensity(options:Omit<ThermalComptonizationOptions,'occupation'> & {
  intensity:ArrayLike<number>
}) {
  const {frequencyEdgesHz:edges,intensity,electronTemperatureK}=options
  if (edges.length!==intensity.length+1) throw new RangeError('Intensity grid mismatch')
  const factors=Float64Array.from(intensity,(_,i)=>{
    const nu=edges[i]!+(edges[i+1]!-edges[i]!)/2
    return 2*PLANCK_CONSTANT_JS*nu**3/(c*c)
  })
  const result=thermalComptonize({...options,occupation:Float64Array.from(intensity,(v,i)=>v/factors[i]!)})
  const scale=BOLTZMANN_CONSTANT_JK*electronTemperatureK/PLANCK_CONSTANT_JS
  const energyUnit=8*Math.PI*PLANCK_CONSTANT_JS*scale**4/c**3
  return {steps:result.steps,intensity:result.occupation.map((n,i)=>n*factors[i]!),
    bathEnergySuppliedJm3:energyUnit*(result.radiationEnergyAfter-result.radiationEnergyBefore),
    photonNumberBeforeM3:8*Math.PI*(scale/c)**3*result.photonNumberBefore,
    photonNumberAfterM3:8*Math.PI*(scale/c)**3*result.photonNumberAfter}
}

export interface ThermalComptonizationOptions {
  /** Strictly increasing, positive cell edges in Hz. */
  frequencyEdgesHz: ArrayLike<number>
  /** Photon occupation number at the arithmetic center of each cell. */
  occupation: ArrayLike<number>
  electronTemperatureK: number
  /** Elapsed Kompaneets time, kT_e/(m_e c²) times the accumulated Thomson depth. */
  comptonY: number
  /** Maximum explicit time steps before throwing. Defaults to 100,000. */
  maxSteps?: number
}

export interface ThermalComptonizationResult {
  occupation: Float64Array
  steps: number
  /** Dimensionless quadrature of ∫x² n dx. */
  photonNumberBefore: number
  photonNumberAfter: number
  /** Dimensionless quadrature of ∫x³ n dx. */
  radiationEnergyBefore: number
  radiationEnergyAfter: number
}

/**
 * Evolve an isotropic photon spectrum in a fixed, nonrelativistic thermal
 * electron bath using the Kompaneets equation with reflecting frequency edges.
 */
export function thermalComptonize(options: ThermalComptonizationOptions): ThermalComptonizationResult {
  const {frequencyEdgesHz, electronTemperatureK, comptonY, maxSteps = 100_000} = options
  const size = options.occupation.length
  if (size < 1 || frequencyEdgesHz.length !== size + 1 ||
      !Number.isFinite(electronTemperatureK) || electronTemperatureK <= 0 ||
      !Number.isFinite(comptonY) || comptonY < 0 ||
      !Number.isSafeInteger(maxSteps) || maxSteps < 1) {
    throw new RangeError('Invalid Kompaneets grid, temperature, time, or step budget')
  }
  const occupation = Float64Array.from(options.occupation)
  const centers = new Float64Array(size)
  const volumes = new Float64Array(size)
  const mass = new Float64Array(size)
  const flux = new Float64Array(size + 1)
  const diffusion = new Float64Array(size - 1)
  const upward = new Float64Array(size - 1)
  const drift = new Float64Array(size - 1)
  const scale = (PLANCK_CONSTANT_JS / BOLTZMANN_CONSTANT_JK) / electronTemperatureK
  const edges = Float64Array.from(frequencyEdgesHz, frequency => frequency * scale)
  let photonNumberBefore = 0
  let radiationEnergyBefore = 0
  for (let i = 0; i < size; i++) {
    const left = edges[i]!
    const right = edges[i + 1]!
    const width = right - left
    const n = occupation[i]!
    if (!(left > 0 && width > 0) || !Number.isFinite(right) || !Number.isFinite(n) || n < 0) {
      throw new RangeError('Kompaneets edges must increase and occupation must be finite and nonnegative')
    }
    centers[i] = left + width / 2
    volumes[i] = width * (left * left + left * right + right * right) / 3
    mass[i] = volumes[i]! * n
    if (!(volumes[i]! > 0) || !Number.isFinite(volumes[i]!) || (n > 0 && !(mass[i]! > 0))) {
      throw new RangeError('Kompaneets grid exceeds numerical range')
    }
    photonNumberBefore += mass[i]!
    radiationEnergyBefore += mass[i]! * centers[i]!
  }
  for (let i = 0; i < size - 1; i++) {
    const separation = centers[i + 1]! - centers[i]!
    drift[i] = edges[i + 1]! ** 4
    diffusion[i] = drift[i]! / -Math.expm1(-separation)
    upward[i] = diffusion[i]! * Math.exp(-separation)
    if (!(diffusion[i]! > 0) || !Number.isFinite(diffusion[i]!)) {
      throw new RangeError('Kompaneets face coefficients exceed numerical range')
    }
  }
  if (!Number.isFinite(photonNumberBefore) || !Number.isFinite(radiationEnergyBefore)) {
    throw new RangeError('Kompaneets initial moments exceed numerical range')
  }

  let elapsed = 0
  let steps = 0
  while (elapsed < comptonY && photonNumberBefore > 0 && size > 1) {
    if (steps === maxSteps) throw new RangeError('Kompaneets step budget exhausted')
    let step = comptonY - elapsed
    for (let i = 0; i < size - 1; i++) {
      const left = occupation[i]!
      const right = occupation[i + 1]!
      // Positive flux moves toward lower x. Exponential fitting balances
      // n/(1+n) proportional to exp(-x), including the stimulated term.
      flux[i + 1] = diffusion[i]! * right + left * (drift[i]! * right - upward[i]!)
    }
    for (let i = 0; i < size; i++) {
      const outgoing = Math.max(0, flux[i]!) + Math.max(0, -flux[i + 1]!)
      // Bound the operator as well as the net outgoing flux. Near equilibrium,
      // net flux alone would allow arbitrary amplification of roundoff.
      const leftRate = i === 0 ? 0 : diffusion[i - 1]! + drift[i - 1]! * occupation[i - 1]!
      const rightRate = i === size - 1 ? 0 : diffusion[i]! + drift[i]! * (1 + occupation[i + 1]!)
      step = Math.min(step, 0.45 * volumes[i]! / (leftRate + rightRate))
      if (outgoing > 0) step = Math.min(step, 0.45 * mass[i]! / outgoing)
    }
    if (!(elapsed + step > elapsed)) throw new RangeError('Kompaneets time step is too small')
    for (let i = 0; i < size; i++) {
      mass[i] = mass[i]! + step * flux[i + 1]! - step * flux[i]!
      occupation[i] = mass[i]! / volumes[i]!
      if (!Number.isFinite(occupation[i]!) || occupation[i]! < 0) {
        throw new RangeError('Kompaneets step exceeded numerical range')
      }
    }
    elapsed += step
    steps++
  }
  let photonNumberAfter = 0
  let radiationEnergyAfter = 0
  for (let i = 0; i < size; i++) {
    photonNumberAfter += mass[i]!
    radiationEnergyAfter += mass[i]! * centers[i]!
  }
  if (!Number.isFinite(photonNumberAfter) || !Number.isFinite(radiationEnergyAfter)) {
    throw new RangeError('Kompaneets final moments exceed numerical range')
  }
  return {occupation, steps, photonNumberBefore, photonNumberAfter, radiationEnergyBefore, radiationEnergyAfter}
}
