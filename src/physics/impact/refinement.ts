/** Conservative adaptive resolution for the fixed-h SPH state of `hydro.ts`. SI units throughout, no mutation of inputs.
 *
 * Particles carry mass, position, velocity and a specific internal energy. Changing resolution is therefore a re-sampling of
 * those four quantities, and what it conserves is decided by which quantities are carried over:
 *  - split  : children share the parent's mass equally and sit on a symmetric stencil about its position, so mass, centre of mass,
 *             linear momentum, orbital angular momentum, kinetic and thermal energy are all carried over exactly (to rounding).
 *  - merge  : mass, centre of mass and linear momentum carry over. Velocity spread about the group's centre of mass is irreversibly
 *             thermalised (energy conserved), and the group's internal spin is lost. Both are reported, never hidden.
 * Gravitational potential energy changes with the new positions; it is reported next to the ledger, not absorbed into it.
 * Nothing here advances time, evaluates a flux or calibrates a material: the choice of what to refine is an error estimate
 * (gradients, compression, Löhner smoothness) with dimensionless thresholds that the caller owns. */
import {evaluateEOS} from './eos'
import type {HydroParticle,HydroState} from './hydro'
import type {ImpactVector} from './offline'
import {sphCurl3,sphDensity3,sphDivergence3,sphGradient3,sphKernel3,sphPairs3} from './sph3'

type V3 = ImpactVector

const dot = (a:readonly number[],b:readonly number[]) => a[0]!*b[0]!+a[1]!*b[1]!+a[2]!*b[2]!
const cross = (a:readonly number[],b:readonly number[]):V3 => [a[1]!*b[2]!-a[2]!*b[1]!,a[2]!*b[0]!-a[0]!*b[2]!,a[0]!*b[1]!-a[1]!*b[0]!]
const diff = (a:readonly number[],b:readonly number[]):V3 => [a[0]!-b[0]!,a[1]!-b[1]!,a[2]!-b[2]!]
const norm = (a:readonly number[]) => Math.hypot(a[0]!,a[1]!,a[2]!)
const axpy = (t:V3,a:readonly number[],k:number) => { t[0] += a[0]!*k; t[1] += a[1]!*k; t[2] += a[2]!*k }
const positive = (v:unknown):v is number => typeof v==='number' && v>0 && Number.isFinite(v)
const finite = (v:unknown):v is number => typeof v==='number' && Number.isFinite(v)
const finite3 = (v:unknown):v is V3 => Array.isArray(v) && v.length===3 && v.every(finite)
const bad = (what:string):never => { throw new RangeError(`Refinement: ${what}`) }

function copyParticle(q:HydroParticle):HydroParticle {
  return {massKg:q.massKg,positionM:[...q.positionM],velocityMs:[...q.velocityMs],energyJkg:q.energyJkg,material:q.material}
}
function copyState(s:HydroState,particles:HydroParticle[]):HydroState {
  return {timeS:s.timeS,steps:s.steps,hM:s.hM,gravity:s.gravity,viscosity:s.viscosity,materials:structuredClone(s.materials),particles}
}

/** Structural check of a state: finite positive h, finite fields, positive masses, non-negative energies, valid material indices. */
function checkState(s:HydroState):void {
  if (!s || !positive(s.hM) || !Array.isArray(s.particles) || !s.particles.length || !Array.isArray(s.materials)) bad('invalid hydrodynamic state')
  if (!finite(s.gravity) || s.gravity<0 || !finite(s.viscosity) || s.viscosity<0 || !finite(s.timeS) || !Number.isSafeInteger(s.steps)) bad('invalid hydrodynamic state')
  for (const q of s.particles) {
    if (!positive(q.massKg) || !finite3(q.positionM) || !finite3(q.velocityMs) || !Number.isInteger(q.material) || !s.materials[q.material]
      || !finite(q.energyJkg) || q.energyJkg<0) bad('invalid particle')
  }
}

/** Neighbour pairs, summation density, pressure and sound speed of every particle; throws when a state leaves its EOS domain. */
function sampleFields(s:HydroState) {
  const pos = s.particles.map(q => q.positionM),mass = s.particles.map(q => q.massKg)
  const pairs = sphPairs3(pos,s.hM),rho = sphDensity3(pos,mass,s.hM,pairs)
  const pressure:number[] = [],sound:number[] = []
  s.particles.forEach((q,i) => {
    const e = evaluateEOS(s.materials[q.material]!,rho[i]!,q.energyJkg)
    if (!finite(e.pressurePa) || !finite(e.soundSpeedMs) || e.soundSpeedMs<0) bad('outside EOS domain')
    pressure.push(e.pressurePa); sound.push(e.soundSpeedMs)
  })
  return {pos,mass,pairs,rho,pressure,sound}
}

/** A refined state must be usable by `stepHydro`: no coincident samples and every particle inside its EOS domain. */
function assertSampled(s:HydroState):void {
  checkState(s)
  const pos = s.particles.map(q => q.positionM)
  for (const [i,j] of sphPairs3(pos,s.hM)) if (norm(diff(pos[i]!,pos[j]!))<=1e-9*s.hM) bad('coincident samples after refinement')
  sampleFields(s)
}

/** Invert a small dense matrix by Gauss–Jordan elimination with partial pivoting. Undefined when a pivot falls below
 * `tol` times the largest diagonal entry, i.e. when the matrix is numerically singular (degenerate stencil). */
function invert(a:number[][],tol=1e-9):number[][]|undefined {
  const n = a.length,m = a.map((r,i) => [...r,...Array.from({length:n},(_,j) => i===j ? 1 : 0)])
  let scale = 0
  for (let i = 0;i<n;i++) scale = Math.max(scale,Math.abs(a[i]![i]!))
  if (!(scale>0)) return undefined
  for (let c = 0;c<n;c++) {
    let p = c
    for (let r = c+1;r<n;r++) if (Math.abs(m[r]![c]!)>Math.abs(m[p]![c]!)) p = r
    if (!(Math.abs(m[p]![c]!)>tol*scale)) return undefined
    ;[m[c],m[p]] = [m[p]!,m[c]!]
    const d = m[c]![c]!
    for (let k = 0;k<2*n;k++) m[c]![k]! /= d
    for (let r = 0;r<n;r++) {
      if (r===c) continue
      const f = m[r]![c]!
      if (f) for (let k = 0;k<2*n;k++) m[r]![k]! -= f*m[c]![k]!
    }
  }
  return m.map(r => r.slice(n))
}

// ───────────────────────────── 8. conservation ledger ─────────────────────────────

/** Global integrals of a hydrodynamic state. Angular momentum and potential use the origin and the softened gravity of `hydro.ts`. */
export interface ConservationTotals {
  count:number
  massKg:number
  centerOfMassM:V3
  momentum:V3
  angularMomentum:V3
  kineticJ:number
  thermalJ:number
  /** Σ −G m_i m_j / √(r²+h²/4), as `inspectHydro`; zero without gravity. O(N²). */
  potentialJ:number
  totalJ:number
  /** Σ m|v|, Σ m|x×v| and |kinetic|+thermal+|potential|: the scales that make residuals relative. */
  momentumScale:number
  angularScale:number
  energyScale:number
}

