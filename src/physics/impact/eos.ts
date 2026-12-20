/** Parametric equations of state and shock relations for impact work, in SI units.
 *
 * Every state is (rho kg/m³, u J/kg) with u the full specific internal energy of the EOS in the form given below, p in
 * Pa, sound speeds and shock speeds in m/s. All three EOS kinds are linear in u at fixed density,
 *     p(rho,u) = a(rho) + b(rho)·u,
 * and that single structure drives the forward evaluation, both inversions, the Hugoniot and the isentrope.
 *  - ideal      p = (γ-1)ρu; c² = γp/ρ.
 *  - stiffened  p = (γ-1)ρu - γp∞; c² = γ(p+p∞)/ρ (the Le Métayer / Ménoret form; u contains the p∞ offset).
 *  - mieGruneisen about the principal Hugoniot of the linear shock relation Us = c0 + s·up from rest at rho0:
 *      p = pH(ρ) + G(ρ)(u - eH(ρ)),  χ = 1-ρ0/ρ,  pH = ρ0c0²χ/(1-sχ)²,  eH = pH·χ/(2ρ0),
 *      G = Γ(ρ)ρ = Γ0ρ0^q ρ^(1-q)  (q = 1 keeps Γρ constant; q = 0 keeps Γ constant).
 *    The reference state (ρ0, u = 0) is at p = 0 and the energy origin is that state; u may then be negative.
 * No material is built in. Every constant comes from the caller; the module is an interface to published relations,
 * not a data table. Nothing here is a phase-change, strength, porosity or radiative model, and none of it mutates its
 * inputs. Out-of-domain states throw RangeError rather than being clamped, so a bad state cannot pass as a result. */

/** A serialisable equation of state. Plain JSON round-trips; `validateEOS` accepts the parsed value. */
export type ImpactEOS =
  | {kind:'ideal',gamma:number}
  | {kind:'stiffened',gamma:number,pInfPa:number}
  | {kind:'mieGruneisen',rho0KgM3:number,c0Ms:number,s:number,gamma0:number,q?:number}

/** A thermodynamic state: density kg/m³, pressure Pa, specific internal energy J/kg. */
export interface EOSState {rhoKgM3:number,pressurePa:number,energyJkg:number}

/** A shocked state with the wave speeds that connect it to the state at rest in front of it. */
export interface ShockedState extends EOSState {shockSpeedMs:number,particleSpeedMs:number}

export interface ShockCheck {
  ok:boolean
  /** Shock and particle speeds implied by mass and momentum conservation, NaN when the jump is not compressive. */
  shockSpeedMs:number
  particleSpeedMs:number
  /** Relative energy-jump residual |Δu - ½(p1+p0)(v0-v1)| over the larger of the two terms. */
  energyResidual:number
  /** Relative distance of each state from the EOS surface, |p - p(ρ,u)| over the pressure scale. */
  preEosResidual:number
  postEosResidual:number
  /** Lax conditions: supersonic into the front state, subsonic behind. */
  supersonicAhead:boolean
  subsonicBehind:boolean
  reasons:string[]
}

const num = (x:unknown):x is number => typeof x==='number'&&Number.isFinite(x)

function bad(what:string):never {
  throw new RangeError(`ImpactEOS: ${what}`)
}

/** Check a parsed value and return a fresh, normalised EOS (unknown fields dropped, `q` defaulted to 1 for
 * mieGruneisen). Throws RangeError naming the first bad field. */
