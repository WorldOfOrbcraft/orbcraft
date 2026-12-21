import type {KerrFluid3D} from './kerrFluidSolver'
import type {KerrFluidConserved} from './kerrFluidPhysics'
import {bandThermalModel, type RadiationBand} from './radiationBands'
export * from './radiationBands'
import type {KerrFluidMetricSample} from './kerrFluidMetric'
import {sqrtGamma3D} from './kerrFluidMetric'
import type {RadM1Conserved, RadM1Moments, RadM1ThermalModel, RadM1ImplicitOptions} from './radM1Types'
import {kerrRadiationConserved,kerrRadiationFrame} from './kerrRadiationFrame'
import {projectKerrFluidRadiationMatter} from './spacetimeMatter'
import {evaluateKerrRadiation} from './kerrRadiationFlux'
import {coupleKerrRadiationSource} from './kerrRadiationSource'

export {kerrRadiationConserved,kerrRadiationFrame} from './kerrRadiationFrame'
export * from './kerrRadiationFlux'
export * from './kerrRadiationSource'

const fields = ['eK','fx','fy','fz'] as const
const advanceTogether = Symbol('advanceTogether')

/** First-order finite-volume grey M1 transport + backward Euler exchange.
 * Attach to an initialized fluid and subsequently step only through this object.
 * Radiation boundaries extrapolate the last cell unless periodic is requested.
 */
class RadiationGrid {
  private readonly metrics: KerrFluidMetricSample[]
  private readonly volume: number[]
  private state: RadM1Conserved[] = []
  private readonly strides: number[]
  private readonly maxDt: number
  private time: number
  private steps: number
  private escaped = 0
  private exchanged = 0
  private readonly initialEnergy: number

  constructor(
    readonly fluid: KerrFluid3D,
    private readonly thermal: RadM1ThermalModel,
    initial: (x: number,y: number,z: number) => RadM1Moments,
    private readonly periodic: readonly [boolean,boolean,boolean] = [false,false,false],
    private readonly implicit: RadM1ImplicitOptions = {},
    geometry?: RadiationGrid,
  ) {
    this.metrics = geometry?.metrics ?? []
    this.volume = geometry?.volume ?? []
    this.time = fluid.time
    this.steps = fluid.steps
    const [nx,ny,nz] = fluid.cells
    this.strides = [ny*nz,nz,1]
    const bounds = [0,0,0]
    for (let i=0;i<nx;i++) for (let j=0;j<ny;j++) for (let k=0;k<nz;k++) {
      const g = geometry ? this.metrics[this.state.length]! : fluid.metricAt(i,j,k)
      const r = kerrRadiationConserved(initial(...fluid.coordinatesAt(i,j,k)),g)
      this.state.push(r)
      if (geometry) continue
      this.metrics.push(g)
      this.volume.push(sqrtGamma3D(g))
      const {speeds} = evaluateKerrRadiation(r,g,implicit.closure)
      for (let d=0;d<3;d++) bounds[d] = Math.max(bounds[d]!,speeds[d]!)
    }
    this.maxDt = geometry?.maxDt ?? fluid.cfl / bounds.reduce((sum,v,d)=>sum+v/fluid.dx[d]!,0)
    this.initialEnergy = this.radiationEnergy()
  }

  stableStep(): number {
    // The causal bound also encloses ideal GRMHD waves. The fluid still
    // checks actual face Courant numbers at every stage.
    return this.maxDt
  }

  radiation(i:number,j:number,k:number): RadM1Conserved {
    this.fluid.coordinatesAt(i,j,k) // bounds check
    return {...this.state[i*this.strides[0]!+j*this.strides[1]!+k]!}
  }

  radiationEnergy(): number {
    return this.state.reduce((sum,r,p)=>sum+this.volume[p]!*r.eK,0)*this.fluid.dV
  }

  radiationStress(i:number,j:number,k:number) {
    const r = this.radiation(i,j,k)
    const metric = this.metrics[i*this.strides[0]!+j*this.strides[1]!+k]!
    const [fx,fy,fz] = kerrRadiationFrame(metric).toLocalCovector(r.fx,r.fy,r.fz)
    const E = (r.eK+metric.beta1*r.fx+metric.beta2*r.fy+metric.beta3*r.fz)/metric.alpha
    return projectKerrFluidRadiationMatter({metric,radiation:{E,fx,fy,fz},closure:this.implicit.closure})
  }

  /** Integrated Killing energy since attachment. Positive outward and into gas. */
  energyBudget() {
    const energy = this.radiationEnergy()
    return {energy, initial:this.initialEnergy, netOutward:this.escaped, toMatter:this.exchanged,
      residual:energy-this.initialEnergy+this.escaped+this.exchanged}
  }

