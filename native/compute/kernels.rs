// Single-threaded WASM instance. JavaScript fills the typed buffers after
// prepare, and obtains fresh views after any operation which may grow memory.
use std::cell::RefCell;
use std::f64::consts::PI;
mod sample;
use sample::Grid;

#[derive(Default)]
struct Buffers {
    grid: Vec<f32>,
    output: Vec<f32>,
    args: Vec<f64>,
    rgba: Vec<u8>,
}
thread_local! { static BUFFERS: RefCell<Buffers> = RefCell::default(); }

#[no_mangle]
pub extern "C" fn prepare(grid: usize, output: usize, args: usize, rgba: usize) {
    BUFFERS.with_borrow_mut(|b| {
        b.grid.resize(grid, 0.);
        b.output.resize(output, 0.);
        b.args.resize(args, 0.);
        b.rgba.resize(rgba, 0);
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
#[no_mangle]
pub extern "C" fn rgba_ptr() -> *const u8 {
    BUFFERS.with_borrow(|b| b.rgba.as_ptr())
}

#[no_mangle]
pub extern "C" fn diffuse(
    w: usize,
    h: usize,
    iterations: usize,
    rate: f64,
    nodata: f64,
) -> *const f32 {
    BUFFERS.with_borrow_mut(|b| {
        for _ in 0..iterations {
            b.output.copy_from_slice(&b.grid);
            for y in 0..h {
                for x in 0..w {
                    let i = y * w + x;
                    let a = b.grid[i] as f64;
                    if !a.is_finite() || a == nodata {
                        continue;
                    }
                    let mut transfer = |j: usize| {
                        let neighbor = b.grid[j] as f64;
                        if neighbor.is_finite() && neighbor != nodata {
                            let flux = (neighbor - a) * rate;
                            b.output[i] = (b.output[i] as f64 + flux) as f32;
                            b.output[j] = (b.output[j] as f64 - flux) as f32;
                        }
                    };
                    if x + 1 < w {
                        transfer(i + 1)
                    }
                    if y + 1 < h {
                        transfer(i + w)
                    }
                }
            }
            std::mem::swap(&mut b.grid, &mut b.output);
        }
        b.grid.as_ptr()
    })
}

type V3 = [f64; 3];
fn vector(lon: f64, lat: f64) -> V3 {
    let (lon, lat) = (lon.to_radians(), lat.to_radians());
    [lat.cos() * lon.cos(), lat.cos() * lon.sin(), lat.sin()]
}
fn dot(a: V3, b: V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
struct Plate {
    center: V3,
    axis: V3,
    c: f64,
    s: f64,
}
impl Plate {
    /// Rodrigues rotation by (axis, angle) as a matrix, built once per plate.
    fn matrix(&self) -> [V3; 3] {
        let [x, y, z] = self.axis;
        let (c, s, t) = (self.c, self.s, 1. - self.c);
        [
            [c + x * x * t, x * y * t - z * s, x * z * t + y * s],
            [y * x * t + z * s, c + y * y * t, y * z * t - x * s],
            [z * x * t - y * s, z * y * t + x * s, c + z * z * t],
        ]
    }
}
fn apply(m: &[V3; 3], p: V3) -> V3 {
    [dot(m[0], p), dot(m[1], p), dot(m[2], p)]
}

#[no_mangle]
pub extern "C" fn drift(w: usize, h: usize, nodata: f64) -> *const f32 {
    BUFFERS.with_borrow_mut(|b| {
        let bounds = b.args[..4].try_into().unwrap();
        let grid = Grid {
            v: &b.grid[..],
            w,
            h,
            b: bounds,
            missing: nodata,
        };
        let plates: Vec<_> = b.args[4..]
            .chunks_exact(5)
            .map(|p| {
                let plate = Plate {
                    center: vector(p[0], p[1]),
                    axis: vector(p[2], p[3]),
                    c: p[4].cos(),
                    s: p[4].sin(),
                };
                (plate.center, plate.matrix())
            })
            .collect();
        let [west, south, east, north] = bounds;
        // vector(lon, lat) per cell, with each column's and row's trigonometry computed once.
        let columns: Vec<(f64, f64)> = (0..w)
            .map(|x| {
                let lon = if east - west == 360. && x + 1 == w {
                    west
                } else {
                    west + x as f64 / (w - 1) as f64 * (east - west)
                };
                let lon = lon.to_radians();
                (lon.cos(), lon.sin())
            })
            .collect();
        for y in 0..h {
            let lat = (north - y as f64 / (h - 1) as f64 * (north - south)).to_radians();
            let (cos_lat, sin_lat) = (lat.cos(), lat.sin());
            for x in 0..w {
                let (cos_lon, sin_lon) = columns[x];
                let point = [cos_lat * cos_lon, cos_lat * sin_lon, sin_lat];
                // Choose the plate first and sample its source once.
                let mut best = f64::NEG_INFINITY;
                let mut chosen: Option<V3> = None;
                for (i, (center, m)) in plates.iter().enumerate() {
                    let source = apply(m, point);
                    let score = dot(source, *center);
                    if score <= best {
                        continue;
                    }
                    // Equal scores belong to the first plate in model order.
                    if plates.iter().enumerate().any(|(j, (c, _))| {
                        let other = dot(source, *c);
                        other > score || (j < i && other == score)
                    }) {
                        continue;
                    }
                    best = score;
                    chosen = Some(source);
                }
                let elevation = chosen.map_or(f64::NAN, |[sx, sy, sz]| {
                    grid.sample(
                        sy.atan2(sx).to_degrees(),
                        // Unit vector: sqrt(x² + y²) cannot overflow (hypot is slower and changed no output).
                        sz.atan2((sx * sx + sy * sy).sqrt()).to_degrees(),
                    )
                    .unwrap_or(f64::NAN)
                });
                b.output[y * w + x] = elevation as f32;
            }
        }
        b.output.as_ptr()
    })
}

/// Piecewise-linear elevation palette: stops of (metres above sea, r, g, b),
/// ascending. Same contract as `elevationColor` in src/terrain/palette.ts.
fn color(stops: &[f64], height: f64) -> V3 {
    let count = stops.len() / 4;
    let at = |i: usize| [stops[4 * i + 1], stops[4 * i + 2], stops[4 * i + 3]];
    if height <= stops[0] {
        return at(0);
    }
    for i in 1..count {
        let (low, high) = (stops[4 * (i - 1)], stops[4 * i]);
        if height <= high {
            let t = (height - low) / (high - low);
            let (a, b) = (at(i - 1), at(i));
            return std::array::from_fn(|c| a[c] + (b[c] - a[c]) * t);
        }
    }
    at(count - 1)
}
/// Hillshade with the contract of `hillshadeFactor` in src/terrain/hillshade.ts:
/// light = (east, north, up), unnormalised; slopes are rise over run in metres.
fn hillshade(light: &[f64], slope_east: f64, slope_north: f64) -> f64 {
    let shade = (light[2] - light[0] * slope_east - light[1] * slope_north)
        / (1. + slope_east * slope_east + slope_north * slope_north).sqrt();
    // max/min rather than clamp: clamp panics on reversed bounds and links float formatting.
    shade.max(light[3]).min(light[4])
}
/// args: bounds (4), hillshade (east, north, up, min, max, gradient), palette
/// stops (4 per stop), then `count` lon/lat pairs.
#[no_mangle]
pub extern "C" fn shade(
    w: usize,
    h: usize,
    nodata: f64,
    radius: f64,
    sea: f64,
    exaggeration: f64,
    hillshade_on: bool,
    count: usize,
    stops: usize,
) {
    BUFFERS.with_borrow_mut(|b| {
        let bounds: [f64; 4] = b.args[..4].try_into().unwrap();
        let light: [f64; 6] = b.args[4..10].try_into().unwrap();
        let palette = &b.args[10..10 + 4 * stops];
        let gradient = light[5] != 0.;
        let grid = Grid {
            v: &b.grid[..],
            w,
            h,
            b: bounds,
            missing: nodata,
        };
        let step = (bounds[2] - bounds[0]) / (w - 1) as f64;
        let step_lat = (bounds[3] - bounds[1]) / (h - 1) as f64;
        let metres = PI / 180. * radius;
        for (point, rgba) in b.args[10 + 4 * stops..]
            .chunks_exact(2)
            .zip(b.rgba.chunks_exact_mut(4))
            .take(count)
        {
            let (lon, lat) = (point[0], point[1]);
            let Some(height) = grid.sample(lon, lat) else {
                rgba.fill(0);
                continue;
            };
            let mut shade = 1.;
            if hillshade_on && height >= sea {
                let east_west = metres * lat.to_radians().cos().max(0.02);
                if gradient {
                    // Central differences, one-sided at the edge of coverage.
                    let slope = |low: Option<f64>, high: Option<f64>, run: f64| match (low, high) {
                        (Some(a), Some(b)) => (b - a) / (2. * run),
                        (Some(a), None) => (height - a) / run,
                        (None, Some(b)) => (b - height) / run,
                        (None, None) => 0.,
                    };
                    let se = slope(grid.sample(lon - step, lat), grid.sample(lon + step, lat), step * east_west);
                    let sn = slope(grid.sample(lon, lat - step_lat), grid.sample(lon, lat + step_lat), step_lat * metres);
                    shade = hillshade(&light, se * exaggeration, sn * exaggeration);
                } else if let (Some(west), Some(east)) =
                    (grid.sample(lon - step, lat), grid.sample(lon + step, lat))
                {
                    // Before 0.23: east-west slope only.
                    shade = hillshade(&light, (east - west) / (2. * step * east_west) * exaggeration, 0.);
                }
            }
            let rgb = color(palette, height - sea);
            for i in 0..3 {
                rgba[i] = (rgb[i] * shade).round_ties_even() as u8
            }
            rgba[3] = 255;
        }
    })
}
