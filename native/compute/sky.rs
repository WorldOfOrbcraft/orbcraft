mod buffer;
use std::f64::consts::PI;
type V = [f64; 3];
fn dot(a: V, b: V) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn around([x, y, z]: V, c: f64, phi: f64) -> V {
    let r = x.hypot(y);
    let (u, v) = if r > 0. { (-y / r, x / r) } else { (1., 0.) };
    let s = (1. - c * c).max(0.).sqrt();
    let a = s * phi.cos();
    let b = s * phi.sin();
    [
        x * c + u * a - z * v * b,
        y * c + v * a + z * u * b,
        z * c + (x * v - y * u) * b,
    ]
}
fn fraction(hit: bool, q: f64) -> f64 {
    if hit {
        q * (2. - q)
    } else {
        q * q
    }
}
struct Air {
    r: f64,
    shell: f64,
    hr: f64,
    hm: f64,
    beta: f64,
    m: f64,
}
impl Air {
    fn density(&self, h: f64) -> (f64, f64) {
        (
            self.beta * (-h / self.hr).exp(),
            self.m * (-h / self.hm).exp(),
        )
    }
    fn chord(&self, p: V, d: V, solar: bool, opt: &mut [f64]) -> f64 {
        let along = dot(p, d);
        let r2 = self.r * self.r;
        let delta = (dot(p, p) - r2).max(0.);
        let hit = along < 0. && along * along > delta;
        if solar && hit {
            return -1.;
        }
        let len = if hit {
            delta / (-along + (along * along - delta).sqrt())
        } else {
            (along * along + self.shell - delta).max(0.).sqrt() - along
        };
        let mut total = 0.;
        let mut prev = 0.;
        let n = opt.len() as f64;
        for (j, v) in opt.iter_mut().enumerate() {
            let end = len * fraction(hit, (j + 1) as f64 / n);
            let t = (prev + end) / 2.;
            let (ray, haze) =
                self.density(((r2 + delta + t * (2. * along + t)).sqrt() - self.r).max(0.));
            total += (end - prev) * (ray + haze);
            *v = total;
            prev = end;
        }
        if solar {
            (-total).exp()
        } else if hit {
            -len
        } else {
            len
        }
    }
}
// One independent random stream per path, replayed across colour channels.
fn compute(_: u32, x: &[f64], out: &mut Vec<f64>) {
    let r = x[0];
    let g = x[8];
    let sun: V = x[12..15].try_into().unwrap();
    let orders = x[18] as usize;
    let paths = x[19] as usize;
    let n = x[20] as usize;
    let mut opt = vec![0.; n];
    out.resize(3 * orders + 3, 0.);
    for k in 0..3 {
        let air = Air {
            r,
            shell: x[1] * (2. * r + x[1]),
            hr: x[2],
            hm: x[3],
            beta: x[4 + k],
            m: x[7],
        };
        let mut mean = 0.;
        let mut variance = 0.;
        for path in 0..paths {
            let mut state = (x[21] as u32).wrapping_add((path as u32 + 1).wrapping_mul(0x9e3779b9));
            let mut unit = || {
                state = state.wrapping_add(0x6d2b79f5);
                let mut v = (state ^ (state >> 15)).wrapping_mul(state | 1);
                v ^= v.wrapping_add((v ^ (v >> 7)).wrapping_mul(v | 61));
                ((v ^ (v >> 14)) as f64 + 0.5) / 4294967296.
            };
            let mut p: V = x[9..12].try_into().unwrap();
            let mut d: V = x[15..18].try_into().unwrap();
            let mut weight = 1.;
            let mut contribution = 0.;
            for order in 0..orders {
                let dist = air.chord(p, d, false, &mut opt);
                let hit = dist.is_sign_negative();
                let tau = opt[n - 1];
                let scatter = -(-tau).exp_m1();
                let reflect = if hit { x[22 + k] * (-tau).exp() } else { 0. };
                weight *= scatter + reflect;
                if weight == 0. {
                    break;
                }
                let ground = unit() * (scatter + reflect) < reflect;
                let mut t = dist.abs();
                if !ground {
                    let target = -(-unit() * scatter).ln_1p();
                    let j = opt.partition_point(|v| *v < target).min(n - 1);
                    let base = if j > 0 { opt[j - 1] } else { 0. };
                    let f = (target - base) / (opt[j] - base);
                    let lo = fraction(hit, j as f64 / n as f64);
                    let hi = fraction(hit, (j + 1) as f64 / n as f64);
                    t *= lo + f * (hi - lo);
                }
                for i in 0..3 {
                    p[i] += t * d[i]
                }
                let radius = dot(p, p).sqrt();
                let mut value = 0.;
                if ground {
                    let normal = p.map(|v| v / radius);
                    p = normal.map(|v| v * r);
                    let mu = dot(normal, sun);
                    if order > 0 && mu > 0. {
                        value = weight * mu / PI * air.chord(p, sun, true, &mut opt)
                    }
                    d = around(normal, unit().sqrt(), 2. * PI * unit());
                } else {
                    let (ray, haze) = air.density((radius - r).max(0.));
                    let ratio = if ray + haze > 0. {
                        ray / (ray + haze)
                    } else {
                        1.
                    };
                    if order > 0 {
                        let tr = air.chord(p, sun, true, &mut opt);
                        if tr > 0. {
                            let mu = dot(d, sun).clamp(-1., 1.);
                            let phase = ratio * 3. * (1. + mu * mu) / (16. * PI)
                                + (1. - ratio) * (1. - g * g)
                                    / (4. * PI * ((1. - g).powi(2) + 2. * g * (1. - mu)).powf(1.5));
                            value = weight * phase * tr;
                        }
                    }
                    let mu = if unit() < ratio {
                        loop {
                            let v = 2. * unit() - 1.;
                            if unit() <= (1. + v * v) / 2. {
                                break v;
                            }
                        }
                    } else {
                        let q = unit();
                        if g.abs() < 1e-6 {
                            2. * q - 1.
                        } else {
                            ((1. + g * g - ((1. - g * g) / (1. - g + 2. * g * q)).powi(2))
                                / (2. * g))
                                .clamp(-1., 1.)
                        }
                    };
                    d = around(d, mu, 2. * PI * unit());
                }
                out[3 * order + k] += value / paths as f64;
                contribution += value;
            }
            let delta = contribution - mean;
            mean += delta / (path + 1) as f64;
            variance += delta * (contribution - mean);
        }
        out[k] = mean;
        out[3 * orders + k] = (variance / (paths as f64 * (paths - 1) as f64)).sqrt();
    }
}
