/** Linear-reproducing SPH corrections on a 3-D `HydroState`: kernel moment matrices, a conditioned pseudo-inverse,
 * the corrected gradient and vector gradient, surface normals, mask and curvature, and linear-reproducing
 * interpolation. Positions in m, masses in kg, h in m. No time stepping and no forces. Inputs are never mutated.
 *
 * Notation. d_ij = x_j − x_i, V_j = m_j/ρ_j, ∇_iW_ij = W'(r)·(x_i − x_j)/r. The moment matrix
 * B_i = Σ_j V_j ∇_iW_ij ⊗ d_ij is symmetric, positive semi-definite and dimensionless (≈ I in a complete interior). */
import type {HydroState} from './hydro'
import {SPH_SUPPORT,sphDensity3,sphKernel3,sphPairs3,sphSlope3} from './sph3'

/** Symmetric 3×3 matrices are stored as six numbers per particle: xx, yy, zz, xy, xz, yz. General 3×3: row-major nine. */
export const SYM3 = 6
export const SURFACE_INTERIOR = 0
export const SURFACE_EDGE = 1
export const SURFACE_ISOLATED = 2

export interface ConditionOptions {
  /** Eigenvalues of B below this are not inverted. B ≈ 1 in the bulk and ≈ 0.5 on a flat free surface. Default 0.05. */
  eigenvalueFloor?:number
  /** Eigenvalues below relativeFloor·λmax are not inverted either. Default 1e-3. */
  relativeFloor?:number
}
export interface SurfaceMaskOptions extends ConditionOptions {
  /** A particle with Σ V_j W_ij below this is on the surface. Default 0.9. */
  gammaMax?:number
  /** A particle whose edge strength h·|Σ V_j ∇W| exceeds this is on the surface. Default 0.26. */
  strengthMin?:number
}
export interface InterpolationOptions {
  /** Largest λmax/λmin of the scaled 4×4 moment matrix for the linear fit; otherwise Shepard. Default 1e4. */
  maxCondition?:number
  /** Value where no particle lies inside 2h. Default NaN: no data is not zero. */
  fallback?:number
}

/** Neighbour graph and volumes of one `HydroState`, in compressed-row form. A snapshot: later edits to the state are not seen. */
export interface SurfaceFitSystem {
  readonly kind:'surface-fit-system'
  readonly count:number
  readonly hM:number
  readonly positionM:Float64Array
  readonly densityKgM3:Float64Array
  readonly volumeM3:Float64Array
  /** Neighbours of particle i are entries offsets[i] … offsets[i+1]−1, in ascending particle index. Self is not listed. */
  readonly offsets:Uint32Array
  readonly neighbour:Int32Array
  /** x_j − x_i, three per entry. */
  readonly separationM:Float64Array
  readonly distanceM:Float64Array
  readonly kernel:Float64Array
  readonly slope:Float64Array
}
export type SurfaceSource = HydroState|SurfaceFitSystem

const finite3 = (v:readonly number[]|undefined) => !!v && v.length===3 && Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2])

/** Build the neighbour graph. Throws RangeError for h ≤ 0, a bad particle, a non-positive density, or coincident particles
 * (the kernel gradient has no direction there; `stepHydro` refuses them too). `densityKgM3` overrides the summation density. */
