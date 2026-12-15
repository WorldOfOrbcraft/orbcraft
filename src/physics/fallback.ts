// The TypeScript backend of orbcraft/physics: the same packed operations as native/compute/physics.rs, written in
// the same order so the two agree to BACKEND_TOLERANCE (./contract). Used where WebAssembly is missing, or with
// backend 'ts'. A change here is mirrored in the Rust kernel and checked by tests/unit/physics-0240-parity.spec.ts.
import {
  BODY_IN, BODY_OUT, CONTACT_OUT, EDGE_IN, EDGE_OUT, FORCE_IN, HEAT_EDGE_IN, HEAT_NODE_IN, JOINT_IN, JOINT_OUT,
  LOADS_HEADER, NODE_IN, OP_CONTACTS, OP_LOADS, OP_MASS, OP_STEP, OP_THERMAL, PART_IN, SHAPE_BOX, SHAPE_IN,
  SHAPE_PLANE, SHAPE_SPHERE, STEFAN_BOLTZMANN, STEP_HEADER, THERMAL_HEADER,
} from './contract'
import {components} from './components'

import {add, cross, dot, len, matrix, multiply, rotate, rotateSym, scale, solve3, sub, symMul, unrotate, type M, type Q, type S, type V} from './math'

// ---- mass properties ---------------------------------------------------------------------------------------------
/** OP_MASS alone (no other operation is bundled with it). */
export function massKernel(input: Float64Array, out: number[]) {
  const n = input[1]
  let mass = 0, cx = 0, cy = 0, cz = 0
  for (let i = 0; i < n; i++) {
    const o = 2 + i * PART_IN, m = input[o]
    mass += m; cx += m * input[o + 1]; cy += m * input[o + 2]; cz += m * input[o + 3]
  }
  if (mass > 0) {cx /= mass; cy /= mass; cz /= mass}
  const t = [0, 0, 0, 0, 0, 0]
  for (let i = 0; i < n; i++) {
    const o = 2 + i * PART_IN, m = input[o]
    const x = input[o + 1] - cx, y = input[o + 2] - cy, z = input[o + 3] - cz
    // Parallel axis theorem: I_c = I_own + m (|r|² E − r rᵀ).
    t[0] += input[o + 4] + m * (y * y + z * z)
    t[1] += input[o + 5] + m * (x * x + z * z)
    t[2] += input[o + 6] + m * (x * x + y * y)
    t[3] += input[o + 7] - m * x * y
    t[4] += input[o + 8] - m * x * z
    t[5] += input[o + 9] - m * y * z
  }
  out.push(mass, cx, cy, cz, ...t)
}

// ---- shapes and contacts -----------------------------------------------------------------------------------------
interface Body {im: number; iI: S; p: V; q: Q; v: V; w: V; f: V; t: V; ld: number; ad: number; I: S; iW: S}
interface Shape {body: number; type: number; p: V; q: Q; size: V; e: number; mu: number; group: number; mask: number}
interface Contact {a: number; b: number; p: V; n: V; depth: number}

