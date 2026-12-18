/**
 * Finite-duration interactions for an orbital sandbox, returned as velocity changes.
 *
 * Units are any consistent set of length L, time T and mass M: positions in L, velocities in L/T,
 * masses in M, durations in T, a gravitational parameter `gm = G·M` in L³/T², areal mass in M/L² and
 * drag coupling in M/(L²·T). Missing depth components are zero. Inputs are never mutated.
 *
 * Every model acts for a short time while positions are treated as fixed, so a release applies one
 * velocity change per body (the impulse approximation). Its error grows with the distance a body
 * travels during the action compared with the scale over which the action varies. Fixed bodies never
 * change velocity: they absorb momentum as anchors. Each model has a finite bound on its velocity
 * change: contact models never exceed (1+e) times the closing speed, drag never overshoots the flow,
 * softened gravity is capped by its Plummer radius and pair impulses reach only their target relative
 * velocity.
 */

export interface ImpulseVector {x: number; y: number; z: number}
export interface ImpulseBody {
  id: number
  x: number; y: number; z?: number
  vx: number; vy: number; vz?: number
  mass: number
  radius: number
  /** An anchor of unlimited inertia. It never moves and takes up any reaction. */
  fixed?: boolean
}
export interface VelocityChange {id: number; dvx: number; dvy: number; dvz: number}
export interface ImpulseOutcome {
  /** One entry for each body whose velocity changes, in input order. */
  changes: VelocityChange[]
  /** Momentum delivered from outside the bodies, Σ m·Δv. Internal pair impulses sum to zero unless an anchor takes the reaction. */
  momentum: ImpulseVector
}
/** Restrict every vector to the XY plane, for a planar simulation. Depth components are read and returned as zero. */
export interface ImpulsePlanarOption {planar?: boolean}

const ZERO: ImpulseVector = Object.freeze({x: 0, y: 0, z: 0})
const vec = (x: number, y: number, z: number): ImpulseVector => ({x, y, z})
const add = (a: ImpulseVector, b: ImpulseVector) => vec(a.x+b.x, a.y+b.y, a.z+b.z)
const sub = (a: ImpulseVector, b: ImpulseVector) => vec(a.x-b.x, a.y-b.y, a.z-b.z)
const scale = (a: ImpulseVector, k: number) => vec(a.x*k, a.y*k, a.z*k)
const dot = (a: ImpulseVector, b: ImpulseVector) => a.x*b.x+a.y*b.y+a.z*b.z
const cross = (a: ImpulseVector, b: ImpulseVector) => vec(a.y*b.z-a.z*b.y, a.z*b.x-a.x*b.z, a.x*b.y-a.y*b.x)
const norm = (a: ImpulseVector) => Math.hypot(a.x, a.y, a.z)
const finite = (a: ImpulseVector) => Number.isFinite(a.x) && Number.isFinite(a.y) && Number.isFinite(a.z)

function vector(value: Partial<ImpulseVector> | undefined, name: string, planar = false): ImpulseVector {
  const v = vec(value?.x ?? 0, value?.y ?? 0, planar ? 0 : value?.z ?? 0)
  if (!finite(v)) throw new RangeError(`Expected a finite ${name}`)
  return v
}
function unit(value: Partial<ImpulseVector> | undefined, name: string, planar = false): ImpulseVector {
  const v = vector(value, name, planar), length = norm(v)
  if (!(length > 0)) throw new RangeError(`Expected a non-zero ${name}`)
  return scale(v, 1/length)
}
function positive(value: number, name: string, allowZero = false) {
  if (!Number.isFinite(value) || value < 0 || (!allowZero && value === 0)) throw new RangeError(`Expected a ${allowZero ? 'non-negative' : 'positive'} finite ${name}`)
  return value
}
function restitutionOf(value = 0) {
  if (!(value >= 0 && value <= 1)) throw new RangeError('Restitution must be between 0 and 1')
  return value
}

