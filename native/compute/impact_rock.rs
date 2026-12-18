// Per-pixel bake of a hard impact fragment: the two per-pixel passes of `rockFieldJob`
// (src/simulation/impactRock/pixels.ts), operation for operation in Float64 with Float32 stores, so the outputs are
// bit-identical to the TypeScript reference (`sqrt` stands in for `Math.hypot`, a product for `** 2`, std `sin`
// for `Math.sin`; none changed a value in the regression set, see tests/unit/impact-rock-native.spec.ts).
// Everything seeded (the RNG, noise layers, cracks, craters, strata bands) stays in TypeScript and arrives here as
// numbers, so the fixed-seed layout cannot drift. Coverage, chamfer distances, blur and lighting stay in TypeScript
// too: measured with copies, they were not faster here (docs/impact-rock-native.md).
//
// Calls are stateless per chunk: JavaScript reserves the slots a call needs (reserve may grow memory, so it takes
// views only after the last reserve), copies the chunk's inputs in, runs it and copies the results out. Interleaved
// jobs of different fragments therefore never see each other's state. The one exception is slot 0, the noise mip
// chain, uploaded once per instance.
mod sample;
use sample::periodic_tile;
use std::cell::RefCell;

const SLOTS: usize = 9;
thread_local! { static SLOT: RefCell<[Vec<u64>; SLOTS]> = RefCell::new(Default::default()); }

/// Room for `bytes` bytes in `slot`, 8-byte aligned; returns its address. Slots only grow.
#[no_mangle]
pub extern "C" fn reserve(slot: usize, bytes: usize) -> *mut u8 {
    SLOT.with_borrow_mut(|s| {
        let words = bytes.div_ceil(8).max(1);
        if s[slot].len() < words {
            s[slot].resize(words, 0);
        }
        s[slot].as_mut_ptr() as *mut u8
    })
}

unsafe fn view<T>(slot: usize, n: usize) -> &'static mut [T] {
    SLOT.with_borrow_mut(|s| std::slice::from_raw_parts_mut(s[slot].as_mut_ptr() as *mut T, n))
}

// ---- JavaScript number semantics ----
/// `Math.round` for the finite values used here (half toward +infinity).
#[inline(always)]
fn js_round(x: f64) -> f64 {
    let f = x.floor();
    if x - f >= 0.5 { f + 1. } else { f }
}
/// ToInt32 (truncation toward zero) of the `|`, `&` and `^` operands here. Every one is a pixel, tile or hash
/// coordinate far inside ±2^31, where the saturating `as i32` and JavaScript's modular ToInt32 agree (NaN gives 0).
#[inline(always)]
fn to_i32(x: f64) -> i32 { x as i32 }
#[inline(always)]
fn min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() { f64::NAN } else if a < b { a } else { b }
}
#[inline(always)]
fn max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() { f64::NAN } else if a > b { a } else { b }
}
#[inline(always)]
fn smooth(a: f64, b: f64, x: f64) -> f64 {
    let t = max(0., min(1., (x - a) / (b - a)));
    t * t * (3. - 2. * t)
}
#[inline(always)]
fn hash(n: f64) -> f64 {
    let mut h = (to_i32(n) ^ 0x27d4eb2d) as u32;
    h = h.wrapping_mul(0x9e3779b1);
    h ^= h >> 15;
    h = h.wrapping_mul(0x85ebca6b);
    (h ^ (h >> 13)) as f64 / 4294967296.
}

// ---- noise ----
const LEVELS: usize = 7;
const OFFSETS: [usize; LEVELS] = [0, 65536, 81920, 86016, 87040, 87296, 87360];
pub const NOISE_FLOATS: usize = 87376;