function readShapes(input: Float64Array, offset: number, count: number): Shape[] {
  const shapes: Shape[] = []
  for (let i = 0; i < count; i++) {
    const o = offset + i * SHAPE_IN, bits = input[o + 14]
    shapes.push({body: input[o], type: input[o + 1], p: [input[o + 2], input[o + 3], input[o + 4]], q: [input[o + 5], input[o + 6], input[o + 7], input[o + 8]],
      size: [input[o + 9], input[o + 10], input[o + 11]], e: input[o + 12], mu: input[o + 13], group: bits % 65536, mask: Math.floor(bits / 65536)})
  }
  return shapes
}
function worldPose(shape: Shape, bodies: Body[]): [V, Q] {
  if (shape.body < 0) return [shape.p, shape.q]
  const b = bodies[shape.body]
  return [add(b.p, rotate(b.q, shape.p)), multiply(b.q, shape.q)]
}
function boxAxes(q: Q): [V, V, V] {
  const r = matrix(q)
  return [[r[0], r[3], r[6]], [r[1], r[4], r[7]], [r[2], r[5], r[8]]]
}
function boxVertices(c: V, u: [V, V, V], h: V): V[] {
  const out: V[] = []
  for (let i = 0; i < 8; i++) {
    const sx = i & 1 ? 1 : -1, sy = i & 2 ? 1 : -1, sz = i & 4 ? 1 : -1
    out.push(add(add(add(c, scale(u[0], sx * h[0])), scale(u[1], sy * h[1])), scale(u[2], sz * h[2])))
  }
  return out
}
function insideBox(v: V, c: V, u: [V, V, V], h: V, slack: number) {
  const d = sub(v, c)
  return Math.abs(dot(d, u[0])) <= h[0] + slack && Math.abs(dot(d, u[1])) <= h[1] + slack && Math.abs(dot(d, u[2])) <= h[2] + slack
}
/** Closest points of segments c1 ± h1 d1 and c2 ± h2 d2 (unit directions). */
function segments(c1: V, d1: V, h1: number, c2: V, d2: V, h2: number): [V, V] {
  const r = sub(c1, c2), b = dot(d1, d2), c = dot(d1, r), f = dot(d2, r), den = 1 - b * b
  let s = den > 1e-12 ? (b * f - c) / den : 0
  s = Math.max(-h1, Math.min(h1, s))
  let t = b * s + f
  if (t < -h2 || t > h2) {
    t = Math.max(-h2, Math.min(h2, t))
    s = Math.max(-h1, Math.min(h1, b * t - c))
  }
  return [add(c1, scale(d1, s)), add(c2, scale(d2, t))]
}
function collide(i: number, j: number, A: Shape, B: Shape, bodies: Body[], out: Contact[]) {
  const [pa, qa] = worldPose(A, bodies), [pb, qb] = worldPose(B, bodies)
  const push = (p: V, n: V, depth: number) => out.push({a: i, b: j, p, n, depth})
  if (A.type === SHAPE_SPHERE && B.type === SHAPE_SPHERE) {
    const d = sub(pb, pa), dist = len(d), depth = A.size[0] + B.size[0] - dist
    if (depth <= 0) return
    const n: V = dist > 0 ? scale(d, 1 / dist) : [0, 1, 0]
    push(add(pa, scale(n, A.size[0] - depth * 0.5)), n, depth)
  } else if (A.type === SHAPE_SPHERE && B.type === SHAPE_BOX) {
    const r = A.size[0], h = B.size, local = unrotate(qb, sub(pa, pb))
    const inside = Math.abs(local[0]) <= h[0] && Math.abs(local[1]) <= h[1] && Math.abs(local[2]) <= h[2]
    if (inside) {
      let k = 0, gap = h[0] - Math.abs(local[0])
      for (let m = 1; m < 3; m++) if (h[m] - Math.abs(local[m]) < gap) {gap = h[m] - Math.abs(local[m]); k = m}
      const face: V = [0, 0, 0]
      face[k] = local[k] < 0 ? -1 : 1
      const n = scale(rotate(qb, face), -1), depth = r + gap
      push(add(pa, scale(n, r - depth * 0.5)), n, depth)
      return
    }
    const closest: V = [Math.max(-h[0], Math.min(h[0], local[0])), Math.max(-h[1], Math.min(h[1], local[1])), Math.max(-h[2], Math.min(h[2], local[2]))]
    const diff = sub(local, closest), dist = len(diff), depth = r - dist
    if (depth <= 0) return
    const n = scale(rotate(qb, diff), -1 / dist)
    push(add(pa, scale(n, r - depth * 0.5)), n, depth)
  } else if (A.type === SHAPE_SPHERE && B.type === SHAPE_PLANE) {
    const normal = rotate(qb, [0, 1, 0]), dist = dot(sub(pa, pb), normal), depth = A.size[0] - dist
    if (depth <= 0) return
    push(sub(pa, scale(normal, A.size[0] - depth * 0.5)), scale(normal, -1), depth)
  } else if (A.type === SHAPE_BOX && B.type === SHAPE_PLANE) {
    const normal = rotate(qb, [0, 1, 0]), n = scale(normal, -1)
    for (const v of boxVertices(pa, boxAxes(qa), A.size)) {
      const dist = dot(sub(v, pb), normal)
      if (dist < 0) push(sub(v, scale(normal, dist * 0.5)), n, -dist)
    }
  } else if (A.type === SHAPE_BOX && B.type === SHAPE_BOX) boxBox(pa, qa, A.size, pb, qb, B.size, push)
}
function boxBox(ca: V, qa: Q, ha: V, cb: V, qb: Q, hb: V, push: (p: V, n: V, depth: number) => void) {
  const ua = boxAxes(qa), ub = boxAxes(qb), d = sub(cb, ca)
  let best = Infinity, bestFace = Infinity, axis: V = [0, 0, 0], faceAxis: V = [0, 0, 0], kind = -1, faceKind = -1
  for (let k = 0; k < 15; k++) {
    let l: V
    if (k < 3) l = ua[k]
    else if (k < 6) l = ub[k - 3]
    else {
      l = cross(ua[Math.floor((k - 6) / 3)], ub[(k - 6) % 3])
      const m = len(l)
      if (m < 1e-6) continue
      l = scale(l, 1 / m)
    }
    const ra = ha[0] * Math.abs(dot(ua[0], l)) + ha[1] * Math.abs(dot(ua[1], l)) + ha[2] * Math.abs(dot(ua[2], l))
    const rb = hb[0] * Math.abs(dot(ub[0], l)) + hb[1] * Math.abs(dot(ub[1], l)) + hb[2] * Math.abs(dot(ub[2], l))
    const s = dot(d, l), overlap = ra + rb - Math.abs(s)
    if (overlap < 0) return
    const n: V = s < 0 ? scale(l, -1) : l
    if (k < 6) {
      if (overlap < bestFace) {bestFace = overlap; faceAxis = n; faceKind = k}
    } else if (overlap < best) {best = overlap; axis = n; kind = k}
  }
  // Prefer a face unless an edge pair separates clearly better (stable resting contact).
  if (!(best < 0.95 * bestFace - 1e-9)) {best = bestFace; axis = faceAxis; kind = faceKind}
  const n = axis
  if (kind < 6) {
    const slack = 1e-6 * (1 + Math.max(ha[0], ha[1], ha[2], hb[0], hb[1], hb[2]))
    const ra = ha[0] * Math.abs(dot(ua[0], n)) + ha[1] * Math.abs(dot(ua[1], n)) + ha[2] * Math.abs(dot(ua[2], n))
    const rb = hb[0] * Math.abs(dot(ub[0], n)) + hb[1] * Math.abs(dot(ub[1], n)) + hb[2] * Math.abs(dot(ub[2], n))
    let found = 0
    for (const v of boxVertices(cb, ub, hb)) if (insideBox(v, ca, ua, ha, slack)) {
      const depth = Math.min(best, ra - dot(sub(v, ca), n))
      if (depth > 0) {push(add(v, scale(n, depth * 0.5)), n, depth); found++}
    }
    for (const v of boxVertices(ca, ua, ha)) if (insideBox(v, cb, ub, hb, slack)) {
      const depth = Math.min(best, dot(sub(v, cb), n) + rb)
      if (depth > 0) {push(sub(v, scale(n, depth * 0.5)), n, depth); found++}
    }
    if (found) return
  }
  // Edge against edge (or a face with no vertex inside the other box): closest points of the support edges.
  const i = kind < 6 ? 0 : Math.floor((kind - 6) / 3), j = kind < 6 ? 0 : (kind - 6) % 3
  let ea = ca, eb = cb
  for (let m = 0; m < 3; m++) {
    if (m !== i) ea = add(ea, scale(ua[m], dot(ua[m], n) < 0 ? -ha[m] : ha[m]))
    if (m !== j) eb = add(eb, scale(ub[m], dot(ub[m], n) < 0 ? hb[m] : -hb[m]))
  }
  const [p1, p2] = segments(ea, ua[i], ha[i], eb, ub[j], hb[j])
  push(scale(add(p1, p2), 0.5), n, best)
}
function bounds(shape: Shape, bodies: Body[]): [V, V] | null {
  if (shape.type === SHAPE_PLANE) return null
  const [p, q] = worldPose(shape, bodies)
  if (shape.type === SHAPE_SPHERE) {const r = shape.size[0]; return [sub(p, [r, r, r]), add(p, [r, r, r])]}
  const u = boxAxes(q), h = shape.size, e: V = [0, 0, 0]
  for (let k = 0; k < 3; k++) e[k] = h[0] * Math.abs(u[0][k]) + h[1] * Math.abs(u[1][k]) + h[2] * Math.abs(u[2][k])
  return [sub(p, e), add(p, e)]
}
function canTouch(a: Shape, b: Shape, bodies: Body[]) {
  if (a.body === b.body && a.body >= 0) return false
  const sa = a.body < 0 || bodies[a.body].im === 0, sb = b.body < 0 || bodies[b.body].im === 0
  if (sa && sb) return false
  return (a.group & b.mask) !== 0 && (b.group & a.mask) !== 0
}
/** Broad phase: sweep and prune on x; planes test every other shape. Pairs ordered by shape type, then index. */
function detect(shapes: Shape[], bodies: Body[]): Contact[] {
  const out: Contact[] = [], boxes = shapes.map(s => bounds(s, bodies))
  const pair = (i: number, j: number) => {
    let a = i, b = j
    if (shapes[a].type > shapes[b].type || (shapes[a].type === shapes[b].type && a > b)) {a = j; b = i}
    if (canTouch(shapes[a], shapes[b], bodies)) collide(a, b, shapes[a], shapes[b], bodies, out)
  }
  const order: number[] = []
  for (let i = 0; i < shapes.length; i++) if (boxes[i]) order.push(i)
  order.sort((a, b) => boxes[a]![0][0] - boxes[b]![0][0] || a - b)
  for (let x = 0; x < order.length; x++) {
    const i = order[x], bi = boxes[i]!
    for (let y = x + 1; y < order.length; y++) {
      const j = order[y], bj = boxes[j]!
      if (bj[0][0] > bi[1][0]) break
      if (bj[0][1] > bi[1][1] || bj[1][1] < bi[0][1] || bj[0][2] > bi[1][2] || bj[1][2] < bi[0][2]) continue
      pair(i, j)
    }
  }
  for (let i = 0; i < shapes.length; i++) if (!boxes[i]) for (let j = 0; j < shapes.length; j++) if (boxes[j]) pair(i, j)
  return out
}

