import {expect,test} from 'bun:test'
import {mulberry32} from '../../src/core/random'
import {linearUsUpState,hugoniotState,validateEOS} from '../../src/physics/impact/eos'
import {
  assertShockData,chiSquareSurvival,compareUsUpModels,criticalFactor,derivedFeatures,fSurvival,fitConfidenceIntervals,fitLinearUsUp,
  fitResiduals,fitStatistics,hugoniotMonteCarlo,hugoniotUncertainty,impedanceMatch,leaveOneOut,normalizeUsUpFit,normalQuantile,
  particleSpeedFromPressure,predictShockSpeed,robustFitUsUp,shockDataIssues,studentTQuantile,toMieGruneisenEOS,usUpFitIssues,
  type ShockPoint,type UsUpFit
} from '../../src/physics/impact/calibration'

// Every number below is a synthetic constant chosen for the test, not material data.
const T = {rho0:3000,c0:4000,s:1.5}
const UPS = [800,1200,1700,2200,2800,3400,4000,4600]
const rel = (a:number,b:number) => Math.abs(a-b)/Math.max(Math.abs(a),Math.abs(b),1e-300)
const gauss = (rand:()=>number) => Math.sqrt(-2*Math.log(Math.max(rand(),1e-300)))*Math.cos(2*Math.PI*rand())
const exact = (ups = UPS,c0 = T.c0,s = T.s):ShockPoint[] => ups.map(u => ({upMs:u,usMs:c0+s*u}))
function noisy(rand:()=>number,sigma:number|((u:number)=>number),ups = UPS,withSigma = true,c0 = T.c0,s = T.s):ShockPoint[] {
  return ups.map(u => {
    const sg = typeof sigma==='number' ? sigma : sigma(u)
    return {upMs:u,usMs:c0+s*u+sg*gauss(rand),...(withSigma ? {usSigmaMs:sg} : {})}
  })
}
/** Independent closed-form weighted line fit. */
function closed(pts:{x:number,y:number,w:number}[]) {
  let S = 0,Sx = 0,Sy = 0,Sxx = 0,Sxy = 0
  for (const {x,y,w} of pts) { S += w; Sx += w*x; Sy += w*y; Sxx += w*x*x; Sxy += w*x*y }
  const D = S*Sxx-Sx*Sx
  return {c0:(Sxx*Sy-Sx*Sxy)/D,s:(S*Sxy-Sx*Sy)/D,cov:[[Sxx/D,-Sx/D],[-Sx/D,S/D]],S,Sx,Sxx}
}

// 1. validation and storage
test('shockDataIssues names every problem, assertShockData throws and good data passes',() => {
  expect(shockDataIssues(exact())).toEqual([])
  const bads:[ShockPoint[],string][] = [
    [[],'at least 2'],
    [[{upMs:1000,usMs:5000}],'at least 2'],
    [[{upMs:1000,usMs:5000},{upMs:1000,usMs:5100}],'all particle speeds are equal'],
    [[{upMs:-1,usMs:5000},{upMs:1000,usMs:5100}],'upMs must be finite and > 0'],
    [[{upMs:1000,usMs:900},{upMs:2000,usMs:5100}],'must exceed upMs'],
    [[{upMs:1000,usMs:5000,usSigmaMs:0},{upMs:2000,usMs:5100,usSigmaMs:5}],'usSigmaMs must be finite and > 0'],
    [[{upMs:1000,usMs:5000,usSigmaMs:5},{upMs:2000,usMs:5100}],'for every point or for none'],
    [[{upMs:1000,usMs:5000,upSigmaMs:5},{upMs:2000,usMs:5100,upSigmaMs:5}],'upSigmaMs needs usSigmaMs'],
    [[{upMs:1000,usMs:5000,usSigmaMs:5,weight:2},{upMs:2000,usMs:5100,usSigmaMs:5,weight:2}],'cannot be combined'],
    [[{upMs:1000,usMs:5000,weight:-1},{upMs:2000,usMs:5100}],'weight must be'],
    [[{upMs:NaN,usMs:5000},{upMs:2000,usMs:5100}],'upMs must be finite']
  ]
  for (const [pts,text] of bads) {
    expect(shockDataIssues(pts).join('|')).toContain(text)
    expect(() => assertShockData(pts)).toThrow(RangeError)
    expect(() => fitLinearUsUp(pts)).toThrow(RangeError)
  }
  expect(shockDataIssues([{upMs:1000,usMs:5000}],{minPoints:1})).toEqual([])
})

test('fit record round-trips through JSON, including zero degrees of freedom, and rejects damaged records',() => {
  const full = fitLinearUsUp(noisy(mulberry32(5),20),{provenance:'synthetic test series'})
  expect(usUpFitIssues(full)).toEqual([])
  const back = normalizeUsUpFit(JSON.parse(JSON.stringify(full)))
  expect(back).toEqual(full)
  expect(back).not.toBe(full)
  const two = fitLinearUsUp(exact([1000,3000],4000,1.5).map(p => ({upMs:p.upMs,usMs:p.usMs})))
  expect(two.dof).toBe(0)
  expect(Number.isNaN(two.covariance[0][0])).toBe(true)
  const back2 = normalizeUsUpFit(JSON.parse(JSON.stringify(two)))
  expect(back2).toBeDefined()
  expect(Number.isNaN(back2!.covariance[1][1])).toBe(true)
  const damaged:unknown[] = [
    null,3,{},{...full,kind:'other'},{...full,c0Ms:-1},{...full,s:-0.1},{...full,covariance:[[1,2],[3,4]]},{...full,covariance:[[1,0]]},
    {...full,covariance:[[1,0],[0,-1]]},{...full,n:0},{...full,dof:full.n+1},{...full,chi2:-1},{...full,covarianceScale:'bogus'},
    {...full,upRangeMs:[5,1]},{...full,sigmaKnown:false,covarianceScale:'sigma'},{...full,c0Ms:'4000'},{...full,reducedChi2:null}
  ]
  for (const v of damaged) expect(normalizeUsUpFit(v)).toBeUndefined()
  expect(usUpFitIssues({...full,c0Ms:-5,s:-1}).length).toBe(2)
})

