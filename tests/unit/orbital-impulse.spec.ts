import {expect, test} from 'bun:test'
import {
  applyImpulses, brakeImpulse, circularPairVelocity, combineImpulses, dominantAttractor, dragImpulse, pairVelocityImpulse,
  pointMassImpulse, rankineVortex, shellCapFraction, shellImpulse, smoothWindow, sweepImpulse, tetherImpulse, vortexImpulse,
  type ImpulseBody, type ImpulseOutcome, type ImpulseVector,
} from '../../src/simulation/orbitalTools'

type V = ImpulseVector
const body = (id: number, x: number, y: number, z: number, mass: number, radius: number, v: Partial<V> = {}, fixed = false): ImpulseBody =>
  ({id, x, y, z, vx: v.x ?? 0, vy: v.y ?? 0, vz: v.z ?? 0, mass, radius, ...(fixed ? {fixed} : {})})
const dv = (r: ImpulseOutcome, id: number): V => {
  const c = r.changes.find(c => c.id === id)
  return c ? {x: c.dvx, y: c.dvy, z: c.dvz} : {x: 0, y: 0, z: 0}
}
const len = (v: V) => Math.hypot(v.x, v.y, v.z)
const close = (a: V, b: V, tol: number) => expect(len({x: a.x-b.x, y: a.y-b.y, z: a.z-b.z})).toBeLessThanOrEqual(tol)
const momentum = (bodies: readonly ImpulseBody[], r: ImpulseOutcome) => bodies.reduce((p, b) => {
  const d = dv(r, b.id)
  return {x: p.x+b.mass*d.x, y: p.y+b.mass*d.y, z: p.z+b.mass*d.z}
}, {x: 0, y: 0, z: 0})

/** A proper rotation built from yaw about Z then pitch about X. */
function rotation(yaw: number, pitch: number) {
  const c = Math.cos(yaw), s = Math.sin(yaw), u = Math.cos(pitch), w = Math.sin(pitch)
  return (p: Partial<V>): V => {
    const x = p.x ?? 0, y = p.y ?? 0, z = p.z ?? 0
    const x1 = c*x-s*y, y1 = s*x+c*y
    return {x: x1, y: u*y1-w*z, z: w*y1+u*z}
  }
}
const rotateBody = (R: (p: Partial<V>) => V) => (b: ImpulseBody): ImpulseBody => {
  const p = R(b), v = R({x: b.vx, y: b.vy, z: b.vz})
  return {...b, x: p.x, y: p.y, z: p.z, vx: v.x, vy: v.y, vz: v.z}
}

test('a temporary point mass gives every body the same free-fall change, whatever its mass', () => {
  const gm = 4e6, tau = .3, eps = 20
  const bodies = [body(1, 300, 0, 0, 1e-6, .1), body(2, 300, 0, 0, 1, 5), body(3, 300, 0, 0, 1e9, 60)]
  const r = pointMassImpulse(bodies, {centre: {x: 0, y: 0}, gm, softening: eps, duration: tau})
  for (const id of [2, 3]) close(dv(r, id), dv(r, 1), 1e-12)
  // Static limit: gm·τ·r/(r²+ε²)^{3/2} towards the centre.
  const expected = gm*tau*300/(300**2+eps**2)**1.5
  close(dv(r, 2), {x: -expected, y: 0, z: 0}, 1e-9*expected)
  expect(r.momentum.x).toBeCloseTo(-expected*(1e-6+1+1e9), -2)
})

