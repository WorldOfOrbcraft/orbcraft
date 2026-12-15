// orbcraft/physics kernel (0.24.0): mass properties, the rigid step (forces, implicit gyroscopic term, hinge joints
// with limit, motor and speed guard, sphere/box/plane contacts with friction), structural loads on the connection
// graph (conjugate gradients) and the heat network (backward Euler). The layouts are src/physics/contract.ts; the
// TypeScript backend src/physics/fallback.ts runs the same operations in the same order. Change both together.
mod buffer;

type V = [f64; 3];
type Q = [f64; 4];
type S = [f64; 6];
type M = [f64; 9];

const BODY_IN: usize = 34;
const FORCE_IN: usize = 7;
const JOINT_IN: usize = 27;
const SHAPE_IN: usize = 16;
const STEP_HEADER: usize = 16;
const PART_IN: usize = 10;
const LOADS_HEADER: usize = 17;
const NODE_IN: usize = 7;
const EDGE_IN: usize = 7;
const THERMAL_HEADER: usize = 7;
const HEAT_NODE_IN: usize = 6;
const HEAT_EDGE_IN: usize = 3;
const CONTACT_OUT: usize = 11;
const STEFAN_BOLTZMANN: f64 = 5.670374419e-8;

fn add(a: V, b: V) -> V { [a[0] + b[0], a[1] + b[1], a[2] + b[2]] }
fn sub(a: V, b: V) -> V { [a[0] - b[0], a[1] - b[1], a[2] - b[2]] }
fn scale(a: V, s: f64) -> V { [a[0] * s, a[1] * s, a[2] * s] }
fn dot(a: V, b: V) -> f64 { a[0] * b[0] + a[1] * b[1] + a[2] * b[2] }
fn cross(a: V, b: V) -> V { [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]] }
fn len(a: V) -> f64 { (a[0] * a[0] + a[1] * a[1] + a[2] * a[2]).sqrt() }
fn clamp(x: f64, lo: f64, hi: f64) -> f64 { lo.max(hi.min(x)) }
fn sym_mul(s: S, v: V) -> V {
    [s[0] * v[0] + s[3] * v[1] + s[4] * v[2], s[3] * v[0] + s[1] * v[1] + s[5] * v[2], s[4] * v[0] + s[5] * v[1] + s[2] * v[2]]
}
fn rotate(q: Q, v: V) -> V {
    let (x, y, z, w) = (q[0], q[1], q[2], q[3]);
    let tx = 2. * (y * v[2] - z * v[1]);
    let ty = 2. * (z * v[0] - x * v[2]);
    let tz = 2. * (x * v[1] - y * v[0]);
    [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)]
}
fn unrotate(q: Q, v: V) -> V { rotate([-q[0], -q[1], -q[2], q[3]], v) }
fn matrix(q: Q) -> M {
    let (x, y, z, w) = (q[0], q[1], q[2], q[3]);
    [1. - 2. * (y * y + z * z), 2. * (x * y - z * w), 2. * (x * z + y * w),
     2. * (x * y + z * w), 1. - 2. * (x * x + z * z), 2. * (y * z - x * w),
     2. * (x * z - y * w), 2. * (y * z + x * w), 1. - 2. * (x * x + y * y)]
}
fn rotate_sym(q: Q, s: S) -> S {
    let r = matrix(q);
    let f: M = [s[0], s[3], s[4], s[3], s[1], s[5], s[4], s[5], s[2]];
    let mut a = [0.; 9];
    for i in 0..3 {
        for j in 0..3 {
            a[3 * i + j] = r[3 * i] * f[j] + r[3 * i + 1] * f[3 + j] + r[3 * i + 2] * f[6 + j];
        }
    }
    let e = |i: usize, j: usize| a[3 * i] * r[3 * j] + a[3 * i + 1] * r[3 * j + 1] + a[3 * i + 2] * r[3 * j + 2];
    [e(0, 0), e(1, 1), e(2, 2), e(0, 1), e(0, 2), e(1, 2)]
}
fn solve3(m: M, b: V) -> V {
    let c0 = m[4] * m[8] - m[5] * m[7];
    let c1 = m[5] * m[6] - m[3] * m[8];
    let c2 = m[3] * m[7] - m[4] * m[6];
    let det = m[0] * c0 + m[1] * c1 + m[2] * c2;
    if det == 0. || !det.is_finite() {
        return [0.; 3];
    }
    let x = (b[0] * c0 + m[1] * (m[5] * b[2] - b[1] * m[8]) + m[2] * (b[1] * m[7] - m[4] * b[2])) / det;
    let y = (m[0] * (b[1] * m[8] - m[5] * b[2]) + b[0] * c1 + m[2] * (m[3] * b[2] - b[1] * m[6])) / det;
    let z = (m[0] * (m[4] * b[2] - b[1] * m[7]) + m[1] * (b[1] * m[6] - m[3] * b[2]) + b[0] * c2) / det;
    [x, y, z]
}

fn mass_properties(input: &[f64], out: &mut Vec<f64>) {
    let n = input[1] as usize;
    let (mut mass, mut cx, mut cy, mut cz) = (0., 0., 0., 0.);
    for i in 0..n {
        let o = 2 + i * PART_IN;
        let m = input[o];
        mass += m;
        cx += m * input[o + 1];
        cy += m * input[o + 2];
        cz += m * input[o + 3];
    }
    if mass > 0. {
        cx /= mass;
        cy /= mass;
        cz /= mass;
    }
    let mut t = [0.; 6];
    for i in 0..n {
        let o = 2 + i * PART_IN;
        let m = input[o];
        let (x, y, z) = (input[o + 1] - cx, input[o + 2] - cy, input[o + 3] - cz);
        t[0] += input[o + 4] + m * (y * y + z * z);
        t[1] += input[o + 5] + m * (x * x + z * z);
        t[2] += input[o + 6] + m * (x * x + y * y);
        t[3] += input[o + 7] - m * x * y;
        t[4] += input[o + 8] - m * x * z;
        t[5] += input[o + 9] - m * y * z;
    }
    out.extend_from_slice(&[mass, cx, cy, cz]);
    out.extend_from_slice(&t);
}

