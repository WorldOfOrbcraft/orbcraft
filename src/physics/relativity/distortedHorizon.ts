import {SYM3, symmetric3Invert} from './spacetimeBssn'
import {gridIndex} from './spacetimeInitialData'
import {FIELD_AXX, FIELD_GXX, FIELD_K, FIELD_W} from './spacetimeTypes'
import type {HorizonSlice} from './horizonFinder'

type Point = readonly [number, number, number]
const axes = [0, 1, 2] as const

/** Radius = c0 + c1*x + c2*y + c3*z + c4*(x²-z²) + c5*(y²-z²)
 * + c6*xy + c7*xz + c8*yz, with x,y,z unit-direction components. */
export type HorizonCoefficients = readonly [number, number, number, number, number, number, number, number, number]
export interface DistortedHorizonOptions {
  readonly center?: Point
  readonly initialCoefficients: HorizonCoefficients
  readonly latitudeBands?: number
  readonly tolerance?: number
  readonly maxIterations?: number
}
export interface DistortedHorizonDiagnostic {
  readonly coefficients: HorizonCoefficients
  readonly center: Point
  readonly area: number
  readonly irreducibleMass: number
  readonly meanExpansion: number
  readonly rmsExpansion: number
  readonly maxAbsExpansion: number
  readonly sampleCount: number
}
export interface DistortedHorizonResult {
  readonly status: 'converged' | 'max-iterations' | 'line-search-failed' | 'singular-jacobian' | 'invalid-surface'
  readonly iterations: number
  readonly surface?: DistortedHorizonDiagnostic
  readonly message?: string
}

function basis(n: Point): number[] {
  const [x, y, z] = n
  return [1, x, y, z, x*x-z*z, y*y-z*z, x*y, x*z, y*z]
}
function radius(c: readonly number[], n: Point): number {
  return basis(n).reduce((sum, value, i) => sum + value * c[i]!, 0)
}
function level(c: readonly number[], p: Point): number {
  const r = Math.hypot(...p)
  if (!(r > 0)) throw new RangeError('Surface derivatives reached the center')
  return r - radius(c, [p[0]/r, p[1]/r, p[2]/r])
}
function stencil(coordinate: number, first: number, spacing: number, count: number) {
  const index = (coordinate - first) / spacing
  if (!(index >= 1 && index <= count - 2)) throw new RangeError('Surface leaves the cubic interpolation domain')
  const cell = Math.min(Math.floor(index), count - 3), t = index - cell, t2 = t*t, t3 = t2*t
  return {start: cell - 1, w: [-t/2+t2-t3/2, 1-2.5*t2+1.5*t3, t/2+2*t2-1.5*t3, -t2/2+t3/2],
    d: [-0.5+2*t-1.5*t2, -5*t+4.5*t2, 0.5+4*t-4.5*t2, -t+1.5*t2].map(v => v/spacing)}
}