// 2. weighted fit
test('noise-free data recover c0 and s to rounding, with zero chi2 and the right bookkeeping',() => {
  const pts = Object.freeze(exact().map(p => Object.freeze({...p}))) as ShockPoint[]
  const f = fitLinearUsUp(pts)
  expect(rel(f.c0Ms,T.c0)).toBeLessThan(1e-12)
  expect(rel(f.s,T.s)).toBeLessThan(1e-12)
  expect(f.chi2).toBeLessThan(1e-14)
  expect([f.n,f.dof,f.method,f.c0Fixed,f.sigmaKnown,f.covarianceScale]).toEqual([8,6,'wls',false,false,'residual'])
  expect(f.upRangeMs).toEqual([800,4600])
  expect(pts[0].upMs).toBe(800) // frozen input untouched
  const g = fitLinearUsUp(exact(),{fixedC0Ms:T.c0})
  expect(rel(g.s,T.s)).toBeLessThan(1e-12)
  expect(g.c0Fixed).toBe(true)
  expect(g.covariance[0]).toEqual([0,0])
  expect(g.dof).toBe(7)
  expect(fitLinearUsUp(exact([2000]),{fixedC0Ms:T.c0}).dof).toBe(0)
  expect(() => fitLinearUsUp(exact(),{fixedC0Ms:-1})).toThrow(RangeError)
  expect(() => fitLinearUsUp(exact(),{scale:'sigma'})).toThrow(RangeError)
  expect(() => fitLinearUsUp(exact(),{effectiveVariance:true})).toThrow(RangeError)
})

test('weighted fit matches an independent closed-form solution for arbitrary heteroscedastic data',() => {
  const rand = mulberry32(11)
  const pts = noisy(rand,u => 10+u*.02)
  const f = fitLinearUsUp(pts)
  const c = closed(pts.map(p => ({x:p.upMs,y:p.usMs,w:1/p.usSigmaMs!**2})))
  expect(rel(f.c0Ms,c.c0)).toBeLessThan(1e-11)
  expect(rel(f.s,c.s)).toBeLessThan(1e-11)
  expect(rel(f.covariance[0][0],c.cov[0][0])).toBeLessThan(1e-10)
  expect(rel(f.covariance[0][1],c.cov[0][1])).toBeLessThan(1e-10)
  expect(rel(f.covariance[1][1],c.cov[1][1])).toBeLessThan(1e-10)
  expect(f.sigmaKnown).toBe(true)
  expect(f.covarianceScale).toBe('sigma')
  // caller weights without sigmas: same estimator, covariance residual-scaled
  const w = pts.map(p => ({upMs:p.upMs,usMs:p.usMs,weight:1/p.usSigmaMs!**2}))
  const fw = fitLinearUsUp(w)
  expect(rel(fw.s,c.s)).toBeLessThan(1e-11)
  expect(rel(fw.covariance[1][1],c.cov[1][1]*fw.reducedChi2)).toBeLessThan(1e-10)
  // residual scaling on a sigma fit multiplies by the reduced chi2
  const fr = fitLinearUsUp(pts,{scale:'residual'})
  expect(rel(fr.covariance[1][1],f.covariance[1][1]*f.reducedChi2)).toBeLessThan(1e-10)
})

test('effective-variance fit is self-consistent and equals the plain fit when up sigmas vanish',() => {
  const rand = mulberry32(21)
  const pts = noisy(rand,25).map(p => ({...p,upSigmaMs:60}))
  const f = fitLinearUsUp(pts)
  expect(f.method).toBe('effective-variance')
  const c = closed(pts.map(p => ({x:p.upMs,y:p.usMs,w:1/(p.usSigmaMs!**2+f.s**2*60**2)})))
  expect(rel(f.c0Ms,c.c0)).toBeLessThan(1e-10)
  expect(rel(f.s,c.s)).toBeLessThan(1e-10)
  const zero = fitLinearUsUp(pts.map(p => ({...p,upSigmaMs:0})))
  const plain = fitLinearUsUp(pts.map(({upSigmaMs:_u,...p}) => p))
  expect(rel(zero.s,plain.s)).toBeLessThan(1e-12)
  expect(fitLinearUsUp(pts,{effectiveVariance:false}).method).toBe('wls')
})

