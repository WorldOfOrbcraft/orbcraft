import {sampleLens,emptySample} from './lens'
import {RAD} from '../../core/angles'
import type {PlanetDisc} from '../planetDiscs'
import {isViewTide, tidalMatrices, type DiscTidalFigure, type TidalFigure, type ViewTidalFigure, type Vec3} from '../tide'

type Pose = Pick<PlanetDisc, 'x' | 'y' | 'radius' | 'angle' | 'pitch' | 'lens'> & {tide?: DiscTidalFigure}
/** What turns a view direction into the body frame: the lens axes, the pitch and the spin. */
export type TidePose = Pick<PlanetDisc, 'angle' | 'pitch' | 'lens'> & {tide?: DiscTidalFigure}
export interface Frame {ca: number; sa: number; cp: number; sp: number}

export function frameOf(disc: Pick<PlanetDisc, 'angle' | 'pitch'>): Frame {
  const pitch = Number.isFinite(disc.pitch) ? Math.max(-Math.PI/2,Math.min(Math.PI/2,disc.pitch!)) : 0
  const angle = Number.isFinite(disc.angle) ? disc.angle % (Math.PI*2) : 0
  return {ca: Math.cos(angle), sa: Math.sin(angle), cp: Math.cos(pitch), sp: Math.sin(pitch)}
}

/** Transform many body-fixed coordinates with one orientation. +X is east 90°, +Y north, +Z longitude 0°.
 * Returns unscaled clockwise-screen x, y and the component facing the observer in body radii. */
export function planetDiscFrame(disc: Pick<PlanetDisc,'angle'|'pitch'>) {
  const {ca,sa,cp,sp}=frameOf(disc)
  return (x:number,y:number,z:number) => {
    const forward=sa*x+ca*z
    return {x:ca*x-sa*z, y:sp*forward-cp*y, depth:sp*y+cp*forward}
  }
}

// Tidal figures (0.31): picking follows the ellipsoid the disc and the Canvas fallback draw (docs/render-0300.md §1),
// with the same single-precision matrices (`tidalMatrices`), so a pick lands on what is drawn. A location is the
// planetocentric direction b; its surface point is F·u with u = F⁻¹·b / |F⁻¹·b| on the unit sphere of the figure, and
// its outward normal is along F⁻¹·u. A screen point casts its ray into that unit-sphere space (F⁻¹), meets the sphere
// at u, and names the direction of F·u. 0.30 picked on the sphere: off by up to the elongation near the long axis.
//
// 0.32: one resolution for the disc, the Canvas fallback and picking. A body-fixed figure keys its matrices by identity
// (a host keeps the same object while the tide is steady). A figure in view coordinates (`ViewTidalFigure`) is turned
// into the body frame with the disc's own lens axes, pitch and spin, the inverse of what the shader applies, and keys
// its matrices by those too, so a spinning body recomputes them each frame and a still one reuses them.
type Matrices = ReturnType<typeof tidalMatrices>
const figures = new WeakMap<TidalFigure, Matrices | null>()
const viewFigures = new WeakMap<ViewTidalFigure, {key: number[]; figure: Matrices | null}>()

/** Body-fixed direction (+X 90° E, +Y north, +Z 0° E) of a view direction on this disc (+x right, +y up, +z toward the
 * viewer; under a `lens` its camera axes): through the transpose of `lens.axes`, then the pitch and the spin undone, as
 * the disc shader's `ocBodyRay(ocWorld(v))` and the Canvas fallback do. */
export function viewToBodyOnPlanetDisc(disc: Pick<PlanetDisc, 'angle' | 'pitch' | 'lens'>, v: Vec3): [number, number, number] {
  let x = v[0], y = v[1], z = v[2]
  if (disc.lens) {
    const [A, B, C] = disc.lens.axes
    x = A[0]*v[0] + A[1]*v[1] + A[2]*v[2]; y = B[0]*v[0] + B[1]*v[1] + B[2]*v[2]; z = C[0]*v[0] + C[1]*v[1] + C[2]*v[2]
  }
  return toBody(frameOf(disc), x, y, z, [0, 0, 0]) as [number, number, number]
}

/** The body-fixed figure a disc draws: `disc.tide` itself, or its view directions turned into the body frame (0.32).
 * Throws a RangeError for a figure that names both `axis` and `direction`. */
export function bodyTidalFigure(disc: TidePose): TidalFigure | undefined {
  const tide = disc.tide
  if (!tide || !isViewTide(tide)) return tide
  if (tide.axis !== undefined) throw new RangeError('A tidal figure takes axis (body-fixed) or direction (view), not both')
  return {axis: viewToBodyOnPlanetDisc(disc, tide.direction), elongation: tide.elongation, ratios: tide.ratios,
    across: tide.across && viewToBodyOnPlanetDisc(disc, tide.across)}
}

