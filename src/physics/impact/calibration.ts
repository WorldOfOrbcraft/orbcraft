import {mulberry32} from '../../core/random'
import {validateEOS,type ImpactEOS} from './eos'

/** Calibration of the linear shock relation Us = c0 + s·up from measurements the caller supplies, in SI units:
 * speeds m/s, density kg/m³, pressure Pa, specific energy J/kg.
 *
 * Nothing is built in. There is no material table, no default sigma and no default Grüneisen parameter: every number that
 * comes out is a function of the points and constants handed in, and a quantity that the data cannot determine is NaN,
 * never a guess. Fits use weighted least squares (weights 1/σ², or caller weights when no σ is known), robust
 * IRLS (Huber or Tukey bisquare with an H1 sandwich covariance), leave-one-out refits, first-order and Monte Carlo
 * propagation to the Hugoniot, planar impedance matching and a linear-vs-quadratic adequacy test. Inputs are never mutated and
 * results are plain JSON. Out-of-domain requests throw RangeError, like `eos.ts`. A calibrated relation describes the
 * measured range of particle speed only; nothing here is a phase, strength or temperature model. */

/** One measured shock: particle speed up and shock speed Us, both m/s. `usSigmaMs`/`upSigmaMs` are 1σ uncertainties of
 * the measurement; either every point has `usSigmaMs` or none does. `weight` is a relative weight for points without
 * sigmas. */
export interface ShockPoint {
  upMs:number
  usMs:number
  usSigmaMs?:number
  upSigmaMs?:number
  weight?:number
  label?:string
}

/** 'sigma': covariance (XᵀWX)⁻¹ taken at face value, needs sigmas. 'residual': scaled by the reduced chi² of the fit. */
export type CovarianceScale = 'sigma'|'residual'

export interface FitOptions {
  /** Fix c0 (m/s, from an independent measurement); only s is then fitted and its covariance row for c0 is zero. */
  fixedC0Ms?:number
  /** Default 'sigma' when every point has usSigmaMs, otherwise 'residual'. */
  scale?:CovarianceScale
  /** Use σ_eff² = σus² + s²σup² (effective-variance method). Default: on when points carry upSigmaMs. */
  effectiveVariance?:boolean
  /** Free text kept on the fit, e.g. a citation of the data. Never interpreted. */
  provenance?:string
}

export interface UsUpFit {
  kind:'linearUsUp'
  c0Ms:number
  s:number
  c0Fixed:boolean
  /** [[var c0 (m²/s²), cov (m/s)], [cov, var s (dimensionless)]]. NaN entries when `dof` is 0 and σ is unknown. */
  covariance:[[number,number],[number,number]]
  covarianceScale:CovarianceScale
  /** True when the weights came from usSigmaMs. */
  sigmaKnown:boolean
  n:number
  dof:number
  chi2:number
  /** chi2/dof; NaN when dof is 0. */
  reducedChi2:number
  upRangeMs:[number,number]
  method:'wls'|'effective-variance'|'huber'|'bisquare'
  provenance?:string
}

const finite = (x:unknown):x is number => typeof x==='number'&&Number.isFinite(x)
const TINY = 1e-300

function bad(what:string):never {
  throw new RangeError(`calibration: ${what}`)
}

// ---------------------------------------------------------------------------------------------------------------------
// Special functions (Lanczos log-gamma, regularised incomplete gamma and beta by series/continued fraction).

const LANCZOS = [0.99999999999980993,676.5203681218851,-1259.1392167224028,771.32342877765313,-176.61502916214059,
  12.507343278686905,-0.13857109526572012,9.9843695780195716e-6,1.5056327351493116e-7]

function lgamma(x:number):number {
  if (x<0.5) return Math.log(Math.PI/Math.abs(Math.sin(Math.PI*x)))-lgamma(1-x)
  const y = x-1
  let a = LANCZOS[0]
  const t = y+7.5
  for (let i = 1; i<9; i++) a += LANCZOS[i]/(y+i)
  return .5*Math.log(2*Math.PI)+(y+.5)*Math.log(t)-t+Math.log(a)
}

/** Upper regularised incomplete gamma Q(a, x). */
function gammaQ(a:number,x:number):number {
  if (!(x>0)) return 1
  const front = Math.exp(-x+a*Math.log(x)-lgamma(a))
  if (x<a+1) {
    let sum = 1/a,del = sum,ap = a
    for (let n = 0; n<2000; n++) { ap++; del *= x/ap; sum += del; if (Math.abs(del)<Math.abs(sum)*1e-16) break }
    return Math.max(0,1-sum*front)
  }
  let b = x+1-a,c = 1/TINY,d = 1/b,h = d
  for (let i = 1; i<2000; i++) {
    const an = -i*(i-a)
    b += 2
    d = an*d+b; if (Math.abs(d)<TINY) d = TINY
    c = b+an/c; if (Math.abs(c)<TINY) c = TINY
    d = 1/d
    const del = d*c
    h *= del
    if (Math.abs(del-1)<1e-16) break
  }
  return Math.min(1,front*h)
}

function betaCF(x:number,a:number,b:number):number {
  const qab = a+b,qap = a+1,qam = a-1
  let c = 1,d = 1-qab*x/qap
  if (Math.abs(d)<TINY) d = TINY
  d = 1/d
  let h = d
  for (let m = 1; m<2000; m++) {
    const m2 = 2*m
    let aa = m*(b-m)*x/((qam+m2)*(a+m2))
    d = 1+aa*d; if (Math.abs(d)<TINY) d = TINY
    c = 1+aa/c; if (Math.abs(c)<TINY) c = TINY
    d = 1/d; h *= d*c
    aa = -(a+m)*(qab+m)*x/((a+m2)*(qap+m2))
    d = 1+aa*d; if (Math.abs(d)<TINY) d = TINY
    c = 1+aa/c; if (Math.abs(c)<TINY) c = TINY
    d = 1/d
    const del = d*c
    h *= del
    if (Math.abs(del-1)<1e-16) break
  }
  return h
}

/** Regularised incomplete beta I_x(a, b). */
function betaInc(x:number,a:number,b:number):number {
  if (!(x>0)) return 0
  if (x>=1) return 1
  const bt = Math.exp(lgamma(a+b)-lgamma(a)-lgamma(b)+a*Math.log(x)+b*Math.log1p(-x))
  return x<(a+1)/(a+b+2) ? bt*betaCF(x,a,b)/a : 1-bt*betaCF(1-x,b,a)/b
}

/** Upper-tail probability P(Z > z) of the standard normal. */
function normalSurvival(z:number):number {
  return z>=0 ? .5*gammaQ(.5,z*z/2) : 1-.5*gammaQ(.5,z*z/2)
}

function studentSurvival(t:number,dof:number):number {
  if (!Number.isFinite(dof)) return normalSurvival(t)
  const tail = .5*betaInc(dof/(dof+t*t),dof/2,.5)
  return t>=0 ? tail : 1-tail
}

/** Upper-tail probability of a chi-square variable with k degrees of freedom. */
export function chiSquareSurvival(x:number,k:number):number {
  if (!(k>0)||Number.isNaN(x)) return NaN
  return gammaQ(k/2,x/2)
}

/** Upper-tail probability of an F variable with (d1, d2) degrees of freedom. */
export function fSurvival(f:number,d1:number,d2:number):number {
  if (!(d1>0&&d2>0)||Number.isNaN(f)) return NaN
  if (!(f>0)) return 1
  return betaInc(d2/(d2+d1*f),d2/2,d1/2)
}