export function prepare(state:HydroState,options:{densityKgM3?:readonly number[]} = {}):SurfaceFitSystem {
  const {particles:p,hM:h} = state,n = p.length
  if (!(h>0) || !Number.isFinite(h)) throw new RangeError('Expected a positive finite smoothing length')
  const positions = p.map(q => q.positionM),masses = p.map(q => q.massKg)
  p.forEach(q => {
    if (!(q.massKg>0) || !Number.isFinite(q.massKg) || !finite3(q.positionM)) throw new RangeError('Invalid SPH particle')
  })
  const pairs = sphPairs3(positions,h)
  const positionM = new Float64Array(3*n)
  positions.forEach((x,i) => positionM.set(x,3*i))
  const offsets = new Uint32Array(n+1)
  for (const [i,j] of pairs) { offsets[i+1]++; offsets[j+1]++ }
  for (let i = 0;i<n;i++) offsets[i+1] += offsets[i]
  const total = offsets[n],neighbour = new Int32Array(total),separationM = new Float64Array(3*total)
  const distanceM = new Float64Array(total),kernel = new Float64Array(total),slope = new Float64Array(total)
  const cursor = offsets.slice(0,n)
  for (const [i,j] of pairs) {
    const dx = positionM[3*j]-positionM[3*i],dy = positionM[3*j+1]-positionM[3*i+1],dz = positionM[3*j+2]-positionM[3*i+2]
    const r = Math.sqrt(dx*dx+dy*dy+dz*dz)
    if (!(r>0)) throw new RangeError('Coincident SPH samples')
    const w = sphKernel3(r,h),s = sphSlope3(r,h)
    for (const [a,b,sign] of [[i,j,1],[j,i,-1]] as const) {
      const k = cursor[a]++
      neighbour[k] = b
      separationM[3*k] = sign*dx; separationM[3*k+1] = sign*dy; separationM[3*k+2] = sign*dz
      distanceM[k] = r; kernel[k] = w; slope[k] = s
    }
  }
  const given = options.densityKgM3
  if (given && given.length!==n) throw new RangeError(`densityKgM3 has ${given.length} entries for ${n} particles`)
  const density = given ? Float64Array.from(given) : Float64Array.from(sphDensity3(positions,masses,h,pairs))
  const volumeM3 = new Float64Array(n)
  for (let i = 0;i<n;i++) {
    if (!(density[i]>0) || !Number.isFinite(density[i])) throw new RangeError('Non-positive SPH density')
    volumeM3[i] = masses[i]/density[i]
  }
  return {kind:'surface-fit-system',count:n,hM:h,positionM,densityKgM3:density,volumeM3,offsets,neighbour,separationM,distanceM,kernel,slope}
}

function system(source:SurfaceSource):SurfaceFitSystem {
  return 'kind' in source ? source : prepare(source)
}

function floors(options:ConditionOptions) {
  const abs = options.eigenvalueFloor ?? .05,rel = options.relativeFloor ?? 1e-3
  if (!(abs>=0) || !Number.isFinite(abs) || !(rel>=0) || !Number.isFinite(rel)) throw new RangeError('Eigenvalue floors must be finite and non-negative')
  return {abs,rel}
}

function checkLength(n:number,name:string,v:{length:number}) {
  if (v.length!==n) throw new RangeError(`${name} has ${v.length} entries for ${n} particles`)
}

// Cyclic Jacobi for a symmetric n×n (n ≤ 4). Shared scratch, synchronous use only. Results are sorted by descending value:
// VALS[k], and eigenvector k in VECS[k·n … k·n+n−1].
const WORK = new Float64Array(16),ROT = new Float64Array(16),VALS = new Float64Array(4),VECS = new Float64Array(16)
function jacobi(n:number) {
  ROT.fill(0)
  for (let i = 0;i<n;i++) ROT[i*n+i] = 1
  for (let sweep = 0;sweep<60;sweep++) {
    let off = 0,diag = 0
    for (let p = 0;p<n;p++) { diag += WORK[p*n+p]**2; for (let q = p+1;q<n;q++) off += WORK[p*n+q]**2 }
    if (off===0 || off<=1e-30*diag) break
    for (let p = 0;p<n-1;p++) for (let q = p+1;q<n;q++) {
      const apq = WORK[p*n+q]
      if (apq===0) continue
      const theta = (WORK[q*n+q]-WORK[p*n+p])/(2*apq)
      const t = (theta<0 ? -1 : 1)/(Math.abs(theta)+Math.sqrt(theta*theta+1)),c = 1/Math.sqrt(t*t+1),s = t*c
      for (let k = 0;k<n;k++) {
        const akp = WORK[k*n+p],akq = WORK[k*n+q]
        WORK[k*n+p] = c*akp-s*akq; WORK[k*n+q] = s*akp+c*akq
      }
      for (let k = 0;k<n;k++) {
        const apk = WORK[p*n+k],aqk = WORK[q*n+k]
        WORK[p*n+k] = c*apk-s*aqk; WORK[q*n+k] = s*apk+c*aqk
      }
      for (let k = 0;k<n;k++) {
        const vkp = ROT[k*n+p],vkq = ROT[k*n+q]
        ROT[k*n+p] = c*vkp-s*vkq; ROT[k*n+q] = s*vkp+c*vkq
      }
    }
  }
  const order = [0,1,2,3].slice(0,n).sort((a,b) => WORK[b*n+b]-WORK[a*n+a])
  order.forEach((src,k) => {
    VALS[k] = WORK[src*n+src]
    for (let r = 0;r<n;r++) VECS[k*n+r] = ROT[r*n+src]
  })
}