#[derive(Clone, Copy)]
struct Body { im: f64, ii: S, p: V, q: Q, v: V, w: V, f: V, t: V, ld: f64, ad: f64, inertia: S, iw: S }
const STATIC: Body = Body { im: 0., ii: [0.; 6], p: [0.; 3], q: [0., 0., 0., 1.], v: [0.; 3], w: [0.; 3], f: [0.; 3], t: [0.; 3], ld: 0., ad: 0., inertia: [0.; 6], iw: [0.; 6] };
#[derive(Clone, Copy)]
struct Shape { body: i64, kind: u32, p: V, q: Q, size: V, e: f64, mu: f64, group: u32, mask: u32 }
#[derive(Clone, Copy)]
struct Contact { a: usize, b: usize, p: V, n: V, depth: f64 }

fn read_shapes(input: &[f64], offset: usize, count: usize) -> Vec<Shape> {
    (0..count).map(|i| {
        let o = offset + i * SHAPE_IN;
        let bits = input[o + 14];
        Shape {
            body: input[o] as i64, kind: input[o + 1] as u32,
            p: [input[o + 2], input[o + 3], input[o + 4]], q: [input[o + 5], input[o + 6], input[o + 7], input[o + 8]],
            size: [input[o + 9], input[o + 10], input[o + 11]], e: input[o + 12], mu: input[o + 13],
            group: (bits % 65536.) as u32, mask: (bits / 65536.).floor() as u32,
        }
    }).collect()
}
fn world_pose(shape: &Shape, bodies: &[Body]) -> (V, Q) {
    if shape.body < 0 {
        return (shape.p, shape.q);
    }
    let b = &bodies[shape.body as usize];
    let (q, s) = (b.q, shape.q);
    (add(b.p, rotate(q, shape.p)), [
        q[3] * s[0] + q[0] * s[3] + q[1] * s[2] - q[2] * s[1],
        q[3] * s[1] - q[0] * s[2] + q[1] * s[3] + q[2] * s[0],
        q[3] * s[2] + q[0] * s[1] - q[1] * s[0] + q[2] * s[3],
        q[3] * s[3] - q[0] * s[0] - q[1] * s[1] - q[2] * s[2]])
}
fn box_axes(q: Q) -> [V; 3] {
    let r = matrix(q);
    [[r[0], r[3], r[6]], [r[1], r[4], r[7]], [r[2], r[5], r[8]]]
}
fn box_vertices(c: V, u: &[V; 3], h: V) -> [V; 8] {
    let mut out = [[0.; 3]; 8];
    for i in 0..8 {
        let sx = if i & 1 != 0 { 1. } else { -1. };
        let sy = if i & 2 != 0 { 1. } else { -1. };
        let sz = if i & 4 != 0 { 1. } else { -1. };
        out[i] = add(add(add(c, scale(u[0], sx * h[0])), scale(u[1], sy * h[1])), scale(u[2], sz * h[2]));
    }
    out
}
fn inside_box(v: V, c: V, u: &[V; 3], h: V, slack: f64) -> bool {
    let d = sub(v, c);
    dot(d, u[0]).abs() <= h[0] + slack && dot(d, u[1]).abs() <= h[1] + slack && dot(d, u[2]).abs() <= h[2] + slack
}
fn segments(c1: V, d1: V, h1: f64, c2: V, d2: V, h2: f64) -> (V, V) {
    let r = sub(c1, c2);
    let b = dot(d1, d2);
    let c = dot(d1, r);
    let f = dot(d2, r);
    let den = 1. - b * b;
    let mut s = if den > 1e-12 { (b * f - c) / den } else { 0. };
    s = clamp(s, -h1, h1);
    let mut t = b * s + f;
    if t < -h2 || t > h2 {
        t = clamp(t, -h2, h2);
        s = clamp(b * t - c, -h1, h1);
    }
    (add(c1, scale(d1, s)), add(c2, scale(d2, t)))
}
fn collide(i: usize, j: usize, a: &Shape, b: &Shape, bodies: &[Body], out: &mut Vec<Contact>) {
    let (pa, qa) = world_pose(a, bodies);
    let (pb, qb) = world_pose(b, bodies);
    let mut push = |p: V, n: V, depth: f64| out.push(Contact { a: i, b: j, p, n, depth });
    match (a.kind, b.kind) {
        (0, 0) => {
            let d = sub(pb, pa);
            let dist = len(d);
            let depth = a.size[0] + b.size[0] - dist;
            if depth <= 0. {
                return;
            }
            let n = if dist > 0. { scale(d, 1. / dist) } else { [0., 1., 0.] };
            push(add(pa, scale(n, a.size[0] - depth * 0.5)), n, depth);
        }
        (0, 1) => {
            let r = a.size[0];
            let h = b.size;
            let local = unrotate(qb, sub(pa, pb));
            let inside = local[0].abs() <= h[0] && local[1].abs() <= h[1] && local[2].abs() <= h[2];
            if inside {
                let mut k = 0;
                let mut gap = h[0] - local[0].abs();
                for m in 1..3 {
                    if h[m] - local[m].abs() < gap {
                        gap = h[m] - local[m].abs();
                        k = m;
                    }
                }
                let mut face = [0.; 3];
                face[k] = if local[k] < 0. { -1. } else { 1. };
                let n = scale(rotate(qb, face), -1.);
                let depth = r + gap;
                push(add(pa, scale(n, r - depth * 0.5)), n, depth);
                return;
            }
            let closest = [clamp(local[0], -h[0], h[0]), clamp(local[1], -h[1], h[1]), clamp(local[2], -h[2], h[2])];
            let diff = sub(local, closest);
            let dist = len(diff);
            let depth = r - dist;
            if depth <= 0. {
                return;
            }
            let n = scale(rotate(qb, diff), -1. / dist);
            push(add(pa, scale(n, r - depth * 0.5)), n, depth);
        }
        (0, 2) => {
            let normal = rotate(qb, [0., 1., 0.]);
            let dist = dot(sub(pa, pb), normal);
            let depth = a.size[0] - dist;
            if depth <= 0. {
                return;
            }
            push(sub(pa, scale(normal, a.size[0] - depth * 0.5)), scale(normal, -1.), depth);
        }
        (1, 2) => {
            let normal = rotate(qb, [0., 1., 0.]);
            let n = scale(normal, -1.);
            for v in box_vertices(pa, &box_axes(qa), a.size) {
                let dist = dot(sub(v, pb), normal);
                if dist < 0. {
                    push(sub(v, scale(normal, dist * 0.5)), n, -dist);
                }
            }
        }
        (1, 1) => box_box(pa, qa, a.size, pb, qb, b.size, &mut push),
        _ => {}
    }
}
fn box_box(ca: V, qa: Q, ha: V, cb: V, qb: Q, hb: V, push: &mut impl FnMut(V, V, f64)) {
    let ua = box_axes(qa);
    let ub = box_axes(qb);
    let d = sub(cb, ca);
    let (mut best, mut best_face) = (f64::INFINITY, f64::INFINITY);
    let (mut axis, mut face_axis) = ([0.; 3], [0.; 3]);
    let (mut kind, mut face_kind) = (-1i32, -1i32);
    for k in 0..15usize {
        let l = if k < 3 {
            ua[k]
        } else if k < 6 {
            ub[k - 3]
        } else {
            let l = cross(ua[(k - 6) / 3], ub[(k - 6) % 3]);
            let m = len(l);
            if m < 1e-6 {
                continue;
            }
            scale(l, 1. / m)
        };
        let ra = ha[0] * dot(ua[0], l).abs() + ha[1] * dot(ua[1], l).abs() + ha[2] * dot(ua[2], l).abs();
        let rb = hb[0] * dot(ub[0], l).abs() + hb[1] * dot(ub[1], l).abs() + hb[2] * dot(ub[2], l).abs();
        let s = dot(d, l);
        let overlap = ra + rb - s.abs();
        if overlap < 0. {
            return;
        }
        let n = if s < 0. { scale(l, -1.) } else { l };
        if k < 6 {
            if overlap < best_face {
                best_face = overlap;
                face_axis = n;
                face_kind = k as i32;
            }
        } else if overlap < best {
            best = overlap;
            axis = n;
            kind = k as i32;
        }
    }
    if !(best < 0.95 * best_face - 1e-9) {
        best = best_face;
        axis = face_axis;
        kind = face_kind;
    }
    let n = axis;
    if kind < 6 {
        let slack = 1e-6 * (1. + ha[0].max(ha[1]).max(ha[2]).max(hb[0]).max(hb[1]).max(hb[2]));
        let ra = ha[0] * dot(ua[0], n).abs() + ha[1] * dot(ua[1], n).abs() + ha[2] * dot(ua[2], n).abs();
        let rb = hb[0] * dot(ub[0], n).abs() + hb[1] * dot(ub[1], n).abs() + hb[2] * dot(ub[2], n).abs();
        let mut found = 0;
        for v in box_vertices(cb, &ub, hb) {
            if inside_box(v, ca, &ua, ha, slack) {
                let depth = best.min(ra - dot(sub(v, ca), n));
                if depth > 0. {
                    push(add(v, scale(n, depth * 0.5)), n, depth);
                    found += 1;
                }
            }
        }
        for v in box_vertices(ca, &ua, ha) {
            if inside_box(v, cb, &ub, hb, slack) {
                let depth = best.min(dot(sub(v, cb), n) + rb);
                if depth > 0. {
                    push(sub(v, scale(n, depth * 0.5)), n, depth);
                    found += 1;
                }
            }
        }
        if found > 0 {
            return;
        }
    }
    let i = if kind < 6 { 0 } else { ((kind - 6) / 3) as usize };
    let j = if kind < 6 { 0 } else { ((kind - 6) % 3) as usize };
    let (mut ea, mut eb) = (ca, cb);
    for m in 0..3 {
        if m != i {
            ea = add(ea, scale(ua[m], if dot(ua[m], n) < 0. { -ha[m] } else { ha[m] }));
        }
        if m != j {
            eb = add(eb, scale(ub[m], if dot(ub[m], n) < 0. { hb[m] } else { -hb[m] }));
        }
    }
    let (p1, p2) = segments(ea, ua[i], ha[i], eb, ub[j], hb[j]);
    push(scale(add(p1, p2), 0.5), n, best);
}
fn bounds(shape: &Shape, bodies: &[Body]) -> Option<(V, V)> {
    if shape.kind == 2 {
        return None;
    }
    let (p, q) = world_pose(shape, bodies);
    if shape.kind == 0 {
        let r = shape.size[0];
        return Some((sub(p, [r, r, r]), add(p, [r, r, r])));
    }
    let u = box_axes(q);
    let h = shape.size;
    let mut e = [0.; 3];
    for k in 0..3 {
        e[k] = h[0] * u[0][k].abs() + h[1] * u[1][k].abs() + h[2] * u[2][k].abs();
    }
    Some((sub(p, e), add(p, e)))
}
fn can_touch(a: &Shape, b: &Shape, bodies: &[Body]) -> bool {
    if a.body == b.body && a.body >= 0 {
        return false;
    }
    let sa = a.body < 0 || bodies[a.body as usize].im == 0.;
    let sb = b.body < 0 || bodies[b.body as usize].im == 0.;
    if sa && sb {
        return false;
    }
    (a.group & b.mask) != 0 && (b.group & a.mask) != 0
}
fn detect(shapes: &[Shape], bodies: &[Body]) -> Vec<Contact> {
    let mut out = Vec::new();
    let boxes: Vec<Option<(V, V)>> = shapes.iter().map(|s| bounds(s, bodies)).collect();
    let pair = |i: usize, j: usize, out: &mut Vec<Contact>| {
        let (mut a, mut b) = (i, j);
        if shapes[a].kind > shapes[b].kind || (shapes[a].kind == shapes[b].kind && a > b) {
            a = j;
            b = i;
        }
        if can_touch(&shapes[a], &shapes[b], bodies) {
            collide(a, b, &shapes[a], &shapes[b], bodies, out);
        }
    };
    let mut order: Vec<usize> = (0..shapes.len()).filter(|&i| boxes[i].is_some()).collect();
    order.sort_by(|&a, &b| {
        let x = boxes[a].unwrap().0[0] - boxes[b].unwrap().0[0];
        if x < 0. { std::cmp::Ordering::Less } else if x > 0. { std::cmp::Ordering::Greater } else { a.cmp(&b) }
    });
    for x in 0..order.len() {
        let i = order[x];
        let bi = boxes[i].unwrap();
        for y in x + 1..order.len() {
            let j = order[y];
            let bj = boxes[j].unwrap();
            if bj.0[0] > bi.1[0] {
                break;
            }
            if bj.0[1] > bi.1[1] || bj.1[1] < bi.0[1] || bj.0[2] > bi.1[2] || bj.1[2] < bi.0[2] {
                continue;
            }
            pair(i, j, &mut out);
        }
    }
    for i in 0..shapes.len() {
        if boxes[i].is_none() {
            for j in 0..shapes.len() {
                if boxes[j].is_some() {
                    pair(i, j, &mut out);
                }
            }
        }
    }
    out
}