  protected prepare(dt: number) {
    const {fluid,state,volume,metrics} = this
    if (fluid.steps !== this.steps || fluid.time !== this.time)
      throw new Error('Fluid advanced independently of radiation')
    if (!(dt>0 && dt<=this.maxDt && Number.isFinite(dt))) throw new RangeError('Radiation CFL violation')
    let escaped = 0, exchanged = 0
    const data = state.map((r,p)=>evaluateKerrRadiation(r,metrics[p]!,this.implicit.closure))
    const next = state.map((r,p)=>{
      const out = {...r}
      for (const key of fields) out[key] += dt*data[p]!.source[key]
      return out
    })
    // One shared Rusanov flux per face. Store cell states per proper volume,
    // but difference densitized fluxes and densitized conserved variables.
    for (let d=0;d<3;d++) {
      const stride = this.strides[d]!, n = fluid.cells[d]!, h = dt/fluid.dx[d]!
      for (let p=0;p<state.length;p++) {
        const index = Math.floor(p/stride)%n
        const left = data[p]!, vl = volume[p]!
        if (!index && !this.periodic[d]) {
          escaped -= vl*h*left.fluxes[d]!.eK
          for (const key of fields) next[p]![key] += h*left.fluxes[d]![key]
        }
        if (index===n-1 && !this.periodic[d]) {
          escaped += vl*h*left.fluxes[d]!.eK
          for (const key of fields) next[p]![key] -= h*left.fluxes[d]![key]
          continue
        }
        const q = index===n-1 ? p-(n-1)*stride : p+stride
        const right = data[q]!, vr = volume[q]!
        const a = Math.max(left.speeds[d]!,right.speeds[d]!)
        for (const key of fields) {
          const transfer = 0.5*h*(vl*left.fluxes[d]![key]+vr*right.fluxes[d]![key]
            -a*(vr*state[q]![key]-vl*state[p]![key]))
          next[p]![key] -= transfer/vl
          next[q]![key] += transfer/vr
        }
      }
    }
    const exchange = (matter: KerrFluidConserved,i:number,j:number,k:number) => {
      const p = i*this.strides[0]!+j*this.strides[1]!+k
      const result = coupleKerrRadiationSource(matter,next[p]!,metrics[p]!,fluid.eos,this.thermal,dt,this.implicit)
      exchanged += volume[p]!*(next[p]!.eK-result.radiation.eK)
      next[p] = result.radiation
      return result.matter
    }
    const commit = () => {
      this.state = next
      this.escaped += escaped*fluid.dV
      this.exchanged += exchanged*fluid.dV
      this.time = fluid.time
      this.steps = fluid.steps
    }
    return {exchange,commit}
  }

  static [advanceTogether](grids: readonly RadiationGrid[],dt:number): number {
    const stages = grids.map(grid=>grid.prepare(dt))
    const fluid = grids[0]!.fluid
    // Alternate the order to avoid consistently privileging the first band.
    if (fluid.steps%2) stages.reverse()
    fluid.step(dt,(matter,i,j,k)=>{
      for (const stage of stages) matter = stage.exchange(matter,i,j,k)
      return matter
    })
    for (const stage of stages) stage.commit()
    return dt
  }
}

export class CoupledKerrRadiation3D extends RadiationGrid {
  constructor(fluid: KerrFluid3D, thermal: RadM1ThermalModel,
    initial: (x:number,y:number,z:number)=>RadM1Moments,
    periodic?: readonly [boolean,boolean,boolean], implicit?: RadM1ImplicitOptions) {
    super(fluid,thermal,initial,periodic,implicit)
  }
  step(dt = this.stableStep()): number {
    return RadiationGrid[advanceTogether]([this],dt)
  }
}

/** Independent frequency bands sharing a gas update. No inter-band shifts. */
export class MultigroupKerrRadiation3D {
  private readonly grids: RadiationGrid[]
  constructor(
    readonly fluid: KerrFluid3D,
    bands: readonly RadiationBand[],
    initial: (x:number,y:number,z:number,band:number)=>RadM1Moments,
    periodic: readonly [boolean,boolean,boolean] = [false,false,false],
    implicit: RadM1ImplicitOptions = {},
  ) {
    if (!bands.length) throw new RangeError('Expected at least one radiation band')
    this.grids = []
    bands.forEach((band,i)=>{
      if (i && bands[i-1]!.upperHz !== band.lowerHz)
        throw new RangeError('Radiation bands must be contiguous and ordered')
      this.grids.push(new RadiationGrid(fluid,bandThermalModel(band),(x,y,z)=>initial(x,y,z,i),periodic,implicit,this.grids[0]))
    })
  }

  stableStep(): number { return this.grids[0]!.stableStep() }
  step(dt = this.stableStep()): number { return RadiationGrid[advanceTogether](this.grids,dt) }
  radiation(i:number,j:number,k:number,band:number): RadM1Conserved {
    const grid = this.grids[band]
    if (!grid) throw new RangeError('Invalid radiation band')
    return grid.radiation(i,j,k)
  }
  energyBudgets() { return this.grids.map(grid=>grid.energyBudget()) }

  /** Project each band separately before adding stresses. Same chart and slice only. */
  matterProjection(i:number,j:number,k:number) {
    const gas = projectKerrFluidRadiationMatter({
      metric:this.fluid.metricAt(i,j,k), fluid:this.fluid.primitive(i,j,k), eos:this.fluid.eos,
    })
    let energy = gas.energy
    const momentum = [...gas.momentum] as [number,number,number]
    const stress = [...gas.stress] as [number,number,number,number,number,number]
    for (const grid of this.grids) {
      const r = grid.radiationStress(i,j,k)
      energy += r.energy
      for (let m=0;m<3;m++) momentum[m]! += r.momentum[m]!
      for (let m=0;m<6;m++) stress[m]! += r.stress[m]!
    }
    return {energy,momentum,stress}
  }
}