export function conservationTotals(state:HydroState):ConservationTotals {
  checkState(state)
  const p = state.particles
  let massKg = 0,kineticJ = 0,thermalJ = 0,potentialJ = 0,momentumScale = 0,angularScale = 0
  const centerOfMassM:V3 = [0,0,0],momentum:V3 = [0,0,0],angularMomentum:V3 = [0,0,0]
  for (const q of p) {
    const l = cross(q.positionM,q.velocityMs)
    massKg += q.massKg
    kineticJ += .5*q.massKg*dot(q.velocityMs,q.velocityMs)
    thermalJ += q.massKg*q.energyJkg
    axpy(centerOfMassM,q.positionM,q.massKg)
    axpy(momentum,q.velocityMs,q.massKg)
    axpy(angularMomentum,l,q.massKg)
    momentumScale += q.massKg*norm(q.velocityMs)
    angularScale += q.massKg*norm(l)
  }
  for (let k = 0;k<3;k++) centerOfMassM[k]! /= massKg
  if (state.gravity) {
    const h2 = .25*state.hM*state.hM
    for (let i = 0;i<p.length;i++) for (let j = 0;j<i;j++) {
      const d = diff(p[i]!.positionM,p[j]!.positionM)
      potentialJ -= state.gravity*p[i]!.massKg*p[j]!.massKg/Math.sqrt(dot(d,d)+h2)
    }
  }
  const totalJ = kineticJ+thermalJ+potentialJ
  return {count:p.length,massKg,centerOfMassM,momentum,angularMomentum,kineticJ,thermalJ,potentialJ,totalJ,
    momentumScale,angularScale,energyScale:Math.abs(kineticJ)+thermalJ+Math.abs(potentialJ)}
}

/** Relative tolerances of `conservationLedger`, each against the scale of its own quantity. */
export interface LedgerTolerance {mass:number,momentum:number,angularMomentum:number,energy:number}

export interface ConservationLedger {
  before:ConservationTotals
  after:ConservationTotals
  massResidualKg:number
  momentumResidual:V3
  angularMomentumResidual:V3
  /** Residual after subtracting the change the operation declared (merge spin loss). Zero when the books balance. */
  angularMomentumUnexplained:V3
  centerOfMassShiftM:V3
  kineticDeltaJ:number
  thermalDeltaJ:number
  potentialDeltaJ:number
  /** Δ(kinetic + thermal). Conserved by split and merge; the potential change is deliberately outside it. */
  energyResidualJ:number
  /** Δ(kinetic + thermal + potential). */
  totalEnergyResidualJ:number
  relative:{mass:number,momentum:number,angularMomentum:number,energy:number}
  ok:boolean
  reasons:string[]
}

const LEDGER_TOLERANCE:LedgerTolerance = {mass:1e-12,momentum:1e-12,angularMomentum:1e-12,energy:1e-12}

/** Compare the global integrals of two states. Relative residuals are |Δ| over the larger scale of before and after, with the
 * momentum scale Σ m|v|, the angular scale Σ m|x×v| and the energy scale |K|+U_th+|Φ|; a zero scale gives the absolute residual.
 * `accounted.angularMomentum` is the change an operation declared up front; only the rest counts against the tolerance. */
export function conservationLedger(before:HydroState,after:HydroState,tolerance:Partial<LedgerTolerance> = {},
  accounted:{angularMomentum?:readonly number[]} = {}):ConservationLedger {
  const tol = {...LEDGER_TOLERANCE,...tolerance},a = conservationTotals(before),b = conservationTotals(after)
  const rel = (x:number,s:number) => s>0 ? Math.abs(x)/s : Math.abs(x)
  const massResidualKg = b.massKg-a.massKg
  const momentumResidual = diff(b.momentum,a.momentum),angularMomentumResidual = diff(b.angularMomentum,a.angularMomentum)
  const angularMomentumUnexplained = diff(angularMomentumResidual,accounted.angularMomentum ?? [0,0,0])
  const energyResidualJ = b.kineticJ+b.thermalJ-a.kineticJ-a.thermalJ
  const relative = {
    mass:rel(massResidualKg,Math.max(a.massKg,b.massKg)),
    momentum:rel(norm(momentumResidual),Math.max(a.momentumScale,b.momentumScale)),
    angularMomentum:rel(norm(angularMomentumUnexplained),Math.max(a.angularScale,b.angularScale)),
    energy:rel(energyResidualJ,Math.max(a.energyScale,b.energyScale))
  }
  const reasons:string[] = []
  for (const k of ['mass','momentum','angularMomentum','energy'] as const) if (!(relative[k]<=tol[k])) reasons.push(`${k} residual ${relative[k]} exceeds ${tol[k]}`)
  return {before:a,after:b,massResidualKg,momentumResidual,angularMomentumResidual,angularMomentumUnexplained,
    centerOfMassShiftM:diff(b.centerOfMassM,a.centerOfMassM),kineticDeltaJ:b.kineticJ-a.kineticJ,thermalDeltaJ:b.thermalJ-a.thermalJ,
    potentialDeltaJ:b.potentialJ-a.potentialJ,energyResidualJ,totalEnergyResidualJ:b.totalJ-a.totalJ,relative,ok:!reasons.length,reasons}
}

// ───────────────────────────── 10. options, validation, presets ─────────────────────────────

/** Dimensionless thresholds. An indicator at its threshold scores 1; a particle scoring ≥ 1 is a split candidate. */
export interface RefinementThresholds {density:number,pressure:number,energy:number,compression:number,shear:number,smoothness:number}
export const INDICATOR_KEYS = ['density','pressure','energy','compression','shear','smoothness'] as const
export type IndicatorKey = typeof INDICATOR_KEYS[number]
export type SplitPattern = 'pair'|'tetra'|'cube'
/** Children per parent. */
export const SPLIT_PATTERN_SIZES:Readonly<Record<SplitPattern,number>> = {pair:2,tetra:4,cube:8}

export interface RefinementOptions {
  thresholds:RefinementThresholds
  /** A particle may be merged when its score is at most this fraction of a threshold (hysteresis against splitting, < 1). */
  coarsenBelow:number
  coarsen:boolean
  /** Free-surface particles see an artificial density and pressure drop. false masks those indicators there. */
  refineSurface:boolean
  /** Normalised kernel-centroid offset |Σ V_j W_ij (x_j−x_i)|/(h Σ V_j W_ij) above which a particle counts as surface. */
  surfaceThreshold:number
  /** Löhner noise filter ε: fraction of the field magnitude below which differences are treated as noise. */
  loehnerEpsilon:number
  /** Hard cap on the particle count after the plan. */
  maxParticles:number
  /** A split may not produce children lighter than this (kg). */
  minMassKg:number
  /** A merge may not produce a particle heavier than this (kg). Infinity allowed in memory. */
  maxMassKg:number
  /** Largest allowed mass ratio between kernel neighbours after the plan. */
  maxMassRatio:number
  maxMergeGroup:number
  /** Largest centre-to-centre distance, in h, from the group's seed to a member. */
  mergeDistanceH:number
  /** Largest distance, in h, of any member from the group's centre of mass. */
  mergeSpreadH:number
  /** Largest thermalised kinetic energy as a fraction of the group's thermal energy. */
  maxThermalizedFraction:number
  pattern:SplitPattern
}
export type RefinementOptionsInput = Partial<Omit<RefinementOptions,'thresholds'>> & {thresholds?:Partial<RefinementThresholds>}

/** Defaults. With a state, mass bounds and the particle cap scale with it: children may be 1/8 of the lightest mass, merges 8× of
 * the heaviest, and the count may grow to four times the present one. These are authored numbers, not calibrated values. */
