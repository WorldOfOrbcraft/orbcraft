import type {ClimateDriver,ClimateState,ClimateWorld} from './planetClimate'

/**
 * Geological carbon / oxygen / methane bookkeeping for a planet climate.
 *
 * Layer: illustrative. The reservoirs are finite, every process moves amounts between
 * them with a fixed stoichiometry, and two invariants are checked when a model is built:
 * carbon atoms and redox electron-equivalents are conserved by every reaction. There are
 * no isotopes, no historical inputs and no Earth defaults; `illustrativeCarbonCycle`
 * returns a hypothetical, Earth-magnitude inventory that is not a reconstruction.
 *
 * Time is in Julian years (CHEMISTRY_YEAR_S), amounts in mol, temperatures in absolute K.
 * Redox is counted in electron-equivalents with CO2 = +4, organic carbon = 0 and
 * CH4 = -4 per carbon, O2 = +4 per molecule. Water is an untracked reservoir.
 */
export const CHEMISTRY_YEAR_S=31557600
export const RESERVOIR_IDS=['co2','ch4','o2','oceanC','carbonate','organic','mantleC',
  'reducedCrust','oxidizedCrust','escapedH'] as const
export type ReservoirId=typeof RESERVOIR_IDS[number]
/** co2/ch4/o2: atmosphere (mol). oceanC: dissolved inorganic carbon. carbonate: crustal carbonate C.
 * organic: buried organic C. mantleC: mantle carbon. reducedCrust/oxidizedCrust: crustal
 * reductant (electron-equivalents, finite). escapedH: reductant lost to space (electron-equivalents). */