test('sigma-weighted fits are unbiased with unit pulls, chi2 near dof and honest 68%/95% coverage over 400 seeded series',() => {
  const rand = mulberry32(31)
  let sc0 = 0,sc2 = 0,ss = 0,ss2 = 0,chi = 0,in68 = 0,in95 = 0
  const N = 400
  for (let i = 0; i<N; i++) {
    const f = fitLinearUsUp(noisy(rand,30))
    const st = fitStatistics(f)
    const z0 = (f.c0Ms-T.c0)/st.standardErrorC0Ms,zs = (f.s-T.s)/st.standardErrorS
    sc0 += z0; sc2 += z0*z0; ss += zs; ss2 += zs*zs; chi += f.chi2
    const ci = fitConfidenceIntervals(f,.95),ci68 = fitConfidenceIntervals(f,.6826894921370859)
    if (T.s>=ci.s[0]&&T.s<=ci.s[1]) in95++
    if (T.s>=ci68.s[0]&&T.s<=ci68.s[1]) in68++
  }
  expect(Math.abs(sc0/N)).toBeLessThan(.15)
  expect(Math.abs(ss/N)).toBeLessThan(.15)
  expect(Math.abs(Math.sqrt(sc2/N)-1)).toBeLessThan(.1)
  expect(Math.abs(Math.sqrt(ss2/N)-1)).toBeLessThan(.1)
  expect(Math.abs(chi/N-6)).toBeLessThan(.5)
  expect(in95/N).toBeGreaterThan(.92); expect(in95/N).toBeLessThan(.98)
  expect(in68/N).toBeGreaterThan(.62); expect(in68/N).toBeLessThan(.74)
})

test('weights reduce variance on heteroscedastic data: weighted slope scatter is below the unweighted one',() => {
  const rand = mulberry32(41)
  const sg = (u:number) => 5+u*.03
  let w = 0,uw = 0
  const N = 300
  for (let i = 0; i<N; i++) {
    const pts = noisy(rand,sg)
    w += (fitLinearUsUp(pts).s-T.s)**2
    uw += (fitLinearUsUp(pts.map(({usSigmaMs:_s,...p}) => p)).s-T.s)**2
  }
  expect(Math.sqrt(w/N)).toBeLessThan(Math.sqrt(uw/N))
})

// 3. covariance and intervals
test('standard errors, correlation and goodness of fit follow the closed forms; special functions hit reference values',() => {
  const pts = noisy(mulberry32(51),40)
  const f = fitLinearUsUp(pts),st = fitStatistics(f)
  const c = closed(pts.map(p => ({x:p.upMs,y:p.usMs,w:1/40**2})))
  expect(rel(st.standardErrorC0Ms,Math.sqrt(c.cov[0][0]))).toBeLessThan(1e-10)
  expect(rel(st.standardErrorS,Math.sqrt(c.cov[1][1]))).toBeLessThan(1e-10)
  expect(rel(st.correlation,-c.Sx/Math.sqrt(c.S*c.Sxx))).toBeLessThan(1e-10)
  expect(st.correlation).toBeLessThan(0)
  expect(st.goodnessOfFitP).toBeGreaterThan(0); expect(st.goodnessOfFitP).toBeLessThan(1)
  expect(Number.isNaN(fitStatistics(fitLinearUsUp(exact())).goodnessOfFitP)).toBe(true)
  expect(Number.isNaN(fitStatistics(fitLinearUsUp(exact(),{fixedC0Ms:T.c0})).correlation)).toBe(true)
  expect(rel(normalQuantile(.975),1.959963984540054)).toBeLessThan(1e-9)
  expect(normalQuantile(.5)).toBe(0)
  expect(rel(normalQuantile(.025),-1.959963984540054)).toBeLessThan(1e-9)
  expect(rel(studentTQuantile(.975,5),2.5705818366147395)).toBeLessThan(1e-9)
  expect(rel(studentTQuantile(.975,10),2.2281388519649385)).toBeLessThan(1e-9)
  expect(rel(studentTQuantile(.975,1),12.706204736174698)).toBeLessThan(1e-9)
  expect(rel(studentTQuantile(.975,Infinity),1.959963984540054)).toBeLessThan(1e-9)
  expect(rel(studentTQuantile(.995,3),5.840909309)).toBeLessThan(1e-8)
  expect(rel(chiSquareSurvival(3.841458820694124,1),.05)).toBeLessThan(1e-9)
  expect(rel(chiSquareSurvival(5.991464547107979,2),.05)).toBeLessThan(1e-9)
  expect(rel(chiSquareSurvival(11.070497693516351,5),.05)).toBeLessThan(1e-9)
  expect(rel(fSurvival(4.964602743730711,1,10),.05)).toBeLessThan(1e-9)
  expect(rel(fSurvival(7.708647422,1,4),.05)).toBeLessThan(1e-8)
  expect(chiSquareSurvival(0,3)).toBe(1)
  expect(() => normalQuantile(1)).toThrow(RangeError)
  expect(() => studentTQuantile(.9,0)).toThrow(RangeError)
  expect(rel(criticalFactor(f,.95),1.959963984540054)).toBeLessThan(1e-9)
  expect(criticalFactor(fitLinearUsUp(noisy(mulberry32(1),20,UPS,false)),.95)).toBeGreaterThan(2.4)
  expect(Number.isNaN(criticalFactor(fitLinearUsUp(exact([1000,2000])),.95))).toBe(true)
  expect(() => criticalFactor(f,1)).toThrow(RangeError)
})

test('unknown-sigma fits use Student-t intervals that cover at the nominal rate where normal intervals under-cover',() => {
  const rand = mulberry32(61)
  const N = 500
  let t95 = 0,z95 = 0
  for (let i = 0; i<N; i++) {
    const f = fitLinearUsUp(noisy(rand,50,[1000,2000,3000,4000,4500],false))
    const ci = fitConfidenceIntervals(f,.95)
    if (T.s>=ci.s[0]&&T.s<=ci.s[1]) t95++
    const se = fitStatistics(f).standardErrorS
    if (Math.abs(f.s-T.s)<=1.96*se) z95++
  }
  expect(t95/N).toBeGreaterThan(.92); expect(t95/N).toBeLessThan(.98)
  expect(z95/N).toBeLessThan(t95/N) // dof = 3: the normal interval is too narrow
})

