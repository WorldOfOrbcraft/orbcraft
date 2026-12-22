import type {ImpactVector as V} from './offline'
import type {TetraState} from './tetra'

const sub = (a: V, b: V): V => [a[0]-b[0], a[1]-b[1], a[2]-b[2]]
const dot = (a: V, b: V) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
const cross = (a: V, b: V): V => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]]
const edges = [[0,1],[0,2],[0,3],[1,2],[1,3],[2,3]] as const
const faces = [[0,1,2],[0,1,3],[0,2,3],[1,2,3]] as const

/** Earliest new contact in seconds for disjoint, nondegenerate elements.
 * Each tetrahedron translates at its mean nodal velocity with its shape frozen;
 * deformation, rotation and acceleration during the interval are omitted.
 * Pairs sharing a node and pairs initially touching or overlapping are ignored.
 */
export function firstTetraImpact(state: TetraState, dt: number): number | null {
  if (!(dt > 0) || !Number.isFinite(dt)) return null
  const bodies = state.elements.map((element, index) => {
    const nodes = element.nodes.map(i => state.nodes[i])
    if (nodes.some(n => !n || ![...n.positionM, ...n.velocityMs].every(Number.isFinite))) return null
    const points = nodes.map(n => n.positionM)
    const e = edges.map(([a,b]) => sub(points[b], points[a]))
    const scale = Math.hypot(...e[0])*Math.hypot(...e[1])*Math.hypot(...e[2])
    if (!Number.isFinite(scale) || !(Math.abs(dot(e[0], cross(e[1], e[2]))) > 1e-12*scale)) return null
    const velocity: V = [0,1,2].map(d => nodes.reduce((s,n) => s+n.velocityMs[d]/4, 0)) as V
    const bounds = [0,1,2].map(d => {
      const values = points.map(p => p[d])
      const shift = velocity[d]*dt
      return [Math.min(...values)+Math.min(0,shift), Math.max(...values)+Math.max(0,shift)]
    })
    return {index, ids: element.nodes, points, edges: e, velocity, bounds,
      normals:faces.map(([p,q,r])=>cross(sub(points[q],points[p]),sub(points[r],points[p])))}
  }).filter(body=>body!==null)
  // Sweep the widest center range so sheets orthogonal to x stay sparse too.
  const low=[Infinity,Infinity,Infinity], high=[-Infinity,-Infinity,-Infinity]
  for (const {bounds} of bodies) for (let d=0;d<3;d++) {
    const center=bounds[d][0]*.5+bounds[d][1]*.5
    low[d]=Math.min(low[d],center)
    high[d]=Math.max(high[d],center)
  }
  const span=high.map((x,d)=>x-low[d])
  const axis=span.indexOf(Math.max(...span))
  bodies.sort((a,b)=>a.bounds[axis][0]-b.bounds[axis][0])
  let first = Infinity
  for (let i=0; i<bodies.length; i++) for (let j=i+1; j<bodies.length; j++) {
    const left=bodies[i], right=bodies[j]
    if (right.bounds[axis][0]>left.bounds[axis][1]) break
    if (left.ids.some(id => right.ids.includes(id)) ||
      left.bounds.some((range,d) => range[1]<right.bounds[d][0] || right.bounds[d][1]<range[0])) continue
    // The broad-phase axis can change when querying a subset of the mesh.
    const [a, b] = left.index < right.index ? [left, right] : [right, left]
    const relative = sub(b.velocity,a.velocity)
    // Subtract a common origin before projecting so a small gap does not
    // disappear when large absolute projections round to the same value.
    const origin = a.points[0]
    const aLocal = a.points.map(point => sub(point, origin))
    const bLocal = b.points.map(point => sub(point, origin))
    let enter = -Infinity, exit = Infinity, separated = false
    for (let k=0;k<44;k++) {
      const axis=k<4 ? a.normals[k] : k<8 ? b.normals[k-4] : cross(a.edges[Math.floor((k-8)/6)],b.edges[(k-8)%6])
      if (dot(axis,axis) === 0) continue
      let amin=Infinity, amax=-Infinity, bmin=Infinity, bmax=-Infinity
      for (let n=0;n<4;n++) {
        const ap=dot(aLocal[n],axis), bp=dot(bLocal[n],axis)
        amin=Math.min(amin,ap); amax=Math.max(amax,ap)
        bmin=Math.min(bmin,bp); bmax=Math.max(bmax,bp)
      }
      if (amax < bmin || bmax < amin) separated=true
      const speed=dot(relative,axis)
      if (speed === 0) {
        if (amax < bmin || bmax < amin) {exit=-Infinity; break}
        continue
      }
      const t0=(amin-bmax)/speed, t1=(amax-bmin)/speed
      enter=Math.max(enter,Math.min(t0,t1)); exit=Math.min(exit,Math.max(t0,t1))
      if (enter>exit) break
    }
    if (separated && enter>0 && enter<=exit && enter<=dt) first=Math.min(first,enter)
  }
  return Number.isFinite(first) ? first : null
}