export function defaultRefinementOptions(state?:HydroState):RefinementOptions {
  let lo = 0,hi = Infinity,cap = 1e6
  if (state?.particles?.length && state.particles.every(q => positive(q.massKg))) {
    lo = Math.min(...state.particles.map(q => q.massKg))/8
    hi = Math.max(...state.particles.map(q => q.massKg))*8
    cap = 4*state.particles.length
  }
  return {thresholds:{density:.2,pressure:.2,energy:.3,compression:.3,shear:.3,smoothness:.35},coarsenBelow:.25,coarsen:true,
    refineSurface:false,surfaceThreshold:.1,loehnerEpsilon:.01,maxParticles:cap,minMassKg:lo,maxMassKg:hi,maxMassRatio:4,
    maxMergeGroup:4,mergeDistanceH:1,mergeSpreadH:1,maxThermalizedFraction:.05,pattern:'tetra'}
}

/** Problems of a complete options object, one sentence each; an empty list means usable. */
export function refinementOptionsIssues(value:unknown):string[] {
  if (typeof value!=='object' || value===null) return ['options is not an object']
  const o = value as Record<string,unknown>,out:string[] = []
  const t = o.thresholds as Record<string,unknown>|undefined
  if (typeof t!=='object' || t===null) out.push('thresholds is missing')
  else for (const k of INDICATOR_KEYS) if (!positive(t[k])) out.push(`thresholds.${k} must be finite and > 0`)
  const range = (k:string,lo:number,hi:number,openLo=false) => {
    const v = o[k]
    if (!finite(v) || v>hi || (openLo ? v<=lo : v<lo)) out.push(`${k} must be in ${openLo ? '(' : '['}${lo}, ${hi}]`)
  }
  range('coarsenBelow',0,1); if (finite(o.coarsenBelow) && o.coarsenBelow>=1) out.push('coarsenBelow must be below 1 or splits and merges overlap')
  range('surfaceThreshold',0,1,true); range('loehnerEpsilon',0,1,true)
  range('maxMassRatio',1,Infinity); range('maxThermalizedFraction',0,Infinity)
  range('mergeDistanceH',0,2,true); range('mergeSpreadH',0,2,true)
  if (!Number.isSafeInteger(o.maxParticles) || (o.maxParticles as number)<1) out.push('maxParticles must be a positive integer')
  if (!Number.isSafeInteger(o.maxMergeGroup) || (o.maxMergeGroup as number)<2 || (o.maxMergeGroup as number)>8) out.push('maxMergeGroup must be an integer in [2, 8]')
  if (!finite(o.minMassKg) || o.minMassKg<0) out.push('minMassKg must be finite and >= 0')
  if (typeof o.maxMassKg!=='number' || Number.isNaN(o.maxMassKg) || o.maxMassKg<=0) out.push('maxMassKg must be > 0 (Infinity allowed)')
  else if (finite(o.minMassKg) && o.maxMassKg<2*o.minMassKg) out.push('maxMassKg must allow at least two minimum-mass particles')
  if (typeof o.coarsen!=='boolean') out.push('coarsen must be boolean')
  if (typeof o.refineSurface!=='boolean') out.push('refineSurface must be boolean')
  if (!(typeof o.pattern==='string' && o.pattern in SPLIT_PATTERN_SIZES)) out.push('pattern must be pair, tetra or cube')
  return out
}
export function assertRefinementOptions(value:unknown):asserts value is RefinementOptions {
  const issues = refinementOptionsIssues(value)
  if (issues.length) bad(issues.join('; '))
}

/** Read options from untrusted data (a save file): wrong types fall back to the defaults, numbers are clamped into their range,
 * unknown keys dropped. The result always passes `assertRefinementOptions`. */
export function normalizeRefinementOptions(value:unknown,state?:HydroState):RefinementOptions {
  const d = defaultRefinementOptions(state),o = (typeof value==='object' && value!==null ? value : {}) as Record<string,unknown>
  const num = (v:unknown,def:number,lo:number,hi:number) => finite(v) ? Math.min(hi,Math.max(lo,v)) : def
  const t = (typeof o.thresholds==='object' && o.thresholds!==null ? o.thresholds : {}) as Record<string,unknown>
  const thresholds = {...d.thresholds}
  for (const k of INDICATOR_KEYS) if (positive(t[k])) thresholds[k] = t[k] as number
  const minMassKg = num(o.minMassKg,d.minMassKg,0,Number.MAX_VALUE)
  let maxMassKg = typeof o.maxMassKg==='number' && o.maxMassKg>0 ? o.maxMassKg : d.maxMassKg
  if (maxMassKg<2*minMassKg) maxMassKg = Math.max(2*minMassKg,d.maxMassKg)
  return {thresholds,coarsenBelow:Math.min(num(o.coarsenBelow,d.coarsenBelow,0,1),1-1e-9),coarsen:typeof o.coarsen==='boolean' ? o.coarsen : d.coarsen,
    refineSurface:typeof o.refineSurface==='boolean' ? o.refineSurface : d.refineSurface,
    surfaceThreshold:num(o.surfaceThreshold,d.surfaceThreshold,1e-6,1),loehnerEpsilon:num(o.loehnerEpsilon,d.loehnerEpsilon,1e-9,1),
    maxParticles:Number.isFinite(o.maxParticles) ? Math.max(1,Math.floor(o.maxParticles as number)) : d.maxParticles,minMassKg,maxMassKg,
    maxMassRatio:num(o.maxMassRatio,d.maxMassRatio,1,Number.MAX_VALUE),
    maxMergeGroup:Number.isFinite(o.maxMergeGroup) ? Math.min(8,Math.max(2,Math.floor(o.maxMergeGroup as number))) : d.maxMergeGroup,
    mergeDistanceH:num(o.mergeDistanceH,d.mergeDistanceH,1e-6,2),mergeSpreadH:num(o.mergeSpreadH,d.mergeSpreadH,1e-6,2),
    maxThermalizedFraction:num(o.maxThermalizedFraction,d.maxThermalizedFraction,0,Number.MAX_VALUE),
    pattern:typeof o.pattern==='string' && o.pattern in SPLIT_PATTERN_SIZES ? o.pattern as SplitPattern : d.pattern}
}

/** Defaults for the state, overlaid with the caller's partial options, then checked. */
function resolve(state:HydroState,input:RefinementOptionsInput = {}):RefinementOptions {
  const d = defaultRefinementOptions(state)
  const o = {...d,...input,thresholds:{...d.thresholds,...input.thresholds}}
  assertRefinementOptions(o)
  return o
}

/** Non-throwing audit of a state before or after refinement: structural faults, coincident samples, particles that see no
 * neighbour (isolated, so h is too small for them), EOS-domain failures and kernel-neighbour mass ratios above `maxMassRatio`. */
export function refinementStateIssues(state:HydroState,maxMassRatio = 4):string[] {
  const out:string[] = []
  try { checkState(state) } catch (e) { return [(e as Error).message] }
  const pos = state.particles.map(q => q.positionM),pairs = sphPairs3(pos,state.hM),seen = new Uint8Array(pos.length)
  for (const [i,j] of pairs) {
    seen[i] = seen[j] = 1
    if (norm(diff(pos[i]!,pos[j]!))<=1e-9*state.hM) out.push(`particles ${i} and ${j} coincide`)
    const a = state.particles[i]!.massKg,b = state.particles[j]!.massKg
    if (Math.max(a,b)>maxMassRatio*Math.min(a,b)) out.push(`particles ${i} and ${j} have mass ratio ${Math.max(a,b)/Math.min(a,b)}`)
  }
  if (pos.length>1) pos.forEach((_,i) => { if (!seen[i]) out.push(`particle ${i} has no neighbour within 2h`) })
  try { sampleFields(state) } catch (e) { out.push((e as Error).message) }
  return out
}

