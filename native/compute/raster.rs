//! CPU/offline renderer. A clip owns one instance and uploads its mesh once.
use std::cell::RefCell;

/// Lighting and sky contract shared with the WebGL2 preview (`src/production/light.ts`).
/// The order is part of the contract; `tests/unit/production-light.spec.ts` reads it back.
pub const LIGHT: [f64; 26] = [
    -0.68, 0.44, 0.586, // 0..3 sun direction (view space, unnormalised)
    0.13, 1.03, // 3..5 ambient, diffuse gain on sqrt(sun)
    85., 149., 218., // 5..8 rim colour (sRGB 0..255)
    0.13, 0.87, 3., // 8..11 rim base, rim sun gain, rim falloff power
    -0.382, 0.247, 0.89, // 11..14 glint direction
    60., 90., 1.5, // 14..17 glint exponent, glint gain, blue/red water ratio
    3., 7., 17., // 17..20 sky base colour
    10., 32., 64., // 20..23 halo colour
    18., // 23 halo falloff
    6500000., 35., // 24..26 star hash threshold, star base brightness (plus hash & 127)
];
const SUN: [f64; 3] = [LIGHT[0], LIGHT[1], LIGHT[2]];
const GLINT: [f64; 3] = [LIGHT[11], LIGHT[12], LIGHT[13]];

#[no_mangle]
pub extern "C" fn light() -> *const f64 {
    LIGHT.as_ptr()
}
#[no_mangle]
pub extern "C" fn light_len() -> usize {
    LIGHT.len()
}

/// Integer hash of the WebGL2 sky shader: `seed ^ (x + y * width)` then a two-round mixer.
#[inline]
pub fn star_hash(seed: u32, x: u32, y: u32, width: u32) -> u32 {
    let mut h = seed ^ x.wrapping_add(y.wrapping_mul(width));
    h = (h ^ (h >> 16)).wrapping_mul(0x7feb352d);
    h = (h ^ (h >> 15)).wrapping_mul(0x846ca68b);
    h ^ (h >> 16)
}
#[no_mangle]
pub extern "C" fn star(seed: u32, x: u32, y: u32, width: u32) -> u32 {
    star_hash(seed, x, y, width)
}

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