/// One noise layer with its two mip levels resolved: base offset into the tile chain, side, scale.
#[derive(Clone, Copy)]
struct Layer { c: f64, s: f64, ox: f64, oy: f64, o0: usize, s0: i32, f0: f64, o1: usize, s1: i32, f1: f64, w: f64, contrast: f64 }
impl Layer {
    fn read(p: &[f64]) -> Layer {
        let (l0, l1) = (p[4] as usize, p[5] as usize);
        assert!(l0 < LEVELS && l1 < LEVELS);
        Layer { c: p[0], s: p[1], ox: p[2], oy: p[3], o0: OFFSETS[l0], s0: 256 >> l0, f0: 1. / (1u32 << l0) as f64,
            o1: OFFSETS[l1], s1: 256 >> l1, f1: 1. / (1u32 << l1) as f64, w: p[6], contrast: p[7] }
    }
}
#[inline(always)]
fn sample(noise: &[f32], l: &Layer, u: f64, v: f64) -> f64 {
    let (x, y) = (l.c * u - l.s * v + l.ox, l.s * u + l.c * v + l.oy);
    let a = periodic_tile(noise, l.o0, l.s0, x * l.f0 - 0.5, y * l.f0 - 0.5);
    let r = if l.w != 0. { a + (periodic_tile(noise, l.o1, l.s1, x * l.f1 - 0.5, y * l.f1 - 0.5) - a) * l.w } else { a };
    r * l.contrast
}

/// Jittered pits, as `pits` in pixels.ts.
fn pits(u: f64, v: f64, cell: f64, density: f64, salt: f64, k: f64) -> f64 {
    let (gx, gy) = ((u / cell).floor(), (v / cell).floor());
    let mut best = 0.;
    for dy in -1..=1 {
        for dx in -1..=1 {
            let (cx, cy) = (gx + dx as f64, gy + dy as f64);
            let hsh = hash(cx * 7919. + cy * 104729. + salt);
            if hsh > density { continue }
            let r = cell * (0.18 + 0.32 * hash(cx * 31. + cy * 977. + salt + 1.));
            let rp = r * k;
            let px = (cx + 0.2 + 0.6 * hash(cx * 131. + cy * 17. + salt + 2.)) * cell;
            let py = (cy + 0.2 + 0.6 * hash(cx * 53. + cy * 389. + salt + 3.)) * cell;
            let (du, dv) = (u - px, v - py);
            let q = (du * du + dv * dv) / (r * r);
            if q < 1. {
                let d = (1. - q) * min(1., rp * rp / 0.64);
                if d > best { best = d }
            }
        }
    }
    best
}

// ---- parameter block (slot 2, Float64), laid out by `fieldParams` in src/native/impactRock.ts ----
const P_SIDE: usize = 0;
const P_K: usize = 1;
const P_C0: usize = 2;
const P_MACRO: usize = 3;
const P_FINE: usize = 4;
const P_LEDGE: usize = 5;
const P_CRACK_DEPTH: usize = 6;
const P_VESICLES: usize = 7;
const P_SKIN: usize = 8;
const P_CRUST_DEPTH: usize = 9;
const P_PIT_CELL: usize = 10;
const P_SALT: usize = 11;
const P_SC: usize = 12;
const P_SS: usize = 13;
const P_STRATA_FREQ: usize = 14;
const P_STRATA_OFF: usize = 15;
const P_FACETS: usize = 16;
const P_BANDS: usize = 17;
const P_CRATERS: usize = 18;
/// Six layers of eight: warp, macro, fine, mottle, grain, spots.
const P_LAYERS: usize = 19;
const P_STRATA: usize = 67;
const P_GRAIN: usize = 68;
const P_CRYSTALS: usize = 69;
const P_ALBEDO: usize = 70;
const P_SKIN_SAT: usize = 71;
const P_CRACK_TONE: usize = 72;
const P_GLOSS: usize = 73;
const P_ICE: usize = 74;
const P_LAVA: usize = 75;
const P_METAL: usize = 76;
const P_ETCH: usize = 77;
/// Linear colours: interior, strata light, strata dark, surface, accent, shade.
const P_COLOURS: usize = 78;
/// Facets (a, b, c, fracture, tone) × m, then strata band values, then craters (u, v, radius, depth) × n.
const P_TABLES: usize = 96;

