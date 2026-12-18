import type {ForceGrid} from './grid'
import {ventFootprint, type Supply} from './ventFootprint'
import type {PlanetMaterialModel} from './materials'
import {captureRecords} from './snapshot'

interface Source {feed:Supply;rate:number;t:number}
const MAX_VENTS=16, LIFE=8

/** Continuous supply from an erupting cone. The illuminated area is never a painted
 * circle. Heat enters with the freshly deposited layer and leaves through the same
 * radiation, convection and water-quenching terms as other heat sources. */
export function createVents(grid:ForceGrid, model:PlanetMaterialModel, reliefMax:number,
  delta:Float32Array, lift:(i:number,dz:number)=>void, addHeat:(i:number,h:number)=>void) {
  let sources:Source[]=[]
  // A reusable, transient thickness plane. A frame without eruptions pays no grid sweep.
  let fresh:Float32Array|undefined
  function erupt(lat:number,lon:number,r:number,strength:number) {
    const heat=Math.min(1,strength)
    const h=Math.min(2500*strength,.6*reliefMax)
    const feed=ventFootprint(grid,lat,lon,r,(i,relief,emitted)=>{
      if(!model.globalFluid)lift(i,h*relief)
      addHeat(i,heat*emitted)
    })
    if(model.globalFluid)return
    if(sources.length>=MAX_VENTS)sources.shift()
    sources.push({feed,rate:.3*h/LIFE,t:0})
  }
  function deposit(dt:number) {
    if(!sources.length)return
    const supply=fresh??=new Float32Array(grid.N)
    supply.fill(0)
    let keep=0
    for(const v of sources) {
      // Integral of a linearly declining source. Exactly 0.15 of the initial
      // central cone scale remains to be deposited, even across the last step.
      const end=Math.min(LIFE,v.t+dt)
      const k=(end-v.t)*v.rate*(1-(v.t+end)/ (2*LIFE))
      v.t=end
      v.feed((i,rise,hotFraction)=>{
        const old=delta[i]
        lift(i,k*rise)
        // The hot fraction decreases as the material travels away from the vent.
        // Only material actually retained on the height-limited bed supplies heat.
        supply[i]+=Math.max(0,delta[i]-old)*hotFraction
      })
      if(end<LIFE)sources[keep++]=v
    }
    sources.length=keep
    return supply
  }
  function snapshot() {
    const restore=captureRecords(sources)
    return ()=>{sources=restore()}
  }
  return {erupt,deposit,snapshot,reset(){sources=[];fresh=undefined},get active(){return sources.length>0},get count(){return sources.length}}
}
