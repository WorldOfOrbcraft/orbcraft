import {mulberry32 as random} from '../../core/random'
// Ported from the Doomsday engine (impactFluid.ts), game-free: SI units, no game, React or database imports.
/** Bounded local impact dynamics: a planar, strengthless smoothed-particle (SPH) head-on collision of two equal
 * basalt slabs, in the centre-of-mass frame, followed to the end of the first release wave. It turns one specific
 * impact energy and one obliquity into the shock, melt, vapor and expansion of the contact zone, for the impact report
 * and the gameplay readouts. Everything is solved in SI units on a unit slab; a strengthless planar fluid is scale-free,
 * so the slab thickness only sets the cost.
 *
 * Model assumptions, all explicit:
 * 1. Equal masses and equal basalt on both sides, so the specific energy E (J/kg of the pair)
 *    gives the impact speed v = sqrt(8E) and the particle speed behind the shock u = vn/2 on either side. The seeded
 *    disorder is normalised per slab, so both slabs carry exactly the same mass and the net momentum is zero.
 * 2. `normalFraction` is the share of the impact SPEED normal to the surface (cos of the incidence angle from the
 *    local vertical). Only the normal component drives the planar shock, vn = f·v. The tangential component adds shear
 *    heating, a fixed share of its kinetic energy (`SHEAR_COUPLING`), uniformly over the zone. It is a placeholder
 *    coupling, not a measurement.
 * 3. Equation of state: Mie–Grüneisen about the linear Hugoniot Us = C + s·up of basalt (Melosh, Impact Cratering,
 *    1989, table of Hugoniot constants; Γρ = const, Γ0 ≈ 1.5). Beyond the compression where the linear Hugoniot
 *    diverges it is continued along its tangent. No strength, no porosity, no phase change inside the
 *    solver: pressure never goes negative (material cavitates and separates). Melt and vapor are read from the
 *    residual specific energy after release, because the shock heat is only kept to the extent it is not
 *    recovered as work.
 * 4. Melt and vapor use energy ramps. Complete melting is `MELT_ENERGY_J_PER_KG` below; incipient and
 *    complete vaporization use the basalt Tillotson energies 4.72 and 18.2 MJ/kg (Tillotson 1962; Melosh 1989).
 *    Each particle splits into vapor, melt and solid by those ramps, so melt and vapor are disjoint and
 *    melt + vapor ≤ 1 holds by construction. A planar slab has no geometric shock decay, so the whole slab is
 *    shocked equally: the result is an upper bound for the contact zone, not for the whole planet.
 * 5. Numerics: Monaghan artificial viscosity with a per-particle strength that grows in compression and relaxes
 *    outside shocks (Morris & Monaghan 1997); a pressure- and speed-driven conduction between neighbours that
 *    spreads the one-cell heat spike at the impact plane without changing total energy; a smoothing length that
 *    follows the particle spacing; and a first-order kernel-gradient correction that restores the missing neighbours
 *    at the free surfaces and the contact. Pair forces are applied once per pair, so momentum is conserved to
 *    rounding and energy to the integrator's error. Time stepping is midpoint RK2 with a sound-plus-viscous-signal
 *    and acceleration limit, stretched if needed so the run always reaches the end of the release wave.
 * 6. The seed only perturbs initial mass (±`SEED_DISORDER`) to sample material heterogeneity. It does not change the
 *    physics: results for any two seeds agree within a few per cent, and the same seed reproduces bit for bit. The
 *    shock readout is the peak of a pressure low-passed over two kernel widths, so ringing is not read as the plateau.
 * 7. The run has a hard step and particle budget. Specific energies above `MAX_ENERGY_J_PER_KG` saturate, since the
 *    zone is fully vaporized well before. A run depends only on the normal speed (binned at 0.54 %) and the seed;
 *    shear heating is applied to the cached run, and the answer never depends on which neighbouring call came first.
 * Not modelled: strength, porosity, dehydration, 2-D ejecta curtain, atmosphere, oblique shock geometry. */

