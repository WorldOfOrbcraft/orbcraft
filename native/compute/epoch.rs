// Palaeo-terrain epochs (PALEOMAP, PaleoMIST): node grid to cell centres, open-sea flood fill and whole-planet
// shaded colouring, operation for operation the contract of `terrainCells`, `paintEpochCells` and
// `shadeTerrainCells` (src/terrain/epochs.ts, src/terrain/terrainDetail.ts). Palettes, light, basin colour and
// bounds arrive as data; nothing about a particular style is compiled in.
//
// Single-threaded WASM instance. JavaScript reserves every slot it needs (reserve may grow memory, so pointers are
// read only after the last reserve), writes the inputs, then calls cells, ocean and paint in that order. Slots keep
// their capacity between calls, so repeated paints at one size allocate nothing.
use std::cell::RefCell;
use std::f64::consts::PI;

/// `hillshadeShade` (src/terrain/hillshade.ts) with JavaScript's Math.min/Math.max: a NaN operand gives NaN
/// (light.rs clamps a NaN shade to its bounds instead, so a NaN light or bound would colour differently).
#[inline(always)]
fn hillshade(light: &[f64], slope_east: f64, slope_north: f64) -> f64 {
    let shade = (light[2] - light[0] * slope_east - light[1] * slope_north)
        / (1. + slope_east * slope_east + slope_north * slope_north).sqrt();
    let low = if shade > light[3] { shade } else if shade.is_nan() || light[3].is_nan() { f64::NAN } else { light[3] };
    if low < light[4] { low } else if low.is_nan() || light[4].is_nan() { f64::NAN } else { light[4] }
}

/// 0 nodes a, 1 nodes b, 2 cell elevations (f32), 3 cell ice (f32), 4 ocean mask (u8),
/// 5 flood queue (u32) then RGBA pixels, 6 f64 arguments, 7 seed cell indices (u32).
const SLOTS: usize = 8;
thread_local! { static SLOT: RefCell<[Vec<u64>; SLOTS]> = RefCell::new(Default::default()); }

/// Room for `bytes` bytes in `slot`, 8-byte aligned; returns its address.
#[no_mangle]
pub extern "C" fn reserve(slot: usize, bytes: usize) -> *mut u8 {
    SLOT.with_borrow_mut(|s| {
        let words = (bytes + 7) / 8;
        if s[slot].len() < words {
            s[slot].resize(words, 0);
        }
        s[slot].as_mut_ptr() as *mut u8
    })
}
/// Release every slot (the instance keeps its grown linear memory; JavaScript drops the instance to return it).
#[no_mangle]
pub extern "C" fn release() {
    SLOT.with_borrow_mut(|s| {
        for v in s.iter_mut() {
            *v = Vec::new();
        }
    })
}

unsafe fn view<T>(v: &mut Vec<u64>, n: usize) -> &'static mut [T] {
    std::slice::from_raw_parts_mut(v.as_mut_ptr() as *mut T, n)
}

/// `terrainCells`: `w` × `h` nodes (seam-inclusive, north first) in `planes` planes (1: elevation; 2: elevation then
/// ice thickness) of i16 (`float` false) or f32, a and b blended by `mix` unless `same`; cell elevations minus
/// `water_offset` into slot 2, ice (≥ 0, NaN kept) into slot 3. Float64 arithmetic in the TypeScript order.
#[no_mangle]
pub extern "C" fn cells(w: usize, h: usize, float: bool, planes: usize, same: bool, mix: f64, water_offset: f64) {
    SLOT.with_borrow_mut(|s| unsafe {
        let nodes = w * h;
        let (cols, rows) = (w - 1, h - 1);
        let size = cols * rows;
        let (a_raw, rest) = s.split_at_mut(1);
        let (b_raw, rest) = rest.split_at_mut(1);
        let (e_raw, rest) = rest.split_at_mut(1);
        let elevations: &mut [f32] = view(&mut e_raw[0], size);
        let ice: &mut [f32] = if planes == 2 { view(&mut rest[0], size) } else { &mut [] };
        let total = nodes * planes;
        let (fa, fb, ia, ib): (&[f32], &[f32], &[i16], &[i16]) = if float {
            let a: &[f32] = view(&mut a_raw[0], total);
            let b: &[f32] = if same { a } else { view(&mut b_raw[0], total) };
            (a, b, &[], &[])
        } else {
            let a: &[i16] = view(&mut a_raw[0], total);
            let b: &[i16] = if same { a } else { view(&mut b_raw[0], total) };
            (&[], &[], a, b)
        };
        let blend_only = same || mix == 0.;
        // Monomorphic inner loops per encoding.
        macro_rules! run {
            ($a:expr, $b:expr) => {{
                let (a, b) = ($a, $b);
                let sample = |f: &[_], i: usize| -> f64 {
                    let v = |k: usize| *f.get_unchecked(k) as f64;
                    (v(i) + v(i + 1) + v(i + w) + v(i + w + 1)) * 0.25
                };
                let blend = |j: usize| -> f64 {
                    let left = sample(a, j);
                    if blend_only { left } else { left + (sample(b, j) - left) * mix }
                };
                let mut i = 0;
                for y in 0..rows {
                    for _ in 0..cols {
                        let j = i + y;
                        *elevations.get_unchecked_mut(i) = (blend(j) - water_offset) as f32;
                        if planes == 2 {
                            let v = blend(j + nodes);
                            // Math.max(0, v): NaN stays NaN, −0 becomes +0.
                            *ice.get_unchecked_mut(i) = if v > 0. { v as f32 } else if v.is_nan() { f32::NAN } else { 0. };
                        }
                        i += 1;
                    }
                }
            }};
        }
        if float { run!(fa, fb) } else { run!(ia, ib) }
    })
}