// 4. residual diagnostics
test('leverage, studentized residuals and Cook distance follow the hat-matrix identities and flag a planted outlier',() => {
  const rand = mulberry32(71)
  const pts = noisy(rand,15,UPS,false)
  const f = fitLinearUsUp(pts),dg = fitResiduals(pts,f)
  const n = pts.length,xb = UPS.reduce((a,b) => a+b,0)/n,sxx = UPS.reduce((a,b) => a+(b-xb)**2,0)
  expect(dg.rows.reduce((a,r) => a+r.leverage,0)).toBeCloseTo(2,10)
  dg.rows.forEach((r,i) => expect(rel(r.leverage,1/n+(UPS[i]-xb)**2/sxx)).toBeLessThan(1e-10))
  expect(dg.rows.reduce((a,r) => a+r.residualMs,0)).toBeCloseTo(0,6)
  expect(dg.dof).toBe(6)
  const out = pts.map((p,i) => i===4 ? {...p,usMs:p.usMs+400} : p)
  const fo = fitResiduals(out,fitLinearUsUp(out))
  expect(fo.flagged).toEqual([4])
  expect(fo.rows[4].cookDistance).toBe(Math.max(...fo.rows.map(r => r.cookDistance)))
  expect(fo.maxAbsStudentized).toBeGreaterThan(3)
  // sigma-known fit: standardized residuals are residual/σ, p-value reflects a bad fit
  const sg = noisy(rand,20).map((p,i) => i===2 ? {...p,usMs:p.usMs+300} : p)
  const dsg = fitResiduals(sg,fitLinearUsUp(sg))
  expect(dsg.rows[2].standardized).toBeGreaterThan(5)
  expect(dsg.goodnessOfFitP).toBeLessThan(1e-3)
  // leverage 1: two points fix both parameters
  const two = fitResiduals(exact([1000,3000]),fitLinearUsUp(exact([1000,3000])))
  expect(two.rows.every(r => Number.isNaN(r.studentized))).toBe(true)
})

// 5. robust fit
test('Huber and bisquare fits resist gross outliers where weighted least squares is pulled away',() => {
  const rand = mulberry32(81)
  const base = noisy(rand,12,UPS,false)
  const bad = base.map((p,i) => i===1||i===6 ? {...p,usMs:p.usMs+(i===1 ? 1500 : -1200)} : p)
  const ls = fitLinearUsUp(bad)
  const hub = robustFitUsUp(bad),bis = robustFitUsUp(bad,{loss:'bisquare'})
  const ref = fitLinearUsUp(base)
  expect(hub.method).toBe('huber'); expect(bis.method).toBe('bisquare')
  expect(Math.abs(hub.s-T.s)).toBeLessThan(Math.abs(ls.s-T.s)/2)
  expect(Math.abs(bis.s-T.s)).toBeLessThan(Math.abs(ls.s-T.s)/4)
  expect(Math.abs(bis.s-ref.s)).toBeLessThan(.05)
  expect(bis.outliers).toEqual([1,6])
  expect(bis.robustWeights[1]).toBe(0)
  expect(hub.robustWeights[1]).toBeLessThan(.2)
  expect(hub.robustWeights.filter((_,i) => i!==1&&i!==6).every(w => w>.5)).toBe(true)
  expect(bis.converged).toBe(true); expect(hub.converged).toBe(true)
  expect(bad[1].usMs).toBe(base[1].usMs+1500) // input not rewritten
})

test('robust fit equals the plain fit on exact data and stays close, with a comparable covariance, on clean Gaussian data',() => {
  const e = robustFitUsUp(exact())
  expect(rel(e.s,T.s)).toBeLessThan(1e-9)
  expect(rel(e.c0Ms,T.c0)).toBeLessThan(1e-9)
  expect(e.outliers).toEqual([])
  const rand = mulberry32(91)
  let ratio = 0,count = 0
  for (let i = 0; i<60; i++) {
    const pts = noisy(rand,40,[...UPS,5000,5400,600,1000],false)
    const w = fitLinearUsUp(pts),r = robustFitUsUp(pts)
    expect(Math.abs(r.s-w.s)).toBeLessThan(.08)
    ratio += r.covariance[1][1]/w.covariance[1][1]; count++
  }
  expect(ratio/count).toBeGreaterThan(.7); expect(ratio/count).toBeLessThan(1.5)
  const fixed = robustFitUsUp(exact(),{fixedC0Ms:T.c0})
  expect(fixed.c0Fixed).toBe(true); expect(rel(fixed.s,T.s)).toBeLessThan(1e-9)
  expect(() => robustFitUsUp(exact(),{tuning:0})).toThrow(RangeError)
  expect(() => robustFitUsUp(exact(),{fixedScale:-1})).toThrow(RangeError)
  const sgm = robustFitUsUp(noisy(rand,20,UPS,true))
  expect(sgm.sigmaKnown).toBe(true); expect(sgm.covarianceScale).toBe('residual')
})