test('point-mass quadrature follows a moving body like a fine RK4 integration of the same pulse', () => {
  const gm = 2e6, tau = .4, eps = 15
  const start = body(1, 220, -60, 40, 3, 4, {x: -90, y: 140, z: -30})
  const r = pointMassImpulse([start], {centre: {x: 10, y: 5, z: -10}, gm, softening: eps, duration: tau})
  // Independent integration: the body moves under the pulse, then compare the velocity change.
  const acc = (p: V): V => {
    const d = {x: 10-p.x, y: 5-p.y, z: -10-p.z}, q = d.x**2+d.y**2+d.z**2+eps*eps, k = gm/(q*Math.sqrt(q))
    return {x: d.x*k, y: d.y*k, z: d.z*k}
  }
  let p: V = {x: start.x, y: start.y, z: start.z!}, v: V = {x: start.vx, y: start.vy, z: start.vz!}
  const n = 4000, h = tau/n
  const add = (a: V, b: V, k: number): V => ({x: a.x+b.x*k, y: a.y+b.y*k, z: a.z+b.z*k})
  for (let i = 0; i < n; i++) {
    const k1v = acc(p), k1p = v
    const k2v = acc(add(p, k1p, h/2)), k2p = add(v, k1v, h/2)
    const k3v = acc(add(p, k2p, h/2)), k3p = add(v, k2v, h/2)
    const k4v = acc(add(p, k3p, h)), k4p = add(v, k3v, h)
    p = add(p, {x: k1p.x+2*k2p.x+2*k3p.x+k4p.x, y: k1p.y+2*k2p.y+2*k3p.y+k4p.y, z: k1p.z+2*k2p.z+2*k3p.z+k4p.z}, h/6)
    v = add(v, {x: k1v.x+2*k2v.x+2*k3v.x+k4v.x, y: k1v.y+2*k2v.y+2*k3v.y+k4v.y, z: k1v.z+2*k2v.z+2*k3v.z+k4v.z}, h/6)
  }
  const exact = {x: v.x-start.vx, y: v.y-start.vy, z: v.z-start.vz!}
  // The impulse approximation ignores the pulse's own deflection, which is small here.
  close(dv(r, 1), exact, .02*len(exact))
})

test('softened gravity stays bounded at and around the centre', () => {
  const gm = 1e7, tau = .5, eps = 10, cap = gm*tau*2/(3*Math.sqrt(3)*eps*eps)
  for (const x of [0, 1e-9, 1, eps/Math.SQRT2, 10, 1e3]) {
    const r = pointMassImpulse([body(1, x, 0, 0, 1, 1)], {centre: {x: 0, y: 0}, gm, softening: eps, duration: tau})
    expect(len(dv(r, 1))).toBeLessThanOrEqual(cap*(1+1e-12))
  }
  const peak = pointMassImpulse([body(1, eps/Math.SQRT2, 0, 0, 1, 1)], {centre: {x: 0, y: 0}, gm, softening: eps, duration: tau})
  expect(len(dv(peak, 1))/cap).toBeCloseTo(1, 9)
  expect(pointMassImpulse([body(1, 0, 0, 0, 1, 1)], {centre: {x: 0, y: 0}, gm, softening: 0, duration: tau}).changes).toEqual([])
})

test('a sweep moves light bodies up to (1+e)·u, heavy ones by the impulse limit, and keeps motion across it', () => {
  const u = 200, sigma = 2, e = .5
  const path = [{x: -100, y: 0, z: 0}, {x: 100, y: 0, z: 0}]
  const light = body(1, 0, 0, 0, 1e-9, 2, {y: 37})
  const heavy = body(2, 50, 0, 0, 1e9, 10)
  const r = sweepImpulse([light, heavy], {path, direction: {x: 0, y: 0, z: 1}, speed: u, arealMass: sigma, width: 30, restitution: e})
  // Light: almost the full (1+e)·u. The 37 L/T across the sweep stays untouched.
  close(dv(r, 1), {x: 0, y: 0, z: (1+e)*u}, 1e-6*u)
  // Heavy: exact share M/(M+m), which tends to the impulse limit (1+e)·σπR²·u/m.
  const share = sigma*Math.PI*100
  close(dv(r, 2), {x: 0, y: 0, z: (1+e)*share/(share+1e9)*u}, 1e-15)
  expect(dv(r, 2).z/((1+e)*share*u/1e9)).toBeCloseTo(1, 5)
  // Bodies outpacing the surface or behind its edge feel nothing.
  const faster = sweepImpulse([body(3, 0, 0, 0, 1, 2, {z: 250})], {path, direction: {z: 1}, speed: u, arealMass: sigma, width: 30})
  expect(faster.changes).toEqual([])
  const outside = sweepImpulse([body(4, 0, 32.5, 0, 1, 2)], {path, direction: {z: 1}, speed: u, arealMass: sigma, width: 30})
  expect(outside.changes).toEqual([])
})