/// Open sea: elevation < 0 and (no ice or ice < 1). With `seeds` ≥ 0 seed cells (slot 7) only cells 4-connected to
/// them, wrapping east-west, as `floodFill`; otherwise every open cell. Writes slot 4, returns the number of sea cells.
#[no_mangle]
pub extern "C" fn ocean(w: usize, h: usize, has_ice: bool, seeds: isize) -> usize {
    SLOT.with_borrow_mut(|s| unsafe {
        let count = w * h;
        let elevations: &[f32] = view(&mut s[2], count);
        let ice: &[f32] = if has_ice { view(&mut s[3], count) } else { &[] };
        let open = |i: usize| elevations[i] < 0. && (!has_ice || ice[i] < 1.);
        let seed_list: Vec<u32> = if seeds >= 0 { view::<u32>(&mut s[7], seeds as usize).to_vec() } else { Vec::new() };
        let mask: &mut [u8] = view(&mut s[4], count);
        if seeds < 0 {
            let mut n = 0;
            for i in 0..count {
                let o = open(i);
                mask[i] = o as u8;
                n += o as usize;
            }
            return n;
        }
        mask.fill(0);
        let queue: &mut [u32] = view(&mut s[5], count);
        let (mut head, mut tail) = (0usize, 0usize);
        let visit = |i: usize, mask: &mut [u8], queue: &mut [u32], tail: &mut usize| {
            if mask[i] == 0 && open(i) {
                mask[i] = 1;
                queue[*tail] = i as u32;
                *tail += 1;
            }
        };
        for &seed in &seed_list {
            if (seed as usize) < count {
                visit(seed as usize, mask, queue, &mut tail);
            }
        }
        while head < tail {
            let i = queue[head] as usize;
            head += 1;
            let x = i % w;
            if x > 0 { visit(i - 1, mask, queue, &mut tail) } else { visit(i + w - 1, mask, queue, &mut tail) }
            if x + 1 < w { visit(i + 1, mask, queue, &mut tail) } else { visit(i + 1 - w, mask, queue, &mut tail) }
            if i >= w { visit(i - w, mask, queue, &mut tail) }
            if i + w < count { visit(i + w, mask, queue, &mut tail) }
        }
        tail
    })
}

/// Math.max(0, Math.min(255, v)) stored in a Uint8Array: NaN 0, truncation toward zero, which is exactly Rust's
/// saturating float-to-integer cast (one i32.trunc_sat_f64_u and a minimum).
#[inline(always)]
fn byte(v: f64) -> u8 {
    v as u8
}

/// `writePaletteRgb` with clamping and the Uint8Array store, as one little-endian RGBA word (alpha 255).
#[inline(always)]
unsafe fn palette(stops: &[f64], value: f64, shade: f64) -> u32 {
    let n = stops.len();
    let st = |k: usize| *stops.get_unchecked(k);
    let mut end = 0;
    if value > st(0) {
        end = 4;
        while end < n && value > st(end) {
            end += 4;
        }
    }
    let (r, g, b);
    if end > 0 && end < n {
        let start = end - 4;
        let weight = (value - st(start)) / (st(end) - st(start));
        r = st(start + 1) + (st(end + 1) - st(start + 1)) * weight;
        g = st(start + 2) + (st(end + 2) - st(start + 2)) * weight;
        b = st(start + 3) + (st(end + 3) - st(start + 3)) * weight;
    } else {
        let k = if end == 0 { 0 } else { n - 4 };
        r = st(k + 1);
        g = st(k + 2);
        b = st(k + 3);
    }
    rgba(r * shade, g * shade, b * shade)
}
#[inline(always)]
fn rgba(r: f64, g: f64, b: f64) -> u32 {
    byte(r) as u32 | (byte(g) as u32) << 8 | (byte(b) as u32) << 16 | 0xff00_0000
}