export type Reservoirs=Record<ReservoirId,number>
export interface RateContext{
  readonly reservoirs:Readonly<Reservoirs>
  readonly timeYr:number
  readonly temperatureK:number
  readonly volcanism:number
}
/** Net extent rate in mol/yr (electron-equivalents for crust redox). Negative only if reversible. */
export interface ChemistryReaction{
  id:string
  /** Change per unit extent. Must conserve carbon and redox (checked at construction). */
  stoichiometry:Partial<Reservoirs>
  rate:(c:RateContext)=>number
  reversible?:boolean
}
/** Mole fractions of the whole atmosphere (background included). */
export interface ChemistryConcentrations{co2:number;ch4:number;o2:number;totalMol:number}
export interface GasForcing{
  id:string
  /** Forcing in W/m² relative to the baseline; must be 0 at the baseline. */
  wm2:(now:ChemistryConcentrations,baseline:ChemistryConcentrations)=>number
}
export interface ChemistryConfig{
  provenance?:string
  reservoirsMol:Partial<Reservoirs>
  /** Mean carbon oxidation state of mantle carbon in [-4,4]. Default 4: outgassed as CO2. */
  mantleOxidationState?:number
  referenceK:number
  /** Non-reactive background gas, for mole fractions and pressure. */
  background:{mol:number;molarMassKgMol:number}
  molarMassKgMol?:Partial<Record<'co2'|'ch4'|'o2',number>>
  /** Multiplier of all volcanic/tectonic fluxes, default 1. */
  volcanicActivity?:(timeYr:number)=>number
  exchange?:{oceanToAtmosphere:number;timescaleYr:number;solubilityScaleK?:number}
  /** CO2 + silicate -> carbonate. Rate = molPerYr·w·(CO2/ref)^β·exp((T-Tref)/scale). */
  weathering?:{molPerYr:number;co2ReferenceMol:number;co2Exponent:number;temperatureScaleK:number;
    weatherability?:number|((timeYr:number)=>number)}
  /** First-order rates per year, scaled by volcanic activity. */
  recycling?:{carbonatePerYr?:number;subductionPerYr?:number;mantlePerYr?:number}
  burial?:{molPerYr:number;co2ReferenceMol:number;co2Exponent:number}
  organicWeathering?:{perYr:number;o2ReferenceMol:number;o2Exponent:number}
  methanogenesis?:{perYr:number;o2InhibitionMol:number}
  methaneOxidation?:{perYr:number;o2HalfMol:number}
  photochemistry?:{perYr:number;o2ShieldMol:number}
  crustOxidation?:{perYr:number;o2HalfMol:number}
  forcing?:{
    /** W/m² per ln(x/x0); default 5.35 (Myhre et al. 1998). 0 disables. */
    co2WmPerLn?:number
    /** W/m² per sqrt(ppb); default 0.036 (Myhre et al. 1998, no overlap term). 0 disables. */
    ch4WmPerSqrtPpb?:number
    baselineMol?:Partial<Reservoirs>
    /** Mole-fraction ranges where the fits are meant to be used (diagnostic flag only). */
    calibration?:{co2:[number,number];ch4:[number,number]}
    custom?:GasForcing[]
  }
  /** Extra user reactions, e.g. weathering of another mineral or an organic cycle. */
  reactions?:ChemistryReaction[]
  /** Upper bound on a substep. Set it below the time scale of any time-dependent input
   * (volcanicActivity, weatherability, a temperature function): steps are chosen from amounts only. */
  maxStepYr?:number
}
export interface ForcingBreakdown{
  co2Wm2:number
  ch4Wm2:number
  customWm2:Record<string,number>
  totalWm2:number
  co2Ratio:number
  ch4Ratio:number
  outsideCalibration:boolean
}
export interface ChemistrySnapshot{
  timeYr:number
  reservoirs:Reservoirs
  external:Reservoirs
  extents:Record<string,number>
}
export interface AdvanceReport{
  dtYr:number
  substeps:number
  /** True when the substep cap forced steps longer than the accuracy limits asked for. */
  limited:boolean
  /** Net extent per reaction during this call. */
  extents:Record<string,number>
}
export interface ChemistryDiagnostics{
  timeYr:number
  provenance:string
  reservoirs:Reservoirs
  carbonMol:number
  redoxEq:number
  /** Total minus (initial + external inputs); should be rounding only. */
  carbonError:number
  redoxError:number
  crustEq:number
  concentrations:ChemistryConcentrations
  forcing:ForcingBreakdown
  extents:Record<string,number>
  external:Reservoirs
}
export interface ClimateChemistry{
  readonly reactions:readonly ChemistryReaction[]
  advance(dtYr:number,temperatureK:number|((timeYr:number)=>number),options?:{maxSubsteps?:number}):AdvanceReport
  /** Add (or remove, if negative) an amount from outside the model, e.g. an impactor; recorded in the ledger. */
  addExternal(id:ReservoirId,mol:number):void
  state():{timeYr:number;reservoirs:Reservoirs}
  concentrations():ChemistryConcentrations
  forcing():ForcingBreakdown
  forcingWm2():number
  pressurePa(radiusM:number,gravity:number):number
  inspect():ChemistryDiagnostics
  snapshot():ChemistrySnapshot
  restore(s:ChemistrySnapshot):void
}

const finite=Number.isFinite
const nonneg=(n:number)=>finite(n)&&n>=0
const pos=(n:number)=>finite(n)&&n>0
function need(ok:boolean,msg:string){if(!ok)throw RangeError('Invalid climate chemistry: '+msg)}
const CARBON:Readonly<Reservoirs>={co2:1,ch4:1,o2:0,oceanC:1,carbonate:1,organic:1,mantleC:1,
  reducedCrust:0,oxidizedCrust:0,escapedH:0}
const redoxWeights=(s:number):Reservoirs=>({co2:4,ch4:-4,o2:4,oceanC:4,carbonate:4,organic:0,mantleC:s,
  reducedCrust:0,oxidizedCrust:1,escapedH:-1})
const N=RESERVOIR_IDS.length
const index=Object.fromEntries(RESERVOIR_IDS.map((id,k)=>[id,k])) as Record<ReservoirId,number>
const zero=():Reservoirs=>Object.fromEntries(RESERVOIR_IDS.map(id=>[id,0])) as Reservoirs
const NET_CAP=.02,TURNOVER_CAP=.25,TINY=1e-12
const MOLAR_MASS={co2:.04401,ch4:.01604,o2:.031998}