// 6. leave-one-out
test('leave-one-out reproduces the analytic hat-matrix shortcut, refits exactly and names the most influential point',() => {
  const pts = noisy(mulberry32(101),20)
  const f = fitLinearUsUp(pts),dg = fitResiduals(pts,f),loo = leaveOneOut(pts)
  expect(loo.rows.length).toBe(8)
  loo.rows.forEach((r,i) => {
    expect(rel(r.residualMs,dg.rows[i].looResidualMs)).toBeLessThan(1e-8)
    const rest = fitLinearUsUp(pts.filter((_,j) => j!==i))
    expect(r.s).toBe(rest.s); expect(r.c0Ms).toBe(rest.c0Ms)
    expect(rel(r.dfbetaS,f.s-rest.s)).toBeLessThan(1e-12)
  })
  expect(loo.press).toBeCloseTo(loo.rows.reduce((a,r) => a+r.residualMs**2,0),6)
  expect(loo.rmsPredictionMs).toBeCloseTo(Math.sqrt(loo.press/8),8)
  expect(loo.sRange[0]).toBeLessThanOrEqual(f.s); expect(loo.sRange[1]).toBeGreaterThanOrEqual(f.s)
  // planted high-leverage outlier at the end dominates
  const hot = pts.map((p,i) => i===7 ? {...p,usMs:p.usMs-500} : p)
  const lh = leaveOneOut(hot)
  expect(lh.mostInfluentialIndex).toBe(7)
  expect(Math.abs(lh.rows[7].z)).toBeGreaterThan(5)
  // unweighted: relative noise from the refit's residual scale
  const un = leaveOneOut(noisy(mulberry32(102),20,UPS,false))
  expect(Number.isFinite(un.rows[0].predictionSigmaMs)).toBe(true)
  expect(leaveOneOut(hot,{method:'bisquare'}).rows.length).toBe(8)
  expect(() => leaveOneOut(exact([1000,2000]))).toThrow(RangeError)
  expect(leaveOneOut(exact(),{fixedC0Ms:T.c0}).full.c0Fixed).toBe(true)
})

test('leave-one-out prediction errors have unit scale over many series (z std ≈ 1)',() => {
  const rand = mulberry32(111)
  let s2 = 0,m = 0
  for (let i = 0; i<150; i++) for (const r of leaveOneOut(noisy(rand,25)).rows) { s2 += r.z*r.z; m++ }
  expect(Math.abs(Math.sqrt(s2/m)-1)).toBeLessThan(.08)
})

// 7. Hugoniot propagation
function fdSigma(fit:UsUpFit,rho0:number,sr:number,up:number,pick:(c0:number,s:number,r:number)=>number):number {
  const th = [fit.c0Ms,fit.s,rho0],g:number[] = []
  for (let j = 0; j<3; j++) {
    const h = Math.abs(th[j])*1e-6,a = th.slice(),b = th.slice()
    a[j] += h; b[j] -= h
    g.push((pick(a[0],a[1],a[2])-pick(b[0],b[1],b[2]))/(2*h))
  }
  const S = [[fit.covariance[0][0],fit.covariance[0][1],0],[fit.covariance[1][0],fit.covariance[1][1],0],[0,0,sr*sr]]
  let v = 0
  for (let i = 0; i<3; i++) for (let j = 0; j<3; j++) v += g[i]*S[i][j]*g[j]
  return Math.sqrt(v)
}

test('Hugoniot propagation equals the linear-Us-up closed form and a finite-difference delta method',() => {
  const fit = fitLinearUsUp(noisy(mulberry32(121),25))
  const out = hugoniotUncertainty(fit,T.rho0,[0,1000,2500,4000,6000],{rho0SigmaKgM3:20})
  for (const o of out) {
    const ref = linearUsUpState(T.rho0,fit.c0Ms,fit.s,o.upMs)
    expect(rel(o.shockSpeedMs,ref.shockSpeedMs)).toBeLessThan(1e-13)
    expect(rel(o.pressurePa,ref.pressurePa)).toBeLessThan(1e-13)
    expect(rel(o.densityKgM3,ref.rhoKgM3)).toBeLessThan(1e-13)
    expect(o.energyJkg).toBe(ref.energyJkg)
    expect(rel(o.compression,ref.rhoKgM3/T.rho0)).toBeLessThan(1e-13)
    const up = o.upMs
    expect(rel(o.sigma.shockSpeedMs,fdSigma(fit,T.rho0,20,up,(c,s) => c+s*up))).toBeLessThan(1e-5)
    expect(rel(o.sigma.pressurePa,fdSigma(fit,T.rho0,20,up,(c,s,r) => r*(c+s*up)*up)) || 0).toBeLessThan(1e-5)
    expect(rel(o.sigma.densityKgM3,fdSigma(fit,T.rho0,20,up,(c,s,r) => r*(c+s*up)/(c+(s-1)*up)))).toBeLessThan(1e-5)
    expect(rel(o.sigma.compression,fdSigma(fit,T.rho0,20,up,(c,s) => (c+s*up)/(c+(s-1)*up))) || 0).toBeLessThan(1e-4)
    expect(o.intervals.pressurePa[0]).toBeLessThanOrEqual(o.pressurePa)
    expect(o.intervals.pressurePa[1]).toBeGreaterThanOrEqual(o.pressurePa)
    expect(o.extrapolated).toBe(up<800||up>4600)
  }
  expect(out[0].sigma.pressurePa).toBe(0) // p = 0 at up = 0 whatever the fit
  expect(out[0].sigma.densityKgM3).toBe(20) // only ρ0 matters at rest
  expect(out[0].sigma.compression).toBe(0)
  // ρ0 sigma enters p exactly: with a perfectly known line only ρ0 contributes
  const sharp:UsUpFit = {...fit,covariance:[[0,0],[0,0]]}
  const only = hugoniotUncertainty(sharp,T.rho0,3000,{rho0SigmaKgM3:30})[0]
  expect(rel(only.sigma.pressurePa,only.shockSpeedMs*3000*30)).toBeLessThan(1e-12)
  expect(hugoniotUncertainty(fit,T.rho0,2000)[0].sigma.pressurePa).toBeGreaterThan(0)
  expect(() => hugoniotUncertainty(fit,0,1000)).toThrow(RangeError)
  expect(() => hugoniotUncertainty(fit,T.rho0,-1)).toThrow(RangeError)
  expect(() => hugoniotUncertainty({...fit,c0Ms:100,s:.2},T.rho0,2000)).toThrow(RangeError) // Us ≤ up
  expect(() => hugoniotUncertainty(fit,T.rho0,1000,{rho0SigmaKgM3:-1})).toThrow(RangeError)
})