// ---- the rigid step ----------------------------------------------------------------------------------------------
function readBodies(input: Float64Array, count: number): Body[] {
  const bodies: Body[] = []
  for (let i = 0; i < count; i++) {
    const o = STEP_HEADER + i * BODY_IN, g = (k: number) => input[o + k]
    bodies.push({im: g(0), iI: [g(1), g(2), g(3), g(4), g(5), g(6)], p: [g(7), g(8), g(9)], q: [g(10), g(11), g(12), g(13)],
      v: [g(14), g(15), g(16)], w: [g(17), g(18), g(19)], f: [g(20), g(21), g(22)], t: [g(23), g(24), g(25)], ld: g(26), ad: g(27),
      I: [g(28), g(29), g(30), g(31), g(32), g(33)], iW: [0, 0, 0, 0, 0, 0]})
  }
  return bodies
}
function impulse(b: Body, r: V, p: V, sign: number) {
  if (b.im === 0) return
  b.v = add(b.v, scale(p, sign * b.im))
  b.w = add(b.w, scale(symMul(b.iW, cross(r, p)), sign))
}
function angular(b: Body, a: V, lambda: number) {
  if (b.im === 0) return
  b.w = add(b.w, scale(symMul(b.iW, a), lambda))
}
function pointVelocity(b: Body, r: V): V {return add(b.v, cross(b.w, r))}
function rowMass(a: Body, b: Body, ra: V, rb: V, n: V) {
  const ca = cross(ra, n), cb = cross(rb, n)
  return a.im + b.im + dot(ca, symMul(a.iW, ca)) + dot(cb, symMul(b.iW, cb))
}
const STATIC: Body = {im: 0, iI: [0, 0, 0, 0, 0, 0], p: [0, 0, 0], q: [0, 0, 0, 1], v: [0, 0, 0], w: [0, 0, 0], f: [0, 0, 0], t: [0, 0, 0], ld: 0, ad: 0, I: [0, 0, 0, 0, 0, 0], iW: [0, 0, 0, 0, 0, 0]}
function tangent(n: V): V {
  const t: V = Math.abs(n[0]) > 0.57735 ? [n[1], -n[0], 0] : [0, n[2], -n[1]]
  return scale(t, 1 / len(t))
}
/** K of the 3×3 point constraint: (mA + mB) E + [rA]× IA⁻¹ [rA]×ᵀ + [rB]× IB⁻¹ [rB]×ᵀ, row-major. */
function pointMass(a: Body, b: Body, ra: V, rb: V): M {
  const k: M = [a.im + b.im, 0, 0, 0, a.im + b.im, 0, 0, 0, a.im + b.im]
  for (const [body, r] of [[a, ra], [b, rb]] as [Body, V][]) {
    if (body.im === 0) continue
    // column c of [r]× I⁻¹ [r]×ᵀ is r × (I⁻¹ (e_c × r))
    for (let c = 0; c < 3; c++) {
      const e: V = [0, 0, 0]; e[c] = 1
      const col = cross(r, symMul(body.iW, cross(e, r)))
      k[c] += col[0]; k[3 + c] += col[1]; k[6 + c] += col[2]
    }
  }
  return k
}
interface JointRow {a: Body; b: Body; ra: V; rb: V; axis: V; t1: V; t2: V; c1: number; c2: number; error: V; angle: number
  lower: number; upper: number; target: number; k: number; c: number; maxT: number; maxW: number
  K: M; ka: number; k1: number; k2: number; motor: number; low: number; up: number; lin: V; ang: V}