fn layers(p: &[f64]) -> [Layer; 6] {
    core::array::from_fn(|q| Layer::read(&p[P_LAYERS + q * 8..]))
}

/// Pass 1 over rows `y0..y1`. Inputs in slot 3 as Float32 rows of `side`: coverage, distance to the silhouette,
/// distance to the skin (when the fragment has one), crack depth. Writes the height rows to slot 8 and, for each
/// covered pixel in order, its index (slot 4), exposure (slot 5), mineral tone (slot 6) and crust, strata and pit
/// (slot 7, three planes of `cap`). Returns the number of covered pixels.
#[no_mangle]
pub extern "C" fn pass1(y0: usize, y1: usize, cap: usize) -> usize {
    let p: &[f64] = unsafe { view::<f64>(2, P_TABLES) };
    let side = p[P_SIDE] as usize;
    let tables_len = P_TABLES + p[P_FACETS] as usize * 5 + p[P_BANDS] as usize + p[P_CRATERS] as usize;
    let p: &[f64] = unsafe { view::<f64>(2, tables_len) };
    let rows = y1 - y0;
    let n = rows * side;
    let noise: &[f32] = unsafe { view::<f32>(0, NOISE_FLOATS) };
    let input: &[f32] = unsafe { view::<f32>(3, n * 4) };
    let (cov, d_all, d_skin, crk) = (&input[..n], &input[n..2 * n], &input[2 * n..3 * n], &input[3 * n..]);
    let h: &mut [f32] = unsafe { view::<f32>(8, n) };
    let idx: &mut [i32] = unsafe { view::<i32>(4, cap) };
    let exposure: &mut [u8] = unsafe { view::<u8>(5, cap) };
    let mineral: &mut [i8] = unsafe { view::<i8>(6, cap) };
    let planes: &mut [f32] = unsafe { view::<f32>(7, cap * 3) };
    let (crust, rest) = planes.split_at_mut(cap);
    let (strata, pit_buf) = rest.split_at_mut(cap);

    let (k, c0) = (p[P_K], p[P_C0]);
    let (macro_, fine_, ledge, crack_depth) = (p[P_MACRO], p[P_FINE], p[P_LEDGE], p[P_CRACK_DEPTH]);
    let (vesicles, skin) = (p[P_VESICLES] != 0., p[P_SKIN] != 0.);
    let (crust_depth, pit_cell, salt) = (p[P_CRUST_DEPTH], p[P_PIT_CELL], p[P_SALT]);
    let (sc, ss, strata_freq, strata_off) = (p[P_SC], p[P_SS], p[P_STRATA_FREQ], p[P_STRATA_OFF]);
    let m = p[P_FACETS] as usize;
    let facets = &p[P_TABLES..P_TABLES + m * 5];
    let bands = &p[P_TABLES + m * 5..P_TABLES + m * 5 + p[P_BANDS] as usize];
    let craters = &p[P_TABLES + m * 5 + bands.len()..tables_len];
    let [warp, mac, fine, _, _, _] = layers(p);
    let band_max = bands.len() as f64 - 2.;

    let mut j = 0;
    for y in y0..y1 {
        for x in 0..side {
            let r = (y - y0) * side + x;
            let cv = cov[r] as f64;
            if cv <= 0. {
                h[r] = 0.;
                continue;
            }
            idx[j] = (y * side + x) as i32;
            let u = (x as f64 + 0.5 - c0) / k;
            let v = (y as f64 + 0.5 - c0) / k;
            let d = d_all[r] as f64 / k;
            let nm = sample(noise, &mac, u, v);
            let nf = sample(noise, &fine, u, v);
            let wu = u + 0.115 * sample(noise, &warp, u, v) + 0.045 * nf;
            let wv = v + 0.115 * sample(noise, &warp, v + 7.3, u - 2.1) + 0.065 * nm;
            let blend = 0.046 + 0.019 * nm;
            let (mut env, mut fresh, mut tint) = (f64::INFINITY, 0., 0.);
            for f in facets.chunks_exact(5) {
                let z = f[0] * wu + f[1] * wv + f[2];
                if z >= env + blend { continue }
                let (cut, tone) = (f[3], f[4]);
                if z <= env - blend {
                    env = z;
                    fresh = cut;
                    tint = tone;
                    continue;
                }
                let w = 0.5 + 0.5 * (env - z) / blend;
                env -= blend * w * w;
                fresh += (cut - fresh) * w;
                tint += (tone - tint) * w;
            }
            env = if env <= -0.035 { 0. } else if env >= 0.035 { env } else { (env + 0.035) * (env + 0.035) / 0.14 };
            exposure[j] = js_round(255. * fresh) as i64 as u8;
            mineral[j] = js_round(127. * tint) as i64 as i8;
            let cap_ = 0.015 + 1.7 * d * (1. + 0.35 * nf);
            let kk = 0.045;
            let hh = max(0., min(1., 0.5 + 0.5 * (cap_ - env) / kk));
            let mut z = cap_ + (env - cap_) * hh - kk * hh * (1. - hh);
            z += (macro_ * nm + fine_ * nf * (0.62 + 0.38 * fresh)) * min(1., d * 14.);
            let s = (u * sc + v * ss + 0.06 * nm) * strata_freq + strata_off;
            let band = max(0., min(band_max, s.floor()));
            let f = s - band;
            let bi = band as usize;
            let bv = bands[bi];
            let bval = bv + (bands[bi + 1] - bv) * smooth(0.55, 1., f);
            strata[j] = bval as f32;
            z += ledge * bval * (0.55 + 0.45 * fresh) * smooth(-0.3, 0.4, nm + 0.5 * nf);
            if skin {
                crust[j] = (1. - smooth(crust_depth - 0.033, crust_depth + 0.033, d_skin[r] as f64 / k + 0.105 * nm + 0.045 * nf)) as f32;
            } else {
                crust[j] = 0.;
            }
            for c in craters.chunks_exact(4) {
                let (du, dv) = (u - c[0], v - c[1]);
                let rr = (du * du + dv * dv).sqrt() / c[2];
                if rr < 1. {
                    z -= c[2] * 0.35 * c[3] * (1. - rr * rr);
                } else if rr < 1.45 {
                    z += c[2] * 0.1 * c[3] * (1. - (rr - 1.18).abs() / 0.27);
                }
            }
            let pit = if vesicles {
                pits(u, v, pit_cell, 0.38, salt, k)
            } else if skin && crust[j] > 0.5 {
                pits(u, v, pit_cell, 0.3, salt, k)
            } else { 0. };
            if pit != 0. { z -= pit_cell * 0.35 * pit }
            pit_buf[j] = pit as f32;
            z -= crack_depth * crk[r] as f64;
            h[r] = (z * min(1., cv * 1.4)) as f32;
            j += 1;
        }
    }
    j
}

