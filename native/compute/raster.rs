//! CPU/offline renderer. A clip owns one instance and uploads its mesh once.
use std::cell::RefCell;

#[derive(Default)]
struct Raster {
    width: usize,
    height: usize,
    positions: Vec<f32>,
    normals: Vec<f32>,
    colors: Vec<u8>,
    indices: Vec<u32>,
    projected: Vec<[f32; 3]>,
    light: Vec<[f32; 3]>,
    depth: Vec<f32>,
    pixels: Vec<u8>,
    sky: Vec<u8>,
    sky_key: Option<(f64, u32)>,
}
thread_local! {static FRAME: RefCell<Raster> = RefCell::default();}

#[no_mangle]
pub extern "C" fn allocate(w: usize, h: usize, count: usize, indices: usize) {
    assert!(w <= 4096 && h <= 4096 && count <= 300000 && indices <= 1800000);
    FRAME.with_borrow_mut(|s| {
        s.width = w;
        s.height = h;
        s.positions.resize(count * 3, 0.);
        s.normals.resize(count * 3, 0.);
        s.colors.resize(count * 3, 0);
        s.indices.resize(indices, 0);
        s.projected.resize(count, [0.; 3]);
        s.light.resize(count, [0.; 3]);
        s.depth.resize(w * h, 0.);
        s.pixels.resize(w * h * 4, 0);
        s.sky_key = None;
    })
}
#[no_mangle]
pub extern "C" fn positions() -> *const f32 {
    FRAME.with_borrow(|s| s.positions.as_ptr())
}
#[no_mangle]
pub extern "C" fn normals() -> *const f32 {
    FRAME.with_borrow(|s| s.normals.as_ptr())
}
#[no_mangle]
pub extern "C" fn colors() -> *const u8 {
    FRAME.with_borrow(|s| s.colors.as_ptr())
}
#[no_mangle]
pub extern "C" fn indices() -> *const u32 {
    FRAME.with_borrow(|s| s.indices.as_ptr())
}

#[inline]
fn channel(v: f64) -> u8 {
    v.round_ties_even() as u8
}

fn space(out: &mut [u8], w: usize, h: usize, r: f64, mut state: u32) {
    for (y, row) in out.chunks_exact_mut(w * 4).enumerate() {
        let v = (y as f64 - h as f64 * 0.5) / r;
        for (x, pixel) in row.chunks_exact_mut(4).enumerate() {
            state = state.wrapping_mul(1664525).wrapping_add(1013904223);
            let u = (x as f64 - w as f64 * 0.5) / r;
            let glow = 1. / (1. + 18. * (u * u + v * v - 1.).abs());
            let star = if state < 6500000 {
                35. + (state & 127) as f64
            } else {
                0.
            };
            pixel.copy_from_slice(&[
                channel(3. + star + glow * 10.),
                channel(7. + star + glow * 32.),
                channel(17. + star + glow * 64.),
                255,
            ]);
        }
    }
}

impl Raster {
    fn project(&mut self, a: f64, b: f64, c: f64, d: f64, radius: f64, scale: f64) {
        for i in 0..self.projected.len() {
            let t = 3 * i;
            let p = |j: usize| self.positions[t + j] as f64;
            let n = |j: usize| self.normals[t + j] as f64;
            let z = b * p(0) + a * p(2);
            let nz = b * n(0) + a * n(2);
            let (x, y, front) = (a * n(0) - b * n(2), c * n(1) - d * nz, d * n(1) + c * nz);
            let depth = (scale * (d * p(1) + c * z)) as f32;
            self.projected[i] = [
                (self.width as f64 * 0.5 + scale * (a * p(0) - b * p(2))) as f32,
                (self.height as f64 * 0.5 - scale * (c * p(1) - d * z)) as f32,
                depth,
            ];
            let sun = (-0.68 * x + 0.44 * y + 0.586 * front).max(0.);
            let shade = 0.13 + 1.03 * sun.sqrt();
            let rim = (1. - depth as f64 / radius).max(0.).powi(3) * (0.13 + 0.87 * sun);
            let color = |j: usize| self.colors[t + j] as f64;
            let glint = if color(2) > color(0) * 1.5 {
                90. * (-0.382 * x + 0.247 * y + 0.89 * front).max(0.).powi(60)
            } else {
                0.
            };
            self.light[i] = [
                (color(0) * shade + rim * 85. + glint) as f32,
                (color(1) * shade + rim * 149. + glint) as f32,
                (color(2) * shade + rim * 218. + glint) as f32,
            ];
        }
    }

    fn draw(&mut self) {
        self.depth.fill(f32::NEG_INFINITY);
        for tri in self.indices.chunks_exact(3) {
            let (a, b, c) = (tri[0] as usize, tri[1] as usize, tri[2] as usize);
            let [x0, y0, z0] = self.projected[a].map(f64::from);
            let [x1, y1, z1] = self.projected[b].map(f64::from);
            let [x2, y2, z2] = self.projected[c].map(f64::from);
            let (dx, dy, ex, ey) = (x1 - x0, y1 - y0, x2 - x0, y2 - y0);
            let area = dx * ey - dy * ex;
            if area >= 0. {
                continue;
            }
            let left = x0.min(x1).min(x2) as usize;
            let right = self.width.min(x0.max(x1).max(x2).ceil() as usize);
            let top = y0.min(y1).min(y2) as usize;
            let bottom = self.height.min(y0.max(y1).max(y2).ceil() as usize);
            let (ca, cb, cc) = (self.light[a], self.light[b], self.light[c]);
            for y in top..bottom {
                let ry = y as f64 + 0.5 - y0;
                for x in left..right {
                    let rx = x as f64 + 0.5 - x0;
                    let u = (rx * ey - ry * ex) / area;
                    let v = (ry * dx - rx * dy) / area;
                    let w = 1. - u - v;
                    if u < -1e-7 || v < -1e-7 || w < -1e-7 {
                        continue;
                    }
                    let i = y * self.width + x;
                    let z = w * z0 + u * z1 + v * z2;
                    if z <= self.depth[i] as f64 {
                        continue;
                    }
                    self.depth[i] = z as f32;
                    let dst = &mut self.pixels[4 * i..4 * i + 4];
                    for j in 0..3 {
                        dst[j] = channel(w * ca[j] as f64 + u * cb[j] as f64 + v * cc[j] as f64)
                    }
                    dst[3] = 255;
                }
            }
        }
    }
}

#[no_mangle]
pub extern "C" fn render(
    a: f64,
    b: f64,
    c: f64,
    d: f64,
    radius: f64,
    scale: f64,
    seed: u32,
    background: u32,
) -> *const u8 {
    FRAME.with_borrow_mut(|s| {
        match background {
            0 => s.pixels.fill(0),
            1 => space(&mut s.pixels, s.width, s.height, radius, seed),
            _ => {
                if s.sky_key != Some((radius, seed)) {
                    s.sky.resize(s.pixels.len(), 0);
                    space(&mut s.sky, s.width, s.height, radius, seed);
                    s.sky_key = Some((radius, seed));
                }
                s.pixels.copy_from_slice(&s.sky);
            }
        }
        s.project(a, b, c, d, radius, scale);
        s.draw();
        s.pixels.as_ptr()
    })
}