interface ContactRow {c: Contact; a: Body; b: Body; ra: V; rb: V; t1: V; t2: V; kn: number; k1: number; k2: number
  target: number; mu: number; ln: number; l1: number; l2: number}

function hingeAngle(a: Body, b: Body, o: number, input: Float64Array): number {
  const axis = rotate(a.q, [input[o + 8], input[o + 9], input[o + 10]])
  const ra = rotate(a.q, [input[o + 14], input[o + 15], input[o + 16]]), rb = rotate(b.q, [input[o + 17], input[o + 18], input[o + 19]])
  return Math.atan2(dot(cross(ra, rb), axis), dot(ra, rb))
}

function step(input: Float64Array, out: number[], contactsOnly: boolean) {
  const dt = input[1], steps = input[2], nb = input[3], nf = input[4], nj = input[5], ns = input[6], iterations = input[7]
  const g: V = [input[8], input[9], input[10]], beta = input[11], slop = input[12], threshold = input[13]
  const bodies = readBodies(input.subarray(1), nb)
  const fo = 1 + STEP_HEADER + nb * BODY_IN, jo = fo + nf * FORCE_IN, so = jo + nj * JOINT_IN
  const shapes = readShapes(input, so, ns)
  const lin: V[] = [], ang: V[] = []
  for (let j = 0; j < nj; j++) {lin.push([0, 0, 0]); ang.push([0, 0, 0])}
  const contacts: number[] = []
  const inertia = () => {for (const b of bodies) b.iW = b.im === 0 ? [0, 0, 0, 0, 0, 0] : rotateSym(b.q, b.iI)}
  if (contactsOnly) {
    inertia()
    for (const c of detect(shapes, bodies)) contacts.push(c.a, c.b, ...c.p, ...c.n, c.depth, 0, 0)
    out.push(contacts.length / CONTACT_OUT, ...contacts)
    return
  }
  for (let s = 0; s < steps; s++) {
    inertia()
    // Forces: gravity, world forces and torques, then the body-frame mounts (thrusters), which turn with the body.
    const force = bodies.map(b => add(b.f, b.im === 0 ? [0, 0, 0] : scale(g, 1 / b.im))), torque = bodies.map(b => b.t)
    for (let k = 0; k < nf; k++) {
      const o = fo + k * FORCE_IN, i = input[o], b = bodies[i]
      const r = rotate(b.q, [input[o + 1], input[o + 2], input[o + 3]]), f = rotate(b.q, [input[o + 4], input[o + 5], input[o + 6]])
      force[i] = add(force[i], f)
      torque[i] = add(torque[i], cross(r, f))
    }
    for (let i = 0; i < nb; i++) {
      const b = bodies[i]
      if (b.im === 0) continue
      b.v = add(b.v, scale(force[i], dt * b.im))
      // Implicit gyroscopic term in the body frame (one Newton step, Catto 2015), then the applied torque.
      const wb = unrotate(b.q, b.w), L = symMul(b.I, wb), f = scale(cross(wb, L), dt)
      const I = b.I, Im: M = [I[0], I[3], I[4], I[3], I[1], I[5], I[4], I[5], I[2]], J: M = [...Im]
      // J = I + dt (skew(wb) I − skew(I wb))
      const sw: M = [0, -wb[2], wb[1], wb[2], 0, -wb[0], -wb[1], wb[0], 0], sl: M = [0, -L[2], L[1], L[2], 0, -L[0], -L[1], L[0], 0]
      for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++)
        J[3 * r + c] = Im[3 * r + c] + dt * (sw[3 * r] * Im[c] + sw[3 * r + 1] * Im[3 + c] + sw[3 * r + 2] * Im[6 + c] - sl[3 * r + c])
      const dw = solve3(J, f)
      b.w = add(rotate(b.q, sub(wb, dw)), scale(symMul(b.iW, torque[i]), dt))
      b.v = scale(b.v, 1 / (1 + dt * b.ld))
      b.w = scale(b.w, 1 / (1 + dt * b.ad))
    }
    // Contacts at the start of the step.
    const found = detect(shapes, bodies)
    const crow: ContactRow[] = found.map(c => {
      const A = shapes[c.a], B = shapes[c.b]
      const a = A.body < 0 ? STATIC : bodies[A.body], b = B.body < 0 ? STATIC : bodies[B.body]
      const ra = sub(c.p, a.p), rb = sub(c.p, b.p), t1 = tangent(c.n), t2 = cross(c.n, t1)
      const vn = dot(sub(pointVelocity(b, rb), pointVelocity(a, ra)), c.n)
      const e = Math.max(A.e, B.e), bias = beta / dt * Math.max(c.depth - slop, 0)
      return {c, a, b, ra, rb, t1, t2, kn: rowMass(a, b, ra, rb, c.n), k1: rowMass(a, b, ra, rb, t1), k2: rowMass(a, b, ra, rb, t2),
        target: Math.max(vn < -threshold ? -e * vn : 0, bias), mu: Math.sqrt(A.mu * B.mu), ln: 0, l1: 0, l2: 0}
    })
    const jrow: JointRow[] = []
    for (let j = 0; j < nj; j++) {
      const o = jo + j * JOINT_IN, a = bodies[input[o]], b = bodies[input[o + 1]]
      const ra = rotate(a.q, [input[o + 2], input[o + 3], input[o + 4]]), rb = rotate(b.q, [input[o + 5], input[o + 6], input[o + 7]])
      const axis = rotate(a.q, [input[o + 8], input[o + 9], input[o + 10]]), axisB = rotate(b.q, [input[o + 11], input[o + 12], input[o + 13]])
      const t1 = tangent(axis), t2 = cross(axis, t1), e = cross(axis, axisB)
      const iw: S = [a.iW[0] + b.iW[0], a.iW[1] + b.iW[1], a.iW[2] + b.iW[2], a.iW[3] + b.iW[3], a.iW[4] + b.iW[4], a.iW[5] + b.iW[5]]
      jrow.push({a, b, ra, rb, axis, t1, t2, c1: dot(e, t1), c2: dot(e, t2), error: sub(add(b.p, rb), add(a.p, ra)), angle: hingeAngle(a, b, o, input),
        lower: input[o + 20], upper: input[o + 21], target: input[o + 22], k: input[o + 23], c: input[o + 24], maxT: input[o + 25], maxW: input[o + 26],
        K: pointMass(a, b, ra, rb), ka: dot(axis, symMul(iw, axis)), k1: dot(t1, symMul(iw, t1)), k2: dot(t2, symMul(iw, t2)),
        motor: 0, low: 0, up: 0, lin: [0, 0, 0], ang: [0, 0, 0]})
    }
    for (let it = 0; it < iterations; it++) {
      for (const r of jrow) {
        const relW = () => sub(r.b.w, r.a.w)
        const turn = (dir: V, lambda: number) => {angular(r.a, dir, -lambda); angular(r.b, dir, lambda); r.ang = add(r.ang, scale(dir, lambda))}
        if (r.ka > 0) {
          const den = r.c + dt * r.k
          if (den > 0) {
            const gamma = 1 / (dt * den), bias = r.k / den * (r.angle - r.target)
            const old = r.motor, lim = r.maxT * dt
            const d = -(dot(relW(), r.axis) + bias + gamma * old) / (r.ka + gamma)
            r.motor = Math.max(-lim, Math.min(lim, old + d))
            turn(r.axis, r.motor - old)
          }
          if (r.lower <= r.upper) {
            if (r.angle <= r.lower) {
              const old = r.low
              r.low = Math.max(0, old - (dot(relW(), r.axis) + beta / dt * (r.angle - r.lower)) / r.ka)
              turn(r.axis, r.low - old)
            }
            if (r.angle >= r.upper) {
              const old = r.up
              r.up = Math.min(0, old - (dot(relW(), r.axis) + beta / dt * (r.angle - r.upper)) / r.ka)
              turn(r.axis, r.up - old)
            }
          }
        }
        if (r.k1 > 0) turn(r.t1, -(dot(relW(), r.t1) + beta / dt * r.c1) / r.k1)
        if (r.k2 > 0) turn(r.t2, -(dot(relW(), r.t2) + beta / dt * r.c2) / r.k2)
        const cdot = sub(pointVelocity(r.b, r.rb), pointVelocity(r.a, r.ra))
        const p = solve3(r.K, scale(add(cdot, scale(r.error, beta / dt)), -1))
        impulse(r.a, r.ra, p, -1); impulse(r.b, r.rb, p, 1)
        r.lin = add(r.lin, p)
        if (r.ka > 0) {
          const s = dot(relW(), r.axis)
          if (s > r.maxW) turn(r.axis, -(s - r.maxW) / r.ka)
          else if (s < -r.maxW) turn(r.axis, -(s + r.maxW) / r.ka)
        }
      }
      for (const r of crow) {
        const n = r.c.n
        if (r.kn > 0) {
          const vn = dot(sub(pointVelocity(r.b, r.rb), pointVelocity(r.a, r.ra)), n)
          const old = r.ln
          r.ln = Math.max(0, old + (r.target - vn) / r.kn)
          const p = scale(n, r.ln - old)
          impulse(r.a, r.ra, p, -1); impulse(r.b, r.rb, p, 1)
        }
        for (const [t, km, which] of [[r.t1, r.k1, 1], [r.t2, r.k2, 2]] as [V, number, number][]) {
          if (!(km > 0)) continue
          const vt = dot(sub(pointVelocity(r.b, r.rb), pointVelocity(r.a, r.ra)), t)
          const old = which === 1 ? r.l1 : r.l2, lim = r.mu * r.ln
          const next = Math.max(-lim, Math.min(lim, old - vt / km))
          if (which === 1) r.l1 = next; else r.l2 = next
          const p = scale(t, next - old)
          impulse(r.a, r.ra, p, -1); impulse(r.b, r.rb, p, 1)
        }
      }
    }
    for (let j = 0; j < nj; j++) {lin[j] = add(lin[j], jrow[j].lin); ang[j] = add(ang[j], jrow[j].ang)}
    for (const r of crow) contacts.push(r.c.a, r.c.b, ...r.c.p, ...r.c.n, r.c.depth, r.ln, s)
    // Positions (semi-implicit Euler: the new velocities move the bodies).
    for (const b of bodies) {
      if (b.im === 0) continue
      b.p = add(b.p, scale(b.v, dt))
      const q = b.q, h = dt * 0.5, w = b.w
      const x = q[0] + h * (w[0] * q[3] + w[1] * q[2] - w[2] * q[1])
      const y = q[1] + h * (-w[0] * q[2] + w[1] * q[3] + w[2] * q[0])
      const z = q[2] + h * (w[0] * q[1] - w[1] * q[0] + w[2] * q[3])
      const ww = q[3] + h * (-w[0] * q[0] - w[1] * q[1] - w[2] * q[2])
      const m = Math.sqrt(x * x + y * y + z * z + ww * ww)
      b.q = [x / m, y / m, z / m, ww / m]
    }
  }
  for (const b of bodies) out.push(...b.p, ...b.q, ...b.v, ...b.w)
  for (let j = 0; j < nj; j++) {
    const o = jo + j * JOINT_IN
    out.push(hingeAngle(bodies[input[o]], bodies[input[o + 1]], o, input), ...lin[j], ...ang[j])
  }
  out.push(contacts.length / CONTACT_OUT, ...contacts)
}