function quantileBy(sf:(t:number)=>number,p:number):number {
  if (!(p>0&&p<1)) return bad('probability must be in (0, 1)')
  if (p===.5) return 0
  if (p<.5) return -quantileBy(sf,1-p)
  const target = 1-p
  let lo = 0,hi = 1
  for (let i = 0; i<200&&sf(hi)>target; i++) { lo = hi; hi *= 2 }
  for (let i = 0; i<200; i++) {
    const mid = (lo+hi)/2
    if (sf(mid)>target) lo = mid; else hi = mid
    if (hi-lo<1e-15*Math.max(1,hi)) break
  }
  return (lo+hi)/2
}

/** Standard normal quantile (inverse CDF), p in (0, 1). */
export function normalQuantile(p:number):number {
  return quantileBy(normalSurvival,p)
}

/** Student-t quantile for `dof` degrees of freedom (Infinity gives the normal quantile), p in (0, 1). */
export function studentTQuantile(p:number,dof:number):number {
  if (!(dof>0)) return bad('degrees of freedom must be > 0')
  return quantileBy(t => studentSurvival(t,dof),p)
}

// ---------------------------------------------------------------------------------------------------------------------
// Weighted least squares core.

interface Solved {beta:number[],cov:number[][],chi2:number,residuals:number[]}

/** Weighted least squares for y ≈ X·β with weights w. Returns β, (XᵀWX)⁻¹ (unscaled), chi2 = Σ w r² and residuals.
 * Columns are scaled to unit norm before a Cholesky solve; a near-singular design throws. */
function wls(X:number[][],y:number[],w:number[]):Solved {
  const n = y.length,p = X[0].length
  const d:number[] = []
  for (let j = 0; j<p; j++) {
    let s = 0
    for (let i = 0; i<n; i++) s += w[i]*X[i][j]*X[i][j]
    if (!(s>0)) return bad('degenerate design: a column is zero')
    d.push(Math.sqrt(s))
  }
  const A:number[][] = [],b:number[] = []
  for (let j = 0; j<p; j++) {
    A.push(new Array(p).fill(0))
    let s = 0
    for (let i = 0; i<n; i++) s += w[i]*X[i][j]*y[i]
    b.push(s/d[j])
    for (let k = 0; k<p; k++) {
      let t = 0
      for (let i = 0; i<n; i++) t += w[i]*X[i][j]*X[i][k]
      A[j][k] = t/(d[j]*d[k])
    }
  }
  // Cholesky A = L Lᵀ.
  const L:number[][] = A.map(r => r.map(() => 0))
  for (let i = 0; i<p; i++) {
    for (let j = 0; j<=i; j++) {
      let s = A[i][j]
      for (let k = 0; k<j; k++) s -= L[i][k]*L[j][k]
      if (i===j) {
        if (!(s>1e-13)) return bad('degenerate design: need distinct particle speeds (and enough points for the model)')
        L[i][i] = Math.sqrt(s)
      } else L[i][j] = s/L[j][j]
    }
  }
  const solve = (rhs:number[]):number[] => {
    const z:number[] = []
    for (let i = 0; i<p; i++) { let s = rhs[i]; for (let k = 0; k<i; k++) s -= L[i][k]*z[k]; z.push(s/L[i][i]) }
    const x = new Array(p).fill(0)
    for (let i = p-1; i>=0; i--) { let s = z[i]; for (let k = i+1; k<p; k++) s -= L[k][i]*x[k]; x[i] = s/L[i][i] }
    return x
  }
  const bs = solve(b)
  const beta = bs.map((v,j) => v/d[j])
  const cov:number[][] = []
  for (let j = 0; j<p; j++) cov.push([])
  for (let k = 0; k<p; k++) {
    const e = new Array(p).fill(0); e[k] = 1
    const col = solve(e)
    for (let j = 0; j<p; j++) cov[j][k] = col[j]/(d[j]*d[k])
  }
  const residuals:number[] = []
  let chi2 = 0
  for (let i = 0; i<n; i++) {
    let f = 0
    for (let j = 0; j<p; j++) f += X[i][j]*beta[j]
    residuals.push(y[i]-f)
    chi2 += w[i]*(y[i]-f)**2
  }
  return {beta,cov,chi2,residuals}
}

// ---------------------------------------------------------------------------------------------------------------------
// 1. Data and fit validation.

/** 1. List every problem with a set of shock points (empty list = usable). Checked: finite positive speeds, Us > up
 * (otherwise the compression is infinite or negative), sigmas finite and > 0 and all-or-none, `upSigmaMs` only with
 * `usSigmaMs`, weights > 0 and not combined with sigmas, at least `minPoints` points (default 2) and at least two distinct
 * particle speeds unless `minPoints` is 1. */
export function shockDataIssues(points:readonly ShockPoint[],options:{minPoints?:number}={}):string[] {
  const issues:string[] = []
  if (!Array.isArray(points)) return ['points must be an array']
  const minPoints = options.minPoints ?? 2
  if (points.length<minPoints) issues.push(`need at least ${minPoints} points, got ${points.length}`)
  let withSigma = 0,withUpSigma = 0,withWeight = 0
  points.forEach((p,i) => {
    const at = `point ${i}`
    if (typeof p!=='object'||p===null) { issues.push(`${at}: not an object`); return }
    if (!finite(p.upMs)||p.upMs<=0) issues.push(`${at}: upMs must be finite and > 0`)
    if (!finite(p.usMs)||p.usMs<=0) issues.push(`${at}: usMs must be finite and > 0`)
    else if (finite(p.upMs)&&p.usMs<=p.upMs) issues.push(`${at}: usMs must exceed upMs`)
    if (p.usSigmaMs!==undefined) { withSigma++; if (!finite(p.usSigmaMs)||p.usSigmaMs<=0) issues.push(`${at}: usSigmaMs must be finite and > 0`) }
    if (p.upSigmaMs!==undefined) { withUpSigma++; if (!finite(p.upSigmaMs)||p.upSigmaMs<0) issues.push(`${at}: upSigmaMs must be finite and >= 0`) }
    if (p.weight!==undefined) { withWeight++; if (!finite(p.weight)||p.weight<=0) issues.push(`${at}: weight must be finite and > 0`) }
  })
  if (withSigma>0&&withSigma<points.length) issues.push('usSigmaMs must be given for every point or for none')
  if (withUpSigma>0&&withUpSigma<points.length) issues.push('upSigmaMs must be given for every point or for none')
  if (withUpSigma>0&&withSigma===0) issues.push('upSigmaMs needs usSigmaMs')
  if (withWeight>0&&withSigma>0) issues.push('weight cannot be combined with usSigmaMs (sigmas already define the weights)')
  if (minPoints>1) {
    const ups = points.map(p => p?.upMs).filter(finite)
    if (ups.length>1) {
      const lo = Math.min(...ups),hi = Math.max(...ups)
      if (!(hi-lo>1e-9*hi)) issues.push('all particle speeds are equal: slope undetermined')
    }
  }
  return issues
}

/** 1. As `shockDataIssues`, throwing RangeError that names every problem. */
export function assertShockData(points:readonly ShockPoint[],options:{minPoints?:number}={}):void {
  const issues = shockDataIssues(points,options)
  if (issues.length) bad(issues.join('; '))
}

/** 1. Physical and structural problems of a fit record (finite numbers, symmetric non-negative covariance, c0 > 0, s >= 0,
 * counts consistent). Unphysical s < 0 is reported, never repaired. */
