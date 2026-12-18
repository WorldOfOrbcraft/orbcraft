// Comparison kernel for tools/perf/image-window-native.ts; not shipped.
// The same arithmetic as src/data/imageWindowRows.ts: double-precision weights,
// four premultiplied neighbours per tap, accumulated in the same order, then
// rounded like a Uint8ClampedArray store (half to even).
#![no_std]

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! { core::arch::wasm32::unreachable() }

extern crate alloc;
use alloc::vec::Vec;

struct Bump;
static mut HEAP: usize = 0;
unsafe impl core::alloc::GlobalAlloc for Bump {
    unsafe fn alloc(&self, layout: core::alloc::Layout) -> *mut u8 {
        if HEAP == 0 { HEAP = core::arch::wasm32::memory_size(0) * 65536 }
        let align = layout.align();
        let start = (HEAP + align - 1) & !(align - 1);
        let end = start + layout.size();
        let have = core::arch::wasm32::memory_size(0) * 65536;
        if end > have {
            let pages = (end - have + 65535) / 65536;
            if core::arch::wasm32::memory_grow(0, pages) == usize::MAX { return core::ptr::null_mut() }
        }
        HEAP = end;
        start as *mut u8
    }
    unsafe fn dealloc(&self, _: *mut u8, _: core::alloc::Layout) {}
}
#[global_allocator]
static ALLOC: Bump = Bump;

#[no_mangle]
pub extern "C" fn alloc(bytes: usize) -> *mut u8 {
    unsafe { alloc::alloc::alloc(core::alloc::Layout::from_size_align_unchecked(bytes.max(1), 16)) }
}

fn clamp_u8(x: f64) -> u8 {
    if !(x > 0.0) { return 0 }
    if x >= 255.0 { return 255 }
    let f = libm_floor(x);
    let d = x - f;
    let r = if d > 0.5 { f + 1.0 } else if d < 0.5 { f } else if (f as u32) & 1 == 1 { f + 1.0 } else { f };
    r as u8
}
fn libm_floor(x: f64) -> f64 { let t = x as i64 as f64; if t > x { t - 1.0 } else { t } }

/// `table[(row - row0) * columns + column]` is the byte offset of a tile in `atlas`, or u32::MAX when missing.
#[no_mangle]
pub unsafe extern "C" fn sample(
    out: *mut u8, atlas: *const u8, table: *const u32, row0: i32, table_rows: i32,
    tile_pixels: i32, pixel_degrees: f64, columns: i32, rows: i32,
    west: f64, south: f64, east: f64, north: f64, width: i32, height: i32,
) -> u32 {
    let t = tile_pixels as i64;
    let out_lon = (east - west) / width as f64;
    let out_lat = (north - south) / height as f64;
    let tx = (out_lon / pixel_degrees - 0.01).ceil_().max(1.0).min(4.0) as usize;
    let ty = (out_lat / pixel_degrees - 0.01).ceil_().max(1.0).min(4.0) as usize;
    let share = 1.0 / (tx * ty) as f64;
    let pixels = t * columns as i64;
    let max_y = t * rows as i64 - 1;
    let w = width as usize;
    let taps = w * tx * 2;
    let mut col = Vec::with_capacity(taps);
    let mut xs = Vec::with_capacity(taps);
    let mut weight = Vec::with_capacity(taps);
    for i in 0..w { for a in 0..tx {
        let lon = west + (i as f64 + (a as f64 + 0.5) / tx as f64) * out_lon;
        let gx = (lon + 180.0) / pixel_degrees - 0.5;
        let ix = libm_floor(gx);
        let fx = gx - ix;
        for dx in 0..2i64 {
            let u = ((ix as i64 + dx) % pixels + pixels) % pixels;
            let c = u / t;
            col.push(c as u32);
            xs.push((4 * (u - c * t)) as u32);
            weight.push(share * if dx == 1 { fx } else { 1.0 - fx });
        }
    }}
    let stride = tx * 2;
    let tile = |row: i64, c: u32| -> *const u8 {
        let r = row - row0 as i64;
        if r < 0 || r >= table_rows as i64 { return core::ptr::null() }
        let off = *table.add(r as usize * columns as usize + c as usize);
        if off == u32::MAX { core::ptr::null() } else { atlas.add(off as usize) }
    };
    let mut covered = 0u32;
    // Per line: top row index, bottom row index, byte offsets in the tile, fy.
    let mut lines: [(i64, i64, usize, usize, f64); 4] = [(0, 0, 0, 0, 0.0); 4];
    for j in 0..height as usize {
        let mut n = 0;
        for b in 0..ty {
            let lat = north - (j as f64 + (b as f64 + 0.5) / ty as f64) * out_lat;
            if lat > 90.0 || lat < -90.0 { continue }
            let gy = (90.0 - lat) / pixel_degrees - 0.5;
            let y0 = libm_floor(gy) as i64;
            let v = (y0).max(0).min(max_y);
            let v1 = (y0 + 1).max(0).min(max_y);
            let top = v / t;
            let bottom = v1 / t;
            lines[n] = (top, bottom, ((v - top * t) * t * 4) as usize, ((v1 - bottom * t) * t * 4) as usize, gy - y0 as f64);
            n += 1;
        }
        let o = out.add(j * w * 4);
        for i in 0..w {
            let (mut sr, mut sg, mut sb, mut sa) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
            for &(top, bottom, y, y1, fy) in lines[..n].iter() {
                let w0 = 1.0 - fy;
                let mut k = i * stride;
                while k < (i + 1) * stride {
                    for (row, yy, wy) in [(top, y, w0), (bottom, y1, fy)] {
                        for kk in [k, k + 1] {
                            let p = tile(row, col[kk]);
                            if !p.is_null() {
                                let q = p.add(yy + xs[kk] as usize);
                                let a = *q.add(3) as f64 * (weight[kk] * wy);
                                sr += *q as f64 * a; sg += *q.add(1) as f64 * a; sb += *q.add(2) as f64 * a; sa += a;
                            }
                        }
                    }
                    k += 2;
                }
            }
            if sa == 0.0 { continue }
            let p = o.add(i * 4);
            *p = clamp_u8(sr / sa); *p.add(1) = clamp_u8(sg / sa); *p.add(2) = clamp_u8(sb / sa);
            let alpha = clamp_u8(sa);
            *p.add(3) = alpha;
            if alpha != 0 { covered += 1 }
        }
    }
    covered
}

trait Ceil { fn ceil_(self) -> f64; }
impl Ceil for f64 { fn ceil_(self) -> f64 { let f = libm_floor(self); if f < self { f + 1.0 } else { f } } }
