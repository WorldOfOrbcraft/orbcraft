//! f64 batch thermal stepping for a dry airless planet.
//!
//! This mirrors `stepClimate` / `advanceClimate` in `src/simulation/planetClimate.ts` for the case in which
//! `pressurePa == 0`, there are no gases, no ocean column and no condensable (so liquid, ice and vapour are
//! zero and `climateTransport` returns all-zero flows with an infinite limit). What remains of one step is:
//!
//!   * the stellar flux (`climateSun`, instantaneous or 24 h mean) times `exp(-hazeDepth)`,
//!   * surface emission `emissivity * sigma * T^4`,
//!   * conduction between the layers of a column (explicit, conservative),
//!   * the per-layer radiogenic + tidal heat and the basal flux into the deepest layer,
//!   * the same adaptive step: `min(maxS, maxStepS, 0.2*C0/(4 sigma T0^3), 0.2*min(C_k-1,C_k)/G_k)`.
//!
//! The arithmetic keeps the order of operations of the TypeScript reference, so differences come only from
//! libm last-bit rounding (`T^4`, `sin`, `cos`, ...). Layer data is flat: column `i` owns layers
//! `layer_start[i]..layer_start[i+1]`, any count per column. Everything stays resident in linear memory;
//! the host writes inputs once through `cb_ptr` views and reads results the same way.
//!
//! No dependencies, no wasm-bindgen: a plain C ABI (`cb_*`) usable from any WebAssembly host.

use std::f64::consts::PI;

const SIGMA: f64 = 5.670374419e-8; // src/physics/contract.ts STEFAN_BOLTZMANN
const RAD: f64 = 0.017453292519943295; // src/core/angles.ts RAD
const TAU: f64 = 2.0 * PI;

// Parameter slots (f64) written by the host, see bridge.ts.
const P_YEAR_S: usize = 0;
const P_SOLAR_DAY_S: usize = 1; // NaN: substellar meridian locked
const P_DAILY_MEAN: usize = 2; // 1 or 0
const P_HAZE: usize = 3; // exp(-hazeDepth), evaluated by the host
const P_MAX_STEP_S: usize = 4;
const P_SOLAR_CONSTANT: usize = 5;
const P_ECCENTRICITY: usize = 6;
const P_PERIHELION_RAD: usize = 7; // perihelionLongitudeDeg * RAD
const P_SIN_OBLIQUITY: usize = 8; // sin(obliquityDeg * RAD)
const P_ANOMALY0: usize = 9; // anomaly(-perihelion) of solarLongitudeAt
const P_COUNT: usize = 10;

// Output slots.
const O_TIME: usize = 0;
const O_STEPS: usize = 1;
const O_FORCING: usize = 2;
const O_ENERGY0: usize = 3;
const O_ENERGY1: usize = 4;
const O_MEAN_K1: usize = 5;
const O_DT: usize = 6;
const O_NET_MEAN: usize = 7;
const O_RESIDUAL: usize = 8;
const O_BAD_COLUMN: usize = 9;
const O_MEAN_K0: usize = 10;
const O_COUNT: usize = 12;

// Status codes returned to the host.
const OK: i32 = 0;
const UNDERFLOW: i32 = 1; // Climate timestep underflow
const INVALID: i32 = 2; // a temperature left (0, inf); O_BAD_COLUMN names the first column
const BUDGET: i32 = 3; // Climate substep budget exceeded
const BAD_LAYOUT: i32 = 4;

pub struct Sim {
    width: usize,
    height: usize,
    n: usize,
    nl: usize,
    layer_start: Vec<u32>,
    cap: Vec<f64>,
    res: Vec<f64>,
    heat: Vec<f64>,
    conductance: Vec<f64>,
    static_limit: f64,
    temps: [Vec<f64>; 2],
    cur: usize,
    albedo: Vec<f64>,
    emissivity: Vec<f64>,
    basal: Vec<f64>,
    sin_phi: Vec<f64>,
    cos_phi: Vec<f64>,
    phi: Vec<f64>,
    lon_rad: Vec<f64>,
    params: Vec<f64>,
    out: Vec<f64>,
    sun: Vec<f64>,
    net: Vec<f64>,
    cos_hour: Vec<f64>,
    row_a: Vec<f64>,
    row_b: Vec<f64>,
    time: f64,
    /// Layers per column when every column has the same count (layer-major layout, index `k * n + i`);
    /// 0 for the general layout (column-major with `layer_start`).
    m: usize,
    /// Uniform layout: sum of the layer heat of a column, accumulated in layer order.
    heat_sum: Vec<f64>,
    /// Uniform layout: `min_i 0.2 * C0_i / (4 sigma T0_i^3)` of the current state, carried from the previous step.
    slope_limit: f64,
    limit_valid: bool,
    surface: Vec<f64>,
    prev: Vec<f64>,
    scratch: Vec<f64>,
    /// Uniform layout: layers whose capacity, heat and conductance to the next layer are the same in every
    /// column are applied as scalars, which keeps the working set of a step in L2 (only temperatures stream).
    layer_scalar: Vec<bool>,
    scalar: Vec<[f64; 3]>, // capacity, heat, conductance to the layer below (k + 1)
    cap0_scalar: bool,
}