function makeEvaluator(slice: HorizonSlice, center: Point, bands: number) {
  const {grid} = slice, fields = slice.snapshotFields()
  if ([grid.nx, grid.ny, grid.nz].some(n => n < 4) || fields.length < FIELD_AXX+6 ||
    fields.slice(FIELD_W, FIELD_AXX+6).some(field => field.length !== grid.totalPoints)) throw new RangeError('Invalid BSSN field grid')
  const directions: Point[] = []
  for (let i=0; i<bands; i++) {
    const z = -1 + (2*i+1)/bands, xy = Math.sqrt(1-z*z)
    for (let j=0; j<2*bands; j++) {
      const phi = Math.PI*(j+0.5)/bands
      directions.push([xy*Math.cos(phi), xy*Math.sin(phi), z])
    }
  }
  return (c: HorizonCoefficients) => {
    const expansions: number[] = []
    let area = 0
    for (const n of directions) {
      const r = radius(c, n)
      if (!(r > 0 && Number.isFinite(r))) throw new RangeError('Surface radius must be positive at every sample')
      const p: Point = [r*n[0], r*n[1], r*n[2]]
      const h = r * 1e-4, f0 = level(c, p), grad = [0, 0, 0], hess = Array.from({length:3}, () => [0,0,0])
      const offset = (i: number, a: number, j?: number, b = 0): Point => {
        const q = [...p] as [number, number, number]; q[i]! += a; if (j !== undefined) q[j]! += b; return q
      }
      for (const i of axes) {
        const plus = level(c, offset(i,h)), minus = level(c, offset(i,-h))
        grad[i] = (plus-minus)/(2*h); hess[i]![i] = (plus-2*f0+minus)/(h*h)
        for (let j=i+1; j<3; j++) hess[i]![j] = hess[j]![i] =
          (level(c,offset(i,h,j,h))-level(c,offset(i,h,j,-h))-level(c,offset(i,-h,j,h))+level(c,offset(i,-h,j,-h)))/(4*h*h)
      }
      const st = [stencil(center[0]+p[0],grid.xMin+grid.dx/2,grid.dx,grid.nx),
        stencil(center[1]+p[1],grid.yMin+grid.dy/2,grid.dy,grid.ny), stencil(center[2]+p[2],grid.zMin+grid.dz/2,grid.dz,grid.nz)]
      const values = new Float64Array(FIELD_AXX+6), derivatives = axes.map(() => new Float64Array(FIELD_K))
      for (let k=0;k<4;k++) for (let j=0;j<4;j++) for (let i=0;i<4;i++) {
        const at = gridIndex(grid,st[0]!.start+i,st[1]!.start+j,st[2]!.start+k)
        // All field components share the interpolation stencil.
        const x = st[0]!.w[i]!, y = st[1]!.w[j]!, z = st[2]!.w[k]!
        const weight = x*y*z
        const dx = st[0]!.d[i]!*y*z, dy = st[1]!.d[j]!*x*z, dz = st[2]!.d[k]!*x*y
        for (let f=0;f<values.length;f++) {
          const v = fields[f]![at]!
          values[f]! += weight*v
          if (f<FIELD_K) {
            derivatives[0]![f]! += dx*v
            derivatives[1]![f]! += dy*v
            derivatives[2]![f]! += dz*v
          }
        }
      }
      const inv = new Float64Array(6), det = symmetric3Invert(values[1]!,values[2]!,values[3]!,values[4]!,values[5]!,values[6]!,inv,0), w = values[FIELD_W]!
      // Sylvester criterion: inv[5] is the second leading minor divided by det.
      if (!(w>0 && det>0 && values[FIELD_GXX]!>0 && inv[5]!>0)) throw new RangeError('Invalid BSSN metric or conformal factor')
      const raised = axes.map(i => axes.reduce<number>((s,j) => s+inv[SYM3[i]![j]]!*grad[j]!,0))
      const norm = Math.sqrt(axes.reduce<number>((s,i) => s+grad[i]!*raised[i]!,0))
      if (!(norm>0 && Number.isFinite(norm))) throw new RangeError('Invalid surface normal')
      const normal = raised.map(v => v/norm)
      let expansion = -2*values[FIELD_K]!/3, curvature = 0
      for (const i of axes) {
        expansion -= 2*normal[i]!*derivatives[i]![FIELD_W]!
        for (const j of axes) {
          const ij = SYM3[i]![j]!
          let covH = hess[i]![j]!
          for (const k of axes) covH -= raised[k]!/2*(derivatives[i]![FIELD_GXX+SYM3[j]![k]!]! + derivatives[j]![FIELD_GXX+SYM3[i]![k]!]! - derivatives[k]![FIELD_GXX+ij]!)
          const nn = normal[i]!*normal[j]!
          curvature += (inv[ij]!-nn)*covH/norm
          expansion += values[FIELD_AXX+ij]!*nn
        }
      }
      expansion += w*curvature
      const density = r*r*Math.sqrt(det)*norm/w**2
      if (!Number.isFinite(expansion) || !Number.isFinite(density)) throw new RangeError('Non-finite surface diagnostic')
      expansions.push(expansion); area += density
    }
    const count = directions.length, mean = expansions.reduce((a,b) => a+b,0)/count
    area *= 4*Math.PI/count
    const surface: DistortedHorizonDiagnostic = {center: [...center], coefficients: [...c], area, irreducibleMass: Math.sqrt(area/(16*Math.PI)), meanExpansion: mean,
      rmsExpansion: Math.sqrt(expansions.reduce((a,b) => a+b*b,0)/count), maxAbsExpansion: Math.max(...expansions.map(Math.abs)), sampleCount: count}
    return {surface, expansions}
  }
}