test('propagated pressure intervals cover the true Hugoniot at the nominal rate and the Monte Carlo agrees with first order',() => {
  const rand = mulberry32(131)
  const N = 400
  const truth = linearUsUpState(T.rho0,T.c0,T.s,3000)
  let hit = 0,hitRho = 0
  for (let i = 0; i<N; i++) {
    const f = fitLinearUsUp(noisy(rand,30))
    const o = hugoniotUncertainty(f,T.rho0,3000)[0]
    if (truth.pressurePa>=o.intervals.pressurePa[0]&&truth.pressurePa<=o.intervals.pressurePa[1]) hit++
    if (truth.rhoKgM3>=o.intervals.densityKgM3[0]&&truth.rhoKgM3<=o.intervals.densityKgM3[1]) hitRho++
  }
  expect(hit/N).toBeGreaterThan(.92); expect(hit/N).toBeLessThan(.98)
  expect(hitRho/N).toBeGreaterThan(.91); expect(hitRho/N).toBeLessThan(.985)
  const fit = fitLinearUsUp(noisy(mulberry32(132),30))
  const lin = hugoniotUncertainty(fit,T.rho0,[1500,3000,4500],{rho0SigmaKgM3:15})
  const mc = hugoniotMonteCarlo(fit,T.rho0,[1500,3000,4500],{rho0SigmaKgM3:15,samples:20000,seed:7})
  lin.forEach((o,i) => {
    expect(rel(mc[i].pressurePa.std,o.sigma.pressurePa)).toBeLessThan(.04)
    expect(rel(mc[i].shockSpeedMs.std,o.sigma.shockSpeedMs)).toBeLessThan(.04)
    expect(rel(mc[i].densityKgM3.std,o.sigma.densityKgM3)).toBeLessThan(.05)
    expect(rel(mc[i].pressurePa.mean,o.pressurePa)).toBeLessThan(.003)
    expect(rel(mc[i].pressurePa.interval[0],o.intervals.pressurePa[0])).toBeLessThan(.02)
    expect(rel(mc[i].pressurePa.interval[1],o.intervals.pressurePa[1])).toBeLessThan(.02)
    expect(mc[i].rejected).toBe(0)
  })
  const again = hugoniotMonteCarlo(fit,T.rho0,[1500,3000,4500],{rho0SigmaKgM3:15,samples:20000,seed:7})
  expect(again).toEqual(mc)
  expect(hugoniotMonteCarlo(fit,T.rho0,3000,{samples:200,seed:8})).not.toEqual(hugoniotMonteCarlo(fit,T.rho0,3000,{samples:200,seed:9}))
  // residual-scaled fits sample a heavier-tailed t: wider than the same covariance sampled normally
  const un = fitLinearUsUp(noisy(mulberry32(133),40,[1000,2000,3000,4000],false))
  const t = hugoniotMonteCarlo(un,T.rho0,2500,{samples:20000,seed:3})[0],nrm = hugoniotMonteCarlo({...un,covarianceScale:'sigma'},T.rho0,2500,{samples:20000,seed:3})[0]
  expect(t.pressurePa.std).toBeGreaterThan(nrm.pressurePa.std*1.2)
  const unknownCov = fitLinearUsUp([{upMs:1000,usMs:5500},{upMs:3000,usMs:8500}]) // zero dof, no σ: covariance NaN
  expect(() => hugoniotMonteCarlo(unknownCov,T.rho0,1000)).toThrow(RangeError)
  expect(() => hugoniotMonteCarlo(fit,T.rho0,1000,{samples:3})).toThrow(RangeError)
})

test('Monte Carlo discards draws that reach infinite compression instead of reporting them',() => {
  const weak:UsUpFit = {...fitLinearUsUp(exact()),c0Ms:1000,s:1,covariance:[[250000,0],[0,.04]],covarianceScale:'sigma',sigmaKnown:true}
  const r = hugoniotMonteCarlo(weak,T.rho0,3000,{samples:2000,seed:1})[0]
  expect(r.rejected).toBeGreaterThan(0)
  expect(r.rejected).toBeLessThan(2000)
  expect(Number.isFinite(r.densityKgM3.mean)).toBe(true)
})