/** Eigen-decompose the symmetric 3×3 stored at m[o … o+5]; leaves the sorted result in VALS/VECS. */
function eigen3(m:Float64Array,o:number) {
  WORK[0] = m[o]; WORK[4] = m[o+1]; WORK[8] = m[o+2]
  WORK[1] = WORK[3] = m[o+3]; WORK[2] = WORK[6] = m[o+4]; WORK[5] = WORK[7] = m[o+5]
  jacobi(3)
}

/** Rank kept by the floors for the sorted eigenvalues in VALS (n of them). */
function keptRank(n:number,abs:number,rel:number) {
  const threshold = Math.max(abs,rel*VALS[0]!)
  let rank = 0
  while (rank<n && VALS[rank]!>0 && VALS[rank]!>=threshold) rank++
  return rank
}

/** Conditioned inverse of the symmetric 3×3 at m[o…]: Σ over kept eigenpairs of v vᵀ/λ, written to out[oo…]. Returns the rank. */
function pseudoInverse3(m:Float64Array,o:number,out:Float64Array,oo:number,abs:number,rel:number) {
  eigen3(m,o)
  const rank = keptRank(3,abs,rel)
  for (let k = 0;k<SYM3;k++) out[oo+k] = 0
  for (let k = 0;k<rank;k++) {
    const x = VECS[3*k]!,y = VECS[3*k+1]!,z = VECS[3*k+2]!,inv = 1/VALS[k]!
    out[oo] += inv*x*x; out[oo+1] += inv*y*y; out[oo+2] += inv*z*z
    out[oo+3] += inv*x*y; out[oo+4] += inv*x*z; out[oo+5] += inv*y*z
  }
  return rank
}

const apply3 = (l:Float64Array,o:number,x:number,y:number,z:number):[number,number,number] => [
  l[o]*x+l[o+3]*y+l[o+4]*z,
  l[o+3]*x+l[o+1]*y+l[o+5]*z,
  l[o+4]*x+l[o+5]*y+l[o+2]*z
]

export interface MomentField {
  /** Σ_j V_j W_ij with the self term: 1 in a complete interior, smaller at free surfaces. */
  gamma:Float64Array
  /** Σ_j V_j W_ij d_ij, three per particle, m. Zero for a symmetric neighbourhood. */
  firstMomentM:Float64Array
  /** B_i = Σ_j V_j ∇_iW_ij ⊗ d_ij, six per particle (xx, yy, zz, xy, xz, yz), dimensionless. */
  matrix:Float64Array
  /** Kernel neighbours inside 2h, self excluded. */
  neighbours:Uint32Array
}