export function validateEOS(value:unknown):ImpactEOS {
  if (typeof value!=='object'||value===null) return bad('not an object')
  const v = value as Record<string,unknown>
  switch (v.kind) {
    case 'ideal':
      if (!num(v.gamma)||v.gamma<=1) return bad('ideal.gamma must be finite and > 1')
      return {kind:'ideal',gamma:v.gamma}
    case 'stiffened':
      if (!num(v.gamma)||v.gamma<=1) return bad('stiffened.gamma must be finite and > 1')
      if (!num(v.pInfPa)||v.pInfPa<0) return bad('stiffened.pInfPa must be finite and >= 0')
      return {kind:'stiffened',gamma:v.gamma,pInfPa:v.pInfPa}
    case 'mieGruneisen': {
      if (!num(v.rho0KgM3)||v.rho0KgM3<=0) return bad('mieGruneisen.rho0KgM3 must be finite and > 0')
      if (!num(v.c0Ms)||v.c0Ms<=0) return bad('mieGruneisen.c0Ms must be finite and > 0')
      if (!num(v.s)||v.s<0) return bad('mieGruneisen.s must be finite and >= 0')
      if (!num(v.gamma0)||v.gamma0<0) return bad('mieGruneisen.gamma0 must be finite and >= 0')
      const q = v.q===undefined ? 1 : v.q
      if (!num(q)||q<0) return bad('mieGruneisen.q must be finite and >= 0')
      return {kind:'mieGruneisen',rho0KgM3:v.rho0KgM3,c0Ms:v.c0Ms,s:v.s,gamma0:v.gamma0,q}
    }
    default: return bad('unknown kind')
  }
}

/** True when `value` passes `validateEOS`. */
export function isImpactEOS(value:unknown):value is ImpactEOS {
  try { validateEOS(value); return true } catch { return false }
}

/** p = a + b·u and the density derivatives of a and b at fixed u. */
interface Terms {a:number,b:number,da:number,db:number}

function terms(eos:ImpactEOS,rho:number):Terms {
  if (!(rho>0&&Number.isFinite(rho))) return bad('density must be finite and > 0')
  if (eos.kind==='ideal') return {a:0,b:(eos.gamma-1)*rho,da:0,db:eos.gamma-1}
  if (eos.kind==='stiffened') return {a:-eos.gamma*eos.pInfPa,b:(eos.gamma-1)*rho,da:0,db:eos.gamma-1}
  const {rho0KgM3:r0,c0Ms:c0,s,gamma0}=eos,q = eos.q ?? 1
  const chi = 1-r0/rho,d = 1-s*chi
  if (!(d>0)) return bad('density beyond the linear-Hugoniot limit chi < 1/s')
  const dchi = r0/(rho*rho)
  const pH = r0*c0*c0*chi/(d*d),dpH = r0*c0*c0*(1+s*chi)/(d*d*d)*dchi
  const eH = .5*c0*c0*chi*chi/(d*d),deH = c0*c0*chi/(d*d*d)*dchi
  const G = gamma0*Math.pow(r0,q)*Math.pow(rho,1-q),dG = (1-q)*G/rho
  return {a:pH-G*eH,b:G,da:dpH-dG*eH-G*deH,db:dG}
}

/** Pressure and squared sound speed of a state, checked finite and hyperbolic. */
function state(eos:ImpactEOS,rho:number,u:number) {
  if (!Number.isFinite(u)) return bad('energy must be finite')
  const t = terms(eos,rho),p = t.a+t.b*u
  const c2 = t.da+t.db*u+p*t.b/(rho*rho)
  if (!Number.isFinite(p)) return bad('pressure is not finite')
  if (!(c2>0)) return bad('sound speed squared is not positive at this state')
  return {p,c2,t}
}

/** 2. Pressure (Pa) and adiabatic sound speed (m/s) at density rho (kg/m³) and specific energy u (J/kg). The sound
 * speed is c² = ∂p/∂ρ|u + (p/ρ²)·∂p/∂u|ρ, the isentropic derivative. Throws RangeError for a bad EOS state. */
export function evaluateEOS(eos:ImpactEOS,rho:number,u:number):{pressurePa:number,soundSpeedMs:number} {
  const {p,c2} = state(eos,rho,u)
  return {pressurePa:p,soundSpeedMs:Math.sqrt(c2)}
}

/** 3. Specific energy (J/kg) of the state with density rho and pressure p. Throws if the EOS has no energy
 * dependence there (b = 0, as for a mieGruneisen with gamma0 = 0). */
export function energyFromPressure(eos:ImpactEOS,rho:number,p:number):number {
  if (!Number.isFinite(p)) return bad('pressure must be finite')
  const {a,b} = terms(eos,rho)
  if (!(b>0)) return bad('pressure does not depend on energy at this density')
  return (p-a)/b
}