fn tangent(n: V) -> V {
    let t = if n[0].abs() > 0.57735 { [n[1], -n[0], 0.] } else { [0., n[2], -n[1]] };
    scale(t, 1. / len(t))
}
fn point_velocity(b: &Body, r: V) -> V { add(b.v, cross(b.w, r)) }
fn row_mass(a: &Body, b: &Body, ra: V, rb: V, n: V) -> f64 {
    let ca = cross(ra, n);
    let cb = cross(rb, n);
    a.im + b.im + dot(ca, sym_mul(a.iw, ca)) + dot(cb, sym_mul(b.iw, cb))
}
fn point_mass(a: &Body, b: &Body, ra: V, rb: V) -> M {
    let s = a.im + b.im;
    let mut k: M = [s, 0., 0., 0., s, 0., 0., 0., s];
    for (body, r) in [(a, ra), (b, rb)] {
        if body.im == 0. {
            continue;
        }
        for c in 0..3 {
            let mut e = [0.; 3];
            e[c] = 1.;
            let col = cross(r, sym_mul(body.iw, cross(e, r)));
            k[c] += col[0];
            k[3 + c] += col[1];
            k[6 + c] += col[2];
        }
    }
    k
}
fn hinge_angle(a: &Body, b: &Body, o: usize, input: &[f64]) -> f64 {
    let axis = rotate(a.q, [input[o + 8], input[o + 9], input[o + 10]]);
    let ra = rotate(a.q, [input[o + 14], input[o + 15], input[o + 16]]);
    let rb = rotate(b.q, [input[o + 17], input[o + 18], input[o + 19]]);
    dot(cross(ra, rb), axis).atan2(dot(ra, rb))
}
// Bodies are addressed by index; usize::MAX stands for the static world in contact rows.
fn body_at(bodies: &[Body], i: usize) -> Body { if i == usize::MAX { STATIC } else { bodies[i] } }
fn impulse(bodies: &mut [Body], i: usize, r: V, p: V, sign: f64) {
    if i == usize::MAX || bodies[i].im == 0. {
        return;
    }
    let b = &mut bodies[i];
    b.v = add(b.v, scale(p, sign * b.im));
    b.w = add(b.w, scale(sym_mul(b.iw, cross(r, p)), sign));
}
fn angular(bodies: &mut [Body], i: usize, a: V, lambda: f64) {
    if bodies[i].im == 0. {
        return;
    }
    let b = &mut bodies[i];
    b.w = add(b.w, scale(sym_mul(b.iw, a), lambda));
}