interface State {id: number; p: ImpulseVector; v: ImpulseVector; m: number; r: number; fixed: boolean}
function states(bodies: readonly ImpulseBody[], planar = false): State[] {
  return bodies.map(b => {
    const p = vec(b.x, b.y, planar ? 0 : b.z ?? 0), v = vec(b.vx, b.vy, planar ? 0 : b.vz ?? 0)
    if (!finite(p) || !finite(v) || !Number.isFinite(b.mass) || b.mass < 0 || !Number.isFinite(b.radius) || b.radius < 0) {
      throw new RangeError(`Body ${b.id} needs finite motion, a non-negative mass and radius`)
    }
    return {id: b.id, p, v, m: b.mass, r: b.radius, fixed: !!b.fixed}
  })
}
function outcome(list: readonly State[], dv: readonly ImpulseVector[]): ImpulseOutcome {
  const changes: VelocityChange[] = []
  let momentum = ZERO
  list.forEach((s, i) => {
    const d = dv[i]
    if (s.fixed || !(d.x || d.y || d.z)) return
    if (!finite(d)) throw new RangeError('Velocity change exceeds numeric range')
    changes.push({id: s.id, dvx: d.x, dvy: d.y, dvz: d.z})
    momentum = add(momentum, scale(d, s.m))
  })
  return {changes, momentum}
}

/** Smooth compact weight: 1 at zero distance, 0 from `radius` on, with zero slope at both ends. */
export function smoothWindow(distance: number, radius: number) {
  if (!(radius > 0)) return 0
  const q = Math.abs(distance)/radius
  return q >= 1 ? 0 : (1-q*q)**2
}

export interface DistributedImpulseOptions extends ImpulsePlanarOption {
  /** Total available momentum, M·L/T. A sparse footprint can leave some unused. */
  impulse: Partial<ImpulseVector>
  /** Omit the footprint to split equally between the supplied targets. */
  footprint?: {centre: Partial<ImpulseVector>; radius: number}
  /** Optional coupling limit in L/T. Uncoupled momentum stays with the source. */
  maxDeltaV?: number
}

/** Distribute one impulse budget. Targets at the centre share equally, those
 * near the boundary intercept less. Anchors absorb their share. A massless
 * tracer cannot accept a finite momentum and is omitted from the exchange. */
export function distributedImpulse(bodies: readonly ImpulseBody[], options: DistributedImpulseOptions): ImpulseOutcome {
  const {planar, footprint, maxDeltaV} = options
  const list = states(bodies,planar), j = vector(options.impulse,'impulse',planar)
  const centre = footprint ? vector(footprint.centre,'centre',planar) : ZERO
  const radius = footprint ? positive(footprint.radius,'footprint radius') : 0
  if (maxDeltaV !== undefined) positive(maxDeltaV,'maximum velocity change',true)
  const magnitude = norm(j)
  if (!magnitude) return {changes:[], momentum:ZERO}
  const direction = vec(j.x/magnitude,j.y/magnitude,j.z/magnitude)
  const weights = list.map(b => !b.m ? 0 : footprint ? smoothWindow(norm(sub(b.p,centre)),radius) : 1)
  const total = Math.max(1, weights.reduce((sum,w)=>sum+w,0))
  return outcome(list,list.map((s,i) => {
    if (!weights[i] || s.fixed) return ZERO
    const speed = (weights[i]/total)*magnitude/s.m
    return scale(direction,maxDeltaV === undefined ? speed : Math.min(speed,maxDeltaV))
  }))
}

/** Fraction of an isotropic shell centred at distance `distance` that a sphere of `radius` intercepts.
 * It is the solid-angle cap ½(1−√(1−(R/r)²)), ≈ R²/4r² far away. Inside the sphere it falls linearly to zero
 * at the centre, where a symmetric shell pushes on every side. */
export function shellCapFraction(distance: number, radius: number) {
  if (!(distance >= 0) || !(radius >= 0)) throw new RangeError('Expected a non-negative distance and radius')
  if (radius === 0 || distance === 0) return 0
  if (distance <= radius) return distance/(2*radius)
  const s = radius/distance
  // 1−√(1−s²) written without cancellation for distant bodies.
  return s*s/(2*(1+Math.sqrt(1-s*s)))
}

function pathDistance(p: ImpulseVector, path: readonly ImpulseVector[], axis: ImpulseVector | undefined) {
  const flat = (q: ImpulseVector) => axis ? sub(q, scale(axis, dot(q, axis))) : q
  const q = flat(p)
  let best = Infinity
  for (let i = 0; i < path.length; i++) {
    const a = flat(path[i])
    if (path.length === 1) return norm(sub(q, a))
    if (i === 0) continue
    const b = flat(path[i-1]), ab = sub(b, a), l = dot(ab, ab)
    const f = l > 0 ? Math.min(1, Math.max(0, dot(sub(q, a), ab)/l)) : 0
    best = Math.min(best, norm(sub(q, add(a, scale(ab, f)))))
  }
  return best
}