/** `tidalMatrices` of the figure the disc draws, or undefined for a sphere: no tide, or an invalid one (the disc, the
 * Canvas fallback and picking all draw and pick an invalid figure as a sphere). */
export function tidalMatricesOnPlanetDisc(disc: TidePose): Matrices | undefined {
  const tide = disc.tide
  if (!tide) return undefined
  if (!isViewTide(tide)) {
    let figure = figures.get(tide)
    if (figure === undefined) {
      try { figure = tidalMatrices(tide) } catch { figure = null }
      figures.set(tide, figure)
    }
    return figure ?? undefined
  }
  const {ca, sa, cp, sp} = frameOf(disc), axes = disc.lens?.axes
  const key = axes ? [ca, sa, cp, sp, ...axes[0], ...axes[1], ...axes[2]] : [ca, sa, cp, sp]
  const last = viewFigures.get(tide)
  if (last && last.key.length === key.length && last.key.every((k, i) => k === key[i])) return last.figure ?? undefined
  let figure: Matrices | null
  try { figure = tidalMatrices(bodyTidalFigure(disc)!) } catch { figure = null }
  viewFigures.set(tide, {key, figure})
  return figure ?? undefined
}
type M3 = ArrayLike<number>
const apply = (m: M3, x: number, y: number, z: number, out: number[]) => {
  out[0] = m[0]*x + m[3]*y + m[6]*z; out[1] = m[1]*x + m[4]*y + m[7]*z; out[2] = m[2]*x + m[5]*y + m[8]*z
  return out
}
// The Canvas fallback's turn from view to body axes (pitch, then spin): the inverse of `planetDiscFrame`.
function toBody({ca, sa, cp, sp}: Frame, x: number, y: number, z: number, out: number[]) {
  const ty = cp*y + sp*z, tz = cp*z - sp*y
  out[0] = ca*x + sa*tz; out[1] = ty; out[2] = ca*tz - sa*x
  return out
}

/** Screen position of a body-fixed location in degrees. Positive depth faces the camera: on a sphere the toward-eye
 * component of the unit position; on a tidal figure (0.31) the cosine between the surface normal and the direction
 * to the eye, which is positive exactly where the point is in view. */
export function projectOnPlanetDisc(disc: Pose, lon: number, lat: number) {
  const figure = tidalMatricesOnPlanetDisc(disc)
  if (figure) return projectOnFigure(disc, figure, lon, lat)
  const cl = Math.cos(lat*RAD)
  const p = planetDiscFrame(disc)(Math.sin(lon*RAD)*cl,Math.sin(lat*RAD),Math.cos(lon*RAD)*cl)
  if(disc.lens){
    const {x,y,axes:[a,b,c],center:[cx,cy,cz],focal}=disc.lens
    const vx=a[0]*p.x-b[0]*p.y+c[0]*p.depth,vy=a[1]*p.x-b[1]*p.y+c[1]*p.depth,vz=a[2]*p.x-b[2]*p.y+c[2]*p.depth
    const z=-(cz+vz),k=focal/Math.max(z,1e-12)
    return {x:x+(cx+vx)*k,y:y-(cy+vy)*k,depth:z>0?-(vx*cx+vy*cy+vz*cz+1)/Math.hypot(cx+vx,cy+vy,z):-1}
  }
  return {x:disc.x+disc.radius*p.x,y:disc.y+disc.radius*p.y,depth:p.depth}
}

function projectOnFigure(disc: Pose, {forward: F, inverse: Fi}: ReturnType<typeof tidalMatrices>, lon: number, lat: number) {
  const cl = Math.cos(lat*RAD), u = apply(Fi, Math.sin(lon*RAD)*cl, Math.sin(lat*RAD), Math.cos(lon*RAD)*cl, [0, 0, 0])
  const ul = Math.hypot(u[0], u[1], u[2])
  u[0] /= ul; u[1] /= ul; u[2] /= ul
  const s = apply(F, u[0], u[1], u[2], [0, 0, 0]), n = apply(Fi, u[0], u[1], u[2], [0, 0, 0])
  const nl = Math.hypot(n[0], n[1], n[2])
  const frame = planetDiscFrame(disc), p = frame(s[0], s[1], s[2]), q = frame(n[0] / nl, n[1] / nl, n[2] / nl)
  if (disc.lens) {
    const {x, y, axes: [a, b, c], center: [cx, cy, cz], focal} = disc.lens
    const vx = a[0]*p.x - b[0]*p.y + c[0]*p.depth, vy = a[1]*p.x - b[1]*p.y + c[1]*p.depth, vz = a[2]*p.x - b[2]*p.y + c[2]*p.depth
    const nx = a[0]*q.x - b[0]*q.y + c[0]*q.depth, ny = a[1]*q.x - b[1]*q.y + c[1]*q.depth, nz = a[2]*q.x - b[2]*q.y + c[2]*q.depth
    const z = -(cz + vz), k = focal / Math.max(z, 1e-12)
    return {x: x + (cx + vx)*k, y: y - (cy + vy)*k, depth: z > 0 ? -(nx*(cx + vx) + ny*(cy + vy) + nz*(cz + vz)) / Math.hypot(cx + vx, cy + vy, z) : -1}
  }
  return {x: disc.x + disc.radius*p.x, y: disc.y + disc.radius*p.y, depth: q.depth}
}

