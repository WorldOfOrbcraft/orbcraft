mod buffer;
fn compute(op: u32, d: &[f64], out: &mut Vec<f64>) {
    if op == 0 {
        snap(d, out)
    } else {
        intersections(d, out)
    }
}
fn snap(d: &[f64], out: &mut Vec<f64>) {
    let tol = d[0];
    let cell = 4. * tol;
    let n = d.len() / 2;
    // Flat, allocation-free buckets. Compare full coordinates even on a hash
    // collision and preserve the earliest representative within each cell.
    let buckets = (n + 1).next_power_of_two();
    let mut heads = vec![usize::MAX; buckets];
    let mut next = Vec::with_capacity(n);
    let mut pts: Vec<(f64, f64)> = Vec::with_capacity(n);
    let mut keys = Vec::with_capacity(n);
    let hash = |x: i64, y: i64| {
        let z = (x as u64).wrapping_mul(0x9e3779b97f4a7c15)
            ^ (y as u64).wrapping_mul(0xd6e8feb86659fd93);
        ((z ^ (z >> 32)) as usize) & (buckets - 1)
    };
    out.resize(n, 0.);
    for pass in 0..2 {
        for (at, p) in d[1..].chunks_exact(2).enumerate() {
            let (x, y) = (p[0], p[1]);
            // No later representative can be created within tolerance of
            // an existing one. Only non-identical matches need a second pass.
            if pass == 1 && pts[out[at] as usize] == (x, y) {
                continue;
            }
            let (i, j) = ((x / cell).floor() as i64, (y / cell).floor() as i64);
            let mut id = pts.len();
            'search: for dx in -1..=1 {
                for dy in -1..=1 {
                    let key = (i.saturating_add(dx), j.saturating_add(dy));
                    let mut k = heads[hash(key.0, key.1)];
                    while k != usize::MAX {
                        if keys[k] == key {
                            let a = pts[k].0 - x;
                            let b = pts[k].1 - y;
                            if (a * a + b * b).sqrt() <= tol {
                                id = k;
                            }
                        }
                        k = next[k];
                    }
                    if id < pts.len() {
                        break 'search;
                    }
                }
            }
            if id == pts.len() {
                let h = hash(i, j);
                next.push(heads[h]);
                heads[h] = id;
                keys.push((i, j));
                pts.push((x, y));
            }
            out[at] = id as f64;
        }
    }
    out.extend(pts.iter().map(|p| p.0));
    out.extend(pts.iter().map(|p| p.1));
}
// Stable grid order preserves the first offending edge pair in diagnostics.
fn intersections(d: &[f64], out: &mut Vec<f64>) {
    let n = d[0] as usize;
    let cells = d[1] as usize;
    let eps = d[2];
    let tol = d[3];
    let (coords, d) = d[4..].split_at(4 * n);
    let (lo, d) = d.split_at(n);
    let (hi, d) = d.split_at(n);
    let (starts, d) = d.split_at(cells + 1);
    let (items, vertices) = d.split_at(starts[cells] as usize);
    let edge = |i: usize| -> [f64; 4] { coords[4 * i..4 * i + 4].try_into().unwrap() };
    let range = |i: usize| starts[i] as usize..starts[i + 1] as usize;
    let opposite = |a: f64, b: f64| a > eps && b < -eps || a < -eps && b > eps;
    for c in 0..cells {
        let end = range(c).end;
        if end - range(c).start < 2 {
            continue;
        }
        for i in range(c).start..end - 1 {
            let s = items[i] as usize;
            let [a, b, x, y] = edge(s);
            for j in i + 1..end {
                let t = items[j] as usize;
                if lo[t] == lo[s] || lo[t] == hi[s] || hi[t] == lo[s] || hi[t] == hi[s] {
                    continue;
                }
                let [u, v, p, q] = edge(t);
                if opposite(
                    (p - u) * (b - v) - (q - v) * (a - u),
                    (p - u) * (y - v) - (q - v) * (x - u),
                ) && opposite(
                    (x - a) * (v - b) - (y - b) * (u - a),
                    (x - a) * (q - b) - (y - b) * (p - a),
                ) {
                    out.extend([0., s as f64, t as f64])
                }
            }
        }
    }
    for (v, pt) in vertices.chunks_exact(3).enumerate() {
        if pt[2] < 0. {
            continue;
        }
        for j in range(pt[2] as usize) {
            let t = items[j] as usize;
            if lo[t] == v as f64 || hi[t] == v as f64 {
                continue;
            }
            let [a, b, x, y] = edge(t);
            let dx = x - a;
            let dy = y - b;
            let l = dx * dx + dy * dy;
            if (dx * (pt[1] - b) - dy * (pt[0] - a)).abs() > tol * l.sqrt() {
                continue;
            }
            let along = ((pt[0] - a) * dx + (pt[1] - b) * dy) / l;
            if along > 1e-9 && along < 1. - 1e-9 {
                out.extend([1., v as f64, t as f64])
            }
        }
    }
}