/** 01. Zeroth, first and second kernel moments of every particle. */
export function momentMatrices(source:SurfaceSource):MomentField {
  const s = system(source),n = s.count
  const gamma = new Float64Array(n),firstMomentM = new Float64Array(3*n),matrix = new Float64Array(SYM3*n),neighbours = new Uint32Array(n)
  const w0 = sphKernel3(0,s.hM)
  for (let i = 0;i<n;i++) {
    gamma[i] = s.volumeM3[i]*w0
    neighbours[i] = s.offsets[i+1]-s.offsets[i]
    for (let k = s.offsets[i];k<s.offsets[i+1];k++) {
      const v = s.volumeM3[s.neighbour[k]],dx = s.separationM[3*k],dy = s.separationM[3*k+1],dz = s.separationM[3*k+2]
      const vw = v*s.kernel[k],c = -v*s.slope[k]/s.distanceM[k]
      gamma[i] += vw
      firstMomentM[3*i] += vw*dx; firstMomentM[3*i+1] += vw*dy; firstMomentM[3*i+2] += vw*dz
      const o = SYM3*i
      matrix[o] += c*dx*dx; matrix[o+1] += c*dy*dy; matrix[o+2] += c*dz*dz
      matrix[o+3] += c*dx*dy; matrix[o+4] += c*dx*dz; matrix[o+5] += c*dy*dz
    }
  }
  return {gamma,firstMomentM,matrix,neighbours}
}

export interface ConditionField {
  /** Three eigenvalues of B per particle, descending. */
  eigenvalues:Float64Array
  /** λmax/λmin; Infinity when λmin ≤ 0, and a number beyond 1e10 when it is only rounding noise (a planar or collinear neighbourhood). */
  condition:Float64Array
  /** Eigenvalues kept by the floors: 3 full, 2 planar, 1 linear, 0 isolated. */
  rank:Uint8Array
}

/** 02. Spectrum, condition number and kept rank of each moment matrix. */
export function conditioning(source:SurfaceSource,options:ConditionOptions = {}):ConditionField {
  const s = system(source),{abs,rel} = floors(options),n = s.count,m = momentMatrices(s).matrix
  const eigenvalues = new Float64Array(3*n),condition = new Float64Array(n),rank = new Uint8Array(n)
  for (let i = 0;i<n;i++) {
    eigen3(m,SYM3*i)
    for (let k = 0;k<3;k++) eigenvalues[3*i+k] = VALS[k]!
    condition[i] = VALS[2]!>0 ? VALS[0]!/VALS[2]! : Infinity
    rank[i] = keptRank(3,abs,rel)
  }
  return {eigenvalues,condition,rank}
}

export interface CorrectionField {
  /** L_i, six per particle: the pseudo-inverse of B_i over the kept eigenvalues, 1 on its range. */
  matrix:Float64Array
  rank:Uint8Array
}

/** 03. Conditioned correction matrices L = B⁺. L·B is the projector onto the kept eigenspace, so it is the identity at full
 * rank. Directions with eigenvalues under the floors are zeroed rather than amplified. */
export function correctionMatrices(source:SurfaceSource,options:ConditionOptions = {}):CorrectionField {
  const s = system(source),{abs,rel} = floors(options),n = s.count,m = momentMatrices(s).matrix
  const matrix = new Float64Array(SYM3*n),rank = new Uint8Array(n)
  for (let i = 0;i<n;i++) rank[i] = pseudoInverse3(m,SYM3*i,matrix,SYM3*i,abs,rel)
  return {matrix,rank}
}

/** Σ_j V_j (f_j − f_i) ∇_iW_ij, uncorrected, at particle i, over neighbours accepted by `use`. */
function rawGradient(s:SurfaceFitSystem,values:ArrayLike<number>,i:number,use?:(j:number)=>boolean):[number,number,number] {
  let x = 0,y = 0,z = 0
  for (let k = s.offsets[i];k<s.offsets[i+1];k++) {
    const j = s.neighbour[k]
    if (use && !use(j)) continue
    const c = -s.volumeM3[j]*s.slope[k]/s.distanceM[k]*(values[j]-values[i])
    x += c*s.separationM[3*k]; y += c*s.separationM[3*k+1]; z += c*s.separationM[3*k+2]
  }
  return [x,y,z]
}