struct JointRow { a: usize, b: usize, ra: V, rb: V, axis: V, t1: V, t2: V, c1: f64, c2: f64, error: V, angle: f64,
    lower: f64, upper: f64, target: f64, k: f64, c: f64, max_t: f64, max_w: f64, kp: M, ka: f64, k1: f64, k2: f64,
    motor: f64, low: f64, up: f64, lin: V, ang: V }
struct ContactRow { c: Contact, a: usize, b: usize, ra: V, rb: V, t1: V, t2: V, kn: f64, k1: f64, k2: f64, target: f64, mu: f64, ln: f64, l1: f64, l2: f64 }

fn rel_w(bodies: &[Body], a: usize, b: usize) -> V { sub(bodies[b].w, bodies[a].w) }
fn rel_point(bodies: &[Body], a: usize, b: usize, ra: V, rb: V) -> V {
    sub(point_velocity(&body_at(bodies, b), rb), point_velocity(&body_at(bodies, a), ra))
}

fn step(input: &[f64], out: &mut Vec<f64>, contacts_only: bool) {
    let dt = input[1];
    let steps = input[2] as usize;
    let nb = input[3] as usize;
    let nf = input[4] as usize;
    let nj = input[5] as usize;
    let ns = input[6] as usize;
    let iterations = input[7] as usize;
    let g = [input[8], input[9], input[10]];
    let beta = input[11];
    let slop = input[12];
    let threshold = input[13];
    let mut bodies: Vec<Body> = (0..nb).map(|i| {
        let o = 1 + STEP_HEADER + i * BODY_IN;
        let x = |k: usize| input[o + k];
        Body { im: x(0), ii: [x(1), x(2), x(3), x(4), x(5), x(6)], p: [x(7), x(8), x(9)], q: [x(10), x(11), x(12), x(13)],
            v: [x(14), x(15), x(16)], w: [x(17), x(18), x(19)], f: [x(20), x(21), x(22)], t: [x(23), x(24), x(25)], ld: x(26), ad: x(27),
            inertia: [x(28), x(29), x(30), x(31), x(32), x(33)], iw: [0.; 6] }
    }).collect();
    let fo = 1 + STEP_HEADER + nb * BODY_IN;
    let jo = fo + nf * FORCE_IN;
    let so = jo + nj * JOINT_IN;
    let shapes = read_shapes(input, so, ns);
    let mut lin = vec![[0.; 3]; nj];
    let mut ang = vec![[0.; 3]; nj];
    let mut contacts: Vec<f64> = Vec::new();
    let inertia = |bodies: &mut Vec<Body>| for b in bodies.iter_mut() { b.iw = if b.im == 0. { [0.; 6] } else { rotate_sym(b.q, b.ii) }; };
    let shape_body = |s: &Shape| if s.body < 0 { usize::MAX } else { s.body as usize };
    if contacts_only {
        inertia(&mut bodies);
        for c in detect(&shapes, &bodies) {
            contacts.extend_from_slice(&[c.a as f64, c.b as f64, c.p[0], c.p[1], c.p[2], c.n[0], c.n[1], c.n[2], c.depth, 0., 0.]);
        }
        out.push((contacts.len() / CONTACT_OUT) as f64);
        out.extend_from_slice(&contacts);
        return;
    }
    for s in 0..steps {
        inertia(&mut bodies);
        let mut force: Vec<V> = bodies.iter().map(|b| add(b.f, if b.im == 0. { [0.; 3] } else { scale(g, 1. / b.im) })).collect();
        let mut torque: Vec<V> = bodies.iter().map(|b| b.t).collect();
        for k in 0..nf {
            let o = fo + k * FORCE_IN;
            let i = input[o] as usize;
            let b = &bodies[i];
            let r = rotate(b.q, [input[o + 1], input[o + 2], input[o + 3]]);
            let f = rotate(b.q, [input[o + 4], input[o + 5], input[o + 6]]);
            force[i] = add(force[i], f);
            torque[i] = add(torque[i], cross(r, f));
        }
        for i in 0..nb {
            let b = &mut bodies[i];
            if b.im == 0. {
                continue;
            }
            b.v = add(b.v, scale(force[i], dt * b.im));
            let wb = unrotate(b.q, b.w);
            let l = sym_mul(b.inertia, wb);
            let f = scale(cross(wb, l), dt);
            let ii = b.inertia;
            let im: M = [ii[0], ii[3], ii[4], ii[3], ii[1], ii[5], ii[4], ii[5], ii[2]];
            let mut j = im;
            let sw: M = [0., -wb[2], wb[1], wb[2], 0., -wb[0], -wb[1], wb[0], 0.];
            let sl: M = [0., -l[2], l[1], l[2], 0., -l[0], -l[1], l[0], 0.];
            for r in 0..3 {
                for c in 0..3 {
                    j[3 * r + c] = im[3 * r + c] + dt * (sw[3 * r] * im[c] + sw[3 * r + 1] * im[3 + c] + sw[3 * r + 2] * im[6 + c] - sl[3 * r + c]);
                }
            }
            let dw = solve3(j, f);
            b.w = add(rotate(b.q, sub(wb, dw)), scale(sym_mul(b.iw, torque[i]), dt));
            b.v = scale(b.v, 1. / (1. + dt * b.ld));
            b.w = scale(b.w, 1. / (1. + dt * b.ad));
        }
        let found = detect(&shapes, &bodies);
        let mut crow: Vec<ContactRow> = found.iter().map(|&c| {
            let (sa, sb) = (&shapes[c.a], &shapes[c.b]);
            let (ia, ib) = (shape_body(sa), shape_body(sb));
            let (a, b) = (body_at(&bodies, ia), body_at(&bodies, ib));
            let ra = sub(c.p, a.p);
            let rb = sub(c.p, b.p);
            let t1 = tangent(c.n);
            let t2 = cross(c.n, t1);
            let vn = dot(sub(point_velocity(&b, rb), point_velocity(&a, ra)), c.n);
            let e = sa.e.max(sb.e);
            let bias = beta / dt * (c.depth - slop).max(0.);
            ContactRow { c, a: ia, b: ib, ra, rb, t1, t2, kn: row_mass(&a, &b, ra, rb, c.n), k1: row_mass(&a, &b, ra, rb, t1), k2: row_mass(&a, &b, ra, rb, t2),
                target: (if vn < -threshold { -e * vn } else { 0. }).max(bias), mu: (sa.mu * sb.mu).sqrt(), ln: 0., l1: 0., l2: 0. }
        }).collect();
        let mut jrow: Vec<JointRow> = (0..nj).map(|j| {
            let o = jo + j * JOINT_IN;
            let (ia, ib) = (input[o] as usize, input[o + 1] as usize);
            let (a, b) = (&bodies[ia], &bodies[ib]);
            let ra = rotate(a.q, [input[o + 2], input[o + 3], input[o + 4]]);
            let rb = rotate(b.q, [input[o + 5], input[o + 6], input[o + 7]]);
            let axis = rotate(a.q, [input[o + 8], input[o + 9], input[o + 10]]);
            let axis_b = rotate(b.q, [input[o + 11], input[o + 12], input[o + 13]]);
            let t1 = tangent(axis);
            let t2 = cross(axis, t1);
            let e = cross(axis, axis_b);
            let iw: S = [a.iw[0] + b.iw[0], a.iw[1] + b.iw[1], a.iw[2] + b.iw[2], a.iw[3] + b.iw[3], a.iw[4] + b.iw[4], a.iw[5] + b.iw[5]];
            JointRow { a: ia, b: ib, ra, rb, axis, t1, t2, c1: dot(e, t1), c2: dot(e, t2), error: sub(add(b.p, rb), add(a.p, ra)), angle: hinge_angle(a, b, o, input),
                lower: input[o + 20], upper: input[o + 21], target: input[o + 22], k: input[o + 23], c: input[o + 24], max_t: input[o + 25], max_w: input[o + 26],
                kp: point_mass(a, b, ra, rb), ka: dot(axis, sym_mul(iw, axis)), k1: dot(t1, sym_mul(iw, t1)), k2: dot(t2, sym_mul(iw, t2)),
                motor: 0., low: 0., up: 0., lin: [0.; 3], ang: [0.; 3] }
        }).collect();
        for _ in 0..iterations {
            for r in jrow.iter_mut() {
                let turn = |bodies: &mut Vec<Body>, r: &mut JointRow, dir: V, lambda: f64| {
                    angular(bodies, r.a, dir, -lambda);
                    angular(bodies, r.b, dir, lambda);
                    r.ang = add(r.ang, scale(dir, lambda));
                };
                if r.ka > 0. {
                    let den = r.c + dt * r.k;
                    if den > 0. {
                        let gamma = 1. / (dt * den);
                        let bias = r.k / den * (r.angle - r.target);
                        let old = r.motor;
                        let lim = r.max_t * dt;
                        let d = -(dot(rel_w(&bodies, r.a, r.b), r.axis) + bias + gamma * old) / (r.ka + gamma);
                        r.motor = clamp(old + d, -lim, lim);
                        let axis = r.axis;
                        let dl = r.motor - old;
                        turn(&mut bodies, r, axis, dl);
                    }
                    if r.lower <= r.upper {
                        if r.angle <= r.lower {
                            let old = r.low;
                            r.low = 0f64.max(old - (dot(rel_w(&bodies, r.a, r.b), r.axis) + beta / dt * (r.angle - r.lower)) / r.ka);
                            let (axis, dl) = (r.axis, r.low - old);
                            turn(&mut bodies, r, axis, dl);
                        }
                        if r.angle >= r.upper {
                            let old = r.up;
                            r.up = 0f64.min(old - (dot(rel_w(&bodies, r.a, r.b), r.axis) + beta / dt * (r.angle - r.upper)) / r.ka);
                            let (axis, dl) = (r.axis, r.up - old);
                            turn(&mut bodies, r, axis, dl);
                        }
                    }
                }
                if r.k1 > 0. {
                    let (t, l) = (r.t1, -(dot(rel_w(&bodies, r.a, r.b), r.t1) + beta / dt * r.c1) / r.k1);
                    turn(&mut bodies, r, t, l);
                }
                if r.k2 > 0. {
                    let (t, l) = (r.t2, -(dot(rel_w(&bodies, r.a, r.b), r.t2) + beta / dt * r.c2) / r.k2);
                    turn(&mut bodies, r, t, l);
                }
                let cdot = rel_point(&bodies, r.a, r.b, r.ra, r.rb);
                let p = solve3(r.kp, scale(add(cdot, scale(r.error, beta / dt)), -1.));
                impulse(&mut bodies, r.a, r.ra, p, -1.);
                impulse(&mut bodies, r.b, r.rb, p, 1.);
                r.lin = add(r.lin, p);
                if r.ka > 0. {
                    let s = dot(rel_w(&bodies, r.a, r.b), r.axis);
                    let axis = r.axis;
                    if s > r.max_w {
                        let l = -(s - r.max_w) / r.ka;
                        turn(&mut bodies, r, axis, l);
                    } else if s < -r.max_w {
                        let l = -(s + r.max_w) / r.ka;
                        turn(&mut bodies, r, axis, l);
                    }
                }
            }
            for r in crow.iter_mut() {
                let n = r.c.n;
                if r.kn > 0. {
                    let vn = dot(rel_point(&bodies, r.a, r.b, r.ra, r.rb), n);
                    let old = r.ln;
                    r.ln = 0f64.max(old + (r.target - vn) / r.kn);
                    let p = scale(n, r.ln - old);
                    impulse(&mut bodies, r.a, r.ra, p, -1.);
                    impulse(&mut bodies, r.b, r.rb, p, 1.);
                }
                for which in [1, 2] {
                    let (t, km) = if which == 1 { (r.t1, r.k1) } else { (r.t2, r.k2) };
                    if !(km > 0.) {
                        continue;
                    }
                    let vt = dot(rel_point(&bodies, r.a, r.b, r.ra, r.rb), t);
                    let old = if which == 1 { r.l1 } else { r.l2 };
                    let lim = r.mu * r.ln;
                    let next = clamp(old - vt / km, -lim, lim);
                    if which == 1 { r.l1 = next } else { r.l2 = next }
                    let p = scale(t, next - old);
                    impulse(&mut bodies, r.a, r.ra, p, -1.);
                    impulse(&mut bodies, r.b, r.rb, p, 1.);
                }
            }
        }
        for j in 0..nj {
            lin[j] = add(lin[j], jrow[j].lin);
            ang[j] = add(ang[j], jrow[j].ang);
        }
        for r in &crow {
            let c = r.c;
            contacts.extend_from_slice(&[c.a as f64, c.b as f64, c.p[0], c.p[1], c.p[2], c.n[0], c.n[1], c.n[2], c.depth, r.ln, s as f64]);
        }
        for b in bodies.iter_mut() {
            if b.im == 0. {
                continue;
            }
            b.p = add(b.p, scale(b.v, dt));
            let (q, h, w) = (b.q, dt * 0.5, b.w);
            let x = q[0] + h * (w[0] * q[3] + w[1] * q[2] - w[2] * q[1]);
            let y = q[1] + h * (-w[0] * q[2] + w[1] * q[3] + w[2] * q[0]);
            let z = q[2] + h * (w[0] * q[1] - w[1] * q[0] + w[2] * q[3]);
            let ww = q[3] + h * (-w[0] * q[0] - w[1] * q[1] - w[2] * q[2]);
            let m = (x * x + y * y + z * z + ww * ww).sqrt();
            b.q = [x / m, y / m, z / m, ww / m];
        }
    }
    for b in &bodies {
        out.extend_from_slice(&b.p);
        out.extend_from_slice(&b.q);
        out.extend_from_slice(&b.v);
        out.extend_from_slice(&b.w);
    }
    for j in 0..nj {
        let o = jo + j * JOINT_IN;
        out.push(hinge_angle(&bodies[input[o] as usize], &bodies[input[o + 1] as usize], o, input));
        out.extend_from_slice(&lin[j]);
        out.extend_from_slice(&ang[j]);
    }
    out.push((contacts.len() / CONTACT_OUT) as f64);
    out.extend_from_slice(&contacts);
}