// ---- conjugate gradients, structural loads and heat -------------------------------------------------------------
/** Preconditioned (Jacobi) conjugate gradients on an SPD operator; x starts at zero. Returns [iterations, relative residual]. */
export function conjugateGradient(n: number, apply: (x: Float64Array, out: Float64Array) => void, diagonal: Float64Array,
  b: Float64Array, x: Float64Array, tolerance: number, maxIterations: number): [number, number] {
  x.fill(0)
  let bnorm = 0
  for (let i = 0; i < n; i++) bnorm += b[i] * b[i]
  bnorm = Math.sqrt(bnorm)
  if (bnorm === 0) return [0, 0]
  const r = Float64Array.from(b), z = new Float64Array(n), p = new Float64Array(n), q = new Float64Array(n)
  let rz = 0
  for (let i = 0; i < n; i++) {z[i] = diagonal[i] > 0 ? r[i] / diagonal[i] : 0; p[i] = z[i]; rz += r[i] * z[i]}
  let it = 0, rnorm = bnorm
  while (it < maxIterations) {
    apply(p, q)
    let pq = 0
    for (let i = 0; i < n; i++) pq += p[i] * q[i]
    if (!(pq > 0)) break
    const alpha = rz / pq
    rnorm = 0
    for (let i = 0; i < n; i++) {x[i] += alpha * p[i]; r[i] -= alpha * q[i]; rnorm += r[i] * r[i]}
    rnorm = Math.sqrt(rnorm)
    it++
    if (rnorm <= tolerance * bnorm) break
    let next = 0
    for (let i = 0; i < n; i++) {z[i] = diagonal[i] > 0 ? r[i] / diagonal[i] : 0; next += r[i] * z[i]}
    const beta = next / rz
    rz = next
    for (let i = 0; i < n; i++) p[i] = z[i] + beta * p[i]
  }
  return [it, rnorm / bnorm]
}