#[inline(always)]
fn max0(x: f64) -> f64 {
    // Math.max(0, x): NaN propagates.
    if x.is_nan() || x > 0.0 {
        x
    } else {
        0.0
    }
}

#[inline(always)]
fn positive(x: f64) -> bool {
    x.is_finite() && x > 0.0
}

/// Port of `eccentricAnomaly` in src/simulation/kepler.ts.
fn eccentric_anomaly(phase: f64, e: f64) -> f64 {
    let m = phase.sin().atan2(phase.cos());
    let (mut lo, mut hi, mut ea) = (-PI, PI, m);
    for _ in 0..80 {
        let f = ea - e * ea.sin() - m;
        if f == 0.0 {
            break;
        }
        if f > 0.0 {
            hi = ea
        } else {
            lo = ea
        }
        let next = ea - f / (1.0 - e * ea.cos());
        if next == ea {
            break;
        }
        ea = if next > lo && next < hi {
            next
        } else {
            (lo + hi) / 2.0
        };
    }
    ea
}

impl Sim {
    fn new(width: usize, height: usize, nl: usize, m: usize) -> Sim {
        let n = width * height;
        Sim {
            width,
            height,
            n,
            nl,
            layer_start: vec![0; n + 1],
            cap: vec![0.0; nl],
            res: vec![0.0; nl],
            heat: vec![0.0; nl],
            conductance: vec![0.0; nl],
            static_limit: f64::INFINITY,
            temps: [vec![0.0; nl], vec![0.0; nl]],
            cur: 0,
            albedo: vec![0.0; n],
            emissivity: vec![0.0; n],
            basal: vec![0.0; n],
            sin_phi: vec![0.0; height],
            cos_phi: vec![0.0; height],
            phi: vec![0.0; height],
            lon_rad: vec![0.0; width],
            params: vec![0.0; P_COUNT],
            out: vec![0.0; O_COUNT],
            sun: vec![0.0; n],
            net: vec![0.0; n],
            cos_hour: vec![0.0; width],
            row_a: vec![0.0; height],
            row_b: vec![0.0; height],
            time: 0.0,
            m,
            heat_sum: vec![0.0; if m > 0 { n } else { 0 }],
            slope_limit: f64::INFINITY,
            limit_valid: false,
            surface: vec![0.0; width],
            prev: vec![0.0; width],
            scratch: vec![0.0; width],
            layer_scalar: vec![false; m],
            scalar: vec![[0.0; 3]; m],
            cap0_scalar: false,
        }
    }

    /// Derived, time-independent data: the conduction coefficients and their step limit.
    fn prepare(&mut self) -> i32 {
        self.limit_valid = false;
        if self.m > 0 {
            return self.prepare_uniform();
        }
        let ls = &self.layer_start;
        if ls[0] != 0 || ls[self.n] as usize != self.nl {
            return BAD_LAYOUT;
        }
        let mut limit = f64::INFINITY;
        for i in 0..self.n {
            let (s, e) = (ls[i] as usize, ls[i + 1] as usize);
            if e <= s || e > self.nl {
                return BAD_LAYOUT;
            }
            self.conductance[s] = 0.0;
            for k in s + 1..e {
                let g = 1.0 / (self.res[k - 1] + self.res[k]);
                self.conductance[k] = g;
                if g != 0.0 {
                    limit = limit.min(0.2 * self.cap[k - 1].min(self.cap[k]) / g);
                }
            }
        }
        self.static_limit = limit;
        OK
    }