fn space(out: &mut [u8], w: usize, h: usize, r: f64, seed: u32) {
    let [br, bg, bb] = [LIGHT[17], LIGHT[18], LIGHT[19]];
    let [gr, gg, gb] = [LIGHT[20], LIGHT[21], LIGHT[22]];
    let (threshold, base) = (LIGHT[24] as u32, LIGHT[25]);
    let inv = 1. / r;
    for (y, row) in out.chunks_exact_mut(w * 4).enumerate() {
        let v = (y as f64 - h as f64 * 0.5) * inv;
        for (x, pixel) in row.chunks_exact_mut(4).enumerate() {
            let hash = star_hash(seed, x as u32, y as u32, w as u32);
            let u = (x as f64 - w as f64 * 0.5) * inv;
            let glow = 1. / (1. + LIGHT[23] * (u * u + v * v - 1.).abs());
            let star = if hash < threshold {
                base + (hash & 127) as f64
            } else {
                0.
            };
            pixel.copy_from_slice(&[
                channel(br + star + glow * gr),
                channel(bg + star + glow * gg),
                channel(bb + star + glow * gb),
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
            let sun = (SUN[0] * x + SUN[1] * y + SUN[2] * front).max(0.);
            let shade = LIGHT[3] + LIGHT[4] * sun.sqrt();
            let rim = (1. - depth as f64 / radius).max(0.).powi(LIGHT[10] as i32)
                * (LIGHT[8] + LIGHT[9] * sun);
            let color = |j: usize| self.colors[t + j] as f64;
            let glint = if color(2) > color(0) * LIGHT[16] {
                LIGHT[15]
                    * (GLINT[0] * x + GLINT[1] * y + GLINT[2] * front)
                        .max(0.)
                        .powi(LIGHT[14] as i32)
            } else {
                0.
            };
            self.light[i] = [
                (color(0) * shade + rim * LIGHT[5] + glint) as f32,
                (color(1) * shade + rim * LIGHT[6] + glint) as f32,
                (color(2) * shade + rim * LIGHT[7] + glint) as f32,
            ];
        }
    }

    /// Clear the depth buffer only inside the planet's screen square; outside it nothing is drawn.
    fn clear_depth(&mut self, radius: f64) {
        let (w, h) = (self.width, self.height);
        let r = radius.ceil() as usize + 2;
        let (cx, cy) = (w / 2, h / 2);
        let (x0, x1) = (cx.saturating_sub(r), (cx + r + 1).min(w));
        let (y0, y1) = (cy.saturating_sub(r), (cy + r + 1).min(h));
        for y in y0..y1 {
            self.depth[y * w + x0..y * w + x1].fill(f32::NEG_INFINITY);
        }
    }

    fn draw(&mut self) {
        let (width, height) = (self.width, self.height);
        let (depth, pixels) = (&mut self.depth[..], &mut self.pixels[..]);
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
            let right = width.min(x0.max(x1).max(x2).ceil() as usize);
            let top = y0.min(y1).min(y2) as usize;
            let bottom = height.min(y0.max(y1).max(y2).ceil() as usize);
            if left >= right || top >= bottom {
                continue;
            }
            let (ca, cb, cc) = (self.light[a], self.light[b], self.light[c]);
            // Barycentrics are affine in x: u = u0 + du*x, v = v0 + dv*x, w = 1 - u - v.
            let inv = 1. / area;
            let (du, dv) = (ey * inv, -dy * inv);
            let dw = -du - dv;
            let recip = [1. / du, 1. / dv, 1. / dw];
            // Plane equations: attribute = A0 + u (A1 - A0) + v (A2 - A0), affine in x per row.
            let attr = |k: usize| -> (f64, f64, f64) {
                let (a0, a1, a2) = if k == 3 {
                    (z0, z1, z2)
                } else {
                    (ca[k] as f64, cb[k] as f64, cc[k] as f64)
                };
                (a0, a1 - a0, a2 - a0)
            };
            let planes = [attr(0), attr(1), attr(2), attr(3)];
            let slope = planes.map(|(_, eu, ev)| du * eu + dv * ev);
            for y in top..bottom {
                let ry = y as f64 + 0.5 - y0;
                // Value at x = -0.5 - x0 + 0.5 = pixel 0 centre offset.
                let rx = 0.5 - x0;
                let u0 = (rx * ey - ry * ex) * inv;
                let v0 = (ry * dx - rx * dy) * inv;
                let w0 = 1. - u0 - v0;
                // Intersect the three half-planes analytically (widened by 1e-6 px against rounding);
                // the per-pixel test below still decides coverage, so the span only skips sure misses.
                let (mut lo, mut hi) = (left as f64, right as f64 - 1.);
                for (k, (e0, de)) in [(u0, du), (v0, dv), (w0, dw)].into_iter().enumerate() {
                    let t = (-1e-7 - e0) * recip[k];
                    if de > 0. {
                        lo = lo.max(t - 1e-6);
                    } else if de < 0. {
                        hi = hi.min(t + 1e-6);
                    } else if e0 < -1e-7 {
                        hi = -1.;
                    }
                }
                if !(lo <= hi) {
                    continue;
                }
                let (xs, xe) = (lo.ceil() as usize, (hi.floor() as usize + 1).min(right));
                let row = y * width;
                let base = planes.map(|(a0, eu, ev)| a0 + u0 * eu + v0 * ev);
                for x in xs..xe {
                    let xf = x as f64;
                    let u = u0 + du * xf;
                    let v = v0 + dv * xf;
                    let w = 1. - u - v;
                    if u >= -1e-7 && v >= -1e-7 && w >= -1e-7 {
                        let i = row + x;
                        let z = base[3] + slope[3] * xf;
                        // SAFETY: x < right <= width and y < bottom <= height bound i.
                        let d = unsafe { depth.get_unchecked_mut(i) };
                        if z > *d as f64 {
                            *d = z as f32;
                            let dst = unsafe { pixels.get_unchecked_mut(4 * i..4 * i + 4) };
                            dst[0] = channel(base[0] + slope[0] * xf);
                            dst[1] = channel(base[1] + slope[1] * xf);
                            dst[2] = channel(base[2] + slope[2] * xf);
                            dst[3] = 255;
                        }
                    }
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
        s.clear_depth(radius);
        s.draw();
        s.pixels.as_ptr()
    })
}