function loads(input: Float64Array, out: number[]) {
  const h = 1, nn = input[h], ne = input[h + 1], root = input[h + 2], tol = input[h + 3], maxIt = input[h + 4]
  const acc: V = [input[h + 5], input[h + 6], input[h + 7]], alpha: V = [input[h + 8], input[h + 9], input[h + 10]]
  const omega: V = [input[h + 11], input[h + 12], input[h + 13]], centre: V = [input[h + 14], input[h + 15], input[h + 16]]
  const no = h + LOADS_HEADER, eo = no + nn * NODE_IN
  const pos: V[] = [], rhs = new Float64Array(3 * nn)
  for (let i = 0; i < nn; i++) {
    const o = no + i * NODE_IN, m = input[o], x: V = [input[o + 1], input[o + 2], input[o + 3]], r = sub(x, centre)
    pos.push(x)
    // d'Alembert: the rigid acceleration of the node as an inertial load, so the loads are self-equilibrated.
    const a = add(add(acc, cross(alpha, r)), cross(omega, cross(omega, r)))
    for (let k = 0; k < 3; k++) rhs[3 * i + k] = input[o + 4 + k] - m * a[k]
  }
  // Each component of the graph is held at one node (the root, else its first node) so the system is definite.
  const edges: {a: number; b: number; n: V; ka: number; ks: number; off: V}[] = []
  for (let e = 0; e < ne; e++) {
    const o = eo + e * EDGE_IN, a = input[o], b = input[o + 1], d = sub(pos[b], pos[a]), l = len(d)
    edges.push({a, b, n: l > 0 ? scale(d, 1 / l) : [1, 0, 0], ka: input[o + 2], ks: input[o + 3], off: [input[o + 4], input[o + 5], input[o + 6]]})
  }
  const label = components(nn, edges), find = (i: number) => label[i]
  const fixed = new Uint8Array(nn), held = new Set<number>()
  if (root >= 0 && root < nn) {fixed[root] = 1; held.add(find(root))}
  for (let i = 0; i < nn; i++) if (!held.has(find(i))) {fixed[i] = 1; held.add(find(i))}
  const edgeForce = (e: typeof edges[number], d: V): V => {
    const along = dot(e.n, d)
    return add(scale(e.n, e.ka * along), scale(sub(d, scale(e.n, along)), e.ks))
  }
  for (const e of edges) {
    // A permanent offset is an initial strain: its equivalent loads.
    const f = edgeForce(e, e.off)
    for (let k = 0; k < 3; k++) {rhs[3 * e.a + k] -= f[k]; rhs[3 * e.b + k] += f[k]}
  }
  const diag = new Float64Array(3 * nn)
  for (const e of edges) for (let k = 0; k < 3; k++) {
    const kk = e.ks + (e.ka - e.ks) * e.n[k] * e.n[k]
    diag[3 * e.a + k] += kk; diag[3 * e.b + k] += kk
  }
  for (let i = 0; i < nn; i++) if (fixed[i]) for (let k = 0; k < 3; k++) {rhs[3 * i + k] = 0; diag[3 * i + k] = 0}
  const apply = (x: Float64Array, y: Float64Array) => {
    y.fill(0)
    for (const e of edges) {
      const f = edgeForce(e, [x[3 * e.b] - x[3 * e.a], x[3 * e.b + 1] - x[3 * e.a + 1], x[3 * e.b + 2] - x[3 * e.a + 2]])
      for (let k = 0; k < 3; k++) {y[3 * e.a + k] -= f[k]; y[3 * e.b + k] += f[k]}
    }
    for (let i = 0; i < nn; i++) if (fixed[i]) {y[3 * i] = 0; y[3 * i + 1] = 0; y[3 * i + 2] = 0}
  }
  const u = new Float64Array(3 * nn)
  const [it, res] = conjugateGradient(3 * nn, apply, diag, rhs, u, tol, maxIt)
  out.push(it, res)
  for (let i = 0; i < 3 * nn; i++) out.push(u[i])
  for (const e of edges) {
    const d = sub([u[3 * e.b] - u[3 * e.a], u[3 * e.b + 1] - u[3 * e.a + 1], u[3 * e.b + 2] - u[3 * e.a + 2]], e.off)
    const f = edgeForce(e, d), axial = dot(f, e.n)
    out.push(axial, f[0] - e.n[0] * axial, f[1] - e.n[1] * axial, f[2] - e.n[2] * axial)
  }
}