/** 04. Linear-reproducing gradient ∇f_i = L_i Σ_j V_j (f_j − f_i) ∇_iW_ij, three per particle, units of f per m. Exact for a
 * linear field on any particle set whose B_i has full kept rank, ordered or not and at surfaces. Where rank is lower, the
 * gradient component along the dropped directions is zero. Not conservative: use it for diagnostics, not for forces. */
export function linearGradient(source:SurfaceSource,values:readonly number[],options:ConditionOptions = {}):Float64Array {
  const s = system(source)
  checkLength(s.count,'values',values)
  const {matrix} = correctionMatrices(s,options),out = new Float64Array(3*s.count)
  for (let i = 0;i<s.count;i++) out.set(apply3(matrix,SYM3*i,...rawGradient(s,values,i)),3*i)
  return out
}

export interface VectorGradientField {
  /** ∂v_a/∂x_b, nine per particle, row-major [a·3 + b]. */
  tensor:Float64Array
  divergence:Float64Array
  /** ∇×v, three per particle. */
  curl:Float64Array
}

/** 05. Linear-reproducing gradient tensor of a vector field with its divergence and curl. Exact for linear fields at full
 * rank, so rigid rotation gives zero divergence and 2ω curl at surfaces too. */
export function linearVectorGradient(source:SurfaceSource,vectors:readonly (readonly number[])[],options:ConditionOptions = {}):VectorGradientField {
  const s = system(source),n = s.count
  checkLength(n,'vectors',vectors)
  vectors.forEach(v => { if (v.length<3) throw new RangeError('Vectors need three components') })
  const {matrix} = correctionMatrices(s,options),tensor = new Float64Array(9*n),divergence = new Float64Array(n),curl = new Float64Array(3*n)
  const component = [0,1,2].map(a => vectors.map(v => v[a]))
  for (let i = 0;i<n;i++) for (let a = 0;a<3;a++) tensor.set(apply3(matrix,SYM3*i,...rawGradient(s,component[a],i)),9*i+3*a)
  for (let i = 0;i<n;i++) {
    const t = 9*i
    divergence[i] = tensor[t]+tensor[t+4]+tensor[t+8]
    curl[3*i] = tensor[t+7]-tensor[t+5]; curl[3*i+1] = tensor[t+2]-tensor[t+6]; curl[3*i+2] = tensor[t+3]-tensor[t+1]
  }
  return {tensor,divergence,curl}
}

export interface NormalField {
  /** Outward unit normal, three per particle; (0, 0, 0) where the strength is under `normalFloor`. */
  normal:Float64Array
  /** Edge strength h·|Σ_j V_j ∇_iW_ij|, dimensionless. Near 0 in a symmetric interior. */
  strength:Float64Array
}

/** 06. Surface normals from the kernel gradient of the unit colour field, n = −g/|g| with g = Σ_j V_j ∇_iW_ij. g points into
 * the material, so n points out. Accurate where the surface is smooth on the scale of h; noisy in the bulk. */
export function surfaceNormals(source:SurfaceSource,options:{normalFloor?:number} = {}):NormalField {
  const s = system(source),n = s.count,floor = options.normalFloor ?? 1e-6
  if (!(floor>=0) || !Number.isFinite(floor)) throw new RangeError('normalFloor must be finite and non-negative')
  const normal = new Float64Array(3*n),strength = new Float64Array(n)
  for (let i = 0;i<n;i++) {
    let x = 0,y = 0,z = 0
    for (let k = s.offsets[i];k<s.offsets[i+1];k++) {
      const c = -s.volumeM3[s.neighbour[k]]*s.slope[k]/s.distanceM[k]
      x += c*s.separationM[3*k]; y += c*s.separationM[3*k+1]; z += c*s.separationM[3*k+2]
    }
    const g = Math.sqrt(x*x+y*y+z*z)
    strength[i] = g*s.hM
    if (strength[i]>floor) { normal[3*i] = -x/g; normal[3*i+1] = -y/g; normal[3*i+2] = -z/g }
  }
  return {normal,strength}
}

export interface SurfaceMask {
  /** SURFACE_INTERIOR, SURFACE_EDGE or SURFACE_ISOLATED per particle. */
  mask:Uint8Array
  interior:number
  surface:number
  isolated:number
}