/** 5. Adiabatic sound speed (m/s) from density and pressure, for callers whose state variables are (ρ,p). */
export function soundSpeedFromPressure(eos:ImpactEOS,rho:number,p:number):number {
  return evaluateEOS(eos,rho,energyFromPressure(eos,rho,p)).soundSpeedMs
}

const ITER = 200

/** Bisection of an increasing g on [lo,hi] (g may be +Infinity at hi); stops at double precision. */
function bisect(g:(x:number)=>number,target:number,lo:number,hi:number) {
  for (let i = 0; i<ITER; i++) {
    const mid = .5*(lo+hi)
    if (mid===lo||mid===hi) break
    if (g(mid)<target) lo = mid; else hi = mid
  }
  return .5*(lo+hi)
}

/** 4. Density (kg/m³) of the state with pressure p and specific energy u. Closed form for ideal and stiffened;
 * mieGruneisen is solved by bracketed bisection, assuming p increases with density at fixed energy (checked by the
 * residual: throws RangeError if no such root exists in the EOS domain). */
export function densityFromPressureEnergy(eos:ImpactEOS,p:number,u:number):number {
  if (!Number.isFinite(p)||!Number.isFinite(u)) return bad('pressure and energy must be finite')
  if (eos.kind!=='mieGruneisen') {
    const p0 = eos.kind==='stiffened' ? eos.gamma*eos.pInfPa : 0,den = (eos.gamma-1)*u,num_ = p+p0
    if (!(den>0)||!(num_>0)) return bad('no positive density for this pressure and energy')
    return num_/den
  }
  const g = (rho:number) => { try { const t = terms(eos,rho); return t.a+t.b*u } catch { return Infinity } }
  let lo = eos.rho0KgM3,hi = lo
  if (g(lo)<p) { for (let i = 0; i<80&&g(hi)<p; i++) { lo = hi; hi *= 2 } }
  else { for (let i = 0; i<80&&g(lo)>=p; i++) { hi = lo; lo *= .5 } }
  const rho = bisect(g,p,lo,hi),back = g(rho)
  if (!Number.isFinite(back)||Math.abs(back-p)>1e-9*Math.max(1,Math.abs(p),Math.abs(back)))
    return bad('no density reproduces this pressure and energy')
  return rho
}

function checkState(eos:ImpactEOS,s:EOSState,name:string) {
  if (!(s.rhoKgM3>0)||!Number.isFinite(s.pressurePa)||!Number.isFinite(s.energyJkg)) return bad(`${name} state must be finite with density > 0`)
}

/** Relative distance of a stated pressure from the EOS surface. */
function eosResidual(eos:ImpactEOS,s:EOSState) {
  const {a,b} = terms(eos,s.rhoKgM3),model = a+b*s.energyJkg
  return Math.abs(s.pressurePa-model)/Math.max(1,Math.abs(s.pressurePa),Math.abs(a),Math.abs(b*s.energyJkg))
}

/** Pressure and energy on the Hugoniot through `ref` at density rho (Rankine–Hugoniot energy jump), or null when rho
 * lies beyond the compression limit of the EOS. Uses p(1-½b·dv) = a + b(u0+½p0·dv). */
function hugoniotAt(eos:ImpactEOS,ref:EOSState,rho:number) {
  let t:Terms
  try { t = terms(eos,rho) } catch { return null }
  const dv = 1/ref.rhoKgM3-1/rho,den = 1-.5*t.b*dv
  if (!(den>0)) return null
  const p = (t.a+t.b*(ref.energyJkg+.5*ref.pressurePa*dv))/den
  const u = ref.energyJkg+.5*(p+ref.pressurePa)*dv
  return Number.isFinite(p)&&Number.isFinite(u) ? {p,u,dv} : null
}

