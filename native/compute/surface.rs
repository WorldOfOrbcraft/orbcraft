mod buffer;
struct Grid<'a> {
    w: usize,
    h: usize,
    b: [f64; 4],
    missing: f64,
    v: &'a [f64],
}
fn take<'a>(d: &mut &'a [f64], n: usize) -> &'a [f64] {
    let (a, b) = d.split_at(n);
    *d = b;
    a
}
fn grid<'a>(d: &mut &'a [f64]) -> Grid<'a> {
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
impl Grid<'_> {
    fn xy(&self, lon: f64, lat: f64) -> Option<(f64, f64)> {
        let [w, s, e, n] = self.b;
        let x = if lon >= w && lon <= e {
            lon
        } else {
            lon + 360. * (((w + e) / 2. - lon) / 360. + 0.5).floor()
        };
        if x < w || x > e || lat < s || lat > n {
            return None;
        }
        Some((
            (x - w) / (e - w) * (self.w - 1) as f64,
            (n - lat) / (n - s) * (self.h - 1) as f64,
        ))
    }
    fn corners(&self, x: f64, y: f64) -> [f64; 4] {
        let i = x as usize;
        let j = y as usize * self.w;
        let k = x.ceil() as usize;
        let l = y.ceil() as usize * self.w;
        [self.v[j + i], self.v[j + k], self.v[l + i], self.v[l + k]]
    }
    fn sample(&self, x: f64, y: f64) -> Option<f64> {
        let vals = self.corners(x, y);
        if vals.iter().any(|v| !v.is_finite() || *v == self.missing) {
            return None;
        }
        let [a, b, c, d] = vals;
        let u = x.fract();
        let v = y.fract();
        Some((a * (1. - u) + b * u) * (1. - v) + (c * (1. - u) + d * u) * v)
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
                let val = base.v[y.round() as usize * base.w + x.round() as usize];
                if !val.is_finite() || val == base.missing {
                    continue;
                }
                let id = (val + 0.5).floor();
                let Some(row) = palette.chunks_exact(4).find(|row| row[0] == id) else {
                    continue;
                };
                (&row[1..], &row[1..], 0.)
            } else {
                let Some(mut val) = base.sample(x, y) else {
                    continue;
                };
                if let Some(g) = &blend {
                    let Some(next) = g.xy(lon, lat).and_then(|(u, v)| g.sample(u, v)) else {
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