/** 07. Free-surface mask. A particle with no neighbours is isolated. Otherwise it is on the surface if Γ < gammaMax, or its edge
 * strength exceeds strengthMin, or its moment matrix has fewer than three kept eigenvalues. The thresholds were set on cubic
 * lattices with h = 1.2–1.3 spacings; other spacings need their own. */
export function surfaceMask(source:SurfaceSource,options:SurfaceMaskOptions = {}):SurfaceMask {
  const s = system(source),gammaMax = options.gammaMax ?? .9,strengthMin = options.strengthMin ?? .26
  if (!(gammaMax>=0) || !Number.isFinite(gammaMax) || !(strengthMin>=0) || !Number.isFinite(strengthMin)) throw new RangeError('Mask thresholds must be finite and non-negative')
  const {gamma,neighbours} = momentMatrices(s),{rank} = correctionMatrices(s,options),{strength} = surfaceNormals(s)
  const mask = new Uint8Array(s.count)
  let interior = 0,surface = 0,isolated = 0
  for (let i = 0;i<s.count;i++) {
    if (!neighbours[i]) { mask[i] = SURFACE_ISOLATED; isolated++ }
    else if (gamma[i]<gammaMax || strength[i]>strengthMin || rank[i]<3) { mask[i] = SURFACE_EDGE; surface++ }
    else interior++
  }
  return {mask,interior,surface,isolated}
}

/** 08. Mean curvature of the free surface, κ = ∇·n̂ with n̂ the outward normal, in 1/m (2/R on a sphere, 0 on a plane). It is
 * the linear-reproducing divergence of the normals of the surface neighbours only, so interior particles, whose normals are
 * undefined, do not enter. NaN for particles that are not on the surface or whose surface neighbourhood has rank < 2. */
export function surfaceCurvature(source:SurfaceSource,options:SurfaceMaskOptions = {}):Float64Array {
  const s = system(source),n = s.count,{abs,rel} = floors(options)
  const {mask} = surfaceMask(s,options),{normal} = surfaceNormals(s)
  const band = (j:number) => mask[j]===SURFACE_EDGE && (normal[3*j]!==0 || normal[3*j+1]!==0 || normal[3*j+2]!==0)
  const out = new Float64Array(n).fill(NaN),b = new Float64Array(SYM3),l = new Float64Array(SYM3)
  for (let i = 0;i<n;i++) {
    if (mask[i]!==SURFACE_EDGE || !band(i)) continue
    b.fill(0)
    for (let k = s.offsets[i];k<s.offsets[i+1];k++) {
      const j = s.neighbour[k]
      if (!band(j)) continue
      const c = -s.volumeM3[j]*s.slope[k]/s.distanceM[k],dx = s.separationM[3*k],dy = s.separationM[3*k+1],dz = s.separationM[3*k+2]
      b[0] += c*dx*dx; b[1] += c*dy*dy; b[2] += c*dz*dz; b[3] += c*dx*dy; b[4] += c*dx*dz; b[5] += c*dy*dz
    }
    if (pseudoInverse3(b,0,l,0,abs,rel)<2) continue
    let kappa = 0
    for (let a = 0;a<3;a++) {
      const comp = (j:number) => normal[3*j+a]
      let x = 0,y = 0,z = 0
      for (let k = s.offsets[i];k<s.offsets[i+1];k++) {
        const j = s.neighbour[k]
        if (!band(j)) continue
        const c = -s.volumeM3[j]*s.slope[k]/s.distanceM[k]*(comp(j)-comp(i))
        x += c*s.separationM[3*k]; y += c*s.separationM[3*k+1]; z += c*s.separationM[3*k+2]
      }
      kappa += apply3(l,0,x,y,z)[a]
    }
    out[i] = kappa
  }
  return out
}