// ───────────────────────────── 3. field reconstruction ─────────────────────────────

/** For each point, the ascending indices of the particles closer than 2h. */
function neighboursOf(state:HydroState,points:readonly (readonly number[])[]):number[][] {
  const n = state.particles.length,lists = points.map(() => [] as number[])
  const all:(readonly number[])[] = [...state.particles.map(q => q.positionM),...points]
  for (const [i,j] of sphPairs3(all,state.hM)) if (i<n && j>=n) lists[j-n]!.push(i)
  return lists
}

interface Fit {values:number[],gradients:V3[],order:0|1,list:number[]}

/** Kernel-weighted fits of several particle fields at once. Weights are w_j = (m_j/ρ_j) W(|x_j−x|, h), the SPH volume times the kernel.
 * Order 0 is the Shepard average Σ w f/Σ w, a convex combination that never overshoots. Order 1 is the moving-least-squares fit
 * f ≈ a + b·(x_j−x) minimising Σ w (f_j − a − b·dx)²; it returns a as the value and b as the gradient and reproduces any linear
 * field exactly, but can overshoot. A stencil with fewer than four non-coplanar neighbours falls back to order 0 with zero gradient. */
function fitMany(state:HydroState,rho:readonly number[],fields:readonly (readonly number[])[],points:readonly (readonly number[])[],order:0|1):Fit[] {
  const {particles:p,hM:h} = state,lists = neighboursOf(state,points)
  return points.map((x,k) => {
    const list = lists[k]!,A = [0,0,0,0].map(() => [0,0,0,0]),rhs = fields.map(() => [0,0,0,0])
    let sw = 0
    const sf = fields.map(() => 0)
    for (const j of list) {
      const q = p[j]!,r = diff(q.positionM,x as number[]),w = q.massKg/rho[j]!*sphKernel3(norm(r),h)
      if (!(w>0)) continue
      const b = [1,r[0]/h,r[1]/h,r[2]/h]
      sw += w
      for (let a = 0;a<4;a++) for (let c = 0;c<4;c++) A[a]![c]! += w*b[a]!*b[c]!
      fields.forEach((f,m) => { const wf = w*f[j]!; sf[m]! += wf; for (let a = 0;a<4;a++) rhs[m]![a]! += wf*b[a]! })
    }
    const inv = order===1 && list.length>=4 ? invert(A) : undefined
    if (inv) {
      const values = rhs.map(r => inv[0]!.reduce((s,v,a) => s+v*r[a]!,0))
      const gradients = rhs.map(r => [1,2,3].map(row => inv[row]!.reduce((s,v,a) => s+v*r[a]!,0)/h) as V3)
      return {values,gradients,order:1 as const,list}
    }
    return {values:sf.map(s => sw>0 ? s/sw : NaN),gradients:fields.map(() => [0,0,0] as V3),order:0 as const,list}
  })
}

export interface ScalarFit {value:number,gradient:V3,order:0|1,neighbours:number}

/** 3. Evaluate a scalar particle field at arbitrary points (SI units of the field). `order` 1 (default) is the linear-exact
 * moving-least-squares fit and also returns the gradient; `order` 0 is the bounded Shepard average. A point without any particle
 * inside 2h returns `fallback` (NaN unless given): no data is not zero. */
export function reconstructScalar(state:HydroState,values:readonly number[],points:readonly (readonly number[])[],
  options:{order?:0|1,fallback?:number} = {}):ScalarFit[] {
  checkState(state)
  if (values.length!==state.particles.length) bad(`values has ${values.length} entries for ${state.particles.length} particles`)
  const fallback = options.fallback ?? NaN,{rho} = sampleFields(state)
  return fitMany(state,rho,[values],points,options.order ?? 1).map(f => f.list.length && Number.isFinite(f.values[0]!)
    ? {value:f.values[0]!,gradient:f.gradients[0]!,order:f.order,neighbours:f.list.length}
    : {value:fallback,gradient:[0,0,0] as V3,order:0 as const,neighbours:f.list.length})
}

export interface HydroSample {
  /** Raw summation density Σ m_j W: below the bulk value near free surfaces. Zero without neighbours. */
  densityKgM3:number
  velocityMs:V3
  energyJkg:number
  pressurePa:number
  /** Row i is ∇v_i (m/s per metre). Zero for order 0. */
  velocityGradient:V3[]
  neighbours:number
  order:0|1
}

/** 3. Reconstruct density, velocity (with gradient), specific energy and pressure at arbitrary points. */
export function reconstructHydro(state:HydroState,points:readonly (readonly number[])[],options:{order?:0|1,fallback?:number} = {}):HydroSample[] {
  checkState(state)
  const f = sampleFields(state),p = state.particles,fallback = options.fallback ?? NaN
  const fields = [p.map(q => q.velocityMs[0]),p.map(q => q.velocityMs[1]),p.map(q => q.velocityMs[2]),p.map(q => q.energyJkg),f.pressure]
  return fitMany(state,f.rho,fields,points,options.order ?? 1).map((fit,k) => {
    let densityKgM3 = 0
    for (const j of fit.list) densityKgM3 += p[j]!.massKg*sphKernel3(norm(diff(p[j]!.positionM,points[k]!)),state.hM)
    const none = !fit.list.length || !fit.values.every(Number.isFinite)
    const v = fit.values
    return {densityKgM3,velocityMs:none ? [fallback,fallback,fallback] as V3 : [v[0]!,v[1]!,v[2]!] as V3,
      energyJkg:none ? fallback : v[3]!,pressurePa:none ? fallback : v[4]!,
      velocityGradient:fit.gradients.slice(0,3),neighbours:fit.list.length,order:none ? 0 as const : fit.order}
  })
}

export interface FieldContinuity {
  /** Largest and root-mean-square relative deviation over the particles of `before` that `after` can resolve. */
  density:{max:number,rms:number}
  velocity:{max:number,rms:number}
  energy:{max:number,rms:number}
  pressure:{max:number,rms:number}
  compared:number
  /** Particles of `before` with no neighbour in `after` (reported, not counted). */
  unresolved:number
}

/** 3. How well `after` reproduces the fields of `before`: reconstruct `after` at every `before` position and compare with
 * the particle values there. Scales: ρ, |v|+c, max(u, 1e-3·mean u), max(|p|, 1e-3·ρc²). Not a conservation test; it measures
 * what a split or merge did to the *fields* the solver will see next. */