function amounts(p:Partial<Reservoirs>|undefined,what:string){
  const out=zero()
  for(const [k,v] of Object.entries(p??{})){
    need(k in index&&nonneg(v as number),`${what} ${k}`)
    out[k as ReservoirId]=v as number
  }
  return out
}

function standardReactions(c:ChemistryConfig,mantleFraction:number,reducing:number){
  const R:ChemistryReaction[]=[],T0=c.referenceK
  const volc=(x:RateContext)=>x.volcanism
  if(c.exchange){
    const {oceanToAtmosphere:ratio,timescaleYr:tau,solubilityScaleK:scale=Infinity}=c.exchange
    need(pos(ratio)&&pos(tau)&&(scale===Infinity||pos(scale)),'exchange')
    R.push({id:'oceanExchange',stoichiometry:{co2:-1,oceanC:1},reversible:true,
      rate:({reservoirs:s,temperatureK:T})=>{
        const r=ratio*(scale===Infinity?1:Math.exp(-(T-T0)/scale))
        return (r*s.co2-s.oceanC)/((1+r)*tau)
      }})
  }
  if(c.weathering){
    const w=c.weathering,f=w.weatherability??1
    need(nonneg(w.molPerYr)&&pos(w.co2ReferenceMol)&&nonneg(w.co2Exponent)&&pos(w.temperatureScaleK)&&
      (typeof f==='function'||nonneg(f)),'weathering')
    R.push({id:'silicateWeathering',stoichiometry:{co2:-1,carbonate:1},
      rate:({reservoirs:s,temperatureK:T,timeYr:t})=>{
        const k=typeof f==='function'?f(t):f
        need(nonneg(k),'weatherability')
        return w.molPerYr*k*(s.co2/w.co2ReferenceMol)**w.co2Exponent*Math.exp((T-T0)/w.temperatureScaleK)
      }})
  }
  const rec=c.recycling
  if(rec){
    need([rec.carbonatePerYr,rec.subductionPerYr,rec.mantlePerYr].every(n=>n===undefined||nonneg(n)),'recycling')
    if(rec.carbonatePerYr!==undefined)
      R.push({id:'carbonateMetamorphism',stoichiometry:{carbonate:-1,co2:1},
        rate:x=>rec.carbonatePerYr!*x.reservoirs.carbonate*volc(x)})
    if(rec.subductionPerYr!==undefined)
      R.push({id:'carbonateSubduction',
        stoichiometry:{carbonate:-1,mantleC:1,reducedCrust:-reducing,oxidizedCrust:reducing},
        rate:x=>rec.subductionPerYr!*x.reservoirs.carbonate*volc(x)})
    if(rec.mantlePerYr!==undefined)
      R.push({id:'mantleDegassing',stoichiometry:{mantleC:-1,co2:1-mantleFraction,ch4:mantleFraction},
        rate:x=>rec.mantlePerYr!*x.reservoirs.mantleC*volc(x)})
  }
  if(c.burial){
    const b=c.burial
    need(nonneg(b.molPerYr)&&pos(b.co2ReferenceMol)&&nonneg(b.co2Exponent),'burial')
    R.push({id:'organicBurial',stoichiometry:{co2:-1,organic:1,o2:1},
      rate:({reservoirs:s})=>b.molPerYr*(s.co2/b.co2ReferenceMol)**b.co2Exponent})
  }
  if(c.organicWeathering){
    const w=c.organicWeathering
    need(nonneg(w.perYr)&&pos(w.o2ReferenceMol)&&nonneg(w.o2Exponent),'organicWeathering')
    R.push({id:'organicWeathering',stoichiometry:{organic:-1,o2:-1,co2:1},
      rate:({reservoirs:s})=>w.perYr*s.organic*(s.o2/w.o2ReferenceMol)**w.o2Exponent})
  }
  if(c.methanogenesis){
    const m=c.methanogenesis
    need(nonneg(m.perYr)&&pos(m.o2InhibitionMol),'methanogenesis')
    R.push({id:'methanogenesis',stoichiometry:{organic:-2,ch4:1,co2:1},
      rate:({reservoirs:s})=>m.perYr*s.organic/(1+s.o2/m.o2InhibitionMol)})
  }
  if(c.methaneOxidation){
    const m=c.methaneOxidation
    need(nonneg(m.perYr)&&pos(m.o2HalfMol),'methaneOxidation')
    R.push({id:'methaneOxidation',stoichiometry:{ch4:-1,o2:-2,co2:1},
      rate:({reservoirs:s})=>m.perYr*s.ch4*s.o2/(s.o2+m.o2HalfMol)})
  }
  if(c.photochemistry){
    const p=c.photochemistry
    need(nonneg(p.perYr)&&pos(p.o2ShieldMol),'photochemistry')
    R.push({id:'methanePhotochemistry',stoichiometry:{ch4:-1,co2:1,escapedH:8},
      rate:({reservoirs:s})=>p.perYr*s.ch4/(1+s.o2/p.o2ShieldMol)})
  }
  if(c.crustOxidation){
    const k=c.crustOxidation
    need(nonneg(k.perYr)&&pos(k.o2HalfMol),'crustOxidation')
    R.push({id:'crustOxidation',stoichiometry:{reducedCrust:-1,oxidizedCrust:1,o2:-.25},
      rate:({reservoirs:s})=>k.perYr*s.reducedCrust*s.o2/(s.o2+k.o2HalfMol)})
  }
  return R
}

