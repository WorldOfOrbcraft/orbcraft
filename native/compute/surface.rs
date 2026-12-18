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
        // 0.30: built with simd128 (native/build.ts), scalar and imagery layers take pixels two at a time (`lanes`);
        // the odd last pixel and the categorical layers stay here.
        #[cfg(target_feature = "simd128")]
        let start = lanes::layer(kind, opacity, p, palette, &base, blend.as_ref(), mix, points, out);
        #[cfg(not(target_feature = "simd128"))]
        let start = 0;
        for (i, pixel) in out.iter_mut().enumerate().skip(start) {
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

// ---- two pixels per vector (WebAssembly SIMD, f64x2). Each lane does the scalar loop's operations above in the same
// order (the sampler's are `sample::lanes`); `as u32` and `as u8` are saturating truncations (NaN to 0), rounding is
// half to even (`nearest`), and Rust's `clamp(0, 1)` is pmax then pmin (NaN passes). A pixel the scalar loop leaves
// (`continue`) keeps its old value through the lane mask. A host without SIMD fails to compile the module and
// paints with the TypeScript `surfacePainter` (src/terrain/surface.ts), byte for byte the same.
#[cfg(target_feature = "simd128")]
mod lanes {
    use super::sample::lanes::fract;
    use super::sample::Grid;
    use core::arch::wasm32::*;

    #[inline(always)]
    fn lane0(v: v128) -> f64 {
        f64x2_extract_lane::<0>(v)
    }
    #[inline(always)]
    fn lane1(v: v128) -> f64 {
        f64x2_extract_lane::<1>(v)
    }
    /// `channel(p as u32, c)` of two pixels held as doubles, for c = 0..4.
    #[inline(always)]
    fn channels(pixels: v128) -> [v128; 4] {
        let p = u32x4_trunc_sat_f64x2_zero(pixels);
        let byte = |c: u32| f64x2_convert_low_u32x4(v128_and(u32x4_shr(p, 8 * c), u32x4_splat(255)));
        [byte(0), byte(1), byte(2), byte(3)]
    }
    /// `put(v, c)` of two lanes, as u32 in the low half.
    #[inline(always)]
    fn put(v: v128, c: u32) -> v128 {
        let i = i32x4_trunc_sat_f64x2_zero(f64x2_nearest(v));
        i32x4_shl(i32x4_min(i32x4_max(i, i32x4_splat(0)), i32x4_splat(255)), 8 * c)
    }
    /// `*pixel = rgba as f64` for the lanes in `ok`; the others keep `old`.
    #[inline(always)]
    fn store(out: &mut [f64], i: usize, rgba: v128, old: v128, ok: v128) {
        let value = v128_bitselect(f64x2_convert_low_u32x4(rgba), old, ok);
        out[i] = lane0(value);
        out[i + 1] = lane1(value);
    }

    /// The pixels [0, n & !1) of one scalar (kind 0) or imagery (kind 2) layer; returns how many it took.
    #[allow(clippy::too_many_arguments)]
    pub fn layer(kind: u32, opacity: f64, p: &[f64], palette: &[f64], base: &Grid<f64>, blend: Option<&Grid<f64>>, mix: f64, points: &[f64], out: &mut [f64]) -> usize {
        if kind != 0 && kind != 2 {
            return 0;
        }
        let even = out.len() & !1;
        let mut i = 0;
        while i < even {
            let lon = f64x2(points[2 * i], points[2 * i + 2]);
            let lat = f64x2(points[2 * i + 1], points[2 * i + 3]);
            let (x, y, inside) = base.xy2(lon, lat);
            if v128_any_true(inside) {
                let old = f64x2(out[i], out[i + 1]);
                if kind == 2 {
                    imagery(base, x, y, inside, opacity, old, out, i)
                } else {
                    scalar(base, blend, mix, p, palette, lon, lat, x, y, inside, opacity, old, out, i)
                }
            }
            i += 2;
        }
        even
    }

    #[allow(clippy::too_many_arguments)]
    #[inline(always)]
    fn scalar(base: &Grid<f64>, blend: Option<&Grid<f64>>, mix: f64, p: &[f64], palette: &[f64], lon: v128, lat: v128, x: v128, y: v128, inside: v128, opacity: f64, old: v128, out: &mut [f64], i: usize) {
        let (mut val, mut ok) = base.bilinear2(x, y, inside);
        if let Some(g) = blend {
            let (bx, by, covered) = g.xy2(lon, lat);
            let (next, sampled) = g.bilinear2(bx, by, v128_and(covered, ok));
            ok = sampled;
            val = f64x2_add(val, f64x2_mul(f64x2_sub(next, val), f64x2_splat(mix)));
        }
        if !v128_any_true(ok) {
            return;
        }
        let last = palette.len() / 3 - 1;
        let t = f64x2_div(f64x2_sub(val, f64x2_splat(p[2])), f64x2_splat(p[3] - p[2]));
        let t = f64x2_mul(f64x2_pmin(f64x2_pmax(t, f64x2_splat(0.)), f64x2_splat(1.)), f64x2_splat(last as f64));
        let f = fract(t);
        let (j0, j1) = (lane0(t) as usize, lane1(t) as usize);
        let (a0, b0) = (&palette[3 * j0..], &palette[3 * (j0 + 1).min(last)..]);
        let (a1, b1) = (&palette[3 * j1..], &palette[3 * (j1 + 1).min(last)..]);
        let old_c = channels(old);
        let (op, keep) = (f64x2_splat(opacity), f64x2_splat(1. - opacity));
        let mut rgba = u32x4_splat(0xff000000);
        for c in 0..3 {
            let (a, b) = (f64x2(a0[c], a1[c]), f64x2(b0[c], b1[c]));
            let v = f64x2_add(f64x2_mul(old_c[c], keep), f64x2_mul(f64x2_add(a, f64x2_mul(f64x2_sub(b, a), f)), op));
            rgba = v128_or(rgba, put(v, c as u32));
        }
        store(out, i, rgba, old, ok);
    }

    #[allow(clippy::too_many_arguments)]
    #[inline(always)]
    fn imagery(base: &Grid<f64>, x: v128, y: v128, inside: v128, opacity: f64, old: v128, out: &mut [f64], i: usize) {
        let colors = base.corners2(x, y, inside).map(channels);
        let (u, v, one) = (fract(x), fract(y), f64x2_splat(1.));
        let (iu, iv) = (f64x2_sub(one, u), f64x2_sub(one, v));
        let factor = f64x2_splat(opacity.min(1.) / 255.);
        let raw = [f64x2_mul(iu, iv), f64x2_mul(u, iv), f64x2_mul(iu, v), f64x2_mul(u, v)];
        let weights: [v128; 4] = std::array::from_fn(|k| f64x2_mul(f64x2_mul(raw[k], colors[k][3]), factor));
        // `iter().sum()` folds from −0.
        let alpha = f64x2_add(f64x2_add(f64x2_add(f64x2_add(f64x2_splat(-0.), weights[0]), weights[1]), weights[2]), weights[3]);
        let ok = v128_and(inside, f64x2_ne(alpha, f64x2_splat(0.)));
        if !v128_any_true(ok) {
            return;
        }
        let old_c = channels(old);
        let bg = f64x2_mul(f64x2_div(old_c[3], f64x2_splat(255.)), f64x2_sub(one, alpha));
        let total = f64x2_add(bg, alpha);
        let mut rgba = put(f64x2_mul(total, f64x2_splat(255.)), 3);
        for c in 0..3 {
            let mut val = f64x2_splat(0.);
            for k in 0..4 {
                val = f64x2_add(val, f64x2_mul(colors[k][c], weights[k]));
            }
            rgba = v128_or(rgba, put(f64x2_div(f64x2_add(val, f64x2_mul(old_c[c], bg)), total), c as u32));
        }
        store(out, i, rgba, old, ok);
    }
}