export function fieldContinuity(before:HydroState,after:HydroState,options:{order?:0|1} = {}):FieldContinuity {
  checkState(before)
  const f = sampleFields(before),pts = before.particles.map(q => q.positionM)
  const rec = reconstructHydro(after,pts,{order:options.order ?? 1})
  const meanU = before.particles.reduce((s,q) => s+q.energyJkg,0)/before.particles.length
  const acc = {density:[0,0],velocity:[0,0],energy:[0,0],pressure:[0,0]} as Record<'density'|'velocity'|'energy'|'pressure',number[]>
  let compared = 0
  const add = (k:keyof typeof acc,e:number) => { acc[k]![0] = Math.max(acc[k]![0]!,e); acc[k]![1]! += e*e }
  before.particles.forEach((q,i) => {
    const r = rec[i]!
    if (!r.neighbours || !Number.isFinite(r.pressurePa)) return
    compared++
    add('density',Math.abs(r.densityKgM3-f.rho[i]!)/f.rho[i]!)
    add('velocity',norm(diff(r.velocityMs,q.velocityMs))/(norm(q.velocityMs)+f.sound[i]!))
    add('energy',Math.abs(r.energyJkg-q.energyJkg)/Math.max(q.energyJkg,1e-3*meanU,Number.MIN_VALUE))
    add('pressure',Math.abs(r.pressurePa-f.pressure[i]!)/Math.max(Math.abs(f.pressure[i]!),1e-3*f.rho[i]!*f.sound[i]!**2,Number.MIN_VALUE))
  })
  const out = (k:keyof typeof acc) => ({max:acc[k]![0]!,rms:compared ? Math.sqrt(acc[k]![1]!/compared) : 0})
  return {density:out('density'),velocity:out('velocity'),energy:out('energy'),pressure:out('pressure'),compared,unresolved:before.particles.length-compared}
}

// ───────────────────────────── 4. refinement indicators ─────────────────────────────

export interface RefinementIndicator {
  /** Raw dimensionless indicators, each in units of "change per smoothing length". */
  values:Record<IndicatorKey,number>
  /** max over keys of value/threshold. ≥ 1: refine. ≤ coarsenBelow: may merge. */
  score:number
  dominant:IndicatorKey|'none'
  surface:boolean
}

/** 4. Per-particle refinement indicators from the SPH operators of `sph3.ts`:
 *  density     h|∇ρ|/ρ                      relative density change over one h
 *  pressure    h|∇p|/(ρc²)                  pressure change over h in units of the bulk stiffness
 *  energy      h|∇u|/max(u, 1e-3·mean u)    relative thermal-energy change over h
 *  compression h·max(0, −∇·v)/c             convergence of the flow, a shock indicator
 *  shear       h|∇×v|/c                    vorticity, including rigid rotation
 *  smoothness  Löhner estimator: |Σ w (f_j−f_i)| / (Σ w|f_j−f_i| + ε Σ w(|f_i|+|f_j|)) in [0,1] for ρ, u and each velocity component, so
 *              it is zero for linear fields and 1 for an extremum.
 * Density and pressure terms (and the density smoothness) are masked at free-surface particles unless `refineSurface`. */
export function refinementIndicators(state:HydroState,options:RefinementOptionsInput = {}):RefinementIndicator[] {
  checkState(state)
  const o = resolve(state,options),h = state.hM,p = state.particles,n = p.length
  const f = sampleFields(state),{pos,mass,pairs,rho} = f
  const vel = p.map(q => q.velocityMs),u = p.map(q => q.energyJkg)
  const meanU = u.reduce((s,v) => s+v,0)/n
  const gRho = sphGradient3(pos,mass,rho,rho,h,pairs),gP = sphGradient3(pos,mass,rho,f.pressure,h,pairs),gU = sphGradient3(pos,mass,rho,u,h,pairs)
  const div = sphDivergence3(pos,mass,rho,vel,h,pairs),curl = sphCurl3(pos,mass,rho,vel,h,pairs)
  // Surface detection by the kernel centroid offset; Löhner sums per pair.
  const w0 = sphKernel3(0,h),sumW = p.map((q,i) => q.massKg/rho[i]!*w0),sumX = p.map(() => [0,0,0] as V3)
  const series = [rho,u,vel.map(v => v[0]!),vel.map(v => v[1]!),vel.map(v => v[2]!)]
  const num = series.map(() => new Array<number>(n).fill(0)),den = series.map(() => new Array<number>(n).fill(0))
  for (const [i,j] of pairs) {
    const d = diff(pos[j]!,pos[i]!),w = sphKernel3(norm(d),h)
    if (!(w>0)) continue
    const vi = p[i]!.massKg/rho[i]!*w,vj = p[j]!.massKg/rho[j]!*w
    sumW[i]! += vj; sumW[j]! += vi
    axpy(sumX[i]!,d,vj); axpy(sumX[j]!,d,-vi)
    series.forEach((s,m) => {
      const a = s[i]!,b = s[j]!
      num[m]![i]! += w*(b-a); num[m]![j]! += w*(a-b)
      const d2 = w*Math.abs(b-a)+o.loehnerEpsilon*w*(Math.abs(a)+Math.abs(b))
      den[m]![i]! += d2; den[m]![j]! += d2
    })
  }
  return p.map((q,i) => {
    const c = f.sound[i]!,surface = n>1 && norm(sumX[i]!)/(h*sumW[i]!)>o.surfaceThreshold
    const smooth = (m:number) => den[m]![i]! ? Math.abs(num[m]![i]!)/den[m]![i]! : 0
    const values:Record<IndicatorKey,number> = {
      density:h*norm(gRho[i]!)/rho[i]!,
      pressure:h*norm(gP[i]!)/(rho[i]!*c*c),
      energy:h*norm(gU[i]!)/Math.max(u[i]!,1e-3*meanU,Number.MIN_VALUE),
      compression:h*Math.max(0,-div[i]!)/c,
      shear:h*norm(curl[i]!)/c,
      smoothness:Math.max(smooth(0)*(surface && !o.refineSurface ? 0 : 1),smooth(1),smooth(2),smooth(3),smooth(4))
    }
    if (surface && !o.refineSurface) { values.density = 0; values.pressure = 0 }
    let score = 0,dominant:IndicatorKey|'none' = 'none'
    for (const k of INDICATOR_KEYS) {
      const s = values[k]/o.thresholds[k]
      if (s>score) { score = s; dominant = k }
    }
    return {values,score,dominant,surface}
  })
}

// ───────────────────────────── 1/2. conservative split and merge ─────────────────────────────

const A8 = 1/(2*Math.sqrt(2))
/** Unit stencils: nearest-neighbour spacing 1 and Σ offsets = 0, so the children's centre of mass is the parent's position.
 * tetra and cube are also isotropic in the second moment; pair is not (it spreads along one axis only). */
const STENCILS:Record<SplitPattern,V3[]> = {
  pair:[[.5,0,0],[-.5,0,0]],
  tetra:[[A8,A8,A8],[A8,-A8,-A8],[-A8,A8,-A8],[-A8,-A8,A8]],
  cube:[[.5,.5,.5],[.5,.5,-.5],[.5,-.5,.5],[.5,-.5,-.5],[-.5,.5,.5],[-.5,.5,-.5],[-.5,-.5,.5],[-.5,-.5,-.5]]
}

export interface SplitOptions {
  pattern?:SplitPattern
  /** pair only: unit-free direction of the two children; default x. */
  axis?:readonly number[]
  /** tetra and cube: rows of an orthonormal frame the stencil is rotated into; default identity. */
  frame?:readonly (readonly number[])[]
  /** Child-to-child spacing (m). Default (m/(kρ))^{1/3}: each child fills 1/k of the parent's SPH volume m/ρ. */
  spacingM?:number
  /** Give children the velocity *fluctuation* of the local linear velocity fit (mean and rigid rotation removed, so momentum and
   * angular momentum stay exact); its kinetic energy is taken from the parent's thermal energy, at most `maxKineticFraction` of it. */
  reconstruct?:boolean
  maxKineticFraction?:number
}