/** 6. The principal Hugoniot through `ref` (a state at rest on the EOS surface) evaluated at the compressed density
 * rho > ref density: pressure, energy, and the shock and particle speeds from mass and momentum conservation,
 * Us = √(Δp/Δv)/ρ0 and up = √(Δp·Δv). Throws RangeError if ref is off the EOS surface, rho does not compress, or rho
 * lies beyond the maximum compression of the EOS (ideal gas: (γ+1)/(γ-1)). */
export function hugoniotState(eos:ImpactEOS,ref:EOSState,rho:number):ShockedState {
  checkState(eos,ref,'reference')
  if (eosResidual(eos,ref)>1e-9) return bad('reference state is not on the EOS surface')
  if (!(rho>ref.rhoKgM3)||!Number.isFinite(rho)) return bad('Hugoniot density must be finite and > reference density')
  const h = hugoniotAt(eos,ref,rho)
  if (!h) return bad('density beyond the compression limit of this EOS')
  const dp = h.p-ref.pressurePa
  if (!(dp>0)) return bad('Hugoniot pressure does not rise above the reference')
  return {rhoKgM3:rho,pressurePa:h.p,energyJkg:h.u,shockSpeedMs:Math.sqrt(dp/h.dv)/ref.rhoKgM3,particleSpeedMs:Math.sqrt(dp*h.dv)}
}

/** 7. The shocked state produced by a piston of speed up (m/s) driven into `ref` at rest: inverts `hugoniotState`
 * by bracketed bisection on density, assuming particle speed increases with compression (checked by residual).
 * up = 0 returns the reference with the acoustic speed as the shock speed. */
export function shockFromParticleSpeed(eos:ImpactEOS,ref:EOSState,up:number):ShockedState {
  checkState(eos,ref,'reference')
  if (!(up>=0)||!Number.isFinite(up)) return bad('particle speed must be finite and >= 0')
  if (up===0) return {...ref,shockSpeedMs:evaluateEOS(eos,ref.rhoKgM3,ref.energyJkg).soundSpeedMs,particleSpeedMs:0}
  const g = (rho:number) => {
    const h = hugoniotAt(eos,ref,rho)
    return h&&h.p>ref.pressurePa ? Math.sqrt((h.p-ref.pressurePa)*h.dv) : Infinity
  }
  let lo = ref.rhoKgM3,hi = lo*2
  for (let i = 0; i<80&&g(hi)<up; i++) { lo = hi; hi *= 2 }
  if (!(g(hi)>=up)) return bad('particle speed is not reachable on this Hugoniot')
  const rho = bisect(g,up,lo,hi),s = hugoniotState(eos,ref,rho)
  if (Math.abs(s.particleSpeedMs-up)>1e-9*up) return bad('particle speed is not reachable on this Hugoniot')
  return s
}

/** 8. Closed-form shocked state for the linear relation Us = c0 + s·up into a medium at rest (rho0, p = 0, u = 0):
 * Us, p = ρ0·Us·up, ρ = ρ0·Us/(Us-up), u = ½up². Needs only the three constants, no EOS, and agrees with
 * `hugoniotState` of the matching mieGruneisen. Throws if (s-1)·up ≤ -c0, where the density diverges. */
export function linearUsUpState(rho0KgM3:number,c0Ms:number,s:number,up:number):ShockedState {
  if (!(rho0KgM3>0&&c0Ms>0&&s>=0&&up>=0)||![rho0KgM3,c0Ms,s,up].every(Number.isFinite)) return bad('linear Us-up inputs must be finite, rho0 and c0 > 0, s and up >= 0')
  const us = c0Ms+s*up,den = us-up
  if (!(den>0)) return bad('particle speed reaches the shock speed: infinite compression')
  return {rhoKgM3:rho0KgM3*us/den,pressurePa:rho0KgM3*us*up,energyJkg:.5*up*up,shockSpeedMs:us,particleSpeedMs:up}
}

/** 9. Audit a claimed shock jump from `pre` (at rest) to `post`. Mass and momentum fix Us and up from the two
 * states, the energy jump must then close to `tolerance`, both states must sit on the EOS surface, and the Lax
 * conditions hold: Us > c(pre) and Us-up < c(post). Returns every figure and a list of reasons, never throws for a
 * merely wrong jump (it throws RangeError only for a non-finite state or bad EOS). */