fn conjugate_gradient(n: usize, apply: &dyn Fn(&[f64], &mut [f64]), diagonal: &[f64], b: &[f64], x: &mut [f64], tolerance: f64, max_iterations: usize) -> (usize, f64) {
    x.fill(0.);
    let mut bnorm = 0.;
    for i in 0..n {
        bnorm += b[i] * b[i];
    }
    bnorm = f64::sqrt(bnorm);
    if bnorm == 0. {
        return (0, 0.);
    }
    let mut r = b.to_vec();
    let mut z = vec![0.; n];
    let mut p = vec![0.; n];
    let mut q = vec![0.; n];
    let mut rz = 0.;
    for i in 0..n {
        z[i] = if diagonal[i] > 0. { r[i] / diagonal[i] } else { 0. };
        p[i] = z[i];
        rz += r[i] * z[i];
    }
    let mut it = 0;
    let mut rnorm = bnorm;
    while it < max_iterations {
        apply(&p, &mut q);
        let mut pq = 0.;
        for i in 0..n {
            pq += p[i] * q[i];
        }
        if !(pq > 0.) {
            break;
        }
        let alpha = rz / pq;
        rnorm = 0.;
        for i in 0..n {
            x[i] += alpha * p[i];
            r[i] -= alpha * q[i];
            rnorm += r[i] * r[i];
        }
        rnorm = rnorm.sqrt();
        it += 1;
        if rnorm <= tolerance * bnorm {
            break;
        }
        let mut next = 0.;
        for i in 0..n {
            z[i] = if diagonal[i] > 0. { r[i] / diagonal[i] } else { 0. };
            next += r[i] * z[i];
        }
        let beta = next / rz;
        rz = next;
        for i in 0..n {
            p[i] = z[i] + beta * p[i];
        }
    }
    (it, rnorm / bnorm)
}