/** Specific energy of complete melting of basalt, J/kg: heating from 0 K above ambient by 1000 K at 1500 J/(kg·K) plus a 0.4 MJ/kg latent heat. */
export const MELT_ENERGY_J_PER_KG = 1000*1500+4e5
/** Basalt reference density, kg/m³. */
export const RHO0 = 2860
/** Bulk sound speed C of the linear Hugoniot Us = C + s·up, m/s (Melosh 1989). */
export const HUGONIOT_C = 2600
/** Slope s of the linear Hugoniot. */
export const HUGONIOT_S = 1.62
/** Grüneisen parameter at the reference density. */
export const GRUNEISEN = 1.5
/** Fraction of the tangential kinetic energy that heats the contact zone through shear. */
export const SHEAR_COUPLING = .1
/** Basalt Tillotson specific energy of incipient and complete vaporization, J/kg. */
export const VAPOR_START_J_PER_KG = 4.72e6
export const VAPOR_FULL_J_PER_KG = 1.82e7
/** Specific energy at which melting begins, J/kg: the solidus share of the melt budget (1.5 MJ/kg·K·1000 K ≈ 1.0 MJ/kg). */
export const MELT_START_J_PER_KG = 1.0e6
/** Peak pressure that maps to shock = 1, Pa. Above the pressure of complete basalt vaporization. */
export const SHOCK_REFERENCE_PA = 3e11
/** Largest specific energy the solver resolves, J/kg. Larger inputs are clamped, the answer is saturated there. */
export const MAX_ENERGY_J_PER_KG = 2e8
/** Most particles per slab, and the step ceiling that bounds a single call. */
export const SLAB_PARTICLES = 48
export const MAX_STEPS = 3000
/** Relative amplitude of the seeded mass disorder. */
export const SEED_DISORDER = .02

const NEIGHBOUR_WINDOW = 9
const SMOOTHING_RATIO = 1.3
/** Smallest smoothing length kept under compression, as a share of the initial one. */
const SMOOTHING_FLOOR = .4
/** Time-dependent viscosity (Morris & Monaghan 1997): floor, ceiling, decay length in sound-crossings, source gain. */
const VISCOSITY_MIN = .1
const VISCOSITY_MAX = 1
const VISCOSITY_DECAY = .3
const VISCOSITY_GAIN = 2
/** Pressure-driven artificial conduction strength (Price 2008, with the relative-speed signal of Wadsley 2008). */
const CONDUCTION = .5
/** Gradient-correction clamp: the free-surface kernel deficit is not allowed to amplify a force beyond this. */
const CORRECTION_MIN = .4
const CORRECTION_MAX = 2
const CFL = .3
/** Most the step may be stretched beyond its stable value to fit the step budget; RK2 stays finite up to about 3×. */
const STEP_STRETCH = 2
const FORCE_CFL = .25
/** Density floor of the integrator, as a share of ρ0. */
const DENSITY_FLOOR = .05
/** Peak-pressure low-pass time, in kernel-crossing times of the planar shock. */
const PEAK_CROSSINGS = 2
/** Resolution of the solver cache in 1/128 octaves of normal speed: 0.54 % steps. */
const SPEED_BINS_PER_OCTAVE = 128
const CACHE_LIMIT = 128

export type ImpactFluid = {melt:number,vapor:number,shock:number,expansion:number}

function clamp01(x:number) {
  return x>0 ? (x<1 ? x : 1) : 0
}

/** Smooth 0..1 ramp between two energies. */
function ramp(x:number,lo:number,hi:number) {
  return clamp01((x-lo)/(hi-lo))
}

// Hugoniot terms of the last `hugoniot` call, in module scratch so the hot loop allocates nothing.
let hugP = 0,hugDp = 0,hugE = 0,hugDe = 0
const HUGONIOT_LIMIT = .9/HUGONIOT_S