export function usUpFitIssues(fit:UsUpFit):string[] {
  const issues:string[] = []
  if (typeof fit!=='object'||fit===null||fit.kind!=='linearUsUp') return ['not a linearUsUp fit']
  if (!finite(fit.c0Ms)||fit.c0Ms<=0) issues.push('c0Ms must be finite and > 0')
  if (!finite(fit.s)||fit.s<0) issues.push('s must be finite and >= 0')
  if (!Array.isArray(fit.covariance)||fit.covariance.length!==2||fit.covariance.some(r => !Array.isArray(r)||r.length!==2)) { issues.push('covariance must be 2x2'); return issues }
  const [[a,b],[c,d]] = fit.covariance
  const nanOk = fit.dof===0&&fit.covarianceScale==='residual'
  for (const v of [a,b,c,d]) if (!finite(v)&&!(nanOk&&Number.isNaN(v))) issues.push('covariance entries must be finite')
  if (finite(a)&&finite(d)&&finite(b)&&finite(c)) {
    if (a<0||d<0) issues.push('covariance diagonal must be >= 0')
    if (Math.abs(b-c)>1e-9*Math.max(Math.abs(b),Math.abs(c),1e-300)) issues.push('covariance must be symmetric')
    if (b*b>a*d*(1+1e-9)+1e-300) issues.push('covariance is not positive semi-definite')
  }
  if (!Number.isInteger(fit.n)||fit.n<1) issues.push('n must be a positive integer')
  if (!Number.isInteger(fit.dof)||fit.dof<0||(Number.isInteger(fit.n)&&fit.dof>fit.n)) issues.push('dof must be an integer in [0, n]')
  if (!finite(fit.chi2)||fit.chi2<0) issues.push('chi2 must be finite and >= 0')
  if (fit.covarianceScale!=='sigma'&&fit.covarianceScale!=='residual') issues.push('covarianceScale must be sigma or residual')
  if (fit.covarianceScale==='sigma'&&!fit.sigmaKnown) issues.push("covarianceScale 'sigma' needs sigmaKnown")
  if (!Array.isArray(fit.upRangeMs)||!finite(fit.upRangeMs[0])||!finite(fit.upRangeMs[1])||fit.upRangeMs[0]>fit.upRangeMs[1]) issues.push('upRangeMs must be [min, max]')
  return issues
}

/** 1. Restore a fit from parsed JSON (a stored fit, or untrusted input). Returns a fresh fit, or undefined when the shape
 * is wrong or `usUpFitIssues` finds anything. JSON turns NaN into null, which is accepted back as NaN only where the fit
 * genuinely has zero degrees of freedom. */
export function normalizeUsUpFit(value:unknown):UsUpFit|undefined {
  if (typeof value!=='object'||value===null) return undefined
  const v = value as Record<string,unknown>
  if (v.kind!=='linearUsUp'||!Array.isArray(v.covariance)||v.covariance.length!==2) return undefined
  const row = (r:unknown):[number,number]|undefined => {
    if (!Array.isArray(r)||r.length!==2) return undefined
    const f = (x:unknown) => x===null&&v.dof===0 ? NaN : x
    const a = f(r[0]),b = f(r[1])
    return typeof a==='number'&&typeof b==='number' ? [a,b] : undefined
  }
  const r0 = row(v.covariance[0]),r1 = row(v.covariance[1])
  if (!r0||!r1||!Array.isArray(v.upRangeMs)||v.upRangeMs.length!==2) return undefined
  const rc = v.reducedChi2===null&&v.dof===0 ? NaN : v.reducedChi2
  const fit:UsUpFit = {
    kind:'linearUsUp',c0Ms:v.c0Ms as number,s:v.s as number,c0Fixed:v.c0Fixed===true,covariance:[r0,r1],
    covarianceScale:v.covarianceScale as CovarianceScale,sigmaKnown:v.sigmaKnown===true,n:v.n as number,dof:v.dof as number,
    chi2:v.chi2 as number,reducedChi2:rc as number,upRangeMs:[v.upRangeMs[0] as number,v.upRangeMs[1] as number],
    method:(['wls','effective-variance','huber','bisquare'].includes(v.method as string) ? v.method : 'wls') as UsUpFit['method']
  }
  if (typeof v.provenance==='string') fit.provenance = v.provenance
  if (typeof fit.c0Ms!=='number'||typeof fit.s!=='number'||typeof fit.reducedChi2!=='number') return undefined
  return usUpFitIssues(fit).length ? undefined : fit
}

// ---------------------------------------------------------------------------------------------------------------------
// 2. Weighted linear Us-up fit.

interface Prepared {up:number[],us:number[],sigma:number[]|null,upSigma:number[]|null,weight:number[],sigmaKnown:boolean,fixed:boolean,c0:number}

function prepare(points:readonly ShockPoint[],options:FitOptions):Prepared {
  const fixed = options.fixedC0Ms!==undefined
  if (fixed&&!(finite(options.fixedC0Ms)&&options.fixedC0Ms>0)) bad('fixedC0Ms must be finite and > 0')
  assertShockData(points,{minPoints:fixed ? 1 : 2})
  const sigmaKnown = points[0].usSigmaMs!==undefined
  return {
    up:points.map(p => p.upMs),us:points.map(p => p.usMs),
    sigma:sigmaKnown ? points.map(p => p.usSigmaMs as number) : null,
    upSigma:points[0].upSigmaMs!==undefined ? points.map(p => p.upSigmaMs as number) : null,
    weight:points.map(p => p.weight ?? 1),sigmaKnown,fixed,c0:options.fixedC0Ms ?? 0
  }
}

/** Weights at slope s: 1/σ² (or 1/(σ²+s²σup²) when up uncertainty is carried), else the caller's relative weights. */
function weightsAt(d:Prepared,s:number,effective:boolean):number[] {
  if (!d.sigma) return d.weight.slice()
  return d.sigma.map((sg,i) => 1/(sg*sg+(effective&&d.upSigma ? (s*d.upSigma[i])**2 : 0)))
}

function designOf(d:Prepared):{X:number[][],y:number[]} {
  return d.fixed ? {X:d.up.map(u => [u]),y:d.us.map(v => v-d.c0)} : {X:d.up.map(u => [1,u]),y:d.us.slice()}
}

function pack(d:Prepared,sol:Solved,scale:CovarianceScale,method:UsUpFit['method'],provenance:string|undefined):UsUpFit {
  const p = d.fixed ? 1 : 2,n = d.up.length,dof = n-p
  const red = dof>0 ? sol.chi2/dof : NaN
  const f = scale==='residual' ? red : 1
  const c = sol.cov.map(r => r.map(v => v*f))
  const covariance:UsUpFit['covariance'] = d.fixed ? [[0,0],[0,c[0][0]]] : [[c[0][0],c[0][1]],[c[1][0],c[1][1]]]
  const fit:UsUpFit = {
    kind:'linearUsUp',c0Ms:d.fixed ? d.c0 : sol.beta[0],s:d.fixed ? sol.beta[0] : sol.beta[1],c0Fixed:d.fixed,covariance,
    covarianceScale:scale,sigmaKnown:d.sigmaKnown,n,dof,chi2:sol.chi2,reducedChi2:red,
    upRangeMs:[Math.min(...d.up),Math.max(...d.up)],method
  }
  if (provenance!==undefined) fit.provenance = provenance
  return fit
}

function chooseScale(d:Prepared,options:FitOptions):CovarianceScale {
  const scale = options.scale ?? (d.sigmaKnown ? 'sigma' : 'residual')
  if (scale==='sigma'&&!d.sigmaKnown) bad("scale 'sigma' needs usSigmaMs on every point")
  return scale
}

/** 2. Weighted least-squares fit of Us = c0 + s·up (or s only with `fixedC0Ms`). Weights 1/σ² from `usSigmaMs`; with
 * `upSigmaMs` the effective-variance iteration σ² + s²σup² is run to convergence (an approximation to errors in both
 * variables, it ignores correlations between the two measurement errors). The result carries the parameter covariance
 * and chi². Throws when the data are unusable or degenerate; with zero degrees of freedom and no σ the covariance is NaN. */