test('sweep contact fades smoothly with clearance and ignores the sampling density of the path', () => {
  const opts = {direction: {x: 0, y: 1, z: 0}, speed: 150, arealMass: .05, width: 40, restitution: .65}
  const dense = Array.from({length: 401}, (_, i) => ({x: -200+i, y: 0, z: 0}))
  const sparse = [dense[0], dense[400]]
  let last = Infinity
  for (const gap of [0, 5, 10, 20, 30, 39.9, 40, 60]) {
    const b = [body(1, 30, -gap-3, 0, 2, 3)]
    const a = dv(sweepImpulse(b, {...opts, path: sparse}), 1), c = dv(sweepImpulse(b, {...opts, path: dense}), 1)
    close(a, c, 1e-12)
    expect(a.y).toBeLessThanOrEqual(last)
    last = a.y
    if (gap >= 40) expect(a.y).toBe(0)
  }
  expect(smoothWindow(0, 1)).toBe(1)
  expect(smoothWindow(.5, 1)).toBeCloseTo(.5625, 12)
})

test('a sweep seen along an axis is a sheet: depth along that axis does not change the contact', () => {
  const axis = {x: 0, y: 0, z: 1}, opts = {path: [{x: -50, y: 0}, {x: 50, y: 0}], axis, direction: {y: -1}, speed: 90, arealMass: .3, width: 25}
  const front = dv(sweepImpulse([body(1, 10, 4, 400, 5, 4)], opts), 1)
  const back = dv(sweepImpulse([body(1, 10, 4, -900, 5, 4)], opts), 1)
  close(front, back, 1e-12)
  expect(front.y).toBeLessThan(0)
})

test('shell contact uses the solid-angle share and never exceeds (1+e) times the closing speed', () => {
  expect(shellCapFraction(10, 10)).toBe(.5)
  expect(shellCapFraction(0, 5)).toBe(0)
  expect(shellCapFraction(5, 10)).toBe(.25)
  expect(shellCapFraction(1e6, 1)*4e12).toBeCloseTo(1, 6)
  // The exact cap agrees with the closed form ½(1−√(1−s²)) where it is well conditioned.
  expect(shellCapFraction(3, 2)).toBeCloseTo((1-Math.sqrt(1-4/9))/2, 14)
  const U = 120, e = .4
  const bodies = [body(1, 50, 0, 0, 1e-12, 3), body(2, 0, 400, 0, 1e12, 30), body(3, 0, 0, -80, 5, 6, {z: -200})]
  const r = shellImpulse(bodies, {centre: {x: 0, y: 0, z: 0}, speed: U, shellMass: 1e4, restitution: e})
  close(dv(r, 1), {x: (1+e)*U, y: 0, z: 0}, 1e-6)
  const share = 1e4*shellCapFraction(400, 30)
  close(dv(r, 2), {x: 0, y: (1+e)*share/(share+1e12)*U, z: 0}, 1e-15)
  // Already receding faster than the front: untouched.
  expect(dv(r, 3)).toEqual({x: 0, y: 0, z: 0})
  for (const b of bodies) expect(len(dv(r, b.id))).toBeLessThanOrEqual((1+e)*U*(1+1e-12))
})

test('drag approaches the flow and never overshoots; its small-time limit is the linear drag force', () => {
  const flow = {x: 40, y: -10, z: 5}
  const bodies = [body(1, 0, 0, 0, 1e-3, 1, {x: -100}), body(2, 0, 0, 0, 10, 1, {x: -100}), body(3, 0, 0, 0, 1e6, 1, {x: -100})]
  const beta = 2, tau = .5
  const r = dragImpulse(bodies, {flow: () => flow, coupling: beta, duration: tau})
  close(dv(r, 1), {x: 140, y: -10, z: 5}, 1e-9)
  for (const b of bodies) {
    const d = dv(r, b.id), f = -Math.expm1(-beta*Math.PI*tau/b.mass)
    close(d, {x: 140*f, y: -10*f, z: 5*f}, 1e-9)
  }
  // Heavy limit: Δv ≈ (u−v)·βπR²τ/m.
  expect(dv(r, 3).x/(140*beta*Math.PI*tau/1e6)).toBeCloseTo(1, 5)
  // Mass ordering: lighter bodies follow the medium more.
  expect(dv(r, 1).x).toBeGreaterThan(dv(r, 2).x)
  expect(dv(r, 2).x).toBeGreaterThan(dv(r, 3).x)
})