/** Linear-Hugoniot pressure for the compression χ = 1-ρ0/ρ, its derivative, and the Hugoniot energy. The linear
 * Hugoniot is singular at χ = 1/s, so the curve is followed to `HUGONIOT_LIMIT` and continued there along its
 * tangent: pressure keeps rising with density and the sound speed stays that of the curve, instead of freezing. */
function hugoniot(chi:number) {
  const c2 = RHO0*HUGONIOT_C*HUGONIOT_C
  if (chi<=0) { hugP = c2*chi; hugDp = c2; hugE = .5*HUGONIOT_C*HUGONIOT_C*chi*chi; hugDe = HUGONIOT_C*HUGONIOT_C*chi; return }
  const x = chi<HUGONIOT_LIMIT ? chi : HUGONIOT_LIMIT,d = 1-HUGONIOT_S*x
  let p = c2*x/(d*d)
  const dp = c2*(1+HUGONIOT_S*x)/(d*d*d)
  if (chi>x) p += dp*(chi-x)
  hugP = p; hugDp = dp; hugE = p*chi/(2*RHO0); hugDe = (dp*chi+p)/(2*RHO0)
}

let eosP = 0,eosC = 0
function evaluate(rho:number,e:number) {
  hugoniot(1-RHO0/rho)
  const a = GRUNEISEN*RHO0,p = hugP+a*(e-hugE)
  const dpdrho = (hugDp-a*hugDe)*RHO0/(rho*rho)
  const c2 = Math.max(dpdrho+Math.max(p,0)*a/(rho*rho),.25*HUGONIOT_C*HUGONIOT_C)
  eosP = p>0 ? p : 0; eosC = Math.sqrt(c2)
}

/** Mie–Grüneisen pressure and sound speed at density rho (kg/m³) and specific energy e (J/kg). */
export function eos(rho:number,e:number) {
  evaluate(rho,e)
  return {p:eosP,c:eosC}
}

/** Planar impact-solution constants: particle speed up and shock speed Us for the shocked state, for checks. */
export function planarShock(particleSpeed:number) {
  const up = Math.max(0,particleSpeed),us = HUGONIOT_C+HUGONIOT_S*up
  return {shockSpeed:us,pressure:RHO0*us*up,energy:.5*up*up}
}

/** Cubic-spline kernel derivative dW/dx in 1-D. */
function kernelGradient(dx:number,h:number) {
  const q = Math.abs(dx)/h,s = dx<0 ? -1 : 1,sigma = 2/(3*h)
  if (q<1) return s*sigma*(-3*q+2.25*q*q)/h
  if (q<2) return -s*sigma*.75*(2-q)*(2-q)/h
  return 0
}

type State = {x:Float64Array,v:Float64Array,rho:Float64Array,e:Float64Array,alpha:Float64Array}

function blank(n:number):State {
  return {x:new Float64Array(n),v:new Float64Array(n),rho:new Float64Array(n),e:new Float64Array(n),alpha:new Float64Array(n)}
}

/** Per-run scratch: field values and the neighbour pair list of the latest `derivatives` call. The kernel is
 * evaluated once per pair and the pair is applied to both particles, so every force is exactly antisymmetric. */
type Work = {
  p:Float64Array,c:Float64Array,h:Float64Array,fix:Float64Array,signal:Float64Array,
  pairI:Int32Array,pairJ:Int32Array,pairG:Float64Array,pairDx:Float64Array,pairH:Float64Array,pairs:number,kernels:number,minH:number
}

function workspace(n:number):Work {
  const cap = n*NEIGHBOUR_WINDOW
  return {
    p:new Float64Array(n),c:new Float64Array(n),h:new Float64Array(n),fix:new Float64Array(n),signal:new Float64Array(n),
    pairI:new Int32Array(cap),pairJ:new Int32Array(cap),pairG:new Float64Array(cap),pairDx:new Float64Array(cap),
    pairH:new Float64Array(cap),pairs:0,kernels:0,minH:Infinity
  }
}