function unit(v:readonly number[],what:string):V3 {
  const n = norm(v)
  if (!finite3(v as number[]) || !(n>0)) bad(`${what} must be a finite nonzero vector`)
  return [v[0]!/n,v[1]!/n,v[2]!/n]
}

/** Stencil offsets for `pattern` at unit spacing, oriented by `axis` or `frame`. Fresh arrays. */
export function splitStencil(pattern:SplitPattern,options:Pick<SplitOptions,'axis'|'frame'> = {}):V3[] {
  const base = STENCILS[pattern]
  if (!base) bad('unknown split pattern')
  if (pattern==='pair') {
    const a = unit(options.axis ?? [1,0,0],'axis')
    return base.map(s => [s[0]!*a[0],s[0]!*a[1],s[0]!*a[2]] as V3)
  }
  const F = options.frame
  if (!F) return base.map(s => [...s] as V3)
  if (F.length!==3 || F.some(r => !finite3(r as number[]))) bad('frame must be three finite rows')
  for (let i = 0;i<3;i++) for (let j = 0;j<=i;j++) if (Math.abs(dot(F[i]!,F[j]!)-(i===j ? 1 : 0))>1e-9) bad('frame must be orthonormal')
  return base.map(s => [0,1,2].map(k => s[0]!*F[0]![k]!+s[1]!*F[1]![k]!+s[2]!*F[2]![k]!) as V3)
}

export interface RefineResult {
  state:HydroState
  /** For each new particle, the input indices it came from (one for a split child, the group for a merge). */
  origin:number[][]
  splits:number
  merges:number
  /** Σ ½ m|v−V|² of merged groups, moved into thermal energy. */
  thermalizedJ:number
  /** Σ kinetic energy given to split children from the parent's thermal energy (reconstruct only). */
  kineticFromThermalJ:number
  /** Σ over merged groups of Σ m (x−X)×(v−V): internal angular momentum removed. */
  spinLostKgM2s:V3
  ledger:ConservationLedger
}
export interface RefinePlan {split?:readonly number[],merge?:readonly (readonly number[])[]}

/** 1+2. Carry out splits and merges on a copy of `state`; the input is never changed. Indices refer to `state`; a particle may be in
 * at most one operation. Merge groups hold ≥ 2 particles of one material. The result is checked to stay inside every EOS domain
 * and free of coincident samples, else RangeError. The ledger is against the input, with the merge spin loss declared.
 *
 * Split conserves mass, centre of mass, momentum, angular momentum and kinetic + thermal energy exactly (children share v and u).
 * Merge conserves mass, centre of mass and momentum; u' = (Σ m u + ½ Σ m|v−V|²)/M conserves kinetic + thermal energy. */
export function refineHydro(state:HydroState,plan:RefinePlan,options:SplitOptions = {}):RefineResult {
  checkState(state)
  const p = state.particles,n = p.length,pattern = options.pattern ?? 'tetra',k = SPLIT_PATTERN_SIZES[pattern]
  if (!k) bad('unknown split pattern')
  const index = (i:number) => { if (!Number.isInteger(i) || i<0 || i>=n) bad(`index ${i} out of range`); return i }
  const claimed = new Set<number>(),take = (i:number) => { if (claimed.has(index(i))) bad(`particle ${i} appears in two operations`); claimed.add(i) }
  const splitList = [...plan.split ?? []],groups = (plan.merge ?? []).map(g => [...g].sort((a,b) => a-b))
  splitList.forEach(take)
  for (const g of groups) {
    if (g.length<2) bad('a merge group needs at least two particles')
    g.forEach(take)
    if (g.some(i => p[i]!.material!==p[g[0]!]!.material)) bad('cannot merge particles of different materials')
  }
  const stencil = splitStencil(pattern,options),maxFraction = options.maxKineticFraction ?? .5
  if (!finite(maxFraction) || maxFraction<0 || maxFraction>1) bad('maxKineticFraction must be in [0, 1]')
  if (options.spacingM!==undefined && !positive(options.spacingM)) bad('spacingM must be finite and > 0')
  const rho = splitList.length ? sphDensity3(p.map(q => q.positionM),p.map(q => q.massKg),state.hM) : []
  // Child positions first, so one fit serves every parent.
  const childX:V3[][] = splitList.map(i => {
    const q = p[i]!,c = options.spacingM ?? Math.cbrt(q.massKg/(k*rho[i]!))
    return stencil.map(s => [q.positionM[0]+s[0]*c,q.positionM[1]+s[1]*c,q.positionM[2]+s[2]*c] as V3)
  })
  const fits = options.reconstruct && splitList.length
    ? fitMany(state,rho,[p.map(q => q.velocityMs[0]),p.map(q => q.velocityMs[1]),p.map(q => q.velocityMs[2])],childX.flat(),1)
    : undefined
  const splitAt = new Map<number,HydroParticle[]>()
  let kineticFromThermalJ = 0
  splitList.forEach((i,s) => {
    const q = p[i]!,dv:V3[] = stencil.map(() => [0,0,0] as V3)
    let used = 0
    const mine = fits?.slice(s*k,(s+1)*k)
    if (mine && mine.every(m => m.order===1)) {
      const r = mine.map(m => [m.values[0]!,m.values[1]!,m.values[2]!] as V3),mean:V3 = [0,0,0]
      for (const v of r) axpy(mean,v,1/k)
      r.forEach((v,c) => { dv[c] = diff(v,mean) })
      // Remove the rigid rotation of the fluctuation: Σ m_c dx×δv = I ω, then δv −= ω×dx keeps Σδv = 0 and zeroes the spin.
      const dx = childX[s]!.map(x => diff(x,q.positionM)),spin:V3 = [0,0,0],I = [[0,0,0],[0,0,0],[0,0,0]]
      dx.forEach((d,c) => {
        axpy(spin,cross(d,dv[c]!),1)
        const d2 = dot(d,d)
        for (let a = 0;a<3;a++) for (let b = 0;b<3;b++) I[a]![b]! += (a===b ? d2 : 0)-d[a]!*d[b]!
      })
      const tr = I[0]![0]!+I[1]![1]!+I[2]![2]!
      // Tikhonov term: a collinear stencil (pair) has no inertia about its own axis, and no spin about it either.
      for (let a = 0;a<3;a++) I[a]![a]! += 1e-12*tr
      const inv = invert(I,1e-14)
      if (inv) {
        const w:V3 = [dot(inv[0]!,spin),dot(inv[1]!,spin),dot(inv[2]!,spin)]
        dx.forEach((d,c) => { dv[c] = diff(dv[c]!,cross(w,d)) })
      }
      // Specific kinetic energy of the fluctuation per unit parent mass: Σ m_c|δv|²/(2m) = ½ mean|δv|².
      let ke = 0
      for (const v of dv) ke += .5*dot(v,v)/k
      const cap = maxFraction*q.energyJkg
      const scale = ke>cap ? Math.sqrt(cap/ke) : 1
      if (ke>0 && scale>0) {
        for (const v of dv) { v[0] *= scale; v[1] *= scale; v[2] *= scale }
        used = ke*scale*scale
      } else dv.forEach(v => { v[0] = v[1] = v[2] = 0 })
      kineticFromThermalJ += used*q.massKg
    }
    splitAt.set(i,childX[s]!.map((x,c) => ({massKg:q.massKg/k,positionM:x,
      velocityMs:[q.velocityMs[0]+dv[c]![0],q.velocityMs[1]+dv[c]![1],q.velocityMs[2]+dv[c]![2]] as V3,energyJkg:q.energyJkg-used,material:q.material})))
  })
  let thermalizedJ = 0
  const spinLostKgM2s:V3 = [0,0,0],mergeAt = new Map<number,HydroParticle>(),skip = new Set<number>()
  for (const g of groups) {
    let M = 0,heat = 0
    const X:V3 = [0,0,0],V:V3 = [0,0,0]
    for (const i of g) { const q = p[i]!; M += q.massKg; heat += q.massKg*q.energyJkg; axpy(X,q.positionM,q.massKg); axpy(V,q.velocityMs,q.massKg) }
    for (let c = 0;c<3;c++) { X[c]! /= M; V[c]! /= M }
    let krel = 0
    for (const i of g) {
      const q = p[i]!,dv = diff(q.velocityMs,V)
      krel += .5*q.massKg*dot(dv,dv)
      axpy(spinLostKgM2s,cross(diff(q.positionM,X),dv),q.massKg)
    }
    thermalizedJ += krel
    mergeAt.set(g[0]!,{massKg:M,positionM:X,velocityMs:V,energyJkg:(heat+krel)/M,material:p[g[0]!]!.material})
    g.slice(1).forEach(i => skip.add(i))
  }
  const out:HydroParticle[] = [],origin:number[][] = []
  const members = new Map(groups.map(g => [g[0]!,g]))
  for (let i = 0;i<n;i++) {
    if (skip.has(i)) continue
    const m = mergeAt.get(i),c = splitAt.get(i)
    if (m) { out.push(m); origin.push(members.get(i)!) }
    else if (c) for (const child of c) { out.push(child); origin.push([i]) }
    else { out.push(copyParticle(p[i]!)); origin.push([i]) }
  }
  const next = copyState(state,out)
  assertSampled(next)
  return {state:next,origin,splits:splitList.length,merges:groups.length,thermalizedJ,kineticFromThermalJ,spinLostKgM2s,
    ledger:conservationLedger(state,next,{},{angularMomentum:[-spinLostKgM2s[0],-spinLostKgM2s[1],-spinLostKgM2s[2]]})}
}

