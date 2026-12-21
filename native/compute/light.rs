// The hillshade formula of every Rust kernel (`shade` in kernels.rs, `hillshade_grid` in hillshade.rs): the contract
// of `hillshadeShade` in src/terrain/hillshade.ts.
#![allow(dead_code)]

/// light = (east, north, up, min, max, …), unnormalised; slopes are rise over run in metres.
#[inline]
pub fn hillshade(light: &[f64], slope_east: f64, slope_north: f64) -> f64 {
    let shade = (light[2] - light[0] * slope_east - light[1] * slope_north)
        / (1. + slope_east * slope_east + slope_north * slope_north).sqrt();
    // max/min rather than clamp: clamp panics on reversed bounds and links float formatting.
    shade.max(light[3]).min(light[4])
}

/// Central difference within coverage, one-sided at the edge, flat if isolated.
#[inline]
pub fn slope(height: f64, low: Option<f64>, high: Option<f64>, run: f64) -> f64 {
    match (low, high) {
        (Some(a), Some(b)) => (b - a) / (2. * run),
        (Some(a), None) => (height - a) / run,
        (None, Some(b)) => (b - height) / run,
        (None, None) => 0.,
    }
}