/** Time derivatives of the slab state: continuity, momentum and energy with time-dependent artificial viscosity,
 * pressure-driven conduction, per-particle smoothing length and first-order kernel-gradient correction. */
function derivatives(s:State,m:Float64Array,h0:number,out:State,w:Work) {
  const n = m.length,{p,c,h,fix,signal} = w
  out.x.fill(0); out.v.fill(0); out.rho.fill(0); out.e.fill(0); out.alpha.fill(0); signal.fill(0); fix.fill(0)
  for (let i=0; i<n; i++) {
    evaluate(s.rho[i],s.e[i])
    p[i] = eosP; c[i] = eosC
    // Smoothing length follows the particle spacing m/ρ, so a shock keeps its neighbour count and thickness.
    const spacing = SMOOTHING_RATIO*m[i]/s.rho[i]
    h[i] = spacing>h0 ? h0 : spacing<SMOOTHING_FLOOR*h0 ? SMOOTHING_FLOOR*h0 : spacing
    if (h[i]<w.minH) w.minH = h[i]
  }
  // Pair list. Particles stay ordered along the slab, so a pair beyond the largest support ends the scan of i.
  let pairs = 0
  for (let i=0; i<n; i++) {
    const hi = Math.min(n-1,i+NEIGHBOUR_WINDOW)
    for (let j=i+1; j<=hi; j++) {
      const dx = s.x[i]-s.x[j],hb = .5*(h[i]+h[j]),ax = dx<0 ? -dx : dx
      if (ax>=2*hb) { if (dx<0 && ax>=2*h0) break; continue }
      w.pairI[pairs] = i; w.pairJ[pairs] = j; w.pairG[pairs] = kernelGradient(dx,hb); w.pairDx[pairs] = dx; w.pairH[pairs] = hb; w.kernels++
      pairs++
    }
  }
  w.pairs = pairs
  // Kernel deficit L = Σ V_j (x_i-x_j)·∂W/∂x_j (1 inside the slab, below 1 at a free surface or the contact).
  for (let k=0; k<pairs; k++) {
    const i = w.pairI[k],j = w.pairJ[k],t = -w.pairDx[k]*w.pairG[k]
    fix[i] += m[j]/s.rho[j]*t; fix[j] += m[i]/s.rho[i]*t
  }
  for (let i=0; i<n; i++) {
    const l = fix[i]>CORRECTION_MIN ? (fix[i]<CORRECTION_MAX ? fix[i] : CORRECTION_MAX) : (fix[i]>0 ? CORRECTION_MIN : 1)
    fix[i] = 1/l
  }
  for (let k=0; k<pairs; k++) {
    const i = w.pairI[k],j = w.pairJ[k],dx = w.pairDx[k],g = w.pairG[k],hb = w.pairH[k]
    const dv = s.v[i]-s.v[j],rbar = .5*(s.rho[i]+s.rho[j])
    let visc = 0
    if (dv*dx<0) {
      const ab = .5*(s.alpha[i]+s.alpha[j])
      const mu = hb*dv*dx/(dx*dx+.01*hb*hb),cbar = .5*(c[i]+c[j])
      visc = (-ab*cbar*mu+2*ab*mu*mu)/rbar
      const am = mu<0 ? -mu : mu
      if (am>signal[i]) signal[i] = am
      if (am>signal[j]) signal[j] = am
    }
    const f = p[i]/(s.rho[i]*s.rho[i])+p[j]/(s.rho[j]*s.rho[j])+visc
    const gs = .5*(fix[i]+fix[j])*g
    out.rho[i] += m[j]*dv*g*fix[i]; out.rho[j] += m[i]*dv*g*fix[j]
    out.v[i] -= m[j]*f*gs; out.v[j] += m[i]*f*gs
    const heat = .5*f*dv*gs
    out.e[i] += m[j]*heat; out.e[j] += m[i]*heat
    // Conduction between neighbours of unequal energy: moves heat, conserves the total, and removes the one-cell
    // overheating spike a strong shock leaves at the impact plane ("wall heating").
    const vs = Math.sqrt(Math.abs(p[i]-p[j])/rbar)+(dv<0 ? -dv : dv)
    const flow = CONDUCTION*vs*(s.e[i]-s.e[j])/rbar*(dx<0 ? -g : g)
    out.e[i] += m[j]*flow; out.e[j] -= m[i]*flow
  }
  for (let i=0; i<n; i++) {
    out.x[i] = s.v[i]
    // Viscosity grows where the flow compresses and relaxes back to its floor over a few sound-crossings.
    const squeeze = out.rho[i]/s.rho[i],decay = VISCOSITY_DECAY*c[i]/h[i]
    out.alpha[i] = -decay*(s.alpha[i]-VISCOSITY_MIN)+(squeeze>0 ? squeeze*(VISCOSITY_MAX-s.alpha[i])*VISCOSITY_GAIN : 0)
  }
}

