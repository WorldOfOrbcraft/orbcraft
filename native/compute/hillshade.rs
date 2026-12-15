// Whole-grid hillshade (0.24.0), its own small crate so that the terrain shader (kernels.rs) does not carry it.
// Single-threaded WASM instance: JavaScript calls prepare, fills grid and args, then hillshade_grid.
use std::cell::RefCell;
use std::f64::consts::PI;
mod light;
use light::hillshade;

#[derive(Default)]
struct Buffers {
    grid: Vec<f32>,
    output: Vec<f32>,
    args: Vec<f64>,
}
thread_local! { static BUFFERS: RefCell<Buffers> = RefCell::default(); }

/// Sizes the buffers for `count` values and returns nothing; see grid_ptr and args_ptr.
#[no_mangle]
pub extern "C" fn prepare(count: usize) {
    BUFFERS.with_borrow_mut(|b| {
        b.grid.resize(count, 0.);
        b.output.resize(count, 0.);
        b.args.resize(10, 0.);
    });
}
#[no_mangle]
pub extern "C" fn grid_ptr() -> *const f32 {
    BUFFERS.with_borrow(|b| b.grid.as_ptr())
}
#[no_mangle]
pub extern "C" fn args_ptr() -> *const f64 {
    BUFFERS.with_borrow(|b| b.args.as_ptr())
}
/// Hillshade of a whole grid (0.24.0), the contract of `hillshadeGridInto` in
/// src/terrain/hillshade.ts operation for operation: args are bounds (4), then
/// hillshade (east, north, up, min, max, gradient). Nodes north to south;
/// `cell` reads them as pixel centres (`(x + .5) / w`), otherwise as nodes
/// spanning the bounds inclusively. With `wrap` the first and last columns are
/// neighbours across the seam (node: column 1 and w − 2, the seam column being
/// shared). Missing nodes (not finite or `nodata`) give NaN; a missing
/// neighbour makes that difference one-sided. The shade goes to `output`.
#[no_mangle]
pub extern "C" fn hillshade_grid(
    w: usize,
    h: usize,
    nodata: f64,
    radius: f64,
    exaggeration: f64,
    cell: bool,
    wrap: bool,
    min_cos: f64,
) -> *const f32 {
    BUFFERS.with_borrow_mut(|b| {
        let a = &b.args;
        let (west, south, east, north) = (a[0], a[1], a[2], a[3]);
        let light = [a[4], a[5], a[6], a[7], a[8], a[9]];
        let gradient = light[5] != 0.;
        let v = &b.grid[..];
        let valid = |x: f64| x.is_finite() && x != nodata;
        let at = |i: usize| -> Option<f64> {
            let x = v[i] as f64;
            if valid(x) { Some(x) } else { None }
        };
        let metres = radius * PI / 180.;
        let (columns, rows) = if cell { (w as f64, h as f64) } else { ((w - 1) as f64, (h - 1) as f64) };
        let dy = (north - south) * metres / rows;
        let (west_of_first, east_of_last) = if cell { (w - 1, 0) } else { (w - 2, 1) };
        for y in 0..h {
            let lat = if cell {
                north - (y as f64 + 0.5) / h as f64 * (north - south)
            } else {
                north - y as f64 / rows * (north - south)
            };
            let dx = (east - west) * metres * (lat * PI / 180.).cos().max(min_cos) / columns;
            let row = y * w;
            for x in 0..w {
                let i = row + x;
                let Some(height) = at(i) else {
                    b.output[i] = f32::NAN;
                    continue;
                };
                let west_x = if x > 0 { Some(x - 1) } else if wrap { Some(west_of_first) } else { None };
                let east_x = if x + 1 < w { Some(x + 1) } else if wrap { Some(east_of_last) } else { None };
                let left = west_x.and_then(|k| at(row + k));
                let right = east_x.and_then(|k| at(row + k));
                let slope = |low: Option<f64>, high: Option<f64>, run: f64| match (low, high) {
                    (Some(a), Some(c)) => (c - a) / (2. * run),
                    (Some(a), None) => (height - a) / run,
                    (None, Some(c)) => (c - height) / run,
                    (None, None) => 0.,
                };
                let shade = if gradient {
                    let up = if y > 0 { at(i - w) } else { None };
                    let down = if y + 1 < h { at(i + w) } else { None };
                    let mut se = slope(left, right, dx);
                    let mut sn = slope(down, up, dy);
                    if exaggeration != 1. {
                        se *= exaggeration;
                        sn *= exaggeration;
                    }
                    hillshade(&light, se, sn)
                } else if let (Some(a), Some(c)) = (left, right) {
                    // Before 0.23: east-west slope only, both neighbours needed.
                    hillshade(&light, (c - a) / (2. * dx) * exaggeration, 0.)
                } else {
                    1.
                };
                b.output[i] = shade as f32;
            }
        }
        b.output.as_ptr()
    })
}