test('a Rankine vortex turns right-handed about its axis, solid inside and 1/ρ outside', () => {
  const flow = rankineVortex({centre: {x: 0, y: 0, z: 0}, axis: {x: 0, y: 0, z: 2}, angularSpeed: 3, core: 10})
  close(flow({x: 5, y: 0, z: 7}), {x: 0, y: 15, z: 0}, 1e-12)
  close(flow({x: 10, y: 0, z: 0}), {x: 0, y: 30, z: 0}, 1e-12)
  close(flow({x: 0, y: 40, z: 0}), {x: -3*100/40, y: 0, z: 0}, 1e-12)
  close(flow({x: 0, y: 0, z: 50}), {x: 0, y: 0, z: 0}, 0)
  // Vortex drag spins co-located bodies by their own stopping time and stops at the extent.
  const bodies = [body(1, 10, 0, 0, .01, 2), body(2, 10, 0, 0, 1e4, 2), body(3, 30, 0, 0, .01, 2)]
  const r = vortexImpulse(bodies, {centre: {x: 0, y: 0}, axis: {z: 1}, angularSpeed: 3, core: 10, coupling: 1, extent: 30, duration: 1})
  expect(dv(r, 1).y).toBeGreaterThan(29.9)
  expect(dv(r, 1).y).toBeLessThanOrEqual(30)
  expect(dv(r, 2).y).toBeGreaterThan(0)
  expect(dv(r, 2).y).toBeLessThan(1)
  expect(dv(r, 3)).toEqual({x: 0, y: 0, z: 0})
})

test('a brake slows but never stops at once, and heavy bodies keep more speed', () => {
  const bodies = [body(1, 0, 0, 0, 1, 3, {x: 50, z: 20}), body(2, 0, 0, 0, 100, 3, {x: 50, z: 20}), body(3, 0, 0, 0, 1, 3, {x: 50}, true)]
  const r = brakeImpulse(bodies, {centre: {x: 0, y: 0, z: 0}, radius: 40, coupling: .2, duration: .5})
  const after = applyImpulses(bodies, r)
  const speed = (b: ImpulseBody) => Math.hypot(b.vx, b.vy, b.vz ?? 0)
  expect(speed(after[0])).toBeGreaterThan(0)
  expect(speed(after[0])).toBeLessThan(speed(bodies[0]))
  expect(speed(after[1])).toBeGreaterThan(speed(after[0]))
  // Direction is kept, only the magnitude falls.
  expect(after[0].vz!/after[0].vx).toBeCloseTo(20/50, 12)
  expect(after[2]).toEqual(bodies[2])
})

test('tethers are internal: momentum is conserved, the closing speed is reached and pair order does not matter', () => {
  const bodies = [body(1, 0, 0, 0, 1, 2, {x: 3}), body(2, 100, 20, -30, 7, 4, {y: -5}), body(3, 160, -50, 10, .2, 1, {z: 8})]
  const pairs = [[1, 2], [2, 3]] as const
  const r = tetherImpulse(bodies, pairs, {speed: 60})
  close(momentum(bodies, r), {x: 0, y: 0, z: 0}, 1e-12)
  close(r.momentum, {x: 0, y: 0, z: 0}, 1e-12)
  const swapped = tetherImpulse(bodies, [[3, 2], [2, 1]], {speed: 60})
  for (const b of bodies) close(dv(swapped, b.id), dv(r, b.id), 1e-12)
  // An isolated pair ends with exactly the requested closing speed; the heavy end moves less.
  const two = [bodies[0], bodies[1]], one = tetherImpulse(two, [[1, 2]], {speed: 60})
  const after = applyImpulses(two, one)
  const d = {x: after[1].x-after[0].x, y: after[1].y-after[0].y, z: after[1].z!-after[0].z!}, n = len(d)
  const closing = -((after[1].vx-after[0].vx)*d.x+(after[1].vy-after[0].vy)*d.y+(after[1].vz!-after[0].vz!)*d.z)/n
  expect(closing).toBeCloseTo(60, 10)
  expect(len(dv(one, 2))).toBeCloseTo(len(dv(one, 1))/7, 10)
  // An anchor takes the reaction: the free body alone reaches the speed and momentum enters from outside.
  const anchored = tetherImpulse([{...bodies[0], fixed: true}, bodies[1]], [[1, 2]], {speed: 60})
  expect(anchored.changes.map(c => c.id)).toEqual([2])
  expect(len(anchored.momentum)).toBeGreaterThan(0)
})