/** Inverse of the visible hemisphere (0.31: of the visible side of a tidal figure, `disc.tide`). Optionally pin a drag
 * to the limb after leaving the disc. */
export function locateOnPlanetDisc(disc: Pose, x: number, y: number, pinToLimb=false) {
  if (!(disc.radius>0 && Number.isFinite(disc.radius))) return
  const figure = tidalMatricesOnPlanetDisc(disc)
  if (figure) return locateOnFigure(disc, figure, x, y, pinToLimb)
  let px = (x-disc.x)/disc.radius, py = (disc.y-y)/disc.radius
  let d2 = px*px + py*py
  if (!Number.isFinite(d2)) return
  const sample=disc.lens?emptySample():undefined
  if (disc.lens&&sample) {
    if(!sampleLens(disc.lens,x,y,sample)||(!pinToLimb&&sample.d2>1+1e-12))return
    px=sample.x;py=sample.y
  }else if (d2>1) {
    if (!pinToLimb && d2>1+8*Number.EPSILON) return
    const r=Math.sqrt(d2)
    px/=r; py/=r; d2=1
  }
  const {ca,sa,cp,sp} = frameOf(disc)
  const vz = sample?.z ?? Math.sqrt(1-d2)
  const ty = cp*py+sp*vz, tz = cp*vz-sp*py
  return {lon:Math.atan2(ca*px+sa*tz,ca*tz-sa*px)/RAD,lat:Math.asin(Math.max(-1,Math.min(1,ty)))/RAD}
}

function locateOnFigure(disc: Pose, {forward: F, inverse: Fi}: ReturnType<typeof tidalMatrices>, x: number, y: number, pinToLimb: boolean) {
  // The ray through the screen point, in view axes: a point on it and the unit direction toward the eye. Without a lens
  // the view is orthographic; under one, the camera ray's closest point to the centre (`sampleLens`), turned into the
  // view axes as the Canvas fallback does.
  let ox = (x - disc.x) / disc.radius, oy = (disc.y - y) / disc.radius, oz = 0, ex = 0, ey = 0, ez = 1
  if (!Number.isFinite(ox) || !Number.isFinite(oy)) return
  if (disc.lens) {
    const sample = emptySample()
    if (!sampleLens(disc.lens, x, y, sample)) return
    const [A, B, C] = disc.lens.axes
    ox = A[0]*sample.ox + A[1]*sample.oy + A[2]*sample.oz; oy = B[0]*sample.ox + B[1]*sample.oy + B[2]*sample.oz; oz = C[0]*sample.ox + C[1]*sample.oy + C[2]*sample.oz
    ex = A[0]*sample.ix + A[1]*sample.iy + A[2]*sample.iz; ey = B[0]*sample.ix + B[1]*sample.iy + B[2]*sample.iz; ez = C[0]*sample.ix + C[1]*sample.iy + C[2]*sample.iz
  }
  const frame = frameOf(disc), body = [0, 0, 0]
  const u = apply(Fi, ...toBody(frame, ox, oy, oz, body) as [number, number, number], [0, 0, 0])
  const v = apply(Fi, ...toBody(frame, ex, ey, ez, body) as [number, number, number], [0, 0, 0])
  const vl = Math.hypot(v[0], v[1], v[2]) || 1
  v[0] /= vl; v[1] /= vl; v[2] /= vl
  const along = u[0]*v[0] + u[1]*v[1] + u[2]*v[2]
  const c0 = u[0] - v[0]*along, c1 = u[1] - v[1]*along, c2 = u[2] - v[2]*along
  const d2 = c0*c0 + c1*c1 + c2*c2
  if (!Number.isFinite(d2) || (!pinToLimb && d2 > 1 + 8*Number.EPSILON)) return
  // The visible point of the figure's unit sphere, or its limb outside it.
  const out = d2 > 1 ? 1 / Math.sqrt(d2) : 1, rise = d2 > 1 ? 0 : Math.sqrt(1 - d2)
  const s = apply(F, c0*out + v[0]*rise, c1*out + v[1]*rise, c2*out + v[2]*rise, body)
  const l = Math.hypot(s[0], s[1], s[2])
  return {lon: Math.atan2(s[0], s[2]) / RAD, lat: Math.asin(Math.max(-1, Math.min(1, s[1] / l))) / RAD}
}