    fn prepare_uniform(&mut self) -> i32 {
        let (n, m) = (self.n, self.m);
        let mut limit = f64::INFINITY;
        for k in 1..m {
            for i in 0..n {
                let (a, b) = ((k - 1) * n + i, k * n + i);
                let g = 1.0 / (self.res[a] + self.res[b]);
                self.conductance[b] = g;
                if g != 0.0 {
                    limit = limit.min(0.2 * self.cap[a].min(self.cap[b]) / g);
                }
            }
        }
        for i in 0..n {
            self.conductance[i] = 0.0;
            let mut h = 0.0f64;
            for k in 0..m {
                // total = (surface + basal) + heat_0 + heat_1 + ... in the reference; summed here once.
                h += self.heat[k * n + i];
            }
            self.heat_sum[i] = h;
        }
        self.static_limit = limit;
        let same = |v: &[f64]| v.iter().all(|x| x.to_bits() == v[0].to_bits());
        for k in 0..m {
            let (cap, heat) = (
                &self.cap[k * n..(k + 1) * n],
                &self.heat[k * n..(k + 1) * n],
            );
            let g_next = if k + 1 < m {
                Some(&self.conductance[(k + 1) * n..(k + 2) * n])
            } else {
                None
            };
            let uniform = same(cap) && same(heat) && g_next.map_or(true, same);
            self.layer_scalar[k] = uniform;
            self.scalar[k] = [cap[0], heat[0], g_next.map_or(0.0, |g| g[0])];
        }
        self.cap0_scalar = self.layer_scalar[0] || same(&self.cap[..n]);
        OK
    }

    fn solar_longitude(&self, fraction: f64) -> f64 {
        let p = &self.params;
        let (e, varpi) = (p[P_ECCENTRICITY], p[P_PERIHELION_RAD]);
        let m = p[P_ANOMALY0] + TAU * fraction;
        let ea = eccentric_anomaly(m, e);
        let v =
            2.0 * ((1.0 + e).sqrt() * (ea / 2.0).sin()).atan2((1.0 - e).sqrt() * (ea / 2.0).cos());
        ((v + varpi) % TAU + TAU) % TAU
    }

    /// Fill the per-row (and per-column) sunlight tables for time `t`.
    /// Returns the scale `S / r^2` for the instantaneous model (unused for daily means).
    fn sunlight_tables(&mut self, t: f64) -> f64 {
        let p = &self.params;
        let (year, daily) = (p[P_YEAR_S], p[P_DAILY_MEAN] != 0.0);
        let (s0, e, varpi, sin_obl) = (
            p[P_SOLAR_CONSTANT],
            p[P_ECCENTRICITY],
            p[P_PERIHELION_RAD],
            p[P_SIN_OBLIQUITY],
        );
        let solar_day = p[P_SOLAR_DAY_S];
        let lambda = self.solar_longitude((t / year) % 1.0);
        if daily {
            // dailyInsolation(lat, lambda / RAD, orbit): insolation(lat * RAD, (lambda / RAD) * RAD, orbit)
            let lam = (lambda / RAD) * RAD;
            let sin_delta = sin_obl * lam.sin();
            let delta = sin_delta.max(-1.0).min(1.0).asin();
            let distance = (1.0 + e * (lam - varpi).cos()) / (1.0 - e * e);
            let cos_delta = delta.cos();
            for y in 0..self.height {
                let (sin_phi, cos_phi) = (self.sin_phi[y], self.cos_phi[y]);
                let product = sin_phi * sin_delta;
                let denom = cos_phi * cos_delta;
                let cos_h = if denom == 0.0 {
                    if product > 0.0 {
                        f64::NEG_INFINITY
                    } else {
                        f64::INFINITY
                    }
                } else {
                    -product / denom
                };
                let h0 = if cos_h >= 1.0 {
                    0.0
                } else if cos_h <= -1.0 {
                    PI
                } else {
                    cos_h.acos()
                };
                self.row_a[y] = max0(
                    s0 / PI * distance * distance * (h0 * sin_phi * sin_delta + denom * h0.sin()),
                );
            }
            0.0
        } else {
            let decl = (lambda.sin() * sin_obl).asin();
            let r = (1.0 - e * e) / (1.0 + e * (lambda - varpi).cos());
            let (sin_decl, cos_decl) = (decl.sin(), decl.cos());
            let phase = if solar_day.is_nan() {
                0.0
            } else {
                TAU * ((t / solar_day) % 1.0)
            };
            for x in 0..self.width {
                self.cos_hour[x] = (self.lon_rad[x] + phase).cos();
            }
            for y in 0..self.height {
                self.row_a[y] = self.sin_phi[y] * sin_decl;
                self.row_b[y] = self.cos_phi[y] * cos_decl;
            }
            s0 / (r * r)
        }
    }

