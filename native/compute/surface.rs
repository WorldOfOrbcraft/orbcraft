mod buffer;
mod sample;
use sample::Grid;
fn take<'a>(d: &mut &'a [f64], n: usize) -> &'a [f64] {
    let (a, b) = d.split_at(n);
    *d = b;
    a
}
fn grid<'a>(d: &mut &'a [f64]) -> Grid<'a, f64> {
    let p = take(d, 7);
    let w = p[0] as usize;
    let h = p[1] as usize;
    Grid {
        w,
        h,
        b: p[2..6].try_into().unwrap(),
        missing: p[6],
        v: take(d, w * h),
    }
}
fn channel(p: u32, c: usize) -> f64 {
    ((p >> (8 * c)) & 255) as f64
}
fn put(v: f64, c: usize) -> u32 {
    (v.round_ties_even() as u8 as u32) << (8 * c)
}
fn compute(_: u32, mut d: &[f64], out: &mut Vec<f64>) {
    let n = take(&mut d, 1)[0] as usize;
    let points = take(&mut d, 2 * n);
    out.extend_from_slice(take(&mut d, n));
    while !d.is_empty() {
        let p = take(&mut d, 6);
        let kind = p[0] as u32;
        let opacity = p[1];
        let mix = p[4];
        let palette = take(&mut d, p[5] as usize);
        let base = grid(&mut d);
        let blend = if mix > 0. { Some(grid(&mut d)) } else { None };
        for (i, pixel) in out.iter_mut().enumerate() {
            let lon = points[2 * i];
            let lat = points[2 * i + 1];
            let Some((x, y)) = base.xy(lon, lat) else {
                continue;
            };
            let old = *pixel as u32;
            if kind == 2 {
                let colors = base.corners(x, y).map(|v| v as u32);
                let u = x.fract();
                let v = y.fract();
                let mut weights = [(1. - u) * (1. - v), u * (1. - v), (1. - u) * v, u * v];
                for k in 0..4 {
                    weights[k] = weights[k] * channel(colors[k], 3) * (opacity.min(1.) / 255.)
                }
                let alpha = weights.iter().sum::<f64>();
                if alpha == 0. {
                    continue;
                }
                let bg = channel(old, 3) / 255. * (1. - alpha);
                let total = bg + alpha;
                let mut rgba = put(total * 255., 3);
                for c in 0..3 {
                    let mut val = 0.;
                    for k in 0..4 {
                        val += channel(colors[k], c) * weights[k]
                    }
                    rgba |= put((val + channel(old, c) * bg) / total, c);
                }
                *pixel = rgba as f64;
                continue;
            }
            let (a, b, f) = if kind == 1 {
                let Some(val) = base.nearest(x, y) else {
                    continue;
                };
                let id = (val + 0.5).floor();
                let Some(row) = palette.chunks_exact(4).find(|row| row[0] == id) else {
                    continue;
                };
                (&row[1..], &row[1..], 0.)
            } else {
                let Some(mut val) = base.bilinear(x, y) else {
                    continue;
                };
                if let Some(g) = &blend {
                    let Some(next) = g.sample(lon, lat) else {
                        continue;
                    };
                    val += (next - val) * mix;
                }
                let last = palette.len() / 3 - 1;
                let t = ((val - p[2]) / (p[3] - p[2])).clamp(0., 1.) * last as f64;
                let j = t as usize;
                (
                    &palette[3 * j..],
                    &palette[3 * (j + 1).min(last)..],
                    t.fract(),
                )
            };
            let mut rgba = 0xff000000;
            for c in 0..3 {
                rgba |= put(
                    channel(old, c) * (1. - opacity) + (a[c] + (b[c] - a[c]) * f) * opacity,
                    c,
                )
            }
            *pixel = rgba as f64;
        }
    }
}