function thermal(input: Float64Array, out: number[]) {
  const h = 1, nn = input[h], ne = input[h + 1], dt = input[h + 2], steps = input[h + 3], env = input[h + 4], tol = input[h + 5], maxIt = input[h + 6]
  const no = h + THERMAL_HEADER, eo = no + nn * HEAT_NODE_IN
  const T = new Float64Array(nn)
  for (let i = 0; i < nn; i++) T[i] = input[no + i * HEAT_NODE_IN + 1]
  const node = (i: number, k: number) => input[no + i * HEAT_NODE_IN + k]
  const env4 = env * env * env * env
  let lost = 0
  const diag = new Float64Array(nn), rhs = new Float64Array(nn), x = new Float64Array(nn)
  for (let s = 0; s < steps; s++) {
    // Backward Euler, radiation linearised about the current temperature: a symmetric definite system.
    for (let i = 0; i < nn; i++) {
      const C = node(i, 0), hA = node(i, 3), eA = node(i, 4) * STEFAN_BOLTZMANN, t3 = T[i] * T[i] * T[i]
      diag[i] = C / dt + hA + 4 * eA * t3
      rhs[i] = C / dt * T[i] + node(i, 2) + hA * env + eA * (3 * t3 * T[i] + env4)
    }
    for (let e = 0; e < ne; e++) {
      const o = eo + e * HEAT_EDGE_IN, a = input[o], b = input[o + 1], G = input[o + 2]
      diag[a] += G; diag[b] += G
    }
    // Fixed nodes keep their temperature: move their known values to the right-hand side.
    for (let e = 0; e < ne; e++) {
      const o = eo + e * HEAT_EDGE_IN, a = input[o], b = input[o + 1], G = input[o + 2]
      if (node(a, 5) && !node(b, 5)) rhs[b] += G * T[a]
      if (node(b, 5) && !node(a, 5)) rhs[a] += G * T[b]
    }
    const apply = (v: Float64Array, y: Float64Array) => {
      for (let i = 0; i < nn; i++) y[i] = node(i, 5) ? 0 : diag[i] * v[i]
      for (let e = 0; e < ne; e++) {
        const o = eo + e * HEAT_EDGE_IN, a = input[o], b = input[o + 1], G = input[o + 2]
        if (node(a, 5) || node(b, 5)) continue
        y[a] -= G * v[b]; y[b] -= G * v[a]
      }
    }
    const d = Float64Array.from(diag)
    for (let i = 0; i < nn; i++) if (node(i, 5)) {d[i] = 0; rhs[i] = 0}
    conjugateGradient(nn, apply, d, rhs, x, tol, maxIt)
    for (let i = 0; i < nn; i++) {
      if (node(i, 5)) continue
      const hA = node(i, 3), eA = node(i, 4) * STEFAN_BOLTZMANN, t = T[i], t3 = t * t * t
      lost += dt * (hA * (x[i] - env) + eA * (4 * t3 * x[i] - 3 * t3 * t - env4))
      T[i] = x[i]
    }
  }
  for (let i = 0; i < nn; i++) out.push(T[i])
  out.push(lost)
}

/** Run one packed operation (input[0] is the operation). */
export function runFallback(input: Float64Array): Float64Array {
  const out: number[] = []
  const op = input[0]
  if (op === OP_MASS) massKernel(input, out)
  else if (op === OP_STEP || op === OP_CONTACTS) step(input, out, op === OP_CONTACTS)
  else if (op === OP_LOADS) loads(input, out)
  else if (op === OP_THERMAL) thermal(input, out)
  else throw RangeError('Unknown physics operation ' + op)
  return Float64Array.from(out)
}
export {BODY_OUT, EDGE_OUT, JOINT_OUT}