// 8. derived features
test('derived features: bulk modulus, asymptotic compression, pressure inversion and the EOS hand-off',() => {
  const fit = fitLinearUsUp(noisy(mulberry32(141),25))
  const d = derivedFeatures(fit,T.rho0,{rho0SigmaKgM3:15})
  expect(d.bulkSoundSpeedMs.value).toBe(fit.c0Ms)
  expect(rel(d.bulkModulusPa.value,T.rho0*fit.c0Ms**2)).toBeLessThan(1e-14)
  expect(rel(d.bulkModulusPa.sigma,fdSigma({...fit,covariance:[[fit.covariance[0][0],0],[0,0]]},T.rho0,15,0,(c,s,r) => r*c*c))).toBeLessThan(1e-5)
  expect(rel(d.asymptoticCompression.value,fit.s/(fit.s-1))).toBeLessThan(1e-14)
  expect(rel(d.asymptoticCompression.sigma,Math.sqrt(fit.covariance[1][1])/(fit.s-1)**2)).toBeLessThan(1e-12)
  // a state at very large up approaches the limit from below
  const big = linearUsUpState(T.rho0,T.c0,T.s,1e9)
  expect(big.rhoKgM3/T.rho0).toBeLessThan(T.s/(T.s-1))
  expect(rel(big.rhoKgM3/T.rho0,T.s/(T.s-1))).toBeLessThan(1e-3)
  expect(derivedFeatures({...fit,s:.9},T.rho0).asymptoticCompression.value).toBe(Infinity)
  // pressure inversion
  for (const up of [300,1500,4000]) {
    const p = linearUsUpState(T.rho0,fit.c0Ms,fit.s,up).pressurePa
    const inv = particleSpeedFromPressure(fit,T.rho0,p,{rho0SigmaKgM3:15})
    expect(rel(inv.upMs,up)).toBeLessThan(1e-12)
    expect(rel(inv.shockSpeedMs,fit.c0Ms+fit.s*up)).toBeLessThan(1e-12)
    expect(rel(inv.densityKgM3,linearUsUpState(T.rho0,fit.c0Ms,fit.s,up).rhoKgM3)).toBeLessThan(1e-12)
    const fdUp = fdSigma(fit,T.rho0,15,up,(c,s,r) => {
      let lo = 0,hi = 5e4
      for (let i = 0; i<200; i++) { const m = (lo+hi)/2; if (r*(c+s*m)*m<p) lo = m; else hi = m }
      return (lo+hi)/2
    })
    expect(rel(inv.sigmaUpMs,fdUp)).toBeLessThan(1e-5)
  }
  expect(particleSpeedFromPressure(fit,T.rho0,0).upMs).toBe(0)
  const s0 = particleSpeedFromPressure({...fit,s:0},T.rho0,3e9)
  expect(rel(s0.upMs,3e9/(T.rho0*fit.c0Ms))).toBeLessThan(1e-12)
  expect(() => particleSpeedFromPressure(fit,T.rho0,-1)).toThrow(RangeError)
  // EOS: gamma0 must be supplied; the result matches the closed-form Hugoniot
  expect(() => toMieGruneisenEOS(fit,T.rho0,NaN)).toThrow(RangeError)
  expect(() => toMieGruneisenEOS({...fit,s:-.1},T.rho0,1.2)).toThrow(RangeError)
  const eos = toMieGruneisenEOS(fit,T.rho0,1.2,.5)
  expect(validateEOS(eos)).toEqual(eos)
  const ref = {rhoKgM3:T.rho0,pressurePa:0,energyJkg:0}
  const lin = linearUsUpState(T.rho0,fit.c0Ms,fit.s,2000)
  const hs = hugoniotState(eos,ref,lin.rhoKgM3)
  expect(rel(hs.pressurePa,lin.pressurePa)).toBeLessThan(1e-9)
  expect(rel(hs.particleSpeedMs,2000)).toBeLessThan(1e-9)
  expect(toMieGruneisenEOS(fit,T.rho0,1.2)).toMatchObject({q:1})
})

// 9. impedance match
function solveMatch(cf:number,sf:number,rf:number,ct:number,st:number,rt:number,v:number):number {
  let lo = 0,hi = v
  const g = (u:number) => rt*(ct+st*u)*u-rf*(cf+sf*(v-u))*(v-u)
  for (let i = 0; i<200; i++) { const m = (lo+hi)/2; if (g(m)<0) lo = m; else hi = m }
  return (lo+hi)/2
}