/** Stable step for the state `derivatives` just evaluated: sound plus viscous signal speed per particle and the
 * acceleration limit. The particle speed itself does not limit a Lagrangian step. */
function stableStep(s:State,k:State,w:Work) {
  let dt = Infinity
  for (let i=0; i<s.x.length; i++) {
    const a = s.alpha[i],signal = w.c[i]+.6*(a*w.c[i]+2*a*w.signal[i])
    const byWave = CFL*w.h[i]/signal
    const accel = Math.abs(k.v[i])
    const byForce = accel>0 ? FORCE_CFL*Math.sqrt(w.h[i]/accel) : Infinity
    dt = Math.min(dt,byWave,byForce)
  }
  return dt
}

/** Relative density rate (dρ/dt)/ρ of a uniform slab with the linear velocity field v = -strainRate·x, which is exactly
 * +strainRate everywhere for a consistent estimator. The first and last particles sit on the free surfaces. */
export function continuityRates(strainRate:number,particles=SLAB_PARTICLES) {
  const n = 2*Math.max(4,Math.floor(particles)),dx = 2/n,h0 = SMOOTHING_RATIO*dx
  const m = new Float64Array(n).fill(RHO0*dx),s = blank(n),out = blank(n)
  for (let i=0; i<n; i++) { s.x[i] = (i+.5)*dx-1; s.v[i] = -strainRate*s.x[i]; s.rho[i] = RHO0; s.alpha[i] = VISCOSITY_MIN }
  derivatives(s,m,h0,out,workspace(n))
  return Array.from(out.rho,(rate,i) => rate/s.rho[i])
}

/** Run the slab impact. `normalSpeed` is the closing speed normal to the contact, m/s. Returns the per-particle
 * mass fractions and diagnostics that `impactFluid` reduces. When the stable step would need more than `maxSteps`
 * the step is stretched, by at most `STEP_STRETCH`, so a moderately short budget still reaches the end of the release wave. */