/** 1. Split one particle; see `refineHydro`. */
export function splitParticle(state:HydroState,index:number,options:SplitOptions = {}):RefineResult {
  return refineHydro(state,{split:[index]},options)
}
/** 2. Merge one group of same-material particles into one; see `refineHydro`. */
export function mergeParticles(state:HydroState,indices:readonly number[]):RefineResult {
  return refineHydro(state,{merge:[indices]})
}

// ───────────────────────────── 7. merge candidates ─────────────────────────────

/** Statistics of a would-be merge group: mass, centre, velocity, thermalised and thermal energy, largest distance from the centre. */
function groupStats(state:HydroState,g:readonly number[]) {
  const p = state.particles
  let M = 0,heat = 0
  const X:V3 = [0,0,0],V:V3 = [0,0,0]
  for (const i of g) { const q = p[i]!; M += q.massKg; heat += q.massKg*q.energyJkg; axpy(X,q.positionM,q.massKg); axpy(V,q.velocityMs,q.massKg) }
  for (let c = 0;c<3;c++) { X[c]! /= M; V[c]! /= M }
  let krel = 0,spread = 0,scale = 0
  for (const i of g) {
    const q = p[i]!,dv = diff(q.velocityMs,V)
    krel += .5*q.massKg*dot(dv,dv)
    scale += .5*q.massKg*dot(q.velocityMs,q.velocityMs)
    spread = Math.max(spread,norm(diff(q.positionM,X)))
  }
  return {massKg:M,krel,heat,spread,scale}
}

/** 7. Choose disjoint merge groups, deterministically. Seeds are visited by ascending score (ties by index); each grows with
 * its nearest unused neighbours of the same material while every constraint still holds: mass ≤ maxMassKg, group spread ≤
 * mergeSpreadH·h, thermalised kinetic energy ≤ maxThermalizedFraction of the group's thermal energy, size ≤ maxMergeGroup, and
 * members within mergeDistanceH·h of the seed. Only particles scoring at most `maxScore` (default coarsenBelow) take part.
 * `removeAtLeast` stops after that many particles have been removed, taking the calmest groups first. */
export function findMergeGroups(state:HydroState,indicators:readonly RefinementIndicator[],options:RefinementOptionsInput = {},
  limits:{maxScore?:number,removeAtLeast?:number} = {}):number[][] {
  checkState(state)
  const o = resolve(state,options),p = state.particles,n = p.length,h = state.hM
  if (indicators.length!==n) bad(`${indicators.length} indicators for ${n} particles`)
  const maxScore = limits.maxScore ?? o.coarsenBelow
  const eligible = p.map((q,i) => indicators[i]!.score<=maxScore && q.massKg<o.maxMassKg)
  const adjacent:[number,number][][] = p.map(() => [])
  for (const [i,j] of sphPairs3(p.map(q => q.positionM),h)) {
    if (!eligible[i] || !eligible[j] || p[i]!.material!==p[j]!.material) continue
    const d = norm(diff(p[i]!.positionM,p[j]!.positionM))
    if (d<=o.mergeDistanceH*h) { adjacent[i]!.push([j,d]); adjacent[j]!.push([i,d]) }
  }
  const order = p.map((_,i) => i).filter(i => eligible[i]).sort((a,b) => indicators[a]!.score-indicators[b]!.score || a-b)
  const used = new Uint8Array(n),groups:number[][] = []
  let removed = 0
  const ok = (g:readonly number[]) => {
    const s = groupStats(state,g)
    return s.massKg<=o.maxMassKg && s.spread<=o.mergeSpreadH*h && s.krel<=o.maxThermalizedFraction*s.heat+1e-16*s.scale
  }
  for (const seed of order) {
    if (used[seed]) continue
    let g = [seed]
    const near = adjacent[seed]!.filter(([j]) => !used[j]).sort((a,b) => a[1]-b[1] || a[0]-b[0])
    for (const [j] of near) {
      if (g.length>=o.maxMergeGroup) break
      if (ok([...g,j])) g = [...g,j]
    }
    if (g.length<2) continue
    g.forEach(i => { used[i] = 1 })
    groups.push(g.sort((a,b) => a-b))
    removed += g.length-1
    if (limits.removeAtLeast!==undefined && removed>=limits.removeAtLeast) break
  }
  return groups.sort((a,b) => a[0]!-b[0]!)
}

// ───────────────────────────── 6. mass grading ─────────────────────────────

export interface GradingViolation {i:number,j:number,ratio:number}

/** 6. Kernel-neighbour pairs whose masses differ by more than `limit`. SPH with strongly unequal masses has spurious
 * pair forces and poor neighbour counts for the light particles, so refinement keeps the ratio bounded. `masses` overrides the state's. */
export function massGradingViolations(state:HydroState,limit:number,masses?:readonly number[]):GradingViolation[] {
  checkState(state)
  if (!finite(limit) || limit<1) bad('grading limit must be >= 1')
  const m = masses ?? state.particles.map(q => q.massKg)
  if (m.length!==state.particles.length) bad('one mass per particle expected')
  const out:GradingViolation[] = []
  for (const [i,j] of sphPairs3(state.particles.map(q => q.positionM),state.hM)) {
    const a = m[i]!,b = m[j]!,ratio = Math.max(a,b)/Math.min(a,b)
    if (ratio>limit) out.push({i,j,ratio})
  }
  return out
}