export function fitLinearUsUp(points:readonly ShockPoint[],options:FitOptions={}):UsUpFit {
  const d = prepare(points,options),scale = chooseScale(d,options)
  const {X,y} = designOf(d)
  const effective = (options.effectiveVariance ?? d.upSigma!==null)&&d.upSigma!==null
  if (options.effectiveVariance&&d.upSigma===null) bad('effectiveVariance needs upSigmaMs on every point')
  let sol = wls(X,y,weightsAt(d,0,false))
  if (effective) {
    for (let it = 0; it<200; it++) {
      const s = d.fixed ? sol.beta[0] : sol.beta[1]
      const next = wls(X,y,weightsAt(d,s,true))
      const sn = d.fixed ? next.beta[0] : next.beta[1]
      sol = next
      if (Math.abs(sn-s)<=1e-14*(1+Math.abs(sn))) break
    }
  }
  return pack(d,sol,scale,effective ? 'effective-variance' : 'wls',options.provenance)
}

/** 2. Predicted shock speed at a particle speed, with the 1σ uncertainty of the *fitted line* (not of a new measurement)
 * and a flag when `upMs` lies outside the measured range. */
export function predictShockSpeed(fit:UsUpFit,upMs:number):{usMs:number,sigmaMs:number,extrapolated:boolean} {
  if (!(finite(upMs)&&upMs>=0)) bad('particle speed must be finite and >= 0')
  const [[a,b],[,d]] = fit.covariance
  const v = a+2*upMs*b+upMs*upMs*d
  return {usMs:fit.c0Ms+fit.s*upMs,sigmaMs:Math.sqrt(Math.max(0,v)),extrapolated:upMs<fit.upRangeMs[0]||upMs>fit.upRangeMs[1]}
}

// ---------------------------------------------------------------------------------------------------------------------
// 3. Covariance, standard errors and confidence intervals.

export interface FitStatistics {
  standardErrorC0Ms:number
  standardErrorS:number
  /** corr(c0, s), −1…1; NaN when c0 is fixed or the covariance is unknown. */
  correlation:number
  dof:number
  /** Reduced chi², NaN when dof is 0. With known σ a value far from 1 means σ or the model is wrong. */
  reducedChi2:number
  /** P(χ² ≥ chi2 | dof): goodness of fit; NaN unless σ is known and dof > 0. */
  goodnessOfFitP:number
}

/** 3. Standard errors, correlation and the goodness-of-fit probability read from a fit's covariance. */
export function fitStatistics(fit:UsUpFit):FitStatistics {
  const [[a,b],[,d]] = fit.covariance
  const se0 = Math.sqrt(a),ses = Math.sqrt(d)
  return {
    standardErrorC0Ms:se0,standardErrorS:ses,correlation:fit.c0Fixed ? NaN : b/(se0*ses),dof:fit.dof,reducedChi2:fit.reducedChi2,
    goodnessOfFitP:fit.sigmaKnown&&fit.dof>0 ? chiSquareSurvival(fit.chi2,fit.dof) : NaN
  }
}

/** Two-sided critical factor for a fit: Student-t(dof) when the covariance is residual-scaled, normal when σ is trusted. */
export function criticalFactor(fit:UsUpFit,level = .95):number {
  if (!(level>0&&level<1)) bad('level must be in (0, 1)')
  const p = .5+level/2
  if (fit.covarianceScale==='sigma') return normalQuantile(p)
  return fit.dof>0 ? studentTQuantile(p,fit.dof) : NaN
}

/** 3. Two-sided confidence intervals for c0 and s at `level` (default 0.95). NaN bounds when the data cannot supply them. */
export function fitConfidenceIntervals(fit:UsUpFit,level = .95):{c0Ms:[number,number],s:[number,number],factor:number} {
  const k = criticalFactor(fit,level)
  const {standardErrorC0Ms:a,standardErrorS:b} = fitStatistics(fit)
  return {c0Ms:[fit.c0Ms-k*a,fit.c0Ms+k*a],s:[fit.s-k*b,fit.s+k*b],factor:k}
}

// ---------------------------------------------------------------------------------------------------------------------
// 4. Residual diagnostics.

export interface ResidualRow {
  index:number
  upMs:number
  usMs:number
  fittedMs:number
  residualMs:number
  /** Residual in units of its σ (σ known) or of the fit's residual scale (σ unknown). */
  standardized:number
  /** Diagonal of the hat matrix. 1 means the point alone fixes a parameter. */
  leverage:number
  /** standardized/√(1−leverage) when σ is known; with residual scaling the externally studentized residual (the residual
   * scale is re-estimated without the point, needs dof ≥ 2). NaN at leverage 1. */
  studentized:number
  /** Cook's distance; NaN at leverage 1. */
  cookDistance:number
  /** Exact leave-one-out prediction error r/(1−h) for fixed weights. */
  looResidualMs:number
}

export interface FitDiagnostics {
  rows:ResidualRow[]
  chi2:number
  dof:number
  goodnessOfFitP:number
  maxAbsStudentized:number
  /** Indices with |studentized| above the limit. */
  flagged:number[]
}

/** 4. Residuals, leverage, studentized residuals and Cook's distance of `fit` against `points`. Weights are the base
 * weights (σ, effective variance at the fitted slope, or caller weights), so a robust fit still shows its outliers. */