/** Minimal independent two-body leapfrog, used to check circular binding. */
function separationRange(pair: ImpulseBody[], gravity: number, softening: number, period: number) {
  let [a, b] = pair.map(x => ({...x}))
  const n = 20000, h = period/n
  let min = Infinity, max = 0
  const accel = () => {
    const d = {x: b.x-a.x, y: b.y-a.y, z: b.z!-a.z!}, q = d.x**2+d.y**2+d.z**2+softening**2, k = gravity/(q*Math.sqrt(q))
    return d && {ax: d.x*k*b.mass, ay: d.y*k*b.mass, az: d.z*k*b.mass, bx: -d.x*k*a.mass, by: -d.y*k*a.mass, bz: -d.z*k*a.mass}
  }
  let f = accel()
  for (let i = 0; i < n; i++) {
    a = {...a, vx: a.vx+f.ax*h/2, vy: a.vy+f.ay*h/2, vz: a.vz!+f.az*h/2}
    b = {...b, vx: b.vx+f.bx*h/2, vy: b.vy+f.by*h/2, vz: b.vz!+f.bz*h/2}
    a = {...a, x: a.x+a.vx*h, y: a.y+a.vy*h, z: a.z!+a.vz!*h}
    b = {...b, x: b.x+b.vx*h, y: b.y+b.vy*h, z: b.z!+b.vz!*h}
    f = accel()
    a = {...a, vx: a.vx+f.ax*h/2, vy: a.vy+f.ay*h/2, vz: a.vz!+f.az*h/2}
    b = {...b, vx: b.vx+f.bx*h/2, vy: b.vy+f.by*h/2, vz: b.vz!+f.bz*h/2}
    const r = Math.hypot(b.x-a.x, b.y-a.y, b.z!-a.z!)
    min = Math.min(min, r); max = Math.max(max, r)
  }
  return {min, max}
}

test('binding sets a circular relative orbit about the barycentre for unequal masses and keeps momentum', () => {
  const G = 800, soft = 5
  for (const [ma, mb] of [[1, 1], [9, 1], [1, 400]]) {
    const pair = [body(1, -30, 10, 5, ma, 3, {x: 4, y: -7, z: 2}), body(2, 50, -20, 25, mb, 2, {x: -3, y: 11})]
    const relative = circularPairVelocity(pair[0], pair[1], {gravity: G, softening: soft, axis: {x: 0, y: 0, z: 1}, spin: -1})
    const r = pairVelocityImpulse(pair, [{a: 1, b: 2, relative}])
    close(momentum(pair, r), {x: 0, y: 0, z: 0}, 1e-11*(ma+mb))
    const after = applyImpulses(pair, r)
    close({x: after[1].vx-after[0].vx, y: after[1].vy-after[0].vy, z: after[1].vz!-after[0].vz!}, relative, 1e-10)
    const r0 = Math.hypot(80, 30, 20), period = 2*Math.PI*Math.sqrt((r0**2+soft**2)**1.5/(G*(ma+mb)))
    const range = separationRange(after, G, soft, period)
    expect(range.min/r0).toBeGreaterThan(.999)
    expect(range.max/r0).toBeLessThan(1.001)
  }
  // Spin sense: +1 turns b right-handed about the axis.
  const v = circularPairVelocity(body(1, 0, 0, 0, 1, 1), body(2, 10, 0, 0, 1, 1), {gravity: 1, axis: {z: 1}, spin: 1})
  expect(v.y).toBeGreaterThan(0)
  // A fixed anchor binds with its own mass only.
  const anchored = circularPairVelocity(body(1, 0, 0, 0, 50, 1, {}, true), body(2, 10, 0, 0, 5, 1), {gravity: 2, axis: {z: 1}})
  expect(len(anchored)).toBeCloseTo(Math.sqrt(2*50/10), 12)
  // Without gravity the fallback speed is used; a degenerate axis picks another normal.
  expect(len(circularPairVelocity(body(1, 0, 0, 0, 1, 1), body(2, 0, 0, 10, 1, 1), {gravity: 0, axis: {z: 1}, fallbackSpeed: 7}))).toBeCloseTo(7, 12)
})

