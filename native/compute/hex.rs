mod buffer;
use std::collections::HashSet;
fn compute(_: u32, d: &[f64], out: &mut Vec<f64>) {
    let flat = d[1] != 0.;
    let parity = d[2] as i64;
    let mut seen = HashSet::new();
    for (i, p) in d[3..].chunks_exact(2).enumerate() {
        if seen.insert((p[0] as i64, p[1] as i64)) {
            out.extend([p[0], p[1], i as f64, 0.])
        }
    }
    let mut at = 0;
    while at < out.len() {
        let dist = out[at + 3];
        if dist >= d[0] {
            break;
        }
        let source = out[at + 2];
        let x = out[at] as i64;
        let y = out[at + 1] as i64;
        at += 4;
        let (a, b) = if flat { (x, y) } else { (y, x) };
        let n = b + ((a & 1) == parity) as i64 - 1;
        for (i, j) in [
            (a, b - 1),
            (a, b + 1),
            (a - 1, n),
            (a - 1, n + 1),
            (a + 1, n),
            (a + 1, n + 1),
        ] {
            let (u, v) = if flat { (i, j) } else { (j, i) };
            if seen.insert((u, v)) {
                out.extend([u as f64, v as f64, source, dist + 1.])
            }
        }
    }
}