export function fitResiduals(points:readonly ShockPoint[],fit:UsUpFit,options:{studentizedLimit?:number}={}):FitDiagnostics {
  const limit = options.studentizedLimit ?? 3
  const d = prepare(points,{fixedC0Ms:fit.c0Fixed ? fit.c0Ms : undefined})
  const w = weightsAt(d,fit.s,d.upSigma!==null)
  const {X,y} = designOf(d)
  const p = d.fixed ? 1 : 2,n = d.up.length
  const {cov} = wls(X,y,w)
  const fitted = d.up.map(u => fit.c0Ms+fit.s*u)
  const res = d.us.map((v,i) => v-fitted[i])
  const chi2 = res.reduce((s,r,i) => s+w[i]*r*r,0)
  const dof = n-p
  const scale2 = fit.covarianceScale==='residual' ? (dof>0 ? chi2/dof : NaN) : 1
  const rows:ResidualRow[] = res.map((r,i) => {
    let q = 0
    for (let j = 0; j<p; j++) for (let k = 0; k<p; k++) q += X[i][j]*cov[j][k]*X[i][k]
    const h = w[i]*q,z = r*Math.sqrt(w[i]/scale2),oneMinus = 1-h
    const stud = oneMinus>1e-12 ? z/Math.sqrt(oneMinus) : NaN
    // Residual-scaled fits: externally studentized (scale from the other points), which is t-distributed and not capped
    // at (n-1)/√n like the internal form; σ-known fits keep z/√(1-h).
    let ext = stud
    if (fit.covarianceScale==='residual'&&Number.isFinite(stud)) {
      const rest = dof>1 ? (chi2-w[i]*r*r/oneMinus)/(dof-1) : NaN
      ext = rest>0 ? r*Math.sqrt(w[i])/Math.sqrt(rest*oneMinus) : (rest===0&&r!==0 ? Infinity*Math.sign(r) : NaN)
    }
    return {
      index:i,upMs:d.up[i],usMs:d.us[i],fittedMs:fitted[i],residualMs:r,standardized:z,leverage:h,studentized:ext,
      cookDistance:oneMinus>1e-12 ? stud*stud*h/(p*oneMinus) : NaN,looResidualMs:oneMinus>1e-12 ? r/oneMinus : NaN
    }
  })
  const abs = rows.map(r => Math.abs(r.studentized)).filter(Number.isFinite)
  return {
    rows,chi2,dof,goodnessOfFitP:d.sigmaKnown&&dof>0 ? chiSquareSurvival(chi2,dof) : NaN,
    maxAbsStudentized:abs.length ? Math.max(...abs) : NaN,
    flagged:rows.filter(r => Math.abs(r.studentized)>limit).map(r => r.index)
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// 5. Robust fit.

export interface RobustOptions extends FitOptions {
  loss?:'huber'|'bisquare'
  /** Tuning constant: 1.345 (Huber) or 4.685 (bisquare) give 95% efficiency for Gaussian noise. */
  tuning?:number
  /** Fix the residual scale (same units as the standardized residual) instead of the MAD estimate. */
  fixedScale?:number
  maxIterations?:number
  tolerance?:number
}

export interface RobustFit extends UsUpFit {
  /** Final IRLS weights in [0, 1], one per point. 0 means the bisquare loss ignored the point. */
  robustWeights:number[]
  scaleEstimate:number
  iterations:number
  converged:boolean
  /** Points with robust weight below 0.5. */
  outliers:number[]
}

function psi(u:number,loss:'huber'|'bisquare',k:number):number {
  if (loss==='huber') return Math.max(-k,Math.min(k,u))
  const r = u/k
  return Math.abs(r)<1 ? u*(1-r*r)**2 : 0
}
function psiPrime(u:number,loss:'huber'|'bisquare',k:number):number {
  if (loss==='huber') return Math.abs(u)<k ? 1 : 0
  const r2 = (u/k)**2
  return r2<1 ? (1-r2)*(1-5*r2) : 0
}
import {requireMedian} from '../../perf/stats'
const centralValue=(a:number[])=>requireMedian(a,{even:'mean'})

/** 5. Robust fit by iteratively reweighted least squares: Huber, or Tukey bisquare started from the converged Huber fit.
 * The scale is 1.4826·MAD of the standardized residuals (or `fixedScale`); covariance is Huber's H1 estimator
 * (residual-scaled, κ² E[ψ²]/E[ψ']² · (XᵀWX)⁻¹ ). Outliers keep their place in `robustWeights`; the input is untouched.
 * With few points the covariance is only indicative. */
export function robustFitUsUp(points:readonly ShockPoint[],options:RobustOptions={}):RobustFit {
  const d = prepare(points,options)
  const loss = options.loss ?? 'huber'
  const k = options.tuning ?? (loss==='huber' ? 1.345 : 4.685)
  if (!(k>0&&Number.isFinite(k))) bad('tuning must be finite and > 0')
  if (options.fixedScale!==undefined&&!(options.fixedScale>0&&Number.isFinite(options.fixedScale))) bad('fixedScale must be finite and > 0')
  const maxIter = options.maxIterations ?? 200,tol = options.tolerance ?? 1e-12
  const {X,y} = designOf(d)
  const p = d.fixed ? 1 : 2,n = d.up.length
  const effective = (options.effectiveVariance ?? d.upSigma!==null)&&d.upSigma!==null
  const slope = (s:Solved) => d.fixed ? s.beta[0] : s.beta[1]
  let sol = wls(X,y,weightsAt(d,0,false))
  let omega = new Array(n).fill(1) as number[]
  let scale = 1,iterations = 0,converged = false
  const floor = 1e-12*Math.max(...d.us.map(Math.abs))
  const run = (l:'huber'|'bisquare',kk:number) => {
    converged = false
    for (let it = 0; it<maxIter; it++) {
      iterations++
      const wb = weightsAt(d,slope(sol),effective)
      const e = sol.residuals.map((r,i) => r*Math.sqrt(wb[i]))
      const centre=centralValue(e)
      scale = options.fixedScale ?? Math.max(1.4826*centralValue(e.map(v => Math.abs(v-centre))),floor*Math.sqrt(Math.max(...wb)))
      omega = e.map(v => {
        const u = v/scale
        if (Math.abs(u)<1e-12) return 1
        return psi(u,l,kk)/u
      })
      const next = wls(X,y,wb.map((v,i) => v*omega[i]))
      const delta = Math.max(...next.beta.map((b,j) => Math.abs(b-sol.beta[j])/(1e-300+Math.abs(b)+Math.abs(sol.beta[j]))))
      sol = next
      if (delta<tol) { converged = true; break }
    }
  }
  if (loss==='bisquare') run('huber',1.345)
  run(loss,k)
  const wb = weightsAt(d,slope(sol),effective)
  const base = wls(X,y,wb)
  const e = sol.residuals.map((r,i) => r*Math.sqrt(wb[i]))
  const chi2 = e.reduce((s,v) => s+v*v,0)
  const dof = n-p
  const u = e.map(v => v/scale),ps = u.map(v => psi(v,loss,k)),pp = u.map(v => psiPrime(v,loss,k))
  const m = pp.reduce((s,v) => s+v,0)/n
  const vpp = pp.reduce((s,v) => s+(v-m)**2,0)/n
  const kappa = 1+p*vpp/(n*m*m)
  const eps2 = ps.reduce((s,v) => s+v*v,0)/dof
  const factor = dof>0&&m>0 ? kappa*kappa*scale*scale*eps2/(m*m) : NaN
  const cov = base.cov.map(r => r.map(v => v*factor))
  const fit:UsUpFit = pack(d,{...sol,cov:base.cov,chi2},'residual',loss,options.provenance)
  fit.covariance = d.fixed ? [[0,0],[0,cov[0][0]]] : [[cov[0][0],cov[0][1]],[cov[1][0],cov[1][1]]]
  return {...fit,robustWeights:omega.slice(),scaleEstimate:scale,iterations,converged,outliers:omega.map((v,i) => v<.5 ? i : -1).filter(i => i>=0)}
}

// ---------------------------------------------------------------------------------------------------------------------
// 6. Leave-one-out.

export interface LeaveOneOutOptions extends FitOptions {
  method?:'wls'|'huber'|'bisquare'
}

export interface LeaveOneOutRow {
  index:number
  c0Ms:number
  s:number
  /** Full-fit minus leave-out parameter (DFBETA in physical units). */
  dfbetaC0Ms:number
  dfbetaS:number
  predictedUsMs:number
  /** Measured minus predicted shock speed at the omitted point. */
  residualMs:number
  /** σ of that prediction error: refit line uncertainty plus the point's own noise. NaN if the refit has no dof and no σ. */
  predictionSigmaMs:number
  z:number
}

export interface LeaveOneOutResult {
  full:UsUpFit
  rows:LeaveOneOutRow[]
  /** Σ residual² (prediction error sum of squares). */
  press:number
  rmsPredictionMs:number
  /** Point whose removal moves s most, in units of the full fit's standard error of s (NaN when unknown). */
  mostInfluentialIndex:number
  c0RangeMs:[number,number]
  sRange:[number,number]
}

/** 6. Refit with every point omitted in turn and predict it. The full fit and every refit use the same options and
 * method. Needs at least one more point than free parameters. */
export function leaveOneOut(points:readonly ShockPoint[],options:LeaveOneOutOptions={}):LeaveOneOutResult {
  const method = options.method ?? 'wls'
  const {method:_m,...fitOptions} = options
  void _m
  const fitter = (pts:readonly ShockPoint[]):UsUpFit => method==='wls' ? fitLinearUsUp(pts,fitOptions) : robustFitUsUp(pts,{...fitOptions,loss:method})
  const free = options.fixedC0Ms!==undefined ? 1 : 2
  assertShockData(points,{minPoints:free+1})
  const full = fitter(points)
  const rows:LeaveOneOutRow[] = points.map((pt,i) => {
    const rest = points.filter((_,j) => j!==i)
    const f = fitter(rest)
    const pr = predictShockSpeed(f,pt.upMs)
    const noise = pt.usSigmaMs!==undefined ? pt.usSigmaMs**2 : f.reducedChi2/(pt.weight ?? 1)
    const sigma = Math.sqrt(pr.sigmaMs**2+noise)
    const residual = pt.usMs-pr.usMs
    return {index:i,c0Ms:f.c0Ms,s:f.s,dfbetaC0Ms:full.c0Ms-f.c0Ms,dfbetaS:full.s-f.s,predictedUsMs:pr.usMs,residualMs:residual,predictionSigmaMs:sigma,z:residual/sigma}
  })
  const press = rows.reduce((s,r) => s+r.residualMs**2,0)
  const seS = Math.sqrt(full.covariance[1][1])
  let best = -1,bestV = -1
  rows.forEach((r,i) => { const v = Math.abs(r.dfbetaS)/seS; if (v>bestV||best<0) { best = i; bestV = v } })
  return {
    full,rows,press,rmsPredictionMs:Math.sqrt(press/rows.length),mostInfluentialIndex:Number.isFinite(bestV) ? best : -1,
    c0RangeMs:[Math.min(...rows.map(r => r.c0Ms)),Math.max(...rows.map(r => r.c0Ms))],
    sRange:[Math.min(...rows.map(r => r.s)),Math.max(...rows.map(r => r.s))]
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// 7. Uncertainty propagation to the Hugoniot.

export interface HugoniotUncertaintyOptions {
  /** 1σ of the reference density, kg/m³ (default 0: rho0 taken as exact). */
  rho0SigmaKgM3?:number
  /** Two-sided interval level (default 0.95). */
  level?:number
}

export interface HugoniotPoint {
  upMs:number
  shockSpeedMs:number
  pressurePa:number
  densityKgM3:number
  /** ρ/ρ0. */
  compression:number
  /** ½ up², exact: the particle speed is the independent variable and carries no calibration uncertainty. */
  energyJkg:number
  sigma:{shockSpeedMs:number,pressurePa:number,densityKgM3:number,compression:number}
  intervals:{shockSpeedMs:[number,number],pressurePa:[number,number],densityKgM3:[number,number]}
  /** True when `upMs` is outside the particle-speed range the fit was calibrated on. */
  extrapolated:boolean
}

function quadForm(g:readonly number[],S:readonly (readonly number[])[]):number {
  let v = 0
  for (let i = 0; i<g.length; i++) for (let j = 0; j<g.length; j++) v += g[i]*S[i][j]*g[j]
  return Math.max(0,v)
}

function checkRho0(rho0:number,sigma:number|undefined):number {
  if (!(finite(rho0)&&rho0>0)) bad('rho0KgM3 must be finite and > 0')
  if (sigma!==undefined&&!(finite(sigma)&&sigma>=0)) bad('rho0SigmaKgM3 must be finite and >= 0')
  return sigma ?? 0
}

function hugoniotCore(c0:number,s:number,rho0:number,up:number):{us:number,p:number,rho:number,den:number} {
  const us = c0+s*up,den = us-up
  if (!(den>0)) bad('particle speed reaches the shock speed: infinite compression')
  return {us,p:rho0*us*up,rho:rho0*us/den,den}
}

/** 7. Propagate the covariance of (c0, s) and the optional σ of ρ0 to the principal Hugoniot by first-order (delta
 * method) error propagation. For each particle speed returns Us, p = ρ0·Us·up, ρ = ρ0·Us/(Us−up) and ½up² with standard
 * deviations and two-sided intervals (Student-t for residual-scaled fits, normal for σ-scaled). First order is
 * accurate where the relative uncertainty is small; near the compression singularity use `hugoniotMonteCarlo`. */
export function hugoniotUncertainty(fit:UsUpFit,rho0KgM3:number,upMs:number|readonly number[],options:HugoniotUncertaintyOptions={}):HugoniotPoint[] {
  const sr = checkRho0(rho0KgM3,options.rho0SigmaKgM3)
  const k = criticalFactor(fit,options.level ?? .95)
  const S = [[fit.covariance[0][0],fit.covariance[0][1],0],[fit.covariance[1][0],fit.covariance[1][1],0],[0,0,sr*sr]]
  const ups = typeof upMs==='number' ? [upMs] : upMs
  return ups.map(up => {
    if (!(finite(up)&&up>=0)) bad('particle speed must be finite and >= 0')
    const {us,p,rho,den} = hugoniotCore(fit.c0Ms,fit.s,rho0KgM3,up)
    // Gradients over (c0, s, ρ0).
    const gUs = [1,up,0]
    const gP = [rho0KgM3*up,rho0KgM3*up*up,us*up]
    const dRhoDUs = -rho0KgM3*up/(den*den)
    const gRho = [dRhoDUs,dRhoDUs*up,us/den]
    const sUs = Math.sqrt(quadForm(gUs,S)),sP = Math.sqrt(quadForm(gP,S)),sRho = Math.sqrt(quadForm(gRho,S))
    const gEta = gRho.map((v,i) => i===2 ? (v*rho0KgM3-rho)/(rho0KgM3*rho0KgM3) : v/rho0KgM3)
    return {
      upMs:up,shockSpeedMs:us,pressurePa:p,densityKgM3:rho,compression:rho/rho0KgM3,energyJkg:.5*up*up,
      sigma:{shockSpeedMs:sUs,pressurePa:sP,densityKgM3:sRho,compression:Math.sqrt(quadForm(gEta,S))},
      intervals:{shockSpeedMs:[us-k*sUs,us+k*sUs],pressurePa:[p-k*sP,p+k*sP],densityKgM3:[rho-k*sRho,rho+k*sRho]},
      extrapolated:up<fit.upRangeMs[0]||up>fit.upRangeMs[1]
    }
  })
}

export interface MonteCarloOptions extends HugoniotUncertaintyOptions {
  samples?:number
  seed?:number
}

export interface HugoniotSample {
  upMs:number
  /** Sample mean, standard deviation and central interval (percentiles) of each quantity. */
  shockSpeedMs:{mean:number,std:number,interval:[number,number]}
  pressurePa:{mean:number,std:number,interval:[number,number]}
  densityKgM3:{mean:number,std:number,interval:[number,number]}
  /** Draws discarded because Us ≤ up (infinite compression). */
  rejected:number
  samples:number
}

function percentile(sorted:number[],q:number):number {
  if (!sorted.length) return NaN
  const x = q*(sorted.length-1),i = Math.floor(x),f = x-i
  return i+1<sorted.length ? sorted[i]*(1-f)+sorted[i+1]*f : sorted[i]
}

/** 7. Seeded Monte Carlo propagation: draws (c0, s) from the fit's covariance (a multivariate Student-t with `dof` degrees
 * of freedom for residual-scaled fits, normal otherwise) and ρ0 from N(ρ0, σ²), returning moments and percentile intervals
 * of Us, p and ρ. Same seed, same numbers. Cross-checks `hugoniotUncertainty` where the response is nonlinear. */
export function hugoniotMonteCarlo(fit:UsUpFit,rho0KgM3:number,upMs:number|readonly number[],options:MonteCarloOptions={}):HugoniotSample[] {
  const sr = checkRho0(rho0KgM3,options.rho0SigmaKgM3)
  const level = options.level ?? .95
  if (!(level>0&&level<1)) bad('level must be in (0, 1)')
  const N = options.samples ?? 4000
  if (!(Number.isInteger(N)&&N>=10)) bad('samples must be an integer >= 10')
  if (fit.covariance.some(r => r.some(v => !Number.isFinite(v)))) bad('covariance is not known: cannot sample')
  const [[a,b],[,d]] = fit.covariance
  const l11 = Math.sqrt(a),l21 = l11>0 ? b/l11 : 0,l22 = Math.sqrt(Math.max(0,d-l21*l21))
  const rand = mulberry32(options.seed ?? 1)
  const normal = () => Math.sqrt(-2*Math.log(Math.max(rand(),1e-300)))*Math.cos(2*Math.PI*rand())
  const student = fit.covarianceScale==='residual'&&fit.dof>0&&fit.dof<=500
  const ups = typeof upMs==='number' ? [upMs] : upMs
  for (const u of ups) if (!(finite(u)&&u>=0)) bad('particle speed must be finite and >= 0')
  const draws:{c0:number,s:number,r:number}[] = []
  for (let i = 0; i<N; i++) {
    const z1 = normal(),z2 = normal()
    let g = 1
    if (student) { let c = 0; for (let j = 0; j<fit.dof; j++) { const z = normal(); c += z*z } g = Math.sqrt(c/fit.dof) }
    draws.push({c0:fit.c0Ms+l11*z1/g,s:fit.s+(l21*z1+l22*z2)/g,r:rho0KgM3+sr*normal()})
  }
  const lo = (1-level)/2,hi = 1-lo
  const summary = (v:number[]) => {
    const m = v.reduce((s,x) => s+x,0)/v.length
    const sorted = v.slice().sort((x,y) => x-y)
    return {mean:m,std:Math.sqrt(v.reduce((s,x) => s+(x-m)**2,0)/Math.max(1,v.length-1)),interval:[percentile(sorted,lo),percentile(sorted,hi)] as [number,number]}
  }
  return ups.map(up => {
    const us:number[] = [],p:number[] = [],rho:number[] = []
    let rejected = 0
    for (const x of draws) {
      const den = x.c0+x.s*up-up
      if (!(den>0)||!(x.r>0)) { rejected++; continue }
      const u = x.c0+x.s*up
      us.push(u); p.push(x.r*u*up); rho.push(x.r*u/den)
    }
    return {upMs:up,shockSpeedMs:summary(us),pressurePa:summary(p),densityKgM3:summary(rho),rejected,samples:N}
  })
}

// ---------------------------------------------------------------------------------------------------------------------
// 8. Derived material features.

export interface Quantity {value:number,sigma:number}

export interface DerivedFeatures {
  /** Bulk sound speed c0 (the zero-pressure intercept of the linear relation), m/s. */
  bulkSoundSpeedMs:Quantity
  /** K0 = ρ0 c0², Pa. */
  bulkModulusPa:Quantity
  /** Limiting compression ρ/ρ0 = s/(s−1) of the linear model as up → ∞ (Infinity for s ≤ 1). A property of the extrapolated
   * line, far outside any data; not a physical limit. */
  asymptoticCompression:Quantity
}

/** 8. Bulk sound speed, bulk modulus and the asymptotic compression of the calibrated relation, with first-order σ. */
export function derivedFeatures(fit:UsUpFit,rho0KgM3:number,options:{rho0SigmaKgM3?:number} = {}):DerivedFeatures {
  const sr = checkRho0(rho0KgM3,options.rho0SigmaKgM3)
  const c0 = fit.c0Ms,s = fit.s
  const K = rho0KgM3*c0*c0
  const gK = [2*rho0KgM3*c0,c0*c0]
  const sK = Math.sqrt(quadForm(gK,[[fit.covariance[0][0],0],[0,sr*sr]]))
  return {
    bulkSoundSpeedMs:{value:c0,sigma:Math.sqrt(fit.covariance[0][0])},
    bulkModulusPa:{value:K,sigma:sK},
    asymptoticCompression:s>1 ? {value:s/(s-1),sigma:Math.abs(1/((s-1)**2))*Math.sqrt(fit.covariance[1][1])} : {value:Infinity,sigma:NaN}
  }
}

export interface PressureInversion {
  upMs:number
  shockSpeedMs:number
  densityKgM3:number
  sigmaUpMs:number
  sigmaShockSpeedMs:number
}

/** 8. Particle speed (and Us, ρ) that produces a given shock pressure: the positive root of ρ0(c0+s·up)·up = p, evaluated in
 * the cancellation-free form up = 2p/(ρ0(c0+√(c0²+4sp/ρ0))). σ by implicit differentiation of that relation. */
export function particleSpeedFromPressure(fit:UsUpFit,rho0KgM3:number,pressurePa:number,options:{rho0SigmaKgM3?:number} = {}):PressureInversion {
  const sr = checkRho0(rho0KgM3,options.rho0SigmaKgM3)
  if (!(finite(pressurePa)&&pressurePa>=0)) bad('pressure must be finite and >= 0')
  const {c0Ms:c0,s} = fit
  const disc = c0*c0+4*s*pressurePa/rho0KgM3
  if (!(disc>=0)) bad('pressure not reachable: negative discriminant')
  const up = 2*pressurePa/(rho0KgM3*(c0+Math.sqrt(disc))),us = c0+s*up,den = us-up
  if (!(den>0)) bad('particle speed reaches the shock speed: infinite compression')
  const dF = rho0KgM3*(c0+2*s*up)
  const grad = [-rho0KgM3*up/dF,-rho0KgM3*up*up/dF,-us*up/dF]
  const S = [[fit.covariance[0][0],fit.covariance[0][1],0],[fit.covariance[1][0],fit.covariance[1][1],0],[0,0,sr*sr]]
  const sUp = Math.sqrt(quadForm(grad,S))
  const gUs = [1+s*grad[0],up+s*grad[1],s*grad[2]]
  return {upMs:up,shockSpeedMs:us,densityKgM3:rho0KgM3*us/den,sigmaUpMs:sUp,sigmaShockSpeedMs:Math.sqrt(quadForm(gUs,S))}
}

/** 8. The calibrated relation as a `mieGruneisen` EOS for `eos.ts`. The Grüneisen parameter is not measurable from Us-up
 * data, so `gamma0` (and optionally `q`) must come from the caller; nothing is defaulted. Throws RangeError from
 * `validateEOS` for unphysical constants (e.g. s < 0). */
export function toMieGruneisenEOS(fit:UsUpFit,rho0KgM3:number,gamma0:number,q?:number):ImpactEOS {
  if (!finite(gamma0)) bad('gamma0 must be supplied by the caller and be finite')
  return validateEOS({kind:'mieGruneisen',rho0KgM3,c0Ms:fit.c0Ms,s:fit.s,gamma0,...(q===undefined ? {} : {q})})
}

// ---------------------------------------------------------------------------------------------------------------------
// 9. Planar impedance matching.

export interface ImpactMaterial {
  fit:UsUpFit
  rho0KgM3:number
  rho0SigmaKgM3?:number
}

export interface ImpedanceMatch {
  /** Particle speed jump in the target and in the flyer (flyer: v − target), m/s. */
  targetParticleSpeedMs:number
  flyerParticleSpeedMs:number
  pressurePa:number
  targetShockSpeedMs:number
  flyerShockSpeedMs:number
  targetDensityKgM3:number
  flyerDensityKgM3:number
  sigma:{targetParticleSpeedMs:number,pressurePa:number,targetShockSpeedMs:number}
  /** Relative pressure mismatch of the two Hugoniots at the solution (≈ 1e-16). */
  pressureMismatch:number
  targetExtrapolated:boolean
  flyerExtrapolated:boolean
}

/** 9. Planar symmetric-geometry impact of a flyer at `impactSpeedMs` onto a target at rest: the particle speed that makes
 * the flyer and target Hugoniot pressures equal. Closed-form quadratic root, then first-order σ by implicit differentiation
 * over both fits, both densities and the impact speed (`impactSpeedSigmaMs`, default 0). The two fits are assumed independent. */
export function impedanceMatch(flyer:ImpactMaterial,target:ImpactMaterial,impactSpeedMs:number,impactSpeedSigmaMs = 0):ImpedanceMatch {
  const v = impactSpeedMs
  if (!(finite(v)&&v>0)) bad('impact speed must be finite and > 0')
  if (!(finite(impactSpeedSigmaMs)&&impactSpeedSigmaMs>=0)) bad('impactSpeedSigmaMs must be finite and >= 0')
  const rf = flyer.rho0KgM3,rt = target.rho0KgM3
  const srf = checkRho0(rf,flyer.rho0SigmaKgM3),srt = checkRho0(rt,target.rho0SigmaKgM3)
  const {c0Ms:cf,s:sf} = flyer.fit,{c0Ms:ct,s:st} = target.fit
  const a = rt*st-rf*sf,b = rt*ct+2*rf*sf*v+rf*cf,C = rf*v*(cf+sf*v)
  const disc = b*b+4*a*C
  if (!(C>0)||!(disc>=0)||!(b>0)) bad('no impedance-match solution for these materials')
  const u = 2*C/(b+Math.sqrt(disc)),w = v-u
  if (!(u>0&&w>0)) bad('impedance-match root lies outside (0, impact speed)')
  const Ust = ct+st*u,Usf = cf+sf*w
  if (!(Ust>u)||!(Usf>w)) bad('shock speed does not exceed particle speed')
  const p = rt*Ust*u,pf = rf*Usf*w
  const dG = rt*(ct+2*st*u)+rf*(cf+2*sf*w)
  // θ = (c_t, s_t, ρ_t, c_f, s_f, ρ_f, v)
  const dGdTheta = [rt*u,rt*u*u,Ust*u,-rf*w,-rf*w*w,-Usf*w,-rf*(cf+2*sf*w)]
  const du = dGdTheta.map(g => -g/dG)
  const dpDirect = [rt*u,rt*u*u,Ust*u,0,0,0,0]
  const dp = du.map((g,i) => dpDirect[i]+rt*(ct+2*st*u)*g)
  const dUs = du.map((g,i) => (i===0 ? 1 : i===1 ? u : 0)+st*g)
  const S:number[][] = Array.from({length:7},() => new Array(7).fill(0))
  S[0][0] = target.fit.covariance[0][0]; S[0][1] = S[1][0] = target.fit.covariance[0][1]; S[1][1] = target.fit.covariance[1][1]
  S[2][2] = srt*srt
  S[3][3] = flyer.fit.covariance[0][0]; S[3][4] = S[4][3] = flyer.fit.covariance[0][1]; S[4][4] = flyer.fit.covariance[1][1]
  S[5][5] = srf*srf
  S[6][6] = impactSpeedSigmaMs**2
  return {
    targetParticleSpeedMs:u,flyerParticleSpeedMs:w,pressurePa:p,targetShockSpeedMs:Ust,flyerShockSpeedMs:Usf,
    targetDensityKgM3:rt*Ust/(Ust-u),flyerDensityKgM3:rf*Usf/(Usf-w),
    sigma:{targetParticleSpeedMs:Math.sqrt(quadForm(du,S)),pressurePa:Math.sqrt(quadForm(dp,S)),targetShockSpeedMs:Math.sqrt(quadForm(dUs,S))},
    pressureMismatch:Math.abs(p-pf)/p,
    targetExtrapolated:u<target.fit.upRangeMs[0]||u>target.fit.upRangeMs[1],
    flyerExtrapolated:w<flyer.fit.upRangeMs[0]||w>flyer.fit.upRangeMs[1]
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// 10. Model adequacy: is a straight line enough?

export interface QuadraticUsUp {
  /** Us = c0 + s·up + q·up². q in 1/(m/s) = s/m. */
  c0Ms:number
  s:number
  q:number
  covariance:number[][]
  chi2:number
  dof:number
}

export interface ModelComparison {
  n:number
  linear:{chi2:number,dof:number,aic:number,bic:number}
  /** null when there are too few points to fit three parameters. */
  quadratic:(QuadraticUsUp&{aic:number,bic:number})|null
  test:'chi2'|'F'|'none'
  statistic:number
  /** P-value for "the curvature term is zero"; NaN when no test is possible. */
  pValue:number
  alpha:number
  preferred:'linear'|'quadratic'|'undetermined'
  reason:string
}

/** 10. Compare Us = c0 + s·up with the quadratic Us = c0 + s·up + q·up². With known σ the test is Δχ² against χ²₁ (AIC and
 * BIC in χ² form); otherwise the F test with the quadratic residual variance (AICc-free ln form, BIC). The linear model is
 * kept unless the p-value is below `alpha` (default 0.05). Needs 4 points without σ (3 with σ) for a verdict. A low
 * p-value says the line is rejected, not that the quadratic is physical, and extrapolation of either is outside the data. */
export function compareUsUpModels(points:readonly ShockPoint[],options:{alpha?:number} = {}):ModelComparison {
  const alpha = options.alpha ?? .05
  if (!(alpha>0&&alpha<1)) bad('alpha must be in (0, 1)')
  const d = prepare(points,{})
  const w = weightsAt(d,0,false),n = d.up.length
  const lin = wls(d.up.map(u => [1,u]),d.us,w)
  const floor = 1e-20*d.us.reduce((s,v,i) => s+w[i]*v*v,0)
  const info = (chi2:number,k:number) => d.sigmaKnown
    ? {aic:chi2+2*k,bic:chi2+k*Math.log(n)}
    : {aic:chi2>floor ? n*Math.log(chi2/n)+2*k : -Infinity,bic:chi2>floor ? n*Math.log(chi2/n)+k*Math.log(n) : -Infinity}
  const linear = {chi2:lin.chi2,dof:n-2,...info(lin.chi2,2)}
  const minN = d.sigmaKnown ? 3 : 4
  if (n<minN) {
    return {n,linear,quadratic:null,test:'none',statistic:NaN,pValue:NaN,alpha,preferred:'undetermined',
      reason:`need at least ${minN} points to test curvature, got ${n}`}
  }
  let quad:Solved
  try { quad = wls(d.up.map(u => [1,u,u*u]),d.us,w) } catch { return {n,linear,quadratic:null,test:'none',statistic:NaN,pValue:NaN,alpha,preferred:'undetermined',reason:'quadratic design is degenerate for these particle speeds'} }
  const dofQ = n-3
  const scale = d.sigmaKnown ? 1 : (dofQ>0 ? quad.chi2/dofQ : NaN)
  const cov = quad.cov.map(r => r.map(v => v*scale))
  const quadratic = {c0Ms:quad.beta[0],s:quad.beta[1],q:quad.beta[2],covariance:cov,chi2:quad.chi2,dof:dofQ,...info(quad.chi2,3)}
  const delta = Math.max(0,lin.chi2-quad.chi2)
  let test:'chi2'|'F' = d.sigmaKnown ? 'chi2' : 'F',statistic:number,p:number
  if (delta<=floor) { statistic = 0; p = 1 }
  else if (d.sigmaKnown) { statistic = delta; p = chiSquareSurvival(delta,1) }
  else if (quad.chi2<=floor) { statistic = Infinity; p = 0 }
  else { statistic = delta/(quad.chi2/dofQ); p = fSurvival(statistic,1,dofQ) }
  const preferred = p<alpha ? 'quadratic' : 'linear'
  return {
    n,linear,quadratic,test,statistic,pValue:p,alpha,preferred,
    reason:preferred==='quadratic' ? `curvature significant (p = ${p.toExponential(2)} < ${alpha})` : `no significant curvature (p = ${p.toPrecision(3)} ≥ ${alpha})`
  }
}