export function runSlabImpact(normalSpeed:number,seed:number,particles=SLAB_PARTICLES,maxSteps=MAX_STEPS) {
  const n = 2*Math.max(4,Math.floor(particles)),half = n/2,length = 1,dx = length/half,h0 = SMOOTHING_RATIO*dx
  const rng = random(seed)
  const weight = new Float64Array(n)
  for (let i=0; i<n; i++) weight[i] = 1+SEED_DISORDER*(2*rng()-1)
  // Equal slab masses keep the run in the centre-of-mass frame: normalise each slab to its nominal mass.
  for (const [lo,hi] of [[0,half],[half,n]]) {
    let sum = 0
    for (let i=lo; i<hi; i++) sum += weight[i]
    const mean = sum/(hi-lo)
    for (let i=lo; i<hi; i++) weight[i] /= mean
  }
  const m = new Float64Array(n),s = blank(n),peakP = new Float64Array(n),peakRho = new Float64Array(n),relaxed = new Float64Array(n)
  const trough = new Float64Array(n).fill(VISCOSITY_MAX),rise = new Float64Array(n)
  const u = normalSpeed/2
  for (let i=0; i<n; i++) {
    m[i] = RHO0*weight[i]*dx
    s.x[i] = (i+.5)*dx-length
    s.v[i] = i<half ? u : -u
    s.rho[i] = RHO0*weight[i]
    s.alpha[i] = VISCOSITY_MAX
    peakRho[i] = s.rho[i]
  }
  const planar = planarShock(u)
  const endTime = 4*length/planar.shockSpeed,relaxTime = PEAK_CROSSINGS*h0/planar.shockSpeed
  const k1 = blank(n),k2 = blank(n),mid = blank(n),work = workspace(n)
  const limit = Math.max(1,Math.floor(maxSteps))
  let time = 0,steps = 0,energyBudget = 0
  for (let i=0; i<n; i++) energyBudget += m[i]*(.5*s.v[i]*s.v[i])
  while (time<endTime && steps<limit) {
    derivatives(s,m,h0,k1,work)
    const stable = stableStep(s,k1,work)
    const dt = Math.min(Math.max(stable,Math.min((endTime-time)/(limit-steps),STEP_STRETCH*stable)),endTime-time)
    for (let i=0; i<n; i++) {
      mid.x[i] = s.x[i]+.5*dt*k1.x[i]; mid.v[i] = s.v[i]+.5*dt*k1.v[i]
      mid.rho[i] = Math.max(DENSITY_FLOOR*RHO0,s.rho[i]+.5*dt*k1.rho[i]); mid.e[i] = Math.max(0,s.e[i]+.5*dt*k1.e[i])
      mid.alpha[i] = Math.min(VISCOSITY_MAX,Math.max(VISCOSITY_MIN,s.alpha[i]+.5*dt*k1.alpha[i]))
    }
    derivatives(mid,m,h0,k2,work)
    // The peak is read from a pressure low-passed over a couple of kernel widths, so one-step ringing behind the
    // front is not mistaken for the shock plateau.
    const blend = 1-Math.exp(-dt/relaxTime)
    for (let i=0; i<n; i++) {
      s.x[i] += dt*k2.x[i]; s.v[i] += dt*k2.v[i]
      s.rho[i] = Math.max(DENSITY_FLOOR*RHO0,s.rho[i]+dt*k2.rho[i]); s.e[i] = Math.max(0,s.e[i]+dt*k2.e[i])
      s.alpha[i] = Math.min(VISCOSITY_MAX,Math.max(VISCOSITY_MIN,s.alpha[i]+dt*k2.alpha[i]))
      evaluate(s.rho[i],s.e[i])
      relaxed[i] += (eosP-relaxed[i])*blend
      if (relaxed[i]>peakP[i]) peakP[i] = relaxed[i]
      if (s.rho[i]>peakRho[i]) peakRho[i] = s.rho[i]
      if (s.alpha[i]<trough[i]) trough[i] = s.alpha[i]
      else if (s.alpha[i]-trough[i]>rise[i]) rise[i] = s.alpha[i]-trough[i]
    }
    time += dt; steps++
  }
  return {m,state:s,peakP,peakRho,steps,energyBudget,time,endTime,kernelEvaluations:work.kernels,minSmoothing:work.minH/h0,viscosityTrough:trough,viscosityRise:rise}
}

/** The solver result a call reduces: depends on the normal speed bin and the seed only, never on shear. */
type SlabResponse = {m:Float64Array,e:Float64Array,rho:Float64Array,mass:number,shock:number}
const cache = new Map<string,SlabResponse>()
let solverRuns = 0,solverHits = 0