struct Edge { a: usize, b: usize, n: V, ka: f64, ks: f64, off: V }
fn edge_force(e: &Edge, d: V) -> V {
    let along = dot(e.n, d);
    add(scale(e.n, e.ka * along), scale(sub(d, scale(e.n, along)), e.ks))
}
fn find(parent: &mut [usize], mut i: usize) -> usize {
    while parent[i] != i {
        parent[i] = parent[parent[i]];
        i = parent[i];
    }
    i
}
fn loads(input: &[f64], out: &mut Vec<f64>) {
    let h = 1;
    let nn = input[h] as usize;
    let ne = input[h + 1] as usize;
    let root = input[h + 2];
    let tol = input[h + 3];
    let max_it = input[h + 4] as usize;
    let acc = [input[h + 5], input[h + 6], input[h + 7]];
    let alpha = [input[h + 8], input[h + 9], input[h + 10]];
    let omega = [input[h + 11], input[h + 12], input[h + 13]];
    let centre = [input[h + 14], input[h + 15], input[h + 16]];
    let no = h + LOADS_HEADER;
    let eo = no + nn * NODE_IN;
    let mut pos: Vec<V> = Vec::with_capacity(nn);
    let mut rhs = vec![0.; 3 * nn];
    for i in 0..nn {
        let o = no + i * NODE_IN;
        let m = input[o];
        let x = [input[o + 1], input[o + 2], input[o + 3]];
        let r = sub(x, centre);
        pos.push(x);
        let a = add(add(acc, cross(alpha, r)), cross(omega, cross(omega, r)));
        for k in 0..3 {
            rhs[3 * i + k] = input[o + 4 + k] - m * a[k];
        }
    }
    let mut parent: Vec<usize> = (0..nn).collect();
    let mut edges: Vec<Edge> = Vec::with_capacity(ne);
    for e in 0..ne {
        let o = eo + e * EDGE_IN;
        let (a, b) = (input[o] as usize, input[o + 1] as usize);
        let d = sub(pos[b], pos[a]);
        let l = len(d);
        edges.push(Edge { a, b, n: if l > 0. { scale(d, 1. / l) } else { [1., 0., 0.] }, ka: input[o + 2], ks: input[o + 3], off: [input[o + 4], input[o + 5], input[o + 6]] });
        let ra = find(&mut parent, a);
        let rb = find(&mut parent, b);
        if ra != rb {
            parent[ra.max(rb)] = ra.min(rb);
        }
    }
    let mut fixed = vec![false; nn];
    let mut held = vec![false; nn];
    if root >= 0. && (root as usize) < nn {
        let r = root as usize;
        fixed[r] = true;
        let c = find(&mut parent, r);
        held[c] = true;
    }
    for i in 0..nn {
        let c = find(&mut parent, i);
        if !held[c] {
            fixed[i] = true;
            held[c] = true;
        }
    }
    for e in &edges {
        let f = edge_force(e, e.off);
        for k in 0..3 {
            rhs[3 * e.a + k] -= f[k];
            rhs[3 * e.b + k] += f[k];
        }
    }
    let mut diag = vec![0.; 3 * nn];
    for e in &edges {
        for k in 0..3 {
            let kk = e.ks + (e.ka - e.ks) * e.n[k] * e.n[k];
            diag[3 * e.a + k] += kk;
            diag[3 * e.b + k] += kk;
        }
    }
    for i in 0..nn {
        if fixed[i] {
            for k in 0..3 {
                rhs[3 * i + k] = 0.;
                diag[3 * i + k] = 0.;
            }
        }
    }
    let apply = |x: &[f64], y: &mut [f64]| {
        y.fill(0.);
        for e in &edges {
            let f = edge_force(e, [x[3 * e.b] - x[3 * e.a], x[3 * e.b + 1] - x[3 * e.a + 1], x[3 * e.b + 2] - x[3 * e.a + 2]]);
            for k in 0..3 {
                y[3 * e.a + k] -= f[k];
                y[3 * e.b + k] += f[k];
            }
        }
        for i in 0..nn {
            if fixed[i] {
                y[3 * i] = 0.;
                y[3 * i + 1] = 0.;
                y[3 * i + 2] = 0.;
            }
        }
    };
    let mut u = vec![0.; 3 * nn];
    let (it, res) = conjugate_gradient(3 * nn, &apply, &diag, &rhs, &mut u, tol, max_it);
    out.push(it as f64);
    out.push(res);
    out.extend_from_slice(&u);
    for e in &edges {
        let d = sub([u[3 * e.b] - u[3 * e.a], u[3 * e.b + 1] - u[3 * e.a + 1], u[3 * e.b + 2] - u[3 * e.a + 2]], e.off);
        let f = edge_force(e, d);
        let axial = dot(f, e.n);
        out.extend_from_slice(&[axial, f[0] - e.n[0] * axial, f[1] - e.n[1] * axial, f[2] - e.n[2] * axial]);
    }
}

