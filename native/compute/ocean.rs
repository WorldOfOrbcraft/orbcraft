// One instance per basin. All RK buffers stay resident between calls.
use std::cell::RefCell;
#[derive(Default)]
struct Basin {
    w: usize,
    n: usize,
    l: usize,
    wet: Vec<f64>,
    u: usize,
    v: usize,
    b: usize,
    east: Vec<bool>,
    north: Vec<bool>,
    dx: f64,
    dz: f64,
    g: f64,
    f: f64,
    stability: f64,
    nu: f64,
    drag: f64,
    ex: Vec<f64>,
    ny: Vec<f64>,
}
#[derive(Default)]
struct Model {
    basin: Basin,
    state: Vec<f64>,
    tmp: Vec<f64>,
    sum: Vec<f64>,
    slope: Vec<f64>,
    p: Vec<f64>,
    up: Vec<f64>,
    force: Vec<f64>,
}
thread_local!(static MODEL:RefCell<Model>=RefCell::default());
#[no_mangle]
pub extern "C" fn init(
    w: usize,
    h: usize,
    l: usize,
    dx: f64,
    dz: f64,
    g: f64,
    f: f64,
    stability: f64,
    nu: f64,
    drag: f64,
) -> *mut f64 {
    let n = w * h;
    let s = n * l.max(1);
    let len = if l == 0 { 3 * n } else { n + 3 * s };
    MODEL.with_borrow_mut(|m| {
        *m = Model {
            basin: Basin {
                w,
                n,
                l,
                wet: vec![0.; n],
                u: n,
                v: n + s,
                b: n + 2 * s,
                east: vec![false; s],
                north: vec![false; s],
                dx,
                dz,
                g,
                f,
                stability,
                nu,
                drag,
                ex: vec![0.; n],
                ny: vec![0.; n],
            },
            state: vec![0.; len],
            tmp: vec![0.; len],
            sum: vec![0.; len],
            slope: vec![0.; len],
            p: vec![0.; s],
            up: vec![0.; s],
            force: vec![0.; 3 * n],
        };
        m.basin.wet.as_mut_ptr()
    })
}
#[no_mangle]
pub extern "C" fn prepare() -> *mut f64 {
    MODEL.with_borrow_mut(|m| {
        let a = &mut m.basin;
        if a.l == 0 {
            for i in 0..a.n {
                if a.wet[i] == 0. {
                    continue;
                }
                if i % a.w < a.w - 1 && a.wet[i + 1] > 0. {
                    a.ex[i] = (a.wet[i] + a.wet[i + 1]) / 2.;
                }
                if i + a.w < a.n && a.wet[i + a.w] > 0. {
                    a.ny[i] = (a.wet[i] + a.wet[i + a.w]) / 2.;
                }
            }
        } else {
            for i in 0..a.n {
                for k in 0..a.wet[i] as usize {
                    let j = k * a.n + i;
                    a.east[j] = i % a.w < a.w - 1 && a.wet[i + 1] > k as f64;
                    a.north[j] = i + a.w < a.n && a.wet[i + a.w] > k as f64;
                }
            }
        }
        m.force.as_mut_ptr()
    })
}
fn continuity(a: &Basin, q: &[f64], up: &mut [f64]) {
    let (w, n, u, v) = (a.w, a.n, a.u, a.v);
    for i in 0..n {
        let mut z = 0.;
        for k in (0..a.wet[i] as usize).rev() {
            let j = k * n + i;
            z -= a.dz / a.dx
                * (q[u + j] - (if i % w > 0 { q[u + j - 1] } else { 0. }) + q[v + j]
                    - (if i >= w { q[v + j - w] } else { 0. }));
            up[j] = z;
        }
    }
}
// Depth-integrated continuity and harmonic-depth Coriolis coupling.
fn shallow(a: &Basin, q: &[f64], out: &mut [f64], force: &[f64]) {
    let (n, w, u, v) = (a.n, a.w, a.u, a.v);
    out.fill(0.);
    for i in 0..n {
        let head = q[i] - force[i];
        if a.ex[i] > 0. {
            let flux = a.ex[i] * q[u + i] / a.dx;
            out[i] -= flux;
            out[i + 1] += flux;
            out[u + i] = a.g * (head - q[i + 1] + force[i + 1]) / a.dx - a.drag * q[u + i];
            if a.f != 0. {
                let mut rotate = |j: usize| {
                    if a.ny[j] > 0. {
                        let weight = a.f * 0.5 / (a.ex[i] + a.ny[j]);
                        out[u + i] += weight * a.ny[j] * q[v + j];
                        out[v + j] -= weight * a.ex[i] * q[u + i];
                    }
                };
                rotate(i);
                rotate(i + 1);
                if i >= w {
                    rotate(i - w);
                    rotate(i - w + 1);
                }
            }
        }
        if a.ny[i] > 0. {
            let flux = a.ny[i] * q[v + i] / a.dx;
            out[i] -= flux;
            out[i + w] += flux;
            out[v + i] += a.g * (head - q[i + w] + force[i + w]) / a.dx - a.drag * q[v + i];
        }
    }
}
fn tendency(a: &Basin, q: &[f64], out: &mut [f64], up: &mut [f64], p: &mut [f64], force: &[f64]) {
    let (w, n, u, v, b) = (a.w, a.n, a.u, a.v, a.b);
    if a.l == 0 {
        return shallow(a, q, out, force);
    }
    continuity(a, q, up);
    out.fill(0.);
    for i in 0..n {
        out[i] = up[i];
        let mut head = a.g * (q[i] - force[i]);
        for k in 0..a.wet[i] as usize {
            let j = k * n + i;
            let db = a.dz * q[b + j];
            p[j] = head - db / 2.;
            head -= db;
            out[b + j] = -a.stability
                * (up[j]
                    + if k + 1 < a.wet[i] as usize {
                        up[j + n]
                    } else {
                        0.
                    })
                / 2.;
        }
    }
    for j in 0..n * a.l {
        let i = j % n;
        let mix = |o: usize, mask: &[bool], wind: f64| {
            let speed = q[o + j];
            let diff = a.nu / a.dz / a.dz;
            let above = if j < n {
                wind / a.dz
            } else {
                diff * (q[o + j - n] - speed)
            };
            let below = if j + n < n * a.l && mask[j + n] {
                diff * (q[o + j + n] - speed)
            } else {
                -a.drag * speed
            };
            above + below
        };
        if a.east[j] {
            let transverse = q[v + j]
                + q[v + j + 1]
                + if i < w {
                    0.
                } else {
                    q[v + j - w] + q[v + j - w + 1]
                };
            out[u + j] =
                (p[j] - p[j + 1]) / a.dx + a.f * transverse / 4. + mix(u, &a.east, force[n + i]);
        }
        if a.north[j] {
            let transverse = q[u + j]
                + q[u + j + w]
                + if i % w > 0 {
                    q[u + j - 1] + q[u + j + w - 1]
                } else {
                    0.
                };
            out[v + j] = (p[j] - p[j + w]) / a.dx - a.f * transverse / 4.
                + mix(v, &a.north, force[2 * n + i]);
        }
    }
}
#[no_mangle]
pub extern "C" fn state() -> *mut f64 {
    MODEL.with_borrow_mut(|m| m.state.as_mut_ptr())
}
#[no_mangle]
pub extern "C" fn step(dt: f64) -> i32 {
    MODEL.with_borrow_mut(|m| {
        for k in 0..4 {
            tendency(
                &m.basin,
                if k == 0 { &m.state } else { &m.tmp },
                &mut m.slope,
                &mut m.up,
                &mut m.p,
                &m.force,
            );
            for j in 0..m.state.len() {
                let d = m.slope[j] * dt;
                m.sum[j] = if k == 0 {
                    d
                } else {
                    m.sum[j] + if k == 3 { d } else { 2. * d }
                };
                m.tmp[j] = m.state[j]
                    + match k {
                        3 => m.sum[j] / 6.,
                        2 => d,
                        _ => d / 2.,
                    };
            }
        }
        if !m.tmp.iter().all(|x| x.is_finite()) {
            return 1;
        }
        let a = &m.basin;
        for i in 0..a.n {
            if a.wet[i] > 0. && m.tmp[i] <= -(if a.l == 0 { a.wet[i] } else { a.dz }) {
                return 2;
            }
        }
        std::mem::swap(&mut m.tmp, &mut m.state);
        0
    })
}
#[no_mangle]
pub extern "C" fn vertical() -> *mut f64 {
    MODEL.with_borrow_mut(|m| {
        continuity(&m.basin, &m.state, &mut m.up);
        m.up.as_mut_ptr()
    })
}