function slabResponse(normalSpeed:number,seed:number):SlabResponse {
  const bin = Math.round(Math.log2(normalSpeed)*SPEED_BINS_PER_OCTAVE),key = `${bin}:${seed}`
  const hit = cache.get(key)
  if (hit) { cache.delete(key); cache.set(key,hit); solverHits++; return hit }
  // Solve at the bin centre, not at the caller's speed, so the answer does not depend on who asked first.
  const run = runSlabImpact(2**(bin/SPEED_BINS_PER_OCTAVE),seed)
  let mass = 0,shock = 0
  for (let i=0; i<run.m.length; i++) { mass += run.m[i]; shock += run.m[i]*run.peakP[i]/SHOCK_REFERENCE_PA }
  const response:SlabResponse = {m:run.m,e:run.state.e,rho:run.state.rho,mass,shock:shock/mass}
  solverRuns++
  cache.set(key,response)
  if (cache.size>CACHE_LIMIT) cache.delete(cache.keys().next().value as string)
  return response
}

/** Solver runs and cache hits since the last reset, and the runs currently held. */
export function impactFluidStats() {
  return {runs:solverRuns,hits:solverHits,size:cache.size}
}

/** Drop every cached run and zero the counters. */
export function clearImpactFluidCache() {
  cache.clear(); solverRuns = 0; solverHits = 0
}

/** Local impact fluid response, every value in 0..1 and `melt + vapor ≤ 1`.
 * - `shock`: mass-weighted mean peak shock pressure over `SHOCK_REFERENCE_PA`.
 * - `vapor`: mass share whose residual specific energy has crossed the vaporization ramp.
 * - `melt`: mass share melted and not vaporized, from the residual-energy melt ramp.
 * - `expansion`: mass-weighted decompression below the reference density after the first release, scaled to the
 *   density at which the zone is fully fluid (a quarter of ρ0) and weighted by the residual heat, so the cold spall
 *   of a strengthless slab does not read as expansion. */
export function impactFluid(specificEnergyJkg:number,normalFraction:number,seed:number):ImpactFluid {
  const energy = Number.isNaN(specificEnergyJkg) ? 0 : Math.min(MAX_ENERGY_J_PER_KG,Math.max(0,specificEnergyJkg))
  const normal = Number.isFinite(normalFraction) ? clamp01(normalFraction) : 0
  const sd = Number.isFinite(seed) ? Math.trunc(seed)>>>0 : 0
  if (energy<=0) return {melt:0,vapor:0,shock:0,expansion:0}
  const speed = Math.sqrt(8*energy),normalSpeed = speed*normal,tangential = speed*Math.sqrt(1-normal*normal)
  const shear = SHEAR_COUPLING*tangential*tangential/8
  let melt = 0,vapor = 0,shock = 0,expansion = 0
  if (normalSpeed>1) {
    const {m,e,rho,mass,shock:peak} = slabResponse(normalSpeed,sd)
    for (let i=0; i<m.length; i++) {
      const residual = e[i]+shear
      const v = ramp(residual,VAPOR_START_J_PER_KG,VAPOR_FULL_J_PER_KG)
      const f = ramp(residual,MELT_START_J_PER_KG,MELT_ENERGY_J_PER_KG)
      vapor += m[i]*v; melt += m[i]*(1-v)*f
      // Cold spall of a strengthless slab is not expansion: weight the decompression by how hot the mass stayed.
      expansion += m[i]*clamp01((1-rho[i]/RHO0)/.75)*(1-Math.exp(-residual/MELT_START_J_PER_KG))
    }
    melt /= mass; vapor /= mass; shock = peak; expansion /= mass
  } else {
    // Grazing contact: no normal shock, only shear heating of the zone.
    melt = ramp(shear,MELT_START_J_PER_KG,MELT_ENERGY_J_PER_KG)*(1-ramp(shear,VAPOR_START_J_PER_KG,VAPOR_FULL_J_PER_KG))
    vapor = ramp(shear,VAPOR_START_J_PER_KG,VAPOR_FULL_J_PER_KG)
  }
  const tidy = (x:number) => x<1e-12 ? 0 : x>1-1e-12 ? 1 : x
  vapor = tidy(clamp01(vapor))
  melt = tidy(Math.min(clamp01(melt),1-vapor))
  return {melt,vapor,shock:tidy(clamp01(shock)),expansion:tidy(clamp01(expansion))}
}
