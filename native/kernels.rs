// Single-threaded WASM instance. JavaScript fills the typed buffers after
// prepare, and obtains fresh views after any operation which may grow memory.
use std::cell::RefCell;
use std::f64::consts::PI;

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

struct Raster<'a> {
    values: &'a [f32],
    w: usize,
    h: usize,
    bounds: [f64; 4],
    nodata: f64,
}
impl Raster<'_> {
    fn sample(&self, mut lon: f64, lat: f64) -> Option<f64> {
        let [west, south, east, north] = self.bounds;
        if lon < west || lon > east {
            lon += 360. * ((((west + east) / 2. - lon) / 360.) + 0.5).floor();
        }
        if lon < west || lon > east || lat < south || lat > north {
            return None;
        }
        let x = (lon - west) / (east - west) * (self.w - 1) as f64;
        let y = (north - lat) / (north - south) * (self.h - 1) as f64;
        let (left, right, top, bottom) = (
            x.floor() as usize,
            x.ceil() as usize,
            y.floor() as usize,
            y.ceil() as usize,
        );
        let [a, b, c, d] = [
            top * self.w + left,
            top * self.w + right,
            bottom * self.w + left,
            bottom * self.w + right,
        ]
        .map(|i| self.values[i] as f64);
        if [a, b, c, d]
            .iter()
            .any(|v| !v.is_finite() || *v == self.nodata)
        {
            return None;
        }
        let (tx, ty) = (x - left as f64, y - top as f64);
        Some((a * (1. - tx) + b * tx) * (1. - ty) + (c * (1. - tx) + d * tx) * ty)
    }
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
    fn inverse(&self, p: V3) -> V3 {
        let [x, y, z] = self.axis;
        let cross = [
            y * p[2] - z * p[1],
            z * p[0] - x * p[2],
            x * p[1] - y * p[0],
        ];
        let d = dot(self.axis, p) * (1. - self.c);
        std::array::from_fn(|i| p[i] * self.c + cross[i] * self.s + self.axis[i] * d)
    }
}

#[no_mangle]
pub extern "C" fn drift(w: usize, h: usize, nodata: f64) -> *const f32 {
    BUFFERS.with_borrow_mut(|b| {
        let bounds = b.args[..4].try_into().unwrap();
        let grid = Raster {
            values: &b.grid,
            w,
            h,
            bounds,
            nodata,
        };
        let plates: Vec<_> = b.args[4..]
            .chunks_exact(5)
            .map(|p| Plate {
                center: vector(p[0], p[1]),
                axis: vector(p[2], p[3]),
                c: p[4].cos(),
                s: p[4].sin(),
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
                for (i, p) in plates.iter().enumerate() {
                    let source = p.inverse(point);
                    let score = dot(source, p.center);
                    if score <= best {
                        continue;
                    }
                    // Equal scores belong to the first plate in model order.
                    if plates.iter().enumerate().any(|(j, q)| {
                        let other = dot(source, q.center);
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
                        sz.atan2(sx.hypot(sy)).to_degrees(),
                    )
                    .unwrap_or(f64::NAN)
                });
                b.output[y * w + x] = elevation as f32;
            }
        }
        b.output.as_ptr()
    })
}

const COLORS: [(f64, [f64; 3]); 8] = [
    (-6000., [8., 26., 52.]),
    (-2000., [20., 70., 103.]),
    (-1., [55., 123., 151.]),
    (0., [91., 135., 95.]),
    (600., [129., 151., 100.]),
    (1800., [151., 129., 95.]),
    (3500., [177., 165., 145.]),
    (6000., [237., 237., 227.]),
];
fn color(height: f64) -> V3 {
    if height <= COLORS[0].0 {
        return COLORS[0].1;
    }
    for pair in COLORS.windows(2) {
        let [(low, a), (high, b)] = [pair[0], pair[1]];
        if height <= high {
            let t = (height - low) / (high - low);
            return std::array::from_fn(|i| a[i] + (b[i] - a[i]) * t);
        }
    }
    COLORS.last().unwrap().1
}
#[no_mangle]
pub extern "C" fn shade(
    w: usize,
    h: usize,
    nodata: f64,
    radius: f64,
    sea: f64,
    exaggeration: f64,
    hillshade: bool,
    count: usize,
) {
    BUFFERS.with_borrow_mut(|b| {
        let bounds = b.args[..4].try_into().unwrap();
        let grid = Raster {
            values: &b.grid,
            w,
            h,
            bounds,
            nodata,
        };
        let step = (bounds[2] - bounds[0]) / (w - 1) as f64;
        for (point, rgba) in b.args[4..]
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
            if hillshade && height >= sea {
                if let (Some(west), Some(east)) =
                    (grid.sample(lon - step, lat), grid.sample(lon + step, lat))
                {
                    let distance =
                        2. * step * PI / 180. * radius * lat.to_radians().cos().max(0.02);
                    let slope = (east - west) / distance * exaggeration;
                    shade = ((1. - slope) / (1. + slope * slope).sqrt()).clamp(0.5, 1.25);
                }
            }
            let rgb = color(height - sea);
            for i in 0..3 {
                rgba[i] = (rgb[i] * shade).round_ties_even() as u8
            }
            rgba[3] = 255;
        }
    })
}