export interface SweepImpulseOptions extends ImpulsePlanarOption {
  /** World points of the swept edge. With `axis`, the edge is a sheet along that axis, such as a stroke seen along the line of sight. */
  path: readonly Partial<ImpulseVector>[]
  axis?: Partial<ImpulseVector>
  /** Direction of travel of the sweeping surface. */
  direction: Partial<ImpulseVector>
  /** Speed of the surface, L/T. */
  speed: number
  /** Mass per area of the surface, M/L². The share meeting a body is its cross-section πR² times this. */
  arealMass: number
  /** Soft edge: contact weight falls from 1 at the body's surface to 0 at this clearance, L. */
  width: number
  restitution?: number
  /** Velocity of the frame the speed is measured in. */
  frame?: Partial<ImpulseVector>
}

/** A moving surface strikes the bodies it passes. Each contact exchanges momentum along the direction of
 * travel only, with the share of the surface that meets the body: Δv = (1+e)·M/(M+m)·max(0, u − vₙ).
 * Light bodies leave at up to (1+e)·u, heavy bodies barely move, and motion across the sweep is kept. */
export function sweepImpulse(bodies: readonly ImpulseBody[], o: SweepImpulseOptions): ImpulseOutcome {
  const planar = !!o.planar, list = states(bodies, planar)
  const n = unit(o.direction, 'sweep direction', planar)
  const axis = o.axis ? unit(o.axis, 'sweep axis', planar) : undefined
  const path = o.path.map(p => vector(p, 'sweep path point', planar))
  if (!path.length) throw new RangeError('A sweep needs at least one path point')
  const speed = positive(o.speed, 'sweep speed', true), sigma = positive(o.arealMass, 'areal mass', true)
  const width = positive(o.width, 'sweep width'), e = restitutionOf(o.restitution)
  const frame = o.frame ? vector(o.frame, 'frame velocity', planar) : ZERO
  return outcome(list, list.map(s => {
    if (s.fixed) return ZERO
    const w = smoothWindow(Math.max(0, pathDistance(s.p, path, axis)-s.r), width)
    const share = sigma*Math.PI*s.r*s.r*w, closing = speed-dot(sub(s.v, frame), n)
    if (!(share > 0) || !(closing > 0)) return ZERO
    return scale(n, (1+e)*share/(share+s.m)*closing)
  }))
}

export interface ShellImpulseOptions extends ImpulsePlanarOption {
  centre: Partial<ImpulseVector>
  /** Expansion speed of the shell, L/T. */
  speed: number
  /** Total shell mass, M. A body meets the fraction given by {@link shellCapFraction}. */
  shellMass: number
  restitution?: number
  frame?: Partial<ImpulseVector>
}

/** An expanding spherical shell, such as a blast front, strikes every body in its way: a radial contact
 * whose share falls as the body's solid angle. Momentum flows outwards from the centre, so it is external. */
export function shellImpulse(bodies: readonly ImpulseBody[], o: ShellImpulseOptions): ImpulseOutcome {
  const planar = !!o.planar, list = states(bodies, planar), c = vector(o.centre, 'shell centre', planar)
  const speed = positive(o.speed, 'shell speed', true), mass = positive(o.shellMass, 'shell mass', true)
  const e = restitutionOf(o.restitution), frame = o.frame ? vector(o.frame, 'frame velocity', planar) : ZERO
  return outcome(list, list.map(s => {
    if (s.fixed) return ZERO
    const d = sub(s.p, c), r = norm(d)
    if (!(r > 0)) return ZERO
    const n = scale(d, 1/r), share = mass*shellCapFraction(r, s.r), closing = speed-dot(sub(s.v, frame), n)
    if (!(share > 0) || !(closing > 0)) return ZERO
    return scale(n, (1+e)*share/(share+s.m)*closing)
  }))
}

export interface PointMassImpulseOptions extends ImpulsePlanarOption {
  centre: Partial<ImpulseVector>
  /** Gravitational parameter G·M of the temporary mass, L³/T². Negative values repel and have no Newtonian counterpart. */
  gm: number
  /** Plummer radius of the mass, L. It bounds the field near the centre. */
  softening: number
  /** How long the mass exists, T. */
  duration: number
}

const GAUSS = [[-Math.sqrt(.6), 5/9], [0, 8/9], [Math.sqrt(.6), 5/9]] as const