test('the dominant attractor is the strongest softened pull, not the nearest body', () => {
  const bodies = [body(1, 0, 0, 0, 1, 1), body(2, 20, 0, 0, 1, 1), body(3, -100, 0, 0, 1000, 10)]
  expect(dominantAttractor(bodies, 1, {gravity: 1})).toBe(3)
  expect(dominantAttractor(bodies, 1, {gravity: 0})).toBeUndefined()
  expect(dominantAttractor([bodies[0]], 1, {gravity: 1})).toBeUndefined()
})

test('every model is covariant under a rotation of the whole scene', () => {
  const R = rotation(.83, -1.21)
  const bodies = [body(1, 40, -20, 15, 2, 4, {x: 3, y: -8, z: 5}), body(2, -60, 35, -40, 30, 9, {x: -2, y: 1, z: 0}), body(3, 5, 90, 70, .5, 2, {z: -9})]
  const turned = bodies.map(rotateBody(R))
  const cases: [string, (b: readonly ImpulseBody[], r: (p: Partial<V>) => V) => ImpulseOutcome][] = [
    ['sweep', (b, r) => sweepImpulse(b, {path: [r({x: -80, y: 0, z: 0}), r({x: 80, y: 30, z: 0})], axis: r({z: 1}), direction: r({y: 1}), speed: 70, arealMass: .2, width: 60})],
    ['point', (b, r) => pointMassImpulse(b, {centre: r({x: 5, y: 5, z: 5}), gm: 1e5, softening: 10, duration: .3})],
    ['shell', (b, r) => shellImpulse(b, {centre: r({x: 0, y: 10, z: 0}), speed: 90, shellMass: 50, restitution: .3})],
    ['vortex', (b, r) => vortexImpulse(b, {centre: r({}), axis: r({x: .3, y: .2, z: 1}), angularSpeed: -2, core: 40, coupling: .4, extent: 150, duration: .6})],
    ['brake', (b, r) => brakeImpulse(b, {centre: r({x: 10}), radius: 200, coupling: .3, duration: .4})],
    ['tether', b => tetherImpulse(b, [[1, 2], [2, 3]], {speed: 30})],
    ['bind', (b, r) => pairVelocityImpulse(b, [{a: 2, b: 1, relative: circularPairVelocity(b[1], b[0], {gravity: 900, softening: 3, axis: r({z: 1}), spin: 1})}])],
  ]
  for (const [, run] of cases) {
    const plain = run(bodies, p => ({x: p.x ?? 0, y: p.y ?? 0, z: p.z ?? 0})), rotated = run(turned, R)
    expect(plain.changes.length).toBeGreaterThan(0)
    for (const b of bodies) close(dv(rotated, b.id), R(dv(plain, b.id)), 1e-9*(1+len(dv(plain, b.id))))
  }
})

test('planar mode ignores depth and returns in-plane changes only', () => {
  const bodies = [body(1, 30, 0, 500, 1, 2, {z: 40}), body(2, -30, 10, -500, 3, 2)]
  const r = pointMassImpulse(bodies, {planar: true, centre: {x: 0, y: 0, z: 999}, gm: 1e5, softening: 5, duration: .2})
  for (const c of r.changes) expect(c.dvz).toBe(0)
  const flat = pointMassImpulse(bodies.map(b => ({...b, z: 0, vz: 0})), {centre: {x: 0, y: 0}, gm: 1e5, softening: 5, duration: .2})
  for (const b of bodies) close(dv(r, b.id), dv(flat, b.id), 1e-12)
  const vortex = vortexImpulse(bodies, {planar: true, centre: {x: 0, y: 0}, axis: {z: 1}, angularSpeed: 2, core: 20, coupling: 1, extent: 80, duration: 1})
  for (const c of vortex.changes) expect(c.dvz).toBe(0)
})