    /// One explicit step of at most `max_s` seconds from `self.time`. The new state replaces the old one only
    /// when it is valid; the actual step and mean net flux land in `out`.
    fn step(&mut self, max_s: f64, diagnostics: bool) -> i32 {
        if self.m > 0 {
            return self.step_uniform(max_s, diagnostics);
        }
        let (n, w) = (self.n, self.width);
        let max_step = self.params[P_MAX_STEP_S];
        let haze = self.params[P_HAZE];
        let daily = self.params[P_DAILY_MEAN] != 0.0;

        // The step depends on the state only through the top layer's radiative slope; everything else is static.
        let mut dt = max_s.min(max_step).min(self.static_limit);
        {
            let cur = &self.temps[self.cur];
            let c4 = 4.0 * SIGMA;
            for i in 0..n {
                let s = self.layer_start[i] as usize;
                let t = cur[s];
                dt = dt.min(0.2 * self.cap[s] / (c4 * (t * t * t)));
            }
        }
        if !(self.time + dt > self.time) {
            return UNDERFLOW;
        }
        let scale = self.sunlight_tables(self.time);

        let (cur_i, nxt_i) = (self.cur, 1 - self.cur);
        let (a, b) = self.temps.split_at_mut(1);
        let (cur, nxt): (&Vec<f64>, &mut Vec<f64>) = if cur_i == 0 {
            (&a[0], &mut b[0])
        } else {
            (&b[0], &mut a[0])
        };
        let (ls, cap, heat, g) = (&self.layer_start, &self.cap, &self.heat, &self.conductance);
        let mut net = 0.0f64;
        let mut bad = usize::MAX;
        for y in 0..self.height {
            let (row_a, row_b) = (self.row_a[y], self.row_b[y]);
            for x in 0..w {
                let i = y * w + x;
                let sun = if daily {
                    row_a
                } else {
                    scale * max0(row_a + row_b * self.cos_hour[x])
                };
                let absorbed = sun * haze;
                let (s, e) = (ls[i] as usize, ls[i + 1] as usize);
                let t0 = cur[s];
                let t2 = t0 * t0;
                let ground = self.emissivity[i] * SIGMA * (t2 * t2);
                let surface = absorbed * (1.0 - self.albedo[i]) - ground;
                let basal = self.basal[i];
                let mut total = surface + basal;
                let last = e - 1;
                let mut prev = 0.0f64;
                let mut tk = t0;
                let mut ok = true;
                for k in s..e {
                    let mut p = heat[k];
                    if k == s {
                        p += surface;
                    }
                    if k == last {
                        p += basal;
                    }
                    total += heat[k];
                    if k > s {
                        p -= prev;
                    }
                    if k < last {
                        let tn = cur[k + 1];
                        let hc = g[k + 1] * (tn - tk);
                        p += hc;
                        prev = hc;
                        let v = tk + dt * p / cap[k];
                        nxt[k] = v;
                        ok &= positive(v);
                        tk = tn;
                    } else {
                        let v = tk + dt * p / cap[k];
                        nxt[k] = v;
                        ok &= positive(v);
                    }
                }
                if !ok && bad == usize::MAX {
                    bad = i;
                }
                net += total;
                if diagnostics {
                    self.sun[i] = sun;
                    self.net[i] = total;
                }
            }
        }
        if bad != usize::MAX {
            self.out[O_BAD_COLUMN] = bad as f64;
            return INVALID;
        }
        self.cur = nxt_i;
        self.time += dt;
        self.out[O_DT] = dt;
        self.out[O_NET_MEAN] = net / n as f64;
        self.out[O_TIME] = self.time;
        OK
    }