export function checkShockJump(eos:ImpactEOS,pre:EOSState,post:EOSState,tolerance = 1e-6):ShockCheck {
  checkState(eos,pre,'pre-shock'); checkState(eos,post,'post-shock')
  const reasons:string[] = [],dv = 1/pre.rhoKgM3-1/post.rhoKgM3,dp = post.pressurePa-pre.pressurePa
  const preEosResidual = eosResidual(eos,pre),postEosResidual = eosResidual(eos,post)
  const half = .5*(post.pressurePa+pre.pressurePa)*dv,du = post.energyJkg-pre.energyJkg
  const energyResidual = Math.abs(du-half)/Math.max(Math.abs(du),Math.abs(half),Number.MIN_VALUE)
  const compressive = dv>0&&dp>0
  const us = compressive ? Math.sqrt(dp/dv)/pre.rhoKgM3 : NaN,up = compressive ? Math.sqrt(dp*dv) : NaN
  const sound = (s:EOSState) => { try { return evaluateEOS(eos,s.rhoKgM3,s.energyJkg).soundSpeedMs } catch { return NaN } }
  const supersonicAhead = compressive&&us>sound(pre),subsonicBehind = compressive&&us-up<sound(post)
  if (!compressive) reasons.push('not compressive: density and pressure must both rise')
  if (!(energyResidual<=tolerance)) reasons.push('energy jump does not close')
  if (!(preEosResidual<=tolerance)) reasons.push('pre-shock state is off the EOS surface')
  if (!(postEosResidual<=tolerance)) reasons.push('post-shock state is off the EOS surface')
  if (compressive&&!supersonicAhead) reasons.push('shock is not supersonic relative to the front state')
  if (compressive&&!subsonicBehind) reasons.push('flow behind the shock is not subsonic relative to it')
  return {ok:reasons.length===0,shockSpeedMs:us,particleSpeedMs:up,energyResidual,preEosResidual,postEosResidual,supersonicAhead,subsonicBehind,reasons}
}

/** 10. Isentropic compression or expansion from `start` (on the EOS surface) to density rhoEnd: du = (p/ρ²)dρ.
 * Exact power laws for ideal (pρ^-γ const) and stiffened ((p+p∞)ρ^-γ const); classical RK4 with `steps` equal
 * density steps for mieGruneisen (default 256). Returns the end state with its sound speed. */
export function isentropicProcess(eos:ImpactEOS,start:EOSState,rhoEnd:number,steps = 256):EOSState&{soundSpeedMs:number} {
  checkState(eos,start,'start')
  if (eosResidual(eos,start)>1e-9) return bad('start state is not on the EOS surface')
  if (!(rhoEnd>0)||!Number.isFinite(rhoEnd)) return bad('end density must be finite and > 0')
  let p:number,u:number
  if (eos.kind!=='mieGruneisen') {
    const off = eos.kind==='stiffened' ? eos.pInfPa : 0
    p = (start.pressurePa+off)*Math.pow(rhoEnd/start.rhoKgM3,eos.gamma)-off
    u = energyFromPressure(eos,rhoEnd,p)
  } else {
    if (!(Number.isInteger(steps)&&steps>=1)) return bad('steps must be a positive integer')
    const f = (rho:number,e:number) => state(eos,rho,e).p/(rho*rho)
    const h = (rhoEnd-start.rhoKgM3)/steps
    let rho = start.rhoKgM3,e = start.energyJkg
    for (let i = 0; i<steps; i++) {
      const k1 = f(rho,e),k2 = f(rho+.5*h,e+.5*h*k1),k3 = f(rho+.5*h,e+.5*h*k2),k4 = f(rho+h,e+h*k3)
      e += h*(k1+2*k2+2*k3+k4)/6; rho = start.rhoKgM3+(i+1)*h
    }
    u = e; p = state(eos,rhoEnd,u).p
  }
  return {rhoKgM3:rhoEnd,pressurePa:p,energyJkg:u,soundSpeedMs:evaluateEOS(eos,rhoEnd,u).soundSpeedMs}
}
