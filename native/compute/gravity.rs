mod buffer;
fn compute(_: u32, input: &[f64], out: &mut Vec<f64>) {
    let dt = input[0];
    let steps = input[1] as usize;
    out.extend_from_slice(&input[2..]);
    let n = out.len() / 7;
    let mut acc = vec![[0.; 3]; n];
    for step in 0..=steps {
        if step > 0 {
            for (i, b) in out.chunks_exact_mut(7).enumerate() {
                for k in 0..3 {
                    b[k + 4] += acc[i][k] * (dt / 2.);
                    b[k + 1] += dt * b[k + 4];
                }
            }
        }
        acc.fill([0.; 3]);
        for i in 0..n {
            for j in i + 1..n {
                let a = 7 * i;
                let b = 7 * j;
                if out[a] == 0. && out[b] == 0. {
                    continue;
                }
                let x = out[b + 1] - out[a + 1];
                let y = out[b + 2] - out[a + 2];
                let z = out[b + 3] - out[a + 3];
                let r = (x * x + y * y + z * z).sqrt();
                let r = if r.is_normal() && r > 1e-150 {
                    r
                } else {
                    x.hypot(y).hypot(z)
                };
                if r == 0. || !r.is_finite() {
                    out.clear();
                    return;
                }
                for (k, v) in [x, y, z].into_iter().enumerate() {
                    acc[i][k] += v / r * (out[b] / r / r);
                    acc[j][k] -= v / r * (out[a] / r / r);
                }
            }
        }
        if step > 0 {
            for (i, b) in out.chunks_exact_mut(7).enumerate() {
                for k in 0..3 {
                    b[k + 4] += acc[i][k] * (dt / 2.);
                }
            }
        }
    }
}