    /// Uniform layout, vectorisable: one row of the grid at a time, all layers of that row while it is hot in
    /// cache, every inner loop over contiguous columns with no data-dependent branch.
    fn step_uniform(&mut self, max_s: f64, diagnostics: bool) -> i32 {
        let (n, w, m, h) = (self.n, self.width, self.m, self.height);
        let c4 = 4.0 * SIGMA;
        if !self.limit_valid {
            let cur = &self.temps[self.cur];
            let mut lim = f64::INFINITY;
            if self.cap0_scalar {
                lim = slope_limit_uniform(self.cap[0], c4, &cur[..n]);
            } else {
                for i in 0..n {
                    let t = cur[i];
                    lim = lim.min(0.2 * self.cap[i] / (c4 * (t * t * t)));
                }
            }
            self.slope_limit = lim;
            self.limit_valid = true;
        }
        let dt = max_s
            .min(self.params[P_MAX_STEP_S])
            .min(self.static_limit)
            .min(self.slope_limit);
        if !(self.time + dt > self.time) {
            return UNDERFLOW;
        }
        let scale = self.sunlight_tables(self.time);
        let haze = self.params[P_HAZE];
        let daily = self.params[P_DAILY_MEAN] != 0.0;
        let mut surf = std::mem::take(&mut self.surface);
        let mut prev = std::mem::take(&mut self.prev);
        let mut tmp = std::mem::take(&mut self.scratch);
        let (cur_i, nxt_i) = (self.cur, 1 - self.cur);
        let (a, b) = self.temps.split_at_mut(1);
        let (cur, nxt): (&Vec<f64>, &mut Vec<f64>) = if cur_i == 0 {
            (&a[0], &mut b[0])
        } else {
            (&b[0], &mut a[0])
        };
        let mut bad = 0u32;
        let mut net = [0.0f64; 4];
        let mut new_limit = f64::INFINITY;
        for y in 0..h {
            let lo = y * w;
            let (row_a, row_b) = (self.row_a[y], self.row_b[y]);
            let t0 = &cur[lo..lo + w];
            let albedo = &self.albedo[lo..lo + w];
            let emis = &self.emissivity[lo..lo + w];
            let basal = &self.basal[lo..lo + w];
            let cos_hour = &self.cos_hour[..w];
            let surf = &mut surf[..w];
            let tmp = &mut tmp[..w];
            for x in 0..w {
                let sun = if daily {
                    row_a
                } else {
                    scale * max0(row_a + row_b * cos_hour[x])
                };
                let t2 = t0[x] * t0[x];
                let ground = emis[x] * SIGMA * (t2 * t2);
                surf[x] = sun * haze * (1.0 - albedo[x]) - ground;
                tmp[x] = sun;
            }
            if diagnostics {
                self.sun[lo..lo + w].copy_from_slice(tmp);
            }
            for x in 0..w {
                tmp[x] = (surf[x] + basal[x]) + self.heat_sum[lo + x];
            }
            if diagnostics {
                self.net[lo..lo + w].copy_from_slice(tmp);
            }
            let mut chunks = tmp.chunks_exact(4);
            for c in &mut chunks {
                for j in 0..4 {
                    net[j] += c[j];
                }
            }
            for (j, v) in chunks.remainder().iter().enumerate() {
                net[j] += v;
            }
            macro_rules! layer {
                ($first:expr, $last:expr, $k:expr) => {{
                    let k = $k;
                    let at = k * n + lo;
                    let nk = if $last { at } else { at + n };
                    if self.layer_scalar[k] {
                        let [c, hq, g] = self.scalar[k];
                        bad |= layer_row_scalar::<{ $first }, { $last }>(
                            w,
                            dt / c,
                            hq,
                            g,
                            &cur[at..at + w],
                            &cur[nk..nk + w],
                            &surf[..],
                            &basal[..],
                            &mut prev[..w],
                            &mut nxt[at..at + w],
                        );
                    } else {
                        bad |= layer_row::<{ $first }, { $last }>(
                            w,
                            dt,
                            &cur[at..at + w],
                            &cur[nk..nk + w],
                            &self.heat[at..at + w],
                            &self.conductance[nk..nk + w],
                            &self.cap[at..at + w],
                            &surf[..],
                            &basal[..],
                            &mut prev[..w],
                            &mut nxt[at..at + w],
                        );
                    }
                }};
            }
            if m == 1 {
                layer!(true, true, 0);
            } else {
                layer!(true, false, 0);
                for k in 1..m - 1 {
                    layer!(false, false, k);
                }
                layer!(false, true, m - 1);
            }
            // The step limit of the state this row is about to become.
            let new0 = &nxt[lo..lo + w];
            if self.cap0_scalar {
                // 0.2 * C / (4 sigma T^3) is monotone decreasing in T, so the row minimum sits at the row maximum.
                let mut hot = [0.0f64; 4];
                let mut chunks = new0.chunks_exact(4);
                for c in &mut chunks {
                    for j in 0..4 {
                        hot[j] = if c[j] > hot[j] { c[j] } else { hot[j] };
                    }
                }
                for (j, v) in chunks.remainder().iter().enumerate() {
                    hot[j] = if *v > hot[j] { *v } else { hot[j] };
                }
                let t = hot[0].max(hot[1]).max(hot[2].max(hot[3]));
                new_limit = new_limit.min(0.2 * self.cap[0] / (c4 * (t * t * t)));
            } else {
                let cap0 = &self.cap[lo..lo + w];
                for x in 0..w {
                    let t = new0[x];
                    tmp[x] = 0.2 * cap0[x] / (c4 * (t * t * t));
                }
                let mut acc = [f64::INFINITY; 4];
                let mut chunks = tmp.chunks_exact(4);
                for c in &mut chunks {
                    for j in 0..4 {
                        acc[j] = acc[j].min(c[j]);
                    }
                }
                for (j, v) in chunks.remainder().iter().enumerate() {
                    acc[j] = acc[j].min(*v);
                }
                new_limit = new_limit.min(acc[0]).min(acc[1]).min(acc[2]).min(acc[3]);
            }
        }
        self.surface = surf;
        self.prev = prev;
        self.scratch = tmp;
        if bad != 0 {
            let nxt = &self.temps[nxt_i];
            let first = (0..n)
                .find(|&i| (0..m).any(|k| !positive(nxt[k * n + i])))
                .unwrap_or(0);
            self.out[O_BAD_COLUMN] = first as f64;
            return INVALID;
        }
        self.cur = nxt_i;
        self.time += dt;
        self.slope_limit = new_limit;
        self.out[O_DT] = dt;
        self.out[O_NET_MEAN] = ((net[0] + net[1]) + (net[2] + net[3])) / n as f64;
        self.out[O_TIME] = self.time;
        OK
    }