export interface InterpolationField {
  /** Field value per point. */
  values:Float64Array
  /** 0 no particle in support (fallback), 1 Shepard (fit too ill-conditioned), 2 linear-reproducing fit. */
  mode:Uint8Array
  /** λmax/λmin of the scaled 4×4 moment matrix; Infinity where there is no fit, NaN where no particle is in support. */
  condition:Float64Array
}

/** Hash grid over the particles for point queries, cell 2h. The sph3 grid is private to that file; this one only looks up. */
function cellGrid(s:SurfaceFitSystem) {
  const cell = SPH_SUPPORT*s.hM*(1+1e-9),limit = 2**40,n = s.count
  const index = new Float64Array(3*n),ok = new Uint8Array(n),lo = [Infinity,Infinity,Infinity],hi = [-Infinity,-Infinity,-Infinity]
  for (let i = 0;i<n;i++) {
    const a = Math.floor(s.positionM[3*i]/cell),b = Math.floor(s.positionM[3*i+1]/cell),c = Math.floor(s.positionM[3*i+2]/cell)
    if (!(Math.abs(a)<=limit && Math.abs(b)<=limit && Math.abs(c)<=limit)) continue
    index[3*i] = a; index[3*i+1] = b; index[3*i+2] = c; ok[i] = 1
    lo[0] = Math.min(lo[0],a); hi[0] = Math.max(hi[0],a); lo[1] = Math.min(lo[1],b); hi[1] = Math.max(hi[1],b); lo[2] = Math.min(lo[2],c); hi[2] = Math.max(hi[2],c)
  }
  const ex = hi[0]-lo[0]+3,ey = hi[1]-lo[1]+3,ez = hi[2]-lo[2]+3,numeric = Number.isFinite(ex*ey*ez) && ex*ey*ez<=Number.MAX_SAFE_INTEGER
  const keyOf = (a:number,b:number,c:number):number|string|undefined => {
    if (!numeric) return a+','+b+','+c
    const i = a-lo[0]+1,j = b-lo[1]+1,k = c-lo[2]+1
    return i<0 || i>=ex || j<0 || j>=ey || k<0 || k>=ez ? undefined : (i*ey+j)*ez+k
  }
  const cells = new Map<number|string,number[]>()
  for (let i = 0;i<n;i++) {
    if (!ok[i]) continue
    const key = keyOf(index[3*i],index[3*i+1],index[3*i+2])!,list = cells.get(key)
    if (list) list.push(i); else cells.set(key,[i])
  }
  return (x:number,y:number,z:number) => {
    const a = Math.floor(x/cell),b = Math.floor(y/cell),c = Math.floor(z/cell),found:number[] = []
    for (let da = -1;da<=1;da++) for (let db = -1;db<=1;db++) for (let dc = -1;dc<=1;dc++) {
      const key = keyOf(a+da,b+db,c+dc),list = key===undefined ? undefined : cells.get(key)
      if (list) found.push(...list)
    }
    return found
  }
}

/** 09. Linear-reproducing (first-order moving-least-squares) interpolation at arbitrary points. With w_j = V_j W(|x − x_j|),
 * basis p_j = (1, d_j/h) and M = Σ w_j p_j p_jᵀ, the value is e₀ᵀ M⁻¹ Σ w_j p_j f_j. A linear field is reproduced exactly, also
 * beyond the surface within the support, while Shepard sums are not. The result is not a convex combination, so it can
 * overshoot the particle values. If the scaled M has condition above `maxCondition` the point falls back to the Shepard
 * average; with no particle in support it takes `fallback`. */