/// Pass 2 over covered pixels `j0..j0 + n` whose rows lie in the window starting at row `wy`. Inputs: slot 3 holds
/// `rows` Float32 rows each of height, small blur, wide blur and crack depth; slots 4–7 the pass-1 attributes of the
/// `n` pixels (crust, strata and pit as planes of `n`). Writes nine planes of `n` to slot 8: normal x, y, z,
/// linear albedo r, g, b, occlusion, gloss and temperature.
#[no_mangle]
pub extern "C" fn pass2(n: usize, wy: usize, rows: usize) {
    let p: &[f64] = unsafe { view::<f64>(2, P_TABLES) };
    let side = p[P_SIDE] as usize;
    let cells = rows * side;
    let noise: &[f32] = unsafe { view::<f32>(0, NOISE_FLOATS) };
    let input: &[f32] = unsafe { view::<f32>(3, cells * 4) };
    let (h, hb, hb2, crk) = (&input[..cells], &input[cells..2 * cells], &input[2 * cells..3 * cells], &input[3 * cells..]);
    let idx: &[i32] = unsafe { view::<i32>(4, n) };
    let exposure: &[u8] = unsafe { view::<u8>(5, n) };
    let mineral: &[i8] = unsafe { view::<i8>(6, n) };
    let planes: &[f32] = unsafe { view::<f32>(7, n * 3) };
    let (crust, strata, pit_buf) = (&planes[..n], &planes[n..2 * n], &planes[2 * n..]);
    let out: &mut [f32] = unsafe { view::<f32>(8, n * 9) };

    let (k, c0) = (p[P_K], p[P_C0]);
    let [_, _, _, mottle, grain_l, spots] = layers(p);
    let (st, grain, crystals, albedo, skin_sat, crack_tone, gloss_p) =
        (p[P_STRATA], p[P_GRAIN], p[P_CRYSTALS], p[P_ALBEDO], p[P_SKIN_SAT], p[P_CRACK_TONE], p[P_GLOSS]);
    let (ice, lava, metal, etch_on) = (p[P_ICE] != 0., p[P_LAVA] != 0., p[P_METAL] != 0., p[P_ETCH] != 0.);
    let col = &p[P_COLOURS..P_COLOURS + 18];
    let (ci, sl, sd, cs, ca, csh) = (&col[0..3], &col[3..6], &col[6..9], &col[9..12], &col[12..15], &col[15..18]);
    let base = wy * side;

    for j in 0..n {
        let i = idx[j] as usize;
        let x = i % side;
        let y = (i - x) / side;
        let r_ = i - base;
        let u = (x as f64 + 0.5 - c0) / k;
        let v = (y as f64 + 0.5 - c0) / k;
        let hi = h[r_] as f64;
        let hl = if x > 0 { h[r_ - 1] as f64 } else { 0. };
        let hr = if x < side - 1 { h[r_ + 1] as f64 } else { 0. };
        let hu = if y > 0 { h[r_ - side] as f64 } else { 0. };
        let hd = if y < side - 1 { h[r_ + side] as f64 } else { 0. };
        let mut gx = -(hr - hl) * 0.5 * k;
        let mut gy = -(hd - hu) * 0.5 * k;
        let gl = (gx * gx + gy * gy).sqrt();
        if gl > 4. {
            gx *= 4. / gl;
            gy *= 4. / gl;
        }
        let il = 1. / (gx * gx + gy * gy + 1.).sqrt();
        out[j] = (gx * il) as f32;
        out[n + j] = (gy * il) as f32;
        out[2 * n + j] = il as f32;
        let cav = hi - hb[r_] as f64;
        let wide = hi - hb2[r_] as f64;
        let cr = crk[r_] as f64;
        let mut occ = 1. + 7. * min(0., cav) + 1.6 * min(0., wide) + 2.5 * max(0., cav);
        occ *= 1. - (if ice { 0.25 } else { 0.75 }) * cr;
        out[6 * n + j] = max(0.18, min(1.12, occ)) as f32;
        let fr = exposure[j] as f64 / 255.;
        let nm = sample(noise, &mottle, u, v);
        let ng = sample(noise, &grain_l, u, v);
        let sp = sample(noise, &spots, u, v);
        let cu = crust[j] as f64;
        let bval = strata[j] as f64;
        let mut r = ci[0] * (1. - st) + (sd[0] + (sl[0] - sd[0]) * bval) * st;
        let mut g = ci[1] * (1. - st) + (sd[1] + (sl[1] - sd[1]) * bval) * st;
        let mut b = ci[2] * (1. - st) + (sd[2] + (sl[2] - sd[2]) * bval) * st;
        let mut t = (1. + 0.32 * nm) * (1. + grain * ng) * (1. + 0.06 * mineral[j] as f64 / 127.) * albedo;
        if crystals != 0. {
            if sp > 0.5 {
                t *= 1. + crystals * smooth(0.5, 0.7, sp);
            } else if sp < -0.55 {
                t *= 1. - 0.5 * crystals * smooth(-0.55, -0.75, sp);
            }
        }
        let pit = pit_buf[j] as f64;
        if pit != 0. { t *= 1. - 0.55 * pit }
        r *= t;
        g *= t;
        b *= t;
        if cu > 0. {
            let patch = sample(noise, &mottle, u * 1.7 + 3., v * 1.7 - 2.);
            let (mut sr, mut sg, mut sb) = (cs[0], cs[1], cs[2]);
            if patch > 0.2 {
                let w = smooth(0.2, 0.5, patch) * 0.7;
                sr += (ca[0] - sr) * w;
                sg += (ca[1] - sg) * w;
                sb += (ca[2] - sb) * w;
            } else if patch < -0.2 {
                let w = smooth(-0.2, -0.5, patch) * 0.7;
                sr += (csh[0] - sr) * w;
                sg += (csh[1] - sg) * w;
                sb += (csh[2] - sb) * w;
            }
            let wt = 0.74 * (1. + 0.14 * ng) * (1. + 0.1 * nm) * (albedo * 0.5 + 0.5);
            let lum = 0.2126 * sr + 0.7152 * sg + 0.0722 * sb;
            sr = lum + (sr - lum) * skin_sat;
            sg = lum + (sg - lum) * skin_sat;
            sb = lum + (sb - lum) * skin_sat;
            r += (sr * wt - r) * cu;
            g += (sg * wt - g) * cu;
            b += (sb * wt - b) * cu;
            let seam = cu * (1. - cu) * 4.;
            r *= 1. - 0.55 * seam;
            g *= 1. - 0.55 * seam;
            b *= 1. - 0.55 * seam;
        }
        if ice {
            let lift = min(1., cr * crack_tone) * 0.6;
            r += (0.92 - r) * lift;
            g += (0.96 - g) * lift;
            b += (1. - b) * lift;
        } else {
            let darken = 1. - min(0.85, cr * crack_tone * 2.4);
            r *= darken;
            g *= darken;
            b *= darken;
        }
        if metal && fr != 0. && etch_on {
            let e1 = ((u * 0.8 + v * 0.6) * 70. + nm * 3.).sin().abs();
            let e2 = ((u * -0.5 + v * 0.87) * 64. + nm * 3.).sin().abs();
            let etch = 1. - 0.12 * fr * smooth(0.85, 1., max(e1, e2));
            r *= etch;
            g *= etch;
            b *= etch;
        }
        out[3 * n + j] = min(1., r) as f32;
        out[4 * n + j] = min(1., g) as f32;
        out[5 * n + j] = min(1., b) as f32;
        out[7 * n + j] = (gloss_p * (0.35 + 0.65 * fr) * (1. - cu * 0.6) * (1. - min(1., cr)) * (1. + 0.4 * ng)) as f32;
        let patch = smooth(-0.19, 0.28, nm + 0.66 * ng + 0.39 * sp + 0.27 * (bval - 0.5));
        let vents = smooth(0.04, 0.49, ng + 0.57 * sp + 0.72 * nm + 0.38 * (bval - 0.5));
        let mut tt = (0.25 + 0.18 * patch + 0.08 * ng) * (1. - 0.86 * cu);
        tt += (0.09 + 0.66 * patch * patch) * cr;
        if cu > 0. { tt += (0.02 + 0.6 * vents * vents) * cu * (1. - cu) * 4. }
        tt += max(0., -cav) * (3. + 5. * patch);
        tt += 0.13 * fr * smooth(0.04, 0., if hi > 0. { min(0.04, hi) } else { 0. });
        if lava { tt += 0.12 + 0.08 * pit }
        out[8 * n + j] = max(0., min(1., tt)) as f32;
    }
}