function solve(a: number[][], b: number[]): number[] | undefined {
  const n = b.length
  for (let i=0;i<n;i++) {
    let pivot=i
    for (let j=i+1;j<n;j++) if (Math.abs(a[j]![i]!)>Math.abs(a[pivot]![i]!)) pivot=j
    if (Math.abs(a[pivot]![i]!)<1e-12) return undefined
    ;[a[i],a[pivot]]=[a[pivot]!,a[i]!]; [b[i],b[pivot]]=[b[pivot]!,b[i]!]
    for (let j=i+1;j<n;j++) {
      const factor=a[j]![i]!/a[i]![i]!
      for (let k=i;k<n;k++) a[j]![k]! -= factor*a[i]![k]!
      b[j]! -= factor*b[i]!
    }
  }
  const x=Array<number>(n).fill(0)
  for (let i=n-1;i>=0;i--) { let v=b[i]!; for (let j=i+1;j<n;j++) v-=a[i]![j]!*x[j]!; x[i]=v/a[i]![i]! }
  return x
}

/** Solve the collocated outgoing-expansion equation in the degree-two star-shaped basis. */
export function findDistortedHorizon(slice: HorizonSlice, options: DistortedHorizonOptions): DistortedHorizonResult {
  const center = options.center ?? slice.grid.center, bands = options.latitudeBands ?? 8, tolerance = options.tolerance ?? 0.005, maxIterations = options.maxIterations ?? 15
  if (!center.every(Number.isFinite) || options.initialCoefficients.length !== 9 || !options.initialCoefficients.every(Number.isFinite) ||
    !Number.isSafeInteger(bands) || bands<3 || bands>64 || !(Number.isFinite(tolerance) && tolerance>0) || !Number.isSafeInteger(maxIterations) || maxIterations<0 || maxIterations>100) throw new RangeError('Invalid distorted horizon options')
  const evaluate = makeEvaluator(slice,center,bands)
  let c = [...options.initialCoefficients] as unknown as HorizonCoefficients
  let current: ReturnType<typeof evaluate>
  try { current=evaluate(c) } catch (error) { return {status:'invalid-surface',iterations:0,message:String(error)} }
  for (let iteration=0;iteration<=maxIterations;iteration++) {
    if (current.surface.maxAbsExpansion<=tolerance) return {status:'converged',iterations:iteration,surface:current.surface}
    if (iteration===maxIterations) return {status:'max-iterations',iterations:iteration,surface:current.surface}
    const columns: number[][] = []
    try {
      for (let j=0;j<9;j++) {
        const step=Math.max(Math.abs(c[0]),1)*1e-4, next=[...c] as unknown as HorizonCoefficients
        ;(next as unknown as number[])[j]! += step
        const e=evaluate(next).expansions
        columns.push(e.map((v,i) => (v-current.expansions[i]!)/step))
      }
    } catch (error) { return {status:'invalid-surface',iterations:iteration,surface:current.surface,message:String(error)} }
    const matrix=columns.map(a => columns.map(b => a.reduce((s,v,i) => s+v*b[i]!,0)))
    const rhs=columns.map(a => -a.reduce((s,v,i) => s+v*current.expansions[i]!,0))
    const delta=solve(matrix,rhs)
    if (!delta || !delta.every(Number.isFinite)) return {status:'singular-jacobian',iterations:iteration,surface:current.surface}
    let accepted=false
    for (let scale=1;scale>=1/128;scale/=2) {
      const next=c.map((v,i) => v+scale*delta[i]!) as unknown as HorizonCoefficients
      try { const candidate=evaluate(next); if (candidate.surface.rmsExpansion<current.surface.rmsExpansion) { c=next; current=candidate; accepted=true; break } } catch { /* Try a smaller step. */ }
    }
    if (!accepted) return {status:'line-search-failed',iterations:iteration,surface:current.surface}
  }
  throw new Error('Unreachable')
}