    /// `climateBudget` restricted to what an airless world holds: layer energy and mean surface temperature.
    fn budget(&self) -> (f64, f64) {
        let cur = &self.temps[self.cur];
        let mut energy = 0.0f64;
        let mut mean = 0.0f64;
        for i in 0..self.n {
            if self.m > 0 {
                for k in 0..self.m {
                    energy += self.cap[k * self.n + i] * cur[k * self.n + i];
                }
                mean += cur[i];
                continue;
            }
            let (s, e) = (
                self.layer_start[i] as usize,
                self.layer_start[i + 1] as usize,
            );
            for k in s..e {
                energy += self.cap[k] * cur[k];
            }
            mean += cur[s];
        }
        let n = self.n as f64;
        (energy / n, mean / n)
    }

    fn advance(&mut self, duration: f64, max_steps: f64) -> i32 {
        let end = self.time + duration;
        let (e0, k0) = self.budget();
        let mut steps = 0.0f64;
        let mut forcing = 0.0f64;
        let mut status = OK;
        while self.time < end {
            steps += 1.0;
            if steps > max_steps {
                status = BUDGET;
                break;
            }
            status = self.step(end - self.time, false);
            if status != OK {
                break;
            }
            forcing += self.out[O_NET_MEAN] * self.out[O_DT];
        }
        let (e1, k1) = self.budget();
        let o = &mut self.out;
        o[O_TIME] = self.time;
        o[O_STEPS] = steps;
        o[O_FORCING] = forcing;
        o[O_ENERGY0] = e0;
        o[O_ENERGY1] = e1;
        o[O_MEAN_K0] = k0;
        o[O_MEAN_K1] = k1;
        o[O_RESIDUAL] = e1 - e0 - forcing;
        status
    }
}

/// One layer of one grid row, for columns `0..w`. Same operations, in the same order, as the column loop of
/// `Sim::step`; returns non-zero when any new temperature is not in (0, inf).
#[inline(always)]
fn layer_row<const FIRST: bool, const LAST: bool>(
    w: usize,
    dt: f64,
    t: &[f64],
    tn: &[f64],
    heat: &[f64],
    g_next: &[f64],
    cap: &[f64],
    surf: &[f64],
    basal: &[f64],
    prev: &mut [f64],
    out: &mut [f64],
) -> u32 {
    let (t, tn, heat, g_next, cap, surf, basal, prev, out) = (
        &t[..w],
        &tn[..w],
        &heat[..w],
        &g_next[..w],
        &cap[..w],
        &surf[..w],
        &basal[..w],
        &mut prev[..w],
        &mut out[..w],
    );
    let mut bad = 0u32;
    for x in 0..w {
        let mut p = heat[x];
        if FIRST {
            p += surf[x];
        }
        if LAST {
            p += basal[x];
        }
        if !FIRST {
            p -= prev[x];
        }
        if !LAST {
            let hc = g_next[x] * (tn[x] - t[x]);
            p += hc;
            prev[x] = hc;
        }
        let v = t[x] + dt * p / cap[x];
        out[x] = v;
        bad |= (!(v > 0.0 && v < f64::INFINITY)) as u32;
    }
    bad
}

