//! Spherical raster kernels. Row stride includes the optional duplicate seam.
mod buffer;
use std::{
    cmp::Reverse,
    collections::{BinaryHeap, VecDeque},
};
struct Grid {
    w: usize,
    h: usize,
    c: usize,
    wrap: bool,
}
impl Grid {
    fn nodes(&self) -> impl DoubleEndedIterator<Item = usize> + '_ {
        (0..self.h).flat_map(move |y| (0..self.c).map(move |x| y * self.w + x))
    }
    fn next(&self, i: usize, d: usize) -> Option<usize> {
        let dx = [1, 1, 0, -1, -1, -1, 0, 1][d];
        let dy = [0, -1, -1, -1, 0, 1, 1, 1][d];
        let y = (i / self.w) as i32 + dy;
        if y < 0 || y >= self.h as i32 {
            return None;
        }
        let mut x = (i % self.w) as i32 + dx;
        if self.wrap {
            x = x.rem_euclid(self.c as i32)
        }
        if x < 0 || x >= self.c as i32 {
            return None;
        }
        Some(y as usize * self.w + x as usize)
    }
}
fn compute(op: u32, data: &[f64], out: &mut Vec<f64>) {
    let g = Grid {
        w: data[0] as usize,
        h: data[1] as usize,
        c: data[2] as usize,
        wrap: data[3] != 0.,
    };
    let n = g.w * g.h;
    let (dist, input) = data[4..].split_at(g.h * 8);
    let step = |i: usize, d: usize| dist[(i / g.w) * 8 + d];
    match op {
        0 => {
            // Priority flood. Sort by finite elevation and then stable insertion serial.
            let inc = input[0];
            let (source, seed) = input[1..].split_at(n);
            out.extend_from_slice(source);
            out.extend_from_slice(source);
            let (level, route) = out.split_at_mut(n);
            let mut closed: Vec<_> = seed.iter().map(|x| *x != 0.).collect();
            let mut pit = VecDeque::new();
            let mut heap = BinaryHeap::new();
            let mut serial = 0;
            let mut push = |i: usize, z: f64, heap: &mut BinaryHeap<_>| {
                let bits = if z == 0. { 0 } else { z.to_bits() as i64 };
                let key = bits ^ (((bits >> 63) as u64 >> 1) as i64);
                heap.push(Reverse((key, serial, i)));
                serial += 1;
            };
            for i in g.nodes() {
                if closed[i] && (0..8).any(|d| g.next(i, d).is_some_and(|j| !closed[j])) {
                    push(i, route[i], &mut heap)
                }
            }
            while let Some(i) = pit.pop_front().or_else(|| heap.pop().map(|x| x.0 .2)) {
                for d in 0..8 {
                    if let Some(j) = g.next(i, d) {
                        if closed[j] {
                            continue;
                        }
                        closed[j] = true;
                        level[j] = source[j].max(level[i]);
                        if source[j] <= route[i] {
                            route[j] = route[i] + inc;
                            pit.push_back(j)
                        } else {
                            push(j, source[j], &mut heap)
                        }
                    }
                }
            }
        }
        1 => {
            // D8
            out.resize(n, -1.);
            for i in g.nodes() {
                if input[n + i] != 0. {
                    continue;
                }
                let mut best = 0.;
                for d in 0..8 {
                    if let Some(j) = g.next(i, d) {
                        let slope = (input[i] - input[j]) / step(i, d);
                        if slope > best {
                            best = slope;
                            out[i] = j as f64
                        }
                    }
                }
            }
        }
        2 => {
            // Shortest distance to a source, alternating scan direction.
            out.extend_from_slice(input);
            for _ in 0..4 * (g.w + g.h) {
                let mut changed = false;
                for rev in [false, true] {
                    let dirs = if rev { [0, 7, 6, 5] } else { [4, 3, 2, 1] };
                    for k in 0..g.h * g.c {
                        let index = if rev { g.h * g.c - 1 - k } else { k };
                        let i = index / g.c * g.w + index % g.c;
                        for d in dirs {
                            if let Some(j) = g.next(i, d) {
                                let candidate = out[j] + step(i, d);
                                if candidate < out[i] {
                                    out[i] = candidate;
                                    changed = true
                                }
                            }
                        }
                    }
                }
                if !changed {
                    break;
                }
            }
        }
        3 | 4 | 5 => {
            // Kahn order; optionally accumulate D8 or split D-infinity flow.
            let count = if op == 5 { 2 } else { 1 };
            let mut degree = vec![0usize; n];
            for r in input[..n * count].chunks_exact(n) {
                for i in g.nodes() {
                    if r[i] >= 0. {
                        let j = r[i] as usize;
                        if j >= n || j % g.w >= g.c {
                            return;
                        }
                        degree[j] += 1;
                    }
                }
            }
            let mut order: Vec<_> = g.nodes().filter(|&i| degree[i] == 0).collect();
            let mut head = 0;
            while head < order.len() {
                let i = order[head];
                head += 1;
                for r in input[..n * count].chunks_exact(n) {
                    if r[i] >= 0. {
                        let j = r[i] as usize;
                        degree[j] -= 1;
                        if degree[j] == 0 {
                            order.push(j)
                        }
                    }
                }
            }
            if order.len() != g.h * g.c {
                return;
            }
            if op == 3 {
                out.extend(order.into_iter().map(|i| i as f64));
                return;
            }
            out.extend_from_slice(&input[input.len() - n..]);
            for i in order {
                let f = if op == 4 { 1. } else { input[2 * n + i] };
                if input[i] >= 0. {
                    out[input[i] as usize] += out[i] * f
                }
                if op == 5 && input[n + i] >= 0. {
                    out[input[n + i] as usize] += out[i] * (1. - f)
                }
            }
        }
        6 => {
            // D-infinity triangular facets
            let angle = [90., 45., 0., 315., 270., 225., 180., 135.];
            out.resize(4 * n, 0.);
            for i in g.nodes() {
                out[i] = -1.;
                out[n + i] = -1.;
                out[3 * n + i] = f64::NAN;
                if input[n + i] != 0. {
                    continue;
                }
                out[2 * n + i] = 1.;
                let mut best = 0.;
                for facet in 0..8 {
                    let c = (facet + 1) % 8 & !1;
                    let diag = facet | 1;
                    let (Some(a), Some(b)) = (g.next(i, c), g.next(i, diag)) else {
                        continue;
                    };
                    let d1 = step(i, c);
                    let d2 = if c % 4 == 0 { input[2 * n] } else { step(a, 0) };
                    let s1 = (input[i] - input[a]) / d1;
                    let s2 = (input[a] - input[b]) / d2;
                    let alpha = d2.atan2(d1);
                    let mut r = s2.atan2(s1);
                    let slope = if r < 0. {
                        r = 0.;
                        s1
                    } else if r > alpha {
                        r = alpha;
                        (input[i] - input[b]) / d1.hypot(d2)
                    } else {
                        s1.hypot(s2)
                    };
                    if slope > best {
                        best = slope;
                        let f = (alpha - r) / alpha;
                        out[i] = if f <= 0. { b } else { a } as f64;
                        out[n + i] = if f <= 0. || f >= 1. { -1. } else { b as f64 };
                        out[2 * n + i] = if f <= 0. { 1. } else { f };
                        let turn = if facet % 2 == 0 { -1. } else { 1. };
                        out[3 * n + i] = (angle[c] + turn * r.to_degrees() + 360.) % 360.;
                    }
                }
            }
        }
        _ => unreachable!(),
    }
}
