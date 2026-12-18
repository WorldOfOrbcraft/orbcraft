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