fn thermal(input: &[f64], out: &mut Vec<f64>) {
    let h = 1;
    let nn = input[h] as usize;
    let ne = input[h + 1] as usize;
    let dt = input[h + 2];
    let steps = input[h + 3] as usize;
    let env = input[h + 4];
    let tol = input[h + 5];
    let max_it = input[h + 6] as usize;
    let no = h + THERMAL_HEADER;
    let eo = no + nn * HEAT_NODE_IN;
    let node = |i: usize, k: usize| input[no + i * HEAT_NODE_IN + k];
    let fixed = |i: usize| node(i, 5) != 0.;
    let edge = |e: usize| {
        let o = eo + e * HEAT_EDGE_IN;
        (input[o] as usize, input[o + 1] as usize, input[o + 2])
    };
    let mut t: Vec<f64> = (0..nn).map(|i| node(i, 1)).collect();
    let env4 = env * env * env * env;
    let mut lost = 0.;
    let mut diag = vec![0.; nn];
    let mut rhs = vec![0.; nn];
    let mut x = vec![0.; nn];
    for _ in 0..steps {
        for i in 0..nn {
            let c = node(i, 0);
            let ha = node(i, 3);
            let ea = node(i, 4) * STEFAN_BOLTZMANN;
            let t3 = t[i] * t[i] * t[i];
            diag[i] = c / dt + ha + 4. * ea * t3;
            rhs[i] = c / dt * t[i] + node(i, 2) + ha * env + ea * (3. * t3 * t[i] + env4);
        }
        for e in 0..ne {
            let (a, b, g) = edge(e);
            diag[a] += g;
            diag[b] += g;
        }
        for e in 0..ne {
            let (a, b, g) = edge(e);
            if fixed(a) && !fixed(b) {
                rhs[b] += g * t[a];
            }
            if fixed(b) && !fixed(a) {
                rhs[a] += g * t[b];
            }
        }
        let dg = diag.clone();
        let apply = |v: &[f64], y: &mut [f64]| {
            for i in 0..nn {
                y[i] = if fixed(i) { 0. } else { dg[i] * v[i] };
            }
            for e in 0..ne {
                let (a, b, g) = edge(e);
                if fixed(a) || fixed(b) {
                    continue;
                }
                y[a] -= g * v[b];
                y[b] -= g * v[a];
            }
        };
        let mut d = diag.clone();
        for i in 0..nn {
            if fixed(i) {
                d[i] = 0.;
                rhs[i] = 0.;
            }
        }
        conjugate_gradient(nn, &apply, &d, &rhs, &mut x, tol, max_it);
        for i in 0..nn {
            if fixed(i) {
                continue;
            }
            let ha = node(i, 3);
            let ea = node(i, 4) * STEFAN_BOLTZMANN;
            let ti = t[i];
            let t3 = ti * ti * ti;
            lost += dt * (ha * (x[i] - env) + ea * (4. * t3 * x[i] - 3. * t3 * ti - env4));
            t[i] = x[i];
        }
    }
    out.extend_from_slice(&t);
    out.push(lost);
}

fn compute(_: u32, input: &[f64], out: &mut Vec<f64>) {
    match input[0] as u32 {
        0 => mass_properties(input, out),
        1 => step(input, out, false),
        2 => loads(input, out),
        3 => thermal(input, out),
        4 => step(input, out, true),
        _ => {}
    }
}