test('inputs are untouched, results combine, and invalid or extreme inputs fail cleanly or stay finite', () => {
  const bodies = Object.freeze([Object.freeze(body(1, 1, 2, 3, 4, 5, {x: 1})), Object.freeze(body(2, 9, 2, 3, 4, 5))])
  const copy = structuredClone(bodies)
  const a = pointMassImpulse(bodies, {centre: {x: 0, y: 0}, gm: 10, softening: 1, duration: 1})
  const b = tetherImpulse(bodies, [[1, 2]], {speed: 3})
  expect(bodies).toEqual(copy)
  const sum = combineImpulses(a, b)
  for (const id of [1, 2]) close(dv(sum, id), {x: dv(a, id).x+dv(b, id).x, y: dv(a, id).y+dv(b, id).y, z: dv(a, id).z+dv(b, id).z}, 1e-15)
  expect(() => pointMassImpulse([body(1, NaN, 0, 0, 1, 1)], {centre: {x: 0, y: 0}, gm: 1, softening: 0, duration: 1})).toThrow(RangeError)
  expect(() => pointMassImpulse([body(1, 0, 0, 0, -1, 1)], {centre: {x: 0, y: 0}, gm: 1, softening: 0, duration: 1})).toThrow(RangeError)
  expect(() => sweepImpulse(bodies, {path: [], direction: {x: 1, y: 0}, speed: 1, arealMass: 1, width: 1})).toThrow(RangeError)
  expect(() => sweepImpulse(bodies, {path: [{x: 0, y: 0}], direction: {x: 0, y: 0}, speed: 1, arealMass: 1, width: 1})).toThrow(RangeError)
  expect(() => shellImpulse(bodies, {centre: {x: 0, y: 0}, speed: 1, shellMass: 1, restitution: 2})).toThrow(RangeError)
  expect(() => tetherImpulse(bodies, [[1, 9]], {speed: 1})).toThrow(RangeError)
  expect(pointMassImpulse(bodies, {centre: {x: 0, y: 0}, gm: 10, softening: 1, duration: 0}).changes).toEqual([])
  // Coincident centres and extreme masses never produce NaN or infinities.
  const extreme = [body(1, 0, 0, 0, 1e-300, 1e-3), body(2, 0, 0, 0, 1e300, 1e3), body(3, 0, 0, 0, 0, 1)]
  const spread = extreme.map((b, i) => ({...b, x: (i-1)*1e-2}))
  const results = [extreme, spread].flatMap(extreme => [
    tetherImpulse(extreme, [[1, 2], [2, 3]], {speed: 1e3}),
    shellImpulse(extreme, {centre: {x: 0, y: 0}, speed: 1e3, shellMass: 1e10}),
    sweepImpulse(extreme, {path: [{x: -1, y: 0}, {x: 1, y: 0}], direction: {x: 1, y: 0}, speed: 1e3, arealMass: 1e10, width: 10, restitution: 1}),
    dragImpulse(extreme, {flow: () => ({x: 1e3, y: 0, z: 0}), coupling: 1e10, duration: 1e3}),
  ])
  expect(results.some(r => r.changes.length)).toBe(true)
  for (const result of results) for (const c of result.changes) {
    expect([c.dvx, c.dvy, c.dvz].every(Number.isFinite)).toBe(true)
    // Each model's own bound: the tether speed, (1+e)·u for contacts and the flow speed for drag.
    expect(Math.hypot(c.dvx, c.dvy, c.dvz)).toBeLessThanOrEqual(2e3*(1+1e-12))
  }
  expect(combineImpulses(...results).changes.every(c => [c.dvx, c.dvy, c.dvz].every(Number.isFinite))).toBe(true)
})