/// `shadeTerrainCells`: cell-registered hillshade (as `hillshadeGridInto` with no no-data value, `cell` true) and
/// colour of `w` × `h` cells from slots 2–4 into RGBA slot 5. Arguments (slot 6): bounds (4), radius, exaggeration,
/// minimum cos latitude, light (east, north, up, min, max, gradient), basin rgb (3), then the stop counts of the
/// land, sea and ice palettes followed by their packed stops. Non-finite cells stay transparent black.
#[no_mangle]
pub extern "C" fn paint(w: usize, h: usize, has_ice: bool, wrap: bool) {
    SLOT.with_borrow_mut(|s| unsafe {
        let count = w * h;
        let args: &[f64] = {
            let head: &[f64] = view(&mut s[6], 19);
            let total = 19 + 4 * (head[16] + head[17] + head[18]) as usize;
            view(&mut s[6], total)
        };
        let elevations: &[f32] = view(&mut s[2], count);
        let ice: &[f32] = if has_ice { view(&mut s[3], count) } else { &[] };
        let mask: &[u8] = view(&mut s[4], count);
        let pixels: &mut [u32] = view(&mut s[5], count);
        let (west, south, east, north) = (args[0], args[1], args[2], args[3]);
        let (radius, exaggeration, min_cos) = (args[4], args[5], args[6]);
        let light = &args[7..13];
        let gradient = light[5] != 0.;
        let basin = [args[13], args[14], args[15]];
        let (nl, ns) = (4 * args[16] as usize, 4 * args[17] as usize);
        let land = &args[19..19 + nl];
        let sea = &args[19 + nl..19 + nl + ns];
        let frozen = &args[19 + nl + ns..];
        let metres = radius * PI / 180.;
        let dy = (north - south) * metres / h as f64;
        let e = |i: usize| *elevations.get_unchecked(i) as f64;
        for y in 0..h {
            let lat = north - (y as f64 + 0.5) / h as f64 * (north - south);
            let dx = (east - west) * metres * (lat * PI / 180.).cos().max(min_cos) / w as f64;
            let row = y * w;
            for x in 0..w {
                let i = row + x;
                let height = e(i);
                if !height.is_finite() {
                    *pixels.get_unchecked_mut(i) = 0;
                    continue;
                }
                let west_x = if x > 0 { x - 1 } else if wrap { w - 1 } else { usize::MAX };
                let east_x = if x + 1 < w { x + 1 } else if wrap { 0 } else { usize::MAX };
                let left = if west_x != usize::MAX { e(row + west_x) } else { f64::NAN };
                let right = if east_x != usize::MAX { e(row + east_x) } else { f64::NAN };
                let (has_left, has_right) = (left.is_finite(), right.is_finite());
                let shade = if gradient {
                    let up = if y > 0 { e(i - w) } else { f64::NAN };
                    let down = if y + 1 < h { e(i + w) } else { f64::NAN };
                    let (has_up, has_down) = (up.is_finite(), down.is_finite());
                    let mut se = if has_left && has_right { (right - left) / (2. * dx) } else if has_left { (height - left) / dx } else if has_right { (right - height) / dx } else { 0. };
                    let mut sn = if has_down && has_up { (up - down) / (2. * dy) } else if has_down { (height - down) / dy } else if has_up { (up - height) / dy } else { 0. };
                    if exaggeration != 1. {
                        se *= exaggeration;
                        sn *= exaggeration;
                    }
                    hillshade(light, se, sn)
                } else if has_left && has_right {
                    hillshade(light, (right - left) / (2. * dx) * exaggeration, 0.)
                } else {
                    1.
                };
                *pixels.get_unchecked_mut(i) = if has_ice && *ice.get_unchecked(i) >= 1. {
                    palette(frozen, *ice.get_unchecked(i) as f64, shade)
                } else if *mask.get_unchecked(i) != 0 {
                    palette(sea, height, shade)
                } else if height < 0. {
                    rgba(basin[0] * shade, basin[1] * shade, basin[2] * shade)
                } else {
                    palette(land, height, shade)
                };
            }
        }
    })
}