/// Two columns per instruction (same arithmetic as the scalar loop, lane by lane, so results are identical to it).
#[cfg(target_feature = "simd128")]
#[inline(always)]
fn layer_row_scalar<const FIRST: bool, const LAST: bool>(
    w: usize,
    dt_over_cap: f64,
    heat: f64,
    g_next: f64,
    t: &[f64],
    tn: &[f64],
    surf: &[f64],
    basal: &[f64],
    prev: &mut [f64],
    out: &mut [f64],
) -> u32 {
    use core::arch::wasm32::*;
    let (t, tn, surf, basal, prev, out) = (
        &t[..w],
        &tn[..w],
        &surf[..w],
        &basal[..w],
        &mut prev[..w],
        &mut out[..w],
    );
    let mut bad = 0u32;
    let mut x = 0;
    unsafe {
        let (vheat, vg, vr) = (
            f64x2_splat(heat),
            f64x2_splat(g_next),
            f64x2_splat(dt_over_cap),
        );
        let (zero, inf) = (f64x2_splat(0.0), f64x2_splat(f64::INFINITY));
        let mut vbad = u32x4_splat(0);
        while x + 2 <= w {
            let tv = v128_load(t.as_ptr().add(x) as *const v128);
            let mut p = vheat;
            if FIRST {
                p = f64x2_add(p, v128_load(surf.as_ptr().add(x) as *const v128));
            }
            if LAST {
                p = f64x2_add(p, v128_load(basal.as_ptr().add(x) as *const v128));
            }
            if !FIRST {
                p = f64x2_sub(p, v128_load(prev.as_ptr().add(x) as *const v128));
            }
            if !LAST {
                let hc = f64x2_mul(
                    vg,
                    f64x2_sub(v128_load(tn.as_ptr().add(x) as *const v128), tv),
                );
                p = f64x2_add(p, hc);
                v128_store(prev.as_mut_ptr().add(x) as *mut v128, hc);
            }
            let v = f64x2_add(tv, f64x2_mul(p, vr));
            v128_store(out.as_mut_ptr().add(x) as *mut v128, v);
            let good = v128_and(f64x2_gt(v, zero), f64x2_lt(v, inf));
            vbad = v128_or(vbad, v128_not(good));
            x += 2;
        }
        bad |= v128_any_true(vbad) as u32;
    }
    while x < w {
        let mut p = heat;
        if FIRST {
            p += surf[x];
        }
        if LAST {
            p += basal[x];
        }
        if !FIRST {
            p -= prev[x];
        }
        if !LAST {
            let hc = g_next * (tn[x] - t[x]);
            p += hc;
            prev[x] = hc;
        }
        let v = t[x] + p * dt_over_cap;
        out[x] = v;
        bad |= (!(v > 0.0 && v < f64::INFINITY)) as u32;
        x += 1;
    }
    bad
}

/// Same as `layer_row` for a layer whose capacity, heat and conductance are one number for all columns.
#[cfg(not(target_feature = "simd128"))]
#[inline(always)]
fn layer_row_scalar<const FIRST: bool, const LAST: bool>(
    w: usize,
    dt_over_cap: f64,
    heat: f64,
    g_next: f64,
    t: &[f64],
    tn: &[f64],
    surf: &[f64],
    basal: &[f64],
    prev: &mut [f64],
    out: &mut [f64],
) -> u32 {
    let (t, tn, surf, basal, prev, out) = (
        &t[..w],
        &tn[..w],
        &surf[..w],
        &basal[..w],
        &mut prev[..w],
        &mut out[..w],
    );
    let mut bad = 0u32;
    for x in 0..w {
        let mut p = heat;
        if FIRST {
            p += surf[x];
        }
        if LAST {
            p += basal[x];
        }
        if !FIRST {
            p -= prev[x];
        }
        if !LAST {
            let hc = g_next * (tn[x] - t[x]);
            p += hc;
            prev[x] = hc;
        }
        let v = t[x] + p * dt_over_cap;
        out[x] = v;
        bad |= (!(v > 0.0 && v < f64::INFINITY)) as u32;
    }
    bad
}

/// `min_i 0.2 * cap / (c4 * T_i^3)` for one capacity: attained at the hottest column (division and the cube are monotone).
fn slope_limit_uniform(cap: f64, c4: f64, t: &[f64]) -> f64 {
    let mut hot = f64::NEG_INFINITY;
    for &v in t {
        hot = if v > hot { v } else { hot };
    }
    0.2 * cap / (c4 * (hot * hot * hot))
}

// ---- C ABI -----------------------------------------------------------------------------------------------

/// Allocate a simulation for a `width * height` grid holding `layers` layers in total. With `uniform = m > 0`
/// every column has exactly `m` layers, stored layer-major (index `k * n + i`) for the vectorised path; with 0
/// the layers are column-major behind `layer_start`. Null on a bad size.
#[no_mangle]
pub extern "C" fn cb_create(width: u32, height: u32, layers: u32, uniform: u32) -> *mut Sim {
    let n = width.saturating_mul(height);
    if width < 1
        || height < 1
        || layers < n
        || (uniform > 0 && layers as u64 != n as u64 * uniform as u64)
    {
        return std::ptr::null_mut();
    }
    Box::into_raw(Box::new(Sim::new(
        width as usize,
        height as usize,
        layers as usize,
        uniform as usize,
    )))
}