export function createClimateChemistry(config:ChemistryConfig):ClimateChemistry{
  const c=config
  const s0=c.mantleOxidationState??4
  need(finite(s0)&&s0>=-4&&s0<=4,'mantleOxidationState')
  need(pos(c.referenceK),'referenceK')
  need(nonneg(c.background.mol)&&pos(c.background.molarMassKgMol),'background')
  const mass={...MOLAR_MASS,...c.molarMassKgMol}
  need([mass.co2,mass.ch4,mass.o2].every(pos),'molarMassKgMol')
  need(c.maxStepYr===undefined||pos(c.maxStepYr),'maxStepYr')
  const volcanicActivity=c.volcanicActivity
  const redox=redoxWeights(s0)
  const reactions:ChemistryReaction[]=[...standardReactions(c,(4-s0)/8,4-s0),...(c.reactions??[])]
  const ids=new Set<string>()
  for(const r of reactions){
    need(!!r.id&&!ids.has(r.id),'duplicate or empty reaction id '+r.id)
    ids.add(r.id)
    let dc=0,dr=0,scale=0
    for(const [k,v] of Object.entries(r.stoichiometry)){
      need(k in index&&finite(v as number),`stoichiometry of ${r.id}`)
      dc+=(v as number)*CARBON[k as ReservoirId]
      dr+=(v as number)*redox[k as ReservoirId]
      scale=Math.max(scale,Math.abs(v as number))
    }
    need(Math.abs(dc)<=1e-9*Math.max(1,scale)&&Math.abs(dr)<=1e-9*Math.max(1,scale)*4,
      `reaction ${r.id} does not conserve carbon and redox`)
  }
  const nu=reactions.map(r=>RESERVOIR_IDS.map(id=>r.stoichiometry[id]??0))
  const initial=amounts(c.reservoirsMol,'reservoir')
  const toArray=(r:Reservoirs)=>Float64Array.from(RESERVOIR_IDS,id=>r[id])
  const toRecord=(x:ArrayLike<number>)=>{const r=zero();RESERVOIR_IDS.forEach((id,k)=>r[id]=x[k]);return r}
  const total=(x:Reservoirs,w:Readonly<Reservoirs>)=>RESERVOIR_IDS.reduce((a,id)=>a+w[id]*x[id],0)
  const carbon0=total(initial,CARBON),redox0=total(initial,redox)

  const fractions=(r:Readonly<Reservoirs>):ChemistryConcentrations=>{
    const totalMol=c.background.mol+r.co2+r.ch4+r.o2
    need(totalMol>0,'empty atmosphere')
    return {co2:r.co2/totalMol,ch4:r.ch4/totalMol,o2:r.o2/totalMol,totalMol}
  }
  const f=c.forcing??{}
  if(f.baselineMol)amounts(f.baselineMol,'baseline')
  const baseline=fractions({...initial,...f.baselineMol} as Reservoirs)
  /** CO2 forcing defaults on only where the baseline atmosphere has CO2. */
  const co2Coef=f.co2WmPerLn??(baseline.co2>0?5.35:0),ch4Coef=f.ch4WmPerSqrtPpb??.036
  need(nonneg(co2Coef)&&nonneg(ch4Coef),'forcing coefficients')
  need(co2Coef===0||baseline.co2>0,'CO2 forcing needs a positive baseline CO2')
  const [co2Lo,co2Hi]=f.calibration?.co2??[1e-4,2e-3],[ch4Lo,ch4Hi]=f.calibration?.ch4??[5e-8,5e-6]
  const custom=f.custom??[]

  let x=toArray(initial),time=0
  const external=zero()
  const extents=Object.fromEntries(reactions.map(r=>[r.id,0])) as Record<string,number>
  let revision=0,cache:{revision:number;value:ForcingBreakdown}|null=null

  const view=zero()
  const ctx={reservoirs:view,timeYr:0,temperatureK:0,volcanism:1}
  function rates(y:ArrayLike<number>,t:number,temp:(t:number)=>number){
    RESERVOIR_IDS.forEach((id,k)=>{view[id]=y[k]})
    ctx.timeYr=t
    ctx.temperatureK=temp(t)
    need(pos(ctx.temperatureK),'temperature')
    ctx.volcanism=volcanicActivity?volcanicActivity(t):1
    need(nonneg(ctx.volcanism),'volcanicActivity')
    return reactions.map(r=>{
      const v=r.rate(ctx)
      need(finite(v)&&(v>=0||!!r.reversible),`rate of ${r.id}`)
      return v
    })
  }
  const derivative=(r:readonly number[])=>{
    const d=new Float64Array(N)
    r.forEach((v,k)=>{for(let j=0;j<N;j++)d[j]+=nu[k][j]*v})
    return d
  }
  function suggest(y:Float64Array,r:readonly number[],d:Float64Array){
    let dt=Infinity
    for(let j=0;j<N;j++)if(y[j]>0&&d[j]!==0)dt=Math.min(dt,NET_CAP*y[j]/Math.abs(d[j]))
    r.forEach((v,k)=>{
      if(v===0)return
      for(let j=0;j<N;j++){
        const n=nu[k][j]
        if(y[j]>0&&((v>0&&n<0)||(v<0&&n>0)))dt=Math.min(dt,TURNOVER_CAP*y[j]/Math.abs(v*n))
      }
    })
    return dt
  }
  function forcingNow():ForcingBreakdown{
    if(cache?.revision===revision)return cache.value
    const now=fractions(toRecord(x))
    const co2Ratio=now.co2/baseline.co2||1
    const co2Wm2=co2Coef===0?0:co2Coef*Math.log(Math.max(now.co2,TINY)/baseline.co2)
    const ppb=(v:number)=>Math.sqrt(Math.max(0,v)*1e9)
    const ch4Wm2=ch4Coef*(ppb(now.ch4)-ppb(baseline.ch4))
    const customWm2:Record<string,number>={}
    let totalWm2=co2Wm2+ch4Wm2
    for(const g of custom){
      const v=g.wm2(now,baseline)
      need(finite(v),'custom forcing '+g.id)
      customWm2[g.id]=v
      totalWm2+=v
    }
    const value={co2Wm2,ch4Wm2,customWm2,totalWm2,co2Ratio,
      ch4Ratio:baseline.ch4>0?now.ch4/baseline.ch4:(now.ch4>0?Infinity:1),
      outsideCalibration:now.co2<co2Lo||now.co2>co2Hi||now.ch4<ch4Lo||now.ch4>ch4Hi}
    cache={revision,value}
    return value
  }

  return {
    reactions,
    advance(dtYr,temperatureK,options={}){
      need(nonneg(dtYr),'dtYr')
      const maxSubsteps=options.maxSubsteps??200000
      need(Number.isInteger(maxSubsteps)&&maxSubsteps>0,'maxSubsteps')
      const temp=typeof temperatureK==='function'?temperatureK:()=>temperatureK
      const start=time,local=new Float64Array(reactions.length)
      let done=0,steps=0,limited=false
      const maxStep=c.maxStepYr??Infinity
      while(done<dtYr){
        const remaining=dtYr-done
        const r1=rates(x,time,temp),d1=derivative(r1)
        let dt=Math.min(remaining,maxStep,suggest(x,r1,d1))
        const floor=dtYr/maxSubsteps
        if(dt<floor){dt=Math.min(remaining,floor);limited=true}
        // Midpoint slopes only when the half step stays inside the finite reservoirs; a clamped
        // midpoint would silence the very flux that is emptying a reservoir, so use the Euler slope.
        let clamped=false
        const mid=x.map((v,j)=>{const h=v+.5*dt*d1[j];if(h<0)clamped=true;return Math.max(0,h)})
        const r2=clamped?r1:rates(mid,time+dt/2,temp)
        r2.forEach((rate,k)=>{
          let xi=rate*dt
          for(let j=0;j<N;j++){
            const n=nu[k][j]
            if(xi>0&&n<0)xi=Math.min(xi,x[j]/-n)
            else if(xi<0&&n>0)xi=Math.max(xi,-x[j]/n)
          }
          for(let j=0;j<N;j++)if(nu[k][j]){x[j]+=nu[k][j]*xi;if(x[j]<0)x[j]=0}
          local[k]+=xi
        })
        done+=dt
        time+=dt
        steps++
        if(remaining-dt<=dtYr*1e-14)break
      }
      time=start+dtYr
      const report:Record<string,number>={}
      reactions.forEach((r,k)=>{report[r.id]=local[k];extents[r.id]+=local[k]})
      revision++
      return {dtYr,substeps:steps,limited,extents:report}
    },
    addExternal(id,mol){
      need(id in index&&finite(mol),'external input')
      const next=x[index[id]]+mol
      need(next>=0,`external input would make ${id} negative`)
      x[index[id]]=next
      external[id]+=mol
      revision++
    },
    state:()=>({timeYr:time,reservoirs:toRecord(x)}),
    concentrations:()=>fractions(toRecord(x)),
    forcing:()=>({...forcingNow(),customWm2:{...forcingNow().customWm2}}),
    forcingWm2:()=>forcingNow().totalWm2,
    pressurePa(radiusM,gravity){
      need(pos(radiusM)&&pos(gravity),'planet')
      const r=toRecord(x)
      const kg=c.background.mol*c.background.molarMassKgMol+r.co2*mass.co2+r.ch4*mass.ch4+r.o2*mass.o2
      return kg*gravity/(4*Math.PI*radiusM*radiusM)
    },
    inspect(){
      const r=toRecord(x)
      const carbonMol=total(r,CARBON),redoxEq=total(r,redox)
      const expectedC=carbon0+total(external,CARBON),expectedR=redox0+total(external,redox)
      return {timeYr:time,provenance:c.provenance??'',reservoirs:r,carbonMol,redoxEq,
        carbonError:carbonMol-expectedC,redoxError:redoxEq-expectedR,
        crustEq:r.reducedCrust+r.oxidizedCrust,concentrations:fractions(r),
        forcing:{...forcingNow(),customWm2:{...forcingNow().customWm2}},
        extents:{...extents},external:{...external}}
    },
    snapshot:()=>({timeYr:time,reservoirs:toRecord(x),external:{...external},extents:{...extents}}),
    restore(s){
      need(nonneg(s.timeYr),'snapshot time')
      const r=amounts(s.reservoirs,'snapshot')
      x=toArray(r)
      time=s.timeYr
      for(const id of RESERVOIR_IDS){need(finite(s.external[id]),'snapshot external');external[id]=s.external[id]}
      for(const k of Object.keys(extents))extents[k]=s.extents[k]??0
      revision++
    }
  }
}