/** A mass that exists for `duration`. Its Plummer-softened Newtonian field accelerates every body equally,
 * whatever its mass, so a free fall test with different masses gives identical velocity changes.
 * The field is integrated with three-point Gauss–Legendre quadrature along each body's unperturbed drift.
 * The bodies do not pull back, so the momentum is external. */
export function pointMassImpulse(bodies: readonly ImpulseBody[], o: PointMassImpulseOptions): ImpulseOutcome {
  const planar = !!o.planar, list = states(bodies, planar), c = vector(o.centre, 'mass centre', planar)
  if (!Number.isFinite(o.gm)) throw new RangeError('Expected a finite gravitational parameter')
  const eps2 = positive(o.softening, 'softening', true)**2, tau = positive(o.duration, 'duration', true)
  if (!o.gm || !tau) return outcome(list, list.map(() => ZERO))
  return outcome(list, list.map(s => {
    if (s.fixed) return ZERO
    let dv = ZERO
    for (const [x, w] of GAUSS) {
      const d = sub(c, add(s.p, scale(s.v, tau*(1+x)/2))), q = dot(d, d)+eps2
      if (q > 0) dv = add(dv, scale(d, w*o.gm/(q*Math.sqrt(q))))
    }
    return scale(dv, tau/2)
  }))
}

export type ImpulseFlow = (position: ImpulseVector) => ImpulseVector
export interface DragImpulseOptions extends ImpulsePlanarOption {
  /** Velocity of the medium at a position, L/T. */
  flow: ImpulseFlow
  /** Drag coupling per cross-sectional area, M/(L²·T), at a position. A body relaxes towards the flow with time m/(β·πR²). */
  coupling: number | ((position: ImpulseVector) => number)
  duration: number
}

/** Linear drag in a moving medium: Δv = (u − v)(1 − exp(−β·πR²·τ/m)). A body approaches the local flow
 * velocity and never overshoots it, small dense bodies slowly and light wide bodies quickly. */
export function dragImpulse(bodies: readonly ImpulseBody[], o: DragImpulseOptions): ImpulseOutcome {
  const planar = !!o.planar, list = states(bodies, planar), tau = positive(o.duration, 'duration', true)
  return outcome(list, list.map(s => {
    if (s.fixed || !tau) return ZERO
    const beta = typeof o.coupling === 'number' ? o.coupling : o.coupling(s.p)
    positive(beta, 'drag coupling', true)
    const exponent = beta*Math.PI*s.r*s.r*tau
    if (!(exponent > 0)) return ZERO
    const fraction = s.m > 0 ? -Math.expm1(-exponent/s.m) : 1
    const u = o.flow(s.p)
    const flow = vector(u, 'flow velocity', planar)
    return scale(sub(flow, s.v), fraction)
  }))
}

export interface VortexFlowOptions extends ImpulsePlanarOption {
  centre: Partial<ImpulseVector>
  /** Rotation axis. Positive angular speed turns right-handed about it. */
  axis: Partial<ImpulseVector>
  /** Angular speed of the solid core, rad/T. */
  angularSpeed: number
  /** Core radius, L. Outside it the swirl falls as 1/ρ, as in a Rankine vortex. */
  core: number
  frame?: Partial<ImpulseVector>
}

/** Velocity of a Rankine vortex: solid rotation inside the core, a free vortex outside it. */
export function rankineVortex(o: VortexFlowOptions): ImpulseFlow {
  const planar = !!o.planar, c = vector(o.centre, 'vortex centre', planar), a = unit(o.axis, 'vortex axis')
  if (!Number.isFinite(o.angularSpeed)) throw new RangeError('Expected a finite angular speed')
  const core = positive(o.core, 'vortex core'), frame = o.frame ? vector(o.frame, 'frame velocity', planar) : ZERO
  return p => {
    const d = sub(p, c), rho = sub(d, scale(a, dot(d, a))), q = dot(rho, rho)
    const omega = q <= core*core ? o.angularSpeed : o.angularSpeed*core*core/q
    const swirl = cross(a, rho)
    return add(frame, planar ? vec(swirl.x*omega, swirl.y*omega, 0) : scale(swirl, omega))
  }
}

export interface VortexImpulseOptions extends VortexFlowOptions {
  /** Drag coupling at the centre, M/(L²·T). It tapers smoothly to zero at `extent`. */
  coupling: number
  extent: number
  duration: number
}