test('impedance match: symmetric impact halves the speed, pressure is continuous, root agrees with bisection and σ with finite differences',() => {
  const A = fitLinearUsUp(noisy(mulberry32(151),20)),B = fitLinearUsUp(noisy(mulberry32(152),25,UPS,true,5200,1.2))
  const sym = impedanceMatch({fit:A,rho0KgM3:3000},{fit:A,rho0KgM3:3000},3000)
  expect(rel(sym.targetParticleSpeedMs,1500)).toBeLessThan(1e-12)
  expect(rel(sym.flyerParticleSpeedMs,1500)).toBeLessThan(1e-12)
  expect(rel(sym.pressurePa,3000*(A.c0Ms+A.s*1500)*1500)).toBeLessThan(1e-12)
  const r = impedanceMatch({fit:A,rho0KgM3:3000,rho0SigmaKgM3:20},{fit:B,rho0KgM3:7800,rho0SigmaKgM3:50},4200,25)
  expect(r.pressureMismatch).toBeLessThan(1e-12)
  expect(r.targetParticleSpeedMs+r.flyerParticleSpeedMs).toBeCloseTo(4200,9)
  const u = solveMatch(A.c0Ms,A.s,3000,B.c0Ms,B.s,7800,4200)
  expect(rel(r.targetParticleSpeedMs,u)).toBeLessThan(1e-10)
  expect(r.targetParticleSpeedMs).toBeLessThan(2100) // dense target: it moves less than half
  expect(rel(r.targetShockSpeedMs,B.c0Ms+B.s*u)).toBeLessThan(1e-12)
  expect(rel(r.targetDensityKgM3,linearUsUpState(7800,B.c0Ms,B.s,u).rhoKgM3)).toBeLessThan(1e-12)
  // finite-difference delta method over the seven inputs
  const th = [B.c0Ms,B.s,7800,A.c0Ms,A.s,3000,4200]
  const f = (x:number[],out:'u'|'p'|'us') => {
    const uu = solveMatch(x[3],x[4],x[5],x[0],x[1],x[2],x[6])
    return out==='u' ? uu : out==='p' ? x[2]*(x[0]+x[1]*uu)*uu : x[0]+x[1]*uu
  }
  const S = Array.from({length:7},() => new Array(7).fill(0))
  S[0][0] = B.covariance[0][0]; S[0][1] = S[1][0] = B.covariance[0][1]; S[1][1] = B.covariance[1][1]; S[2][2] = 50**2
  S[3][3] = A.covariance[0][0]; S[3][4] = S[4][3] = A.covariance[0][1]; S[4][4] = A.covariance[1][1]; S[5][5] = 20**2; S[6][6] = 25**2
  for (const out of ['u','p','us'] as const) {
    const g = th.map((t,j) => { const h = Math.abs(t)*1e-6,a = th.slice(),b = th.slice(); a[j] += h; b[j] -= h; return (f(a,out)-f(b,out))/(2*h) })
    let v = 0
    for (let i = 0; i<7; i++) for (let j = 0; j<7; j++) v += g[i]*S[i][j]*g[j]
    const key = out==='u' ? 'targetParticleSpeedMs' : out==='p' ? 'pressurePa' : 'targetShockSpeedMs'
    expect(rel(r.sigma[key],Math.sqrt(v))).toBeLessThan(2e-5)
  }
  expect(r.targetExtrapolated).toBe(r.targetParticleSpeedMs<800||r.targetParticleSpeedMs>4600)
  expect(impedanceMatch({fit:A,rho0KgM3:3000},{fit:B,rho0KgM3:7800},8000).pressurePa).toBeGreaterThan(r.pressurePa)
  expect(impedanceMatch({fit:A,rho0KgM3:3000},{fit:B,rho0KgM3:7800},12000).flyerExtrapolated).toBe(true)
  expect(() => impedanceMatch({fit:A,rho0KgM3:3000},{fit:B,rho0KgM3:7800},0)).toThrow(RangeError)
  expect(() => impedanceMatch({fit:A,rho0KgM3:0},{fit:B,rho0KgM3:7800},1000)).toThrow(RangeError)
  expect(() => impedanceMatch({fit:A,rho0KgM3:3000},{fit:B,rho0KgM3:7800},1000,-1)).toThrow(RangeError)
})

// 10. model adequacy
test('curvature test accepts exact lines, rejects exact curvature, recovers q, holds its size on noisy lines and declines on too little data',() => {
  const lin = compareUsUpModels(exact())
  expect(lin.preferred).toBe('linear'); expect(lin.pValue).toBe(1); expect(lin.test).toBe('F')
  const q = -2e-5
  const curved = UPS.map(u => ({upMs:u,usMs:T.c0+T.s*u+q*u*u}))
  const c = compareUsUpModels(curved)
  expect(c.preferred).toBe('quadratic'); expect(c.pValue).toBe(0)
  expect(rel(c.quadratic!.q,q)).toBeLessThan(1e-8)
  expect(rel(c.quadratic!.c0Ms,T.c0)).toBeLessThan(1e-8)
  expect(rel(c.quadratic!.s,T.s)).toBeLessThan(1e-8)
  const rand = mulberry32(161)
  const cn = compareUsUpModels(curved.map(p => ({...p,usMs:p.usMs+5*gauss(rand)})))
  expect(cn.preferred).toBe('quadratic'); expect(cn.pValue).toBeLessThan(1e-3)
  expect(cn.quadratic!.aic).toBeLessThan(cn.linear.aic); expect(cn.quadratic!.bic).toBeLessThan(cn.linear.bic)
  let rejected = 0
  const N = 400
  for (let i = 0; i<N; i++) {
    const r = compareUsUpModels(noisy(rand,20,UPS,false))
    if (r.preferred==='quadratic') rejected++
  }
  expect(rejected/N).toBeGreaterThan(.02); expect(rejected/N).toBeLessThan(.09)
  // known sigma: χ² test, size ≈ alpha again
  let rejSigma = 0
  for (let i = 0; i<N; i++) {
    const r = compareUsUpModels(noisy(rand,20))
    expect(r.test).toBe('chi2')
    if (r.preferred==='quadratic') rejSigma++
  }
  expect(rejSigma/N).toBeGreaterThan(.02); expect(rejSigma/N).toBeLessThan(.09)
  const few = compareUsUpModels(exact([1000,2000,3000]))
  expect(few.preferred).toBe('undetermined'); expect(few.quadratic).toBeNull(); expect(few.reason).toContain('at least 4')
  expect(compareUsUpModels(noisy(mulberry32(1),10,[1000,2000,3000])).test).toBe('chi2')
  expect(() => compareUsUpModels(exact(),{alpha:1})).toThrow(RangeError)
  // pValue agrees with the F distribution it claims: build data with a known F statistic
  const f1 = compareUsUpModels(noisy(rand,20,UPS,false))
  expect(rel(f1.pValue,fSurvival(f1.statistic,1,5))).toBeLessThan(1e-12)
})

// prediction helper
test('predictShockSpeed gives the line with its propagated σ and flags extrapolation',() => {
  const fit = fitLinearUsUp(noisy(mulberry32(171),20))
  const a = predictShockSpeed(fit,2000),b = predictShockSpeed(fit,9000)
  expect(rel(a.usMs,fit.c0Ms+fit.s*2000)).toBeLessThan(1e-14)
  expect(a.extrapolated).toBe(false); expect(b.extrapolated).toBe(true)
  expect(b.sigmaMs).toBeGreaterThan(a.sigmaMs)
  expect(() => predictShockSpeed(fit,-1)).toThrow(RangeError)
})