// ───────────────────────────── 5. budgeted plan ─────────────────────────────

export interface RefinementPlan {
  /** Ascending particle indices to split. */
  split:number[]
  /** Disjoint groups to merge, each ascending. */
  merge:number[][]
  countBefore:number
  countAfter:number
  /** Split candidates that were not split, with the binding constraint. */
  skipped:{index:number,reason:'minMass'|'budget'}[]
  /** Merge groups cancelled because the merged mass would break the grading limit. */
  dissolved:number[][]
  /** Pairs that still break `maxMassRatio` after the plan because the budget or minimum mass forbade the fix. */
  gradingUnresolved:GradingViolation[]
  /** The count after the plan still exceeds maxParticles (merging could not free enough). */
  overBudget:boolean
}

/** 5. Plan one refinement pass under budgets. Order of decisions:
 *  1. calm particles (score ≤ coarsenBelow) are merged into groups (`findMergeGroups`); if the state already exceeds
 *     maxParticles, the calmest groups are merged regardless of score until it fits or no group qualifies;
 *  2. particles scoring ≥ 1 are split in descending score order while count + (k−1) ≤ maxParticles and the children stay ≥ minMassKg;
 *  3. grading: any kernel-neighbour pair breaking maxMassRatio is repaired by splitting the heavier side, or by dissolving a merge
 *     group that made it heavy, as long as the budget allows; the rest is reported in `gradingUnresolved`.
 * One split per particle per pass; call again on the refined state for deeper levels. Deterministic. */
export function planRefinement(state:HydroState,options:RefinementOptionsInput = {},indicators?:readonly RefinementIndicator[]):RefinementPlan {
  checkState(state)
  const o = resolve(state,options),p = state.particles,n = p.length,k = SPLIT_PATTERN_SIZES[o.pattern]
  const ind = indicators ?? refinementIndicators(state,o)
  if (ind.length!==n) bad(`${ind.length} indicators for ${n} particles`)
  let groups = o.coarsen ? findMergeGroups(state,ind,o) : []
  let count = n-groups.reduce((s,g) => s+g.length-1,0)
  if (count>o.maxParticles) {
    groups = findMergeGroups(state,ind,o,{maxScore:Infinity,removeAtLeast:n-o.maxParticles})
    count = n-groups.reduce((s,g) => s+g.length-1,0)
  }
  const merged = new Set(groups.flat()),splitSet = new Set<number>(),skipped:RefinementPlan['skipped'] = []
  const candidates = p.map((_,i) => i).filter(i => ind[i]!.score>=1 && !merged.has(i)).sort((a,b) => ind[b]!.score-ind[a]!.score || a-b)
  const canSplit = (i:number) => p[i]!.massKg/k>=o.minMassKg
  for (const i of candidates) {
    if (!canSplit(i)) skipped.push({index:i,reason:'minMass'})
    else if (count+k-1>o.maxParticles) skipped.push({index:i,reason:'budget'})
    else { splitSet.add(i); count += k-1 }
  }
  // Grading closure on the post-plan masses.
  const alive = groups.map(() => true),groupOf = new Map<number,number>()
  groups.forEach((g,gi) => g.forEach(i => groupOf.set(i,gi)))
  const groupMass = groups.map(g => g.reduce((s,i) => s+p[i]!.massKg,0)),dissolved:number[][] = []
  const massAfter = (i:number) => splitSet.has(i) ? p[i]!.massKg/k : groupOf.has(i) && alive[groupOf.get(i)!] ? groupMass[groupOf.get(i)!]! : p[i]!.massKg
  const pairs = sphPairs3(p.map(q => q.positionM),state.hM)
  const violating = ([i,j]:[number,number]) => {
    const gi = groupOf.get(i)
    if (gi!==undefined && gi===groupOf.get(j) && alive[gi]) return 0
    const a = massAfter(i),b = massAfter(j),r = Math.max(a,b)/Math.min(a,b)
    return r>o.maxMassRatio ? r : 0
  }
  const fix = ([i,j]:[number,number]) => {
    const heavy = massAfter(i)>=massAfter(j) ? i : j,gi = groupOf.get(heavy)
    if (gi!==undefined && alive[gi]) {
      if (count+groups[gi]!.length-1>o.maxParticles) return false
      alive[gi] = false; count += groups[gi]!.length-1; dissolved.push(groups[gi]!)
      return true
    }
    if (splitSet.has(heavy) || !canSplit(heavy) || count+k-1>o.maxParticles) return false
    splitSet.add(heavy); count += k-1
    return true
  }
  for (let again = true;again;) {
    again = false
    for (const pair of pairs) if (violating(pair) && fix(pair)) { again = true; break }
  }
  const gradingUnresolved:GradingViolation[] = []
  for (const pair of pairs) { const ratio = violating(pair); if (ratio) gradingUnresolved.push({i:pair[0],j:pair[1],ratio}) }
  const merge = groups.filter((_,gi) => alive[gi])
  return {split:[...splitSet].sort((a,b) => a-b),merge,countBefore:n,countAfter:count,skipped,dissolved,gradingUnresolved,overBudget:count>o.maxParticles}
}

// ───────────────────────────── 9. adaptive driver ─────────────────────────────

export interface AdaptPass {plan:RefinementPlan,ledger:ConservationLedger,origin:number[][],count:number}
export interface AdaptResult {
  state:HydroState
  passes:AdaptPass[]
  /** For each particle of `state`, the indices of the *input* particles it descends from (ascending). */
  origin:number[][]
  /** Against the input of the whole run. Spin lost in merges appears here as an angular-momentum residual. */
  ledger:ConservationLedger
  /** The last pass planned nothing: the state is at rest under the options. */
  settled:boolean
}

/** 9. Repeat indicators → plan → refine up to `passes` times (default 1), stopping early when a plan is empty. Each pass is
 * judged on the state the previous pass produced, so indicators always see the current particles. */
export function adaptHydro(state:HydroState,options:RefinementOptionsInput = {},run:{passes?:number} & SplitOptions = {}):AdaptResult {
  checkState(state)
  const o = resolve(state,options),total = run.passes ?? 1
  if (!Number.isSafeInteger(total) || total<1) bad('passes must be a positive integer')
  let cur = state,origin = state.particles.map((_,i) => [i]),settled = false,spin:V3 = [0,0,0]
  const passes:AdaptPass[] = []
  for (let pass = 0;pass<total;pass++) {
    const plan = planRefinement(cur,o)
    if (!plan.split.length && !plan.merge.length) { settled = true; break }
    const r = refineHydro(cur,plan,{pattern:o.pattern,...run})
    const prev = origin
    origin = r.origin.map(src => [...new Set(src.flatMap(i => prev[i]!))].sort((a,b) => a-b))
    axpy(spin,r.spinLostKgM2s,1)
    passes.push({plan,ledger:r.ledger,origin:r.origin,count:r.state.particles.length})
    cur = r.state
  }
  // The result never aliases the input, even when no pass changed anything.
  if (cur===state) cur = copyState(state,state.particles.map(copyParticle))
  return {state:cur,passes,origin,settled,ledger:conservationLedger(state,cur,{},{angularMomentum:[-spin[0],-spin[1],-spin[2]]})}
}