/** A swirl of gas around an axis drags bodies towards its rotation, within `extent` of the axis. */
export function vortexImpulse(bodies: readonly ImpulseBody[], o: VortexImpulseOptions): ImpulseOutcome {
  const planar = !!o.planar, c = vector(o.centre, 'vortex centre', planar), a = unit(o.axis, 'vortex axis')
  const extent = positive(o.extent, 'vortex extent'), beta = positive(o.coupling, 'drag coupling', true)
  return dragImpulse(bodies, {planar, duration: o.duration, flow: rankineVortex(o), coupling: p => {
    const d = sub(p, c)
    return beta*smoothWindow(norm(sub(d, scale(a, dot(d, a)))), extent)
  }})
}

export interface BrakeImpulseOptions extends ImpulsePlanarOption {
  centre: Partial<ImpulseVector>
  /** The drag tapers smoothly to zero at this distance from the centre, L. */
  radius: number
  coupling: number
  duration: number
  /** Velocity of the still medium. Bodies slow towards it. */
  frame?: Partial<ImpulseVector>
}

/** A still, viscous medium slows bodies near a point. Nothing stops at once and heavy bodies keep more speed. */
export function brakeImpulse(bodies: readonly ImpulseBody[], o: BrakeImpulseOptions): ImpulseOutcome {
  const planar = !!o.planar, c = vector(o.centre, 'brake centre', planar), radius = positive(o.radius, 'brake radius')
  const beta = positive(o.coupling, 'drag coupling', true), frame = o.frame ? vector(o.frame, 'frame velocity', planar) : ZERO
  return dragImpulse(bodies, {planar, duration: o.duration, flow: () => frame,
    coupling: p => beta*smoothWindow(norm(sub(p, c)), radius)})
}

function pairMass(a: State, b: State) {
  if (a.fixed && b.fixed) return 0
  if (a.fixed) return b.m
  if (b.fixed) return a.m
  return a.m+b.m > 0 ? a.m*b.m/(a.m+b.m) : 0
}
function byId(list: readonly State[], id: number) {
  const i = list.findIndex(s => s.id === id)
  if (i < 0) throw new RangeError(`Unknown body ${id}`)
  return i
}
/** Apply equal and opposite impulses J to b and −J to a. Anchors take their share without moving. */
function exchange(list: readonly State[], dv: ImpulseVector[], i: number, j: number, impulse: ImpulseVector) {
  if (!list[i].fixed && list[i].m > 0) dv[i] = sub(dv[i], scale(impulse, 1/list[i].m))
  if (!list[j].fixed && list[j].m > 0) dv[j] = add(dv[j], scale(impulse, 1/list[j].m))
}

export interface TetherImpulseOptions extends ImpulsePlanarOption {
  /** Closing speed the tether imposes on each pair, L/T. Pairs already closing faster are left alone. */
  speed: number
}

/** Tethers reel each listed pair together. Impulses are internal and equal and opposite, so the total
 * momentum and centre-of-mass motion are unchanged unless an anchor is involved. Pairs act at once on the
 * initial state, so the result does not depend on their order. */
export function tetherImpulse(bodies: readonly ImpulseBody[], pairs: readonly (readonly [number, number])[], o: TetherImpulseOptions): ImpulseOutcome {
  const planar = !!o.planar, list = states(bodies, planar), speed = positive(o.speed, 'tether speed', true)
  const dv = list.map(() => ZERO)
  for (const [ia, ib] of pairs) {
    const i = byId(list, ia), j = byId(list, ib)
    if (i === j) continue
    const a = list[i], b = list[j], d = sub(b.p, a.p), r = norm(d), mu = pairMass(a, b)
    if (!(r > 0) || !(mu > 0)) continue
    const n = scale(d, 1/r), need = speed+dot(sub(b.v, a.v), n)
    if (need > 0) exchange(list, dv, i, j, scale(n, -mu*need))
  }
  return outcome(list, dv)
}

export interface CircularPairOptions extends ImpulsePlanarOption {
  /** Gravitational constant of the simulation, L³/(M·T²). */
  gravity: number
  softening?: number
  /** Orbit normal. The pair turns right-handed about it when `spin` is 1. */
  axis: Partial<ImpulseVector>
  spin?: 1 | -1
  /** Relative tangential speed used when gravity cannot bind the pair, L/T. */
  fallbackSpeed?: number
}

/** Relative velocity of b about a for a circular orbit in the plane of their separation and `axis × separation`.
 * An anchored body keeps only its own mass in the attraction, as it never accelerates. */