/** Area-mean surface temperature of an equal-area climate state; `land` restricts it to non-ocean columns
 * of `world` when there are any. */
export function meanSurfaceK(state:Readonly<ClimateState>,world?:Pick<ClimateWorld,'columns'>,land=false){
  need(state.columns.length>0,'empty climate state')
  const pick=(only:boolean)=>{
    let sum=0,n=0
    state.columns.forEach((q,i)=>{
      if(only&&world?.columns[i]?.ocean)return
      sum+=q.temperatureK[0]
      n++
    })
    return n?sum/n:NaN
  }
  const v=land&&world?pick(true):NaN
  return Number.isFinite(v)?v:pick(false)
}

/** Advance the chemistry by a climate step of `dtS` seconds with the state's mean surface temperature. */
export function stepClimateChemistry(chem:ClimateChemistry,state:Readonly<ClimateState>,dtS:number,
  options:{world?:Pick<ClimateWorld,'columns'>;land?:boolean;maxSubsteps?:number}={}){
  need(nonneg(dtS),'dtS')
  return chem.advance(dtS/CHEMISTRY_YEAR_S,meanSurfaceK(state,options.world,options.land),
    {maxSubsteps:options.maxSubsteps})
}

/**
 * ClimateDriver adding the gas forcing, relative to the chemistry baseline, to `externalWm2`.
 * It only reads the current chemistry (deterministic, no mutation); the host advances the
 * chemistry between climate steps with `advance` or `stepClimateChemistry`.
 */
