// The one Rust grid sampler. Contract shared with `sampleElevation` in
// src/terrain/grid.ts and `gridUV` in src/three/material.ts: nodes span the
// bounds inclusively, a longitude outside them shifts by whole turns toward the
// bounds' centre, outside coverage is None, and bilinear needs four valid nodes
// (finite and not the no-data value). Checked by tests/unit/raster-contract.spec.ts.
#![allow(dead_code)]

pub struct Grid<'a, T> {
    pub w: usize,
    pub h: usize,
    pub b: [f64; 4],
    pub missing: f64,
    pub v: &'a [T],
}

impl<T: Copy + Into<f64>> Grid<'_, T> {
    #[inline]
    pub fn valid(&self, value: f64) -> bool {
        value.is_finite() && value != self.missing
    }
    /// Fractional column and row of a body-fixed point, or None outside coverage.
    #[inline]
    pub fn xy(&self, lon: f64, lat: f64) -> Option<(f64, f64)> {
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
    #[inline]
    pub fn corners(&self, x: f64, y: f64) -> [f64; 4] {
        let i = x as usize;
        let j = y as usize * self.w;
        let k = x.ceil() as usize;
        let l = y.ceil() as usize * self.w;
        [self.v[j + i].into(), self.v[j + k].into(), self.v[l + i].into(), self.v[l + k].into()]
    }
    #[inline]
    pub fn bilinear(&self, x: f64, y: f64) -> Option<f64> {
        let [a, b, c, d] = self.corners(x, y);
        if !(self.valid(a) && self.valid(b) && self.valid(c) && self.valid(d)) {
            return None;
        }
        let u = x.fract();
        let v = y.fract();
        Some((a * (1. - u) + b * u) * (1. - v) + (c * (1. - u) + d * u) * v)
    }
    #[inline]
    pub fn nearest(&self, x: f64, y: f64) -> Option<f64> {
        let value: f64 = self.v[y.round() as usize * self.w + x.round() as usize].into();
        if self.valid(value) { Some(value) } else { None }
    }
    #[inline]
    pub fn sample(&self, lon: f64, lat: f64) -> Option<f64> {
        let (x, y) = self.xy(lon, lat)?;
        self.bilinear(x, y)
    }
}

/// Periodic power-of-two square within a packed mip chain. Unlike a geographic
/// Grid, both axes wrap and all texels are defined. Use the difference form
/// of the interpolant to match the procedural texture evaluator in TypeScript.
#[inline(always)]
pub fn periodic_tile(data: &[f32], offset: usize, side: i32, x: f64, y: f64) -> f64 {
    debug_assert!(side > 0 && (side & (side - 1)) == 0);
    let (xf, yf) = (x.floor(), y.floor());
    let (tx, ty, mask) = (x - xf, y - yf, side - 1);
    let (x0, x1) = ((xf as i32 & mask) as usize, ((xf + 1.) as i32 & mask) as usize);
    let row = |p: f64| offset + (p as i32 & mask) as usize * side as usize;
    let (y0, y1) = (row(yf), row(yf + 1.));
    let (a, b) = (data[y0 + x0] as f64, data[y0 + x1] as f64);
    let (c, d) = (data[y1 + x0] as f64, data[y1 + x1] as f64);
    a + (b - a) * tx + (c - a + (a - b - c + d) * tx) * ty
}

/// 0.30: the sampler on two lanes (WebAssembly SIMD, f64x2), for crates built with simd128 (native/build.ts `simd`).
/// Each lane does the scalar method's operations in the same order (IEEE add, sub, mul, div, floor and trunc are
/// exact per lane, and there is no fused multiply-add), and the same comparisons decide coverage and validity, so a
/// lane is the scalar result to the bit. Grid reads stay per lane, and only for lanes inside coverage.
#[cfg(target_feature = "simd128")]
pub mod lanes {
    use super::Grid;
    use core::arch::wasm32::*;

    /// Rust's `f64::fract` on two lanes: x − trunc(x).
    #[inline(always)]
    pub fn fract(x: v128) -> v128 {
        f64x2_sub(x, f64x2_trunc(x))
    }

    impl Grid<'_, f64> {
        /// `xy` on two lanes: fractional columns, rows, and the lanes inside coverage (all ones).
        #[inline(always)]
        pub fn xy2(&self, lon: v128, lat: v128) -> (v128, v128, v128) {
            let [w, s, e, n] = self.b;
            let inside = v128_and(f64x2_ge(lon, f64x2_splat(w)), f64x2_le(lon, f64x2_splat(e)));
            let turns = f64x2_floor(f64x2_add(f64x2_div(f64x2_sub(f64x2_splat((w + e) / 2.), lon), f64x2_splat(360.)), f64x2_splat(0.5)));
            let x = v128_bitselect(lon, f64x2_add(lon, f64x2_mul(f64x2_splat(360.), turns)), inside);
            let out = v128_or(
                v128_or(f64x2_lt(x, f64x2_splat(w)), f64x2_gt(x, f64x2_splat(e))),
                v128_or(f64x2_lt(lat, f64x2_splat(s)), f64x2_gt(lat, f64x2_splat(n))),
            );
            let fx = f64x2_mul(f64x2_div(f64x2_sub(x, f64x2_splat(w)), f64x2_splat(e - w)), f64x2_splat((self.w - 1) as f64));
            let fy = f64x2_mul(f64x2_div(f64x2_sub(f64x2_splat(n), lat), f64x2_splat(n - s)), f64x2_splat((self.h - 1) as f64));
            (fx, fy, v128_not(out))
        }
        /// `corners` of the lanes in `ok` (zeros elsewhere, never read).
        #[inline(always)]
        pub fn corners2(&self, x: v128, y: v128, ok: v128) -> [v128; 4] {
            let a = if i64x2_extract_lane::<0>(ok) != 0 { self.corners(f64x2_extract_lane::<0>(x), f64x2_extract_lane::<0>(y)) } else { [0.; 4] };
            let b = if i64x2_extract_lane::<1>(ok) != 0 { self.corners(f64x2_extract_lane::<1>(x), f64x2_extract_lane::<1>(y)) } else { [0.; 4] };
            [f64x2(a[0], b[0]), f64x2(a[1], b[1]), f64x2(a[2], b[2]), f64x2(a[3], b[3])]
        }
        /// `valid` on two lanes: finite (|v| < ∞, false for NaN) and not the no-data value.
        #[inline(always)]
        pub fn valid2(&self, v: v128) -> v128 {
            v128_and(f64x2_lt(f64x2_abs(v), f64x2_splat(f64::INFINITY)), f64x2_ne(v, f64x2_splat(self.missing)))
        }
        /// `bilinear` of the lanes in `ok`: the values and the lanes whose four corners are valid.
        #[inline(always)]
        pub fn bilinear2(&self, x: v128, y: v128, ok: v128) -> (v128, v128) {
            let [a, b, c, d] = self.corners2(x, y, ok);
            let ok = v128_and(ok, v128_and(v128_and(self.valid2(a), self.valid2(b)), v128_and(self.valid2(c), self.valid2(d))));
            let (u, v, one) = (fract(x), fract(y), f64x2_splat(1.));
            let (iu, iv) = (f64x2_sub(one, u), f64x2_sub(one, v));
            let top = f64x2_add(f64x2_mul(a, iu), f64x2_mul(b, u));
            let bottom = f64x2_add(f64x2_mul(c, iu), f64x2_mul(d, u));
            (f64x2_add(f64x2_mul(top, iv), f64x2_mul(bottom, v)), ok)
        }
    }
}