export function circularPairVelocity(a: ImpulseBody, b: ImpulseBody, o: CircularPairOptions): ImpulseVector {
  const planar = !!o.planar, [s, t] = states([a, b], planar), axis = unit(o.axis, 'orbit axis')
  const softening = positive(o.softening ?? 0, 'softening', true), gravity = positive(o.gravity, 'gravity', true)
  const d = sub(t.p, s.p), r = norm(d)
  if (!(r > 0)) throw new RangeError('A circular pair needs separated centres')
  let tangent = cross(axis, d)
  if (!(norm(tangent) > 1e-12*r)) tangent = cross(Math.abs(d.x) < .9*r ? vec(1, 0, 0) : vec(0, 1, 0), d)
  if (planar) tangent = vec(tangent.x, tangent.y, 0)
  const length = norm(tangent)
  if (!(length > 0)) throw new RangeError('Orbit axis lies in the plane of a planar pair')
  const mass = s.fixed && t.fixed ? 0 : s.fixed ? s.m : t.fixed ? t.m : s.m+t.m
  const reach = Math.max(r, s.r+t.r), soft = Math.hypot(reach, softening)
  const bound = gravity*mass > 0 ? r*Math.sqrt(gravity*mass/soft**3) : positive(o.fallbackSpeed ?? 0, 'fallback speed', true)
  return scale(tangent, (o.spin ?? 1)*bound/length)
}

/** Internal impulses that set each pair's relative velocity (second minus first) to a target. Momentum is
 * conserved and the barycentre keeps its motion unless one of the pair is an anchor. */
export function pairVelocityImpulse(bodies: readonly ImpulseBody[], targets: readonly {a: number, b: number, relative: Partial<ImpulseVector>}[], o: ImpulsePlanarOption = {}): ImpulseOutcome {
  const planar = !!o.planar, list = states(bodies, planar), dv = list.map(() => ZERO)
  for (const {a: ia, b: ib, relative} of targets) {
    const i = byId(list, ia), j = byId(list, ib)
    if (i === j) continue
    const mu = pairMass(list[i], list[j])
    if (!(mu > 0)) continue
    const want = vector(relative, 'relative velocity', planar)
    exchange(list, dv, i, j, scale(sub(want, sub(list[j].v, list[i].v)), mu))
  }
  return outcome(list, dv)
}

/** The body whose softened Newtonian pull on `id` is strongest, or undefined without gravity or company. */
export function dominantAttractor(bodies: readonly ImpulseBody[], id: number, {gravity, softening = 0, planar = false}: {gravity: number, softening?: number} & ImpulsePlanarOption) {
  const list = states(bodies, planar), self = list[byId(list, id)]
  if (!(gravity > 0)) return undefined
  let best: number | undefined, pull = 0
  for (const s of list) {
    if (s.id === id || !(s.m > 0)) continue
    const q = Math.max(dot(sub(s.p, self.p), sub(s.p, self.p)), (s.r+self.r)**2)+softening*softening
    if (s.m/q > pull) {pull = s.m/q; best = s.id}
  }
  return best
}

/** Sum several outcomes into one change per body. */
export function combineImpulses(...items: readonly ImpulseOutcome[]): ImpulseOutcome {
  const order: number[] = [], total = new Map<number, ImpulseVector>()
  let momentum = ZERO
  for (const item of items) {
    momentum = add(momentum, item.momentum)
    for (const c of item.changes) {
      if (!total.has(c.id)) order.push(c.id)
      total.set(c.id, add(total.get(c.id) ?? ZERO, vec(c.dvx, c.dvy, c.dvz)))
    }
  }
  return {momentum, changes: order.map(id => {const d = total.get(id)!; return {id, dvx: d.x, dvy: d.y, dvz: d.z}})}
}

/** Copies of the bodies with the changes applied. Planar bodies without depth keep none. */
export function applyImpulses<T extends ImpulseBody>(bodies: readonly T[], result: ImpulseOutcome): T[] {
  const changes = new Map(result.changes.map(c => [c.id, c]))
  return bodies.map(b => {
    const c = changes.get(b.id)
    if (!c || b.fixed) return {...b}
    const next = {...b, vx: b.vx+c.dvx, vy: b.vy+c.dvy}
    if (b.vz !== undefined || c.dvz) next.vz = (b.vz ?? 0)+c.dvz
    return next
  })
}
