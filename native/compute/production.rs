//! Body-fixed surface generation. The caller supplies one sin/cos pair per
//! longitude and latitude, keeping trig conventions identical across hosts.
use std::cell::RefCell;

#[derive(Default)]
struct Surface {
    angles: Vec<f64>,
    heights: Vec<f64>,
    positions: Vec<f32>,
    normals: Vec<f32>,
    indices: Vec<u32>,
}

thread_local! {static SURFACE: RefCell<Surface> = RefCell::default();}

#[no_mangle]
pub extern "C" fn allocate(n: usize) -> *mut f64 {
    assert!((12..=768).contains(&n) && n % 2 == 0);
    SURFACE.with_borrow_mut(|s| {
        let count = 2 + n * (n / 2 - 1);
        s.angles.resize(3 * n + 2, 0.);
        s.heights.resize(count, 0.);
        s.positions.resize(3 * count, 0.);
        s.normals.resize(3 * count, 0.);
        s.indices.resize(6 * (count - 2), 0);
        s.angles.as_mut_ptr()
    })
}

#[no_mangle]
pub extern "C" fn heights() -> *const f64 {
    SURFACE.with_borrow(|s| s.heights.as_ptr())
}
#[no_mangle]
pub extern "C" fn positions() -> *const f32 {
    SURFACE.with_borrow(|s| s.positions.as_ptr())
}
#[no_mangle]
pub extern "C" fn normals() -> *const f32 {
    SURFACE.with_borrow(|s| s.normals.as_ptr())
}
#[no_mangle]
pub extern "C" fn indices() -> *const u32 {
    SURFACE.with_borrow(|s| s.indices.as_ptr())
}

fn directions(angles: &[f64], mut visit: impl FnMut(usize, f64, f64, f64)) {
    let n = (angles.len() - 2) / 3;
    let mut index = 0;
    for j in 0..=n / 2 {
        let y = angles[2 * (n + j)];
        let r = angles[2 * (n + j) + 1];
        let len = if j == 0 || j == n / 2 { 1 } else { n };
        for i in 0..len {
            visit(index, r * angles[2 * i], y, r * angles[2 * i + 1]);
            index += 1;
        }
    }
}

#[inline]
fn axis(t: f64, factor: u32) -> ([u32; 2], [f64; 2]) {
    let base = t.floor();
    let u = t - base;
    let w = u * u * (3. - 2. * u);
    let a = (base as i32 as u32).wrapping_mul(factor);
    ([a, a.wrapping_add(factor)], [1. - w, w])
}
#[inline]
fn noise(x: f64, y: f64, z: f64, seed: u32) -> f64 {
    let (a, u) = axis(x, 73856093);
    let (b, v) = axis(y, 19349663);
    let (c, w) = axis(z, 83492791);
    let mut sum = 0.;
    for i in 0..8 {
        let (j, k, l) = (i & 1, (i >> 1) & 1, i >> 2);
        let mut h = seed ^ a[j] ^ b[k] ^ c[l];
        h = (h ^ (h >> 16)).wrapping_mul(0x7feb352d);
        h = (h ^ (h >> 15)).wrapping_mul(0x846ca68b);
        sum += ((h ^ (h >> 16)) as i32 as f64 / 2147483648.) * u[j] * v[k] * w[l];
    }
    sum
}
#[no_mangle]
pub extern "C" fn generate(seed: u32) {
    SURFACE.with_borrow_mut(|s| {
        directions(&s.angles, |i, x, y, z| {
            let (mut h, mut f, mut amp) = (-200., 2.35, 5200.);
            for j in 0..7 {
                h += noise(x * f, y * f, z * f, seed.wrapping_add(j)) * amp;
                f *= 2.09;
                amp *= 0.54;
            }
            s.heights[i] = h;
        });
    })
}

fn connect(n: usize, indices: &mut [u32]) {
    let rows = n / 2;
    let mut it = indices.chunks_exact_mut(3);
    for j in 0..rows {
        let upper = 1 + j.saturating_sub(1) * n;
        let lower = 1 + j * n;
        for i in 0..n {
            let next = if i + 1 == n { 0 } else { i + 1 };
            let c = if j + 1 == rows { lower } else { lower + i };
            if j != 0 {
                it.next().unwrap().copy_from_slice(&[
                    (upper + i) as u32,
                    c as u32,
                    (upper + next) as u32,
                ]);
            }
            if j + 1 != rows {
                let b = if j == 0 { 0 } else { upper + next };
                it.next()
                    .unwrap()
                    .copy_from_slice(&[b as u32, c as u32, (lower + next) as u32]);
            }
        }
    }
}

fn smooth(p: &[f32], indices: &[u32], normals: &mut [f32]) -> bool {
    normals.fill(0.);
    for face in indices.chunks_exact(3) {
        let (a, b, c) = (
            3 * face[0] as usize,
            3 * face[1] as usize,
            3 * face[2] as usize,
        );
        let diff = |i: usize, j: usize| p[i] as f64 - p[j] as f64;
        let (u, v, w) = (diff(b, a), diff(b + 1, a + 1), diff(b + 2, a + 2));
        let (l, m, k) = (diff(c, a), diff(c + 1, a + 1), diff(c + 2, a + 2));
        let (x, y, z) = (v * k - w * m, w * l - u * k, u * m - v * l);
        for t in [a, b, c] {
            normals[t] = (normals[t] as f64 + x) as f32;
            normals[t + 1] = (normals[t + 1] as f64 + y) as f32;
            normals[t + 2] = (normals[t + 2] as f64 + z) as f32;
        }
    }
    for normal in normals.chunks_exact_mut(3) {
        let (x, y, z) = (normal[0] as f64, normal[1] as f64, normal[2] as f64);
        let len = (x * x + y * y + z * z).sqrt();
        if len == 0. || !len.is_finite() {
            return false;
        }
        for v in normal {
            *v = (*v as f64 / len) as f32
        }
    }
    true
}

#[no_mangle]
pub extern "C" fn build(radius: f64, sea: f64, exaggeration: f64) -> f64 {
    SURFACE.with_borrow_mut(|s| {
        let mut extent = radius;
        directions(&s.angles, |i, x, y, z| {
            // Missing elevations stay marked as NaN and use the reference radius.
            let r = radius + exaggeration * (s.heights[i] - sea).max(0.);
            extent = extent.max(r);
            s.positions[i * 3..i * 3 + 3].copy_from_slice(&[
                (x * r) as f32,
                (y * r) as f32,
                (z * r) as f32,
            ]);
        });
        connect((s.angles.len() - 2) / 3, &mut s.indices);
        if !smooth(&s.positions, &s.indices, &mut s.normals) {
            return f64::NAN;
        }
        extent
    })
}