export function chemistryDriver(chem:ClimateChemistry,options:{base?:ClimateDriver;scale?:number}={}):ClimateDriver{
  const scale=options.scale??1
  need(finite(scale),'scale')
  return (i,lat,lon,timeS,state,column)=>{
    const flux=options.base?.(i,lat,lon,timeS,state,column)??{}
    return {...flux,externalWm2:(flux.externalWm2??0)+scale*chem.forcingWm2()}
  }
}

/**
 * A hypothetical Earth-magnitude inventory in exact steady state at `referenceK`. The inventories
 * and fluxes are order-of-magnitude choices, not a reconstruction; the methane source is the net
 * geological one only. Override any field to explore other worlds.
 */
export function illustrativeCarbonCycle(overrides:Partial<ChemistryConfig>={}):ChemistryConfig{
  const res={co2:5e16,ch4:1e13,o2:3.7e19,oceanC:3.2e18,carbonate:5e21,organic:1.25e21,mantleC:1e22,
    reducedCrust:0,oxidizedCrust:0,escapedH:0}
  const weathering=6e12,metamorphism=3e12,subduction=3e12,degassing=3e12
  const organicWeathering=1e12,methanogenesis=2.5e11,burial=organicWeathering+2*methanogenesis
  const oxidation=methanogenesis
  const o2Half=1e-3*res.o2
  return {
    provenance:'illustrative Earth-magnitude hypothesis, not a reconstruction',
    reservoirsMol:res,mantleOxidationState:4,referenceK:288,
    background:{mol:1.4e20,molarMassKgMol:.0280},
    exchange:{oceanToAtmosphere:res.oceanC/res.co2,timescaleYr:1e3},
    weathering:{molPerYr:weathering,co2ReferenceMol:res.co2,co2Exponent:.3,temperatureScaleK:13},
    recycling:{carbonatePerYr:metamorphism/res.carbonate,subductionPerYr:subduction/res.carbonate,
      mantlePerYr:degassing/res.mantleC},
    burial:{molPerYr:burial,co2ReferenceMol:res.co2,co2Exponent:.5},
    organicWeathering:{perYr:organicWeathering/res.organic,o2ReferenceMol:res.o2,o2Exponent:.5},
    methanogenesis:{perYr:methanogenesis*(1+res.o2/(1e-4*res.o2))/res.organic,o2InhibitionMol:1e-4*res.o2},
    methaneOxidation:{perYr:oxidation/(res.ch4*res.o2/(res.o2+o2Half)),o2HalfMol:o2Half},
    ...overrides
  }
}