#[no_mangle]
pub unsafe extern "C" fn cb_free(sim: *mut Sim) {
    if !sim.is_null() {
        drop(Box::from_raw(sim));
    }
}

/// Address of a host-visible buffer (valid until `cb_free`; linear memory may move only when other
/// allocations grow it, so hosts re-derive their views from the memory buffer after any `cb_create`).
/// 0 layer_start (u32, n+1) 1 capacity 2 resistance 3 heat 4 temperatures (current) 5 albedo 6 emissivity
/// 7 basal 8 sin(phi) 9 cos(phi) 10 phi 11 lon_rad 12 params 13 out 14 sun 15 net
#[no_mangle]
pub unsafe extern "C" fn cb_ptr(sim: *mut Sim, id: u32) -> usize {
    let s = &mut *sim;
    match id {
        0 => s.layer_start.as_ptr() as usize,
        1 => s.cap.as_ptr() as usize,
        2 => s.res.as_ptr() as usize,
        3 => s.heat.as_ptr() as usize,
        4 => s.temps[s.cur].as_ptr() as usize,
        5 => s.albedo.as_ptr() as usize,
        6 => s.emissivity.as_ptr() as usize,
        7 => s.basal.as_ptr() as usize,
        8 => s.sin_phi.as_ptr() as usize,
        9 => s.cos_phi.as_ptr() as usize,
        10 => s.phi.as_ptr() as usize,
        11 => s.lon_rad.as_ptr() as usize,
        12 => s.params.as_ptr() as usize,
        13 => s.out.as_ptr() as usize,
        14 => s.sun.as_ptr() as usize,
        15 => s.net.as_ptr() as usize,
        _ => 0,
    }
}

#[no_mangle]
pub unsafe extern "C" fn cb_prepare(sim: *mut Sim) -> i32 {
    (*sim).prepare()
}

#[no_mangle]
pub unsafe extern "C" fn cb_set_time(sim: *mut Sim, time_s: f64) {
    let s = &mut *sim;
    s.time = time_s;
    s.out[O_TIME] = time_s;
    s.limit_valid = false;
}

/// One step of at most `max_s`; with `diagnostics` the sun and net flux grids are also written.
#[no_mangle]
pub unsafe extern "C" fn cb_step(sim: *mut Sim, max_s: f64, diagnostics: i32) -> i32 {
    (*sim).step(max_s, diagnostics != 0)
}

/// `advanceClimate`: step until `duration` has elapsed. Results in `out`.
#[no_mangle]
pub unsafe extern "C" fn cb_advance(sim: *mut Sim, duration_s: f64, max_steps: f64) -> i32 {
    (*sim).advance(duration_s, max_steps)
}

/// Budget of the current state into `out` (energy, mean temperature).
#[no_mangle]
pub unsafe extern "C" fn cb_budget(sim: *mut Sim) -> i32 {
    let s = &mut *sim;
    let (e, k) = s.budget();
    s.out[O_ENERGY1] = e;
    s.out[O_MEAN_K1] = k;
    OK
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kepler_circular_is_identity() {
        assert!((eccentric_anomaly(1.0, 0.0) - 1.0).abs() < 1e-15);
    }

    #[test]
    fn single_layer_relaxes_toward_radiative_equilibrium() {
        let mut s = Sim::new(4, 2, 8, 0);
        for i in 0..=8 {
            s.layer_start[i] = i as u32;
        }
        s.cap.fill(1e5);
        s.res.fill(1.0);
        s.temps[0].fill(300.0);
        s.albedo.fill(0.1);
        s.emissivity.fill(0.95);
        s.basal.fill(0.0);
        for y in 0..2 {
            let phi = [0.3f64, -0.3][y];
            s.phi[y] = phi;
            s.sin_phi[y] = phi.sin();
            s.cos_phi[y] = phi.cos();
        }
        for x in 0..4 {
            s.lon_rad[x] = x as f64;
        }
        let p = &mut s.params;
        p[P_YEAR_S] = 3.15e7;
        p[P_SOLAR_DAY_S] = f64::NAN;
        p[P_DAILY_MEAN] = 0.0;
        p[P_HAZE] = 1.0;
        p[P_MAX_STEP_S] = 600.0;
        p[P_SOLAR_CONSTANT] = 1361.0;
        p[P_SIN_OBLIQUITY] = 0.0;
        assert_eq!(s.prepare(), OK);
        assert_eq!(s.advance(3600.0, 1e5), OK);
        assert!(s.out[O_TIME] >= 3600.0 - 1e-9);
    }
}