export function linearInterpolate(source:SurfaceSource,values:readonly number[],points:readonly (readonly number[])[],options:InterpolationOptions = {}):InterpolationField {
  const s = system(source),maxCondition = options.maxCondition ?? 1e4,fallback = options.fallback ?? NaN
  checkLength(s.count,'values',values)
  if (!(maxCondition>=1)) throw new RangeError('maxCondition must be at least 1')
  const out:InterpolationField = {values:new Float64Array(points.length).fill(fallback),mode:new Uint8Array(points.length),condition:new Float64Array(points.length).fill(NaN)}
  const near = cellGrid(s),h = s.hM,rhs = new Float64Array(4),moment = new Float64Array(16),basis = new Float64Array(4)
  points.forEach((x,m) => {
    if (!finite3(x)) return
    moment.fill(0); rhs.fill(0)
    let weightSum = 0,weighted = 0
    for (const j of near(x[0],x[1],x[2])) {
      const dx = s.positionM[3*j]-x[0],dy = s.positionM[3*j+1]-x[1],dz = s.positionM[3*j+2]-x[2]
      const w = s.volumeM3[j]*sphKernel3(Math.sqrt(dx*dx+dy*dy+dz*dz),h)
      if (!(w>0)) continue
      basis[0] = 1; basis[1] = dx/h; basis[2] = dy/h; basis[3] = dz/h
      for (let a = 0;a<4;a++) {
        rhs[a] += w*basis[a]*values[j]
        for (let b = 0;b<4;b++) moment[4*a+b] += w*basis[a]*basis[b]
      }
      weightSum += w; weighted += w*values[j]
    }
    if (!(weightSum>0)) return
    out.values[m] = weighted/weightSum; out.mode[m] = 1
    WORK.set(moment); jacobi(4)
    const condition = VALS[3]!>0 ? VALS[0]!/VALS[3]! : Infinity
    out.condition[m] = condition
    if (!(condition<=maxCondition)) return
    let value = 0
    for (let k = 0;k<4;k++) {
      let projection = 0
      for (let a = 0;a<4;a++) projection += VECS[4*k+a]!*rhs[a]
      value += VECS[4*k]!*projection/VALS[k]!
    }
    out.values[m] = value; out.mode[m] = 2
  })
  return out
}

export interface SurfaceAnalysis {
  system:SurfaceFitSystem
  moments:MomentField
  conditioning:ConditionField
  correction:CorrectionField
  normals:NormalField
  mask:SurfaceMask
  curvature:Float64Array
  summary:{
    count:number
    interior:number
    surface:number
    isolated:number
    /** Particles with rank 3, planar, linear. */
    rankCounts:[number,number,number]
    /** Largest finite condition number among particles with a neighbour. */
    worstCondition:number
    /** Largest |∇x_k − e_k| of the corrected gradient of the three coordinate fields over full-rank particles. Rounding level
     * when the correction is consistent with the neighbour sums; 0 if no particle has full rank. */
    reproductionResidual:number
  }
}

/** 10. One-pass analysis. Builds the graph once and reports every field above with a self-check: the corrected gradient of the
 * coordinate fields must return the unit vectors at every full-rank particle. */
export function analyseSurface(source:SurfaceSource,options:SurfaceMaskOptions = {}):SurfaceAnalysis {
  const s = system(source),n = s.count
  const moments = momentMatrices(s),cond = conditioning(s,options),correction = correctionMatrices(s,options)
  const normals = surfaceNormals(s),mask = surfaceMask(s,options),curvature = surfaceCurvature(s,options)
  const rankCounts:[number,number,number] = [0,0,0]
  let worstCondition = 0
  for (let i = 0;i<n;i++) {
    if (correction.rank[i]>=1) rankCounts[3-correction.rank[i]]++
    if (moments.neighbours[i] && Number.isFinite(cond.condition[i])) worstCondition = Math.max(worstCondition,cond.condition[i])
  }
  let reproductionResidual = 0
  for (let a = 0;a<3;a++) {
    const g = linearGradient(s,Array.from({length:n},(_,i) => s.positionM[3*i+a]),options)
    for (let i = 0;i<n;i++) if (correction.rank[i]===3) for (let b = 0;b<3;b++) reproductionResidual = Math.max(reproductionResidual,Math.abs(g[3*i+b]-(a===b ? 1 : 0)))
  }
  return {system:s,moments,conditioning:cond,correction,normals,mask,curvature,
    summary:{count:n,interior:mask.interior,surface:mask.surface,isolated:mask.isolated,rankCounts,worstCondition,reproductionResidual}}
}
