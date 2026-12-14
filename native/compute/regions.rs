mod buffer;
fn compute(op: u32, d: &[f64], out: &mut Vec<f64>) {
    let mut at = 2;
    let mut mask = Vec::new();
    while at < d.len() {
        let n = d[at] as usize;
        at += 1;
        let xy = &d[at..at + n * 2];
        at += 2 * n;
        if op == 0 {
            significance(xy, out)
        } else {
            encode(xy, d[0], d[1] != 0., out, &mut mask)
        }
    }
    if op == 1 {
        out.extend(mask.into_iter().map(f64::from))
    }
}
// Squared Douglas-Peucker significance, capped by each ancestor split.
fn significance(xy: &[f64], out: &mut Vec<f64>) {
    let n = xy.len() / 2;
    if n == 0 {
        return;
    }
    let start = out.len();
    out.resize(start + n, 0.);
    let sig = &mut out[start..];
    sig[0] = f64::INFINITY;
    sig[n - 1] = f64::INFINITY;
    if n < 3 {
        return;
    }
    let mut stack = vec![(0, n - 1, f64::INFINITY)];
    while let Some((i, j, cap)) = stack.pop() {
        let ax = xy[2 * i];
        let ay = xy[2 * i + 1];
        let dx = xy[j * 2] - ax;
        let dy = xy[j * 2 + 1] - ay;
        let l = dx * dx + dy * dy;
        let mut best = i + 1;
        let mut far = 0.;
        for k in i + 1..j {
            let px = xy[2 * k] - ax;
            let py = xy[2 * k + 1] - ay;
            let along = px * dx + py * dy;
            let d = if along <= 0. {
                px * px + py * py
            } else if along >= l {
                (px - dx).powi(2) + (py - dy).powi(2)
            } else {
                (px * dy - py * dx).powi(2) / l
            };
            if d > far {
                far = d;
                best = k
            }
        }
        if far <= 0. {
            continue;
        }
        let v = far.min(cap);
        sig[best] = v;
        if best - i > 1 {
            stack.push((i, best, v))
        }
        if j - best > 1 {
            stack.push((best, j, v))
        }
    }
    if xy[..2] == xy[n * 2 - 2..] {
        let mut a = 0;
        let mut b = 0;
        for k in 1..n - 1 {
            if a == 0 || sig[k] > sig[a] {
                b = a;
                a = k
            } else if b == 0 || sig[k] > sig[b] {
                b = k
            }
        }
        sig[a] = f64::INFINITY;
        sig[b] = f64::INFINITY;
    }
}
fn unsigned(mut v: u64, out: &mut Vec<f64>) {
    while v >= 128 {
        out.push(((v & 127) | 128) as f64);
        v >>= 7
    }
    out.push(v as f64);
}
fn encode(xy: &[f64], scale: f64, exact: bool, out: &mut Vec<f64>, mask: &mut Vec<u8>) {
    let n = xy.len() / 2;
    let quant = |x: f64| {
        let v = x * scale;
        let lo = v.floor();
        (lo + if v - lo >= 0.5 { 1. } else { 0. }) as i64
    };
    let pair = |k: usize| [quant(xy[k * 2]), quant(xy[k * 2 + 1])];
    let start = mask.len();
    mask.resize(start + n, 1);
    let mut count = n;
    if !exact && n > 2 {
        let mut prev = pair(0);
        let end = pair(n - 1);
        count = 2;
        for k in 1..n - 1 {
            let p = pair(k);
            if p == prev || (p == end && k == n - 2 && count > 2) {
                mask[start + k] = 0;
                continue;
            }
            prev = p;
            count += 1;
        }
    }
    unsigned(count as u64, out);
    let mut prev = [0; 2];
    for k in 0..n {
        if mask[start + k] == 0 {
            continue;
        }
        let p = pair(k);
        for j in 0..2 {
            let delta = p[j] - prev[j];
            unsigned(((delta << 1) ^ (delta >> 63)) as u64, out)
        }
        prev = p;
    }
}
