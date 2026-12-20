// Six body-fixed lobes (+x,-x,+y,-y,+z,-z). Squared direction cosines
// give continuous interpolation across octants, including polar strikes.
// A bounded per-face damage history in [0,1], not a resolved crack mesh. Scars are
// body-fixed; callers rotate the strike direction into the body frame (see `footprint`).
// Constants (yield 0.06, load gain 0.22, excavation gain 1.8) are illustrative, uncalibrated.
// No DOM, renderer or game state is referenced.
export type Direction=readonly [number,number,number]
export type Scars=readonly number[]
export function validScars(value:unknown):value is Scars{
  return Array.isArray(value)&&value.length===6&&value.every(v=>Number.isFinite(v)&&v>=0&&v<=1)
}

export function footprint(n:Direction,spinAngle:number,sign:number){
  const c=Math.cos(spinAngle),s=Math.sin(spinAngle)
  const axes=[c*n[0]+s*n[1],c*n[1]-s*n[0],n[2]]
  const weights=[0,0,0,0,0,0]
  for(let i=0;i<3;i++)weights[2*i+Number(sign*axes[i]<0)]=axes[i]**2
  return weights
}

export function localDamage(scars:Scars|undefined,weights:Scars){
  return scars?Math.min(1,weights.reduce((sum,w,i)=>sum+w*scars[i],0)):0
}

export function scarAfterStrike(scars:Scars|undefined,weights:Scars,load:number,lostShare:number){
  // Sub-yield loads leave no new damage. A larger excavated mass exposes
  // fresh material but leaves a fractured rim on the surviving core.
  const dose=Math.max(0,load-.06)*.22+Math.max(0,lostShare)*1.8
  if(!dose)return scars
  return weights.map((w,i)=>{
    const old=scars?.[i]??0
    return w?old+(1-old)*-Math.expm1(-dose*w):old
  })
}

// The smaller body loses its orientation when mixed into a larger remnant.
// Its mean damage is diluted by the accretor's mass, preserving the latter's axes.
export function accretedScars(host:{mass:number,scars?:Scars},infall:{mass:number,scars?:Scars}){
  if(!host.scars&&!infall.scars)return
  const mean=(infall.scars?.reduce((a,b)=>a+b,0)??0)/6
  const share=infall.mass/(host.mass+infall.mass)
  return Array.from({length:6},(_,i)=>{
    const old=host.scars?.[i]??0
    return old+(mean-old)*share
  })
}

/** Sanitise untrusted scars: wrong shape gives undefined, other values are clamped to [0,1] (NaN to 0). */
export function normalizeScars(value:unknown):Scars|undefined{
  if(!Array.isArray(value)||value.length!==6)return
  return value.map(v=>typeof v==='number'&&Number.isFinite(v)?Math.min(1,Math.max(0,v)):0)
}

/** One-call strike: footprint of `normal` (after spin, on the `sign` side) and the resulting scars. */
export function strikeScars(scars:Scars|undefined,normal:Direction,spinAngle:number,sign:number,load:number,lostShare:number){
  return scarAfterStrike(scars,footprint(normal,spinAngle,sign),load,lostShare)
}

/** Healing or annealing: every lobe relaxes toward zero by `fraction` in [0,1]. All-zero results drop to undefined. */
export function healScars(scars:Scars|undefined,fraction:number){
  if(!scars)return
  const keep=1-Math.min(1,Math.max(0,Number.isFinite(fraction)?fraction:0))
  const out=scars.map(v=>v*keep)
  return out.some(v=>v>0)?out:undefined
}

/** Mean lobe damage, a direction-free summary of how cracked the body is. */
export function meanScar(scars:Scars|undefined){
  return scars?scars.reduce((a,b)=>a+b,0)/6:0
}

/** Direction of greatest damage as a lobe index (0..5 = +x,-x,+y,-y,+z,-z) with its value, or undefined if undamaged. */
export function weakestFace(scars:Scars|undefined){
  if(!scars)return
  let best=-1,value=0
  scars.forEach((v,i)=>{if(v>value){value=v;best=i}})
  return best<0?undefined:{face:best,damage:value}
}
