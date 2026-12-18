// Batched substeps of the seismic surface-wave field of the planet-force simulation: the substep loop of
// `createSeismicField().step` (src/simulation/planetForces/seismic.ts) including the sources that fire between
// substeps and the closing row smoothing of velocity and displacement, operation for operation in Float64 with the
// Float32 stores of the TypeScript fields, so w and wt after a call are bit-identical to the TypeScript reference
// (tests/unit/seismic-native.spec.ts compares every word). The source queue, the substep count, the rest check, the
// shake field and snapshots stay in TypeScript.
//
// Calls are stateless: JavaScript reserves the slots a call needs (reserve may grow memory, so it takes views only
// after the last reserve), copies w, wt, the per-row constants and the sources due in this call, runs `step` and
// copies w and wt out. Interleaved fields of different bodies therefore never see each other's state.
// w and wt stay Float32 in memory; each substep widens every displacement row once into a ring of three Float64
// rows (with the row's wrap-around on both sides), so the stencil needs no conversions and no wrap branches and the
// velocity and displacement updates of a row run in one pass.
// docs/seismic-native.md has the layout and the timings.
use std::cell::RefCell;

const SLOTS: usize = 6;
thread_local! { static SLOT: RefCell<[Vec<u64>; SLOTS]> = RefCell::new(Default::default()); }

/// Room for `bytes` bytes in `slot`, 8-byte aligned; returns its address. Slots only grow.
#[no_mangle]
pub extern "C" fn reserve(slot: usize, bytes: usize) -> *mut u8 {
    SLOT.with_borrow_mut(|s| {
        let words = bytes.div_ceil(8).max(1);
        if s[slot].len() < words {
            s[slot].resize(words, 0);
        }
        s[slot].as_mut_ptr() as *mut u8
    })
}

fn ptr<T>(slot: usize) -> *mut T {
    SLOT.with_borrow_mut(|s| s[slot].as_mut_ptr() as *mut T)
}

// slots
const PARAMS: usize = 0;
const ROWS: usize = 1;
const W_: usize = 2;
const WT: usize = 3;
const SOURCES: usize = 4;
const RING: usize = 5;

// parameter block (Float64): inputs, then results from 10
const P_W: usize = 0;
const P_H: usize = 1;
const P_SUBSTEPS: usize = 2;
const P_DT: usize = 3;
const P_KEEP: usize = 4;
const P_CLOCK: usize = 5;
const P_SOURCES: usize = 6;
const R_PEAK: usize = 10;
const R_FIRED: usize = 11;
const R_CLOCK: usize = 12;
pub const PARAM_WORDS: usize = 16;

/// Per-row constants: stride, cE, cNorth, cSouth and the smoothing weight, H words each.
struct Rows {
    stride: *const f64,
    c_e: *const f64,
    c_n: *const f64,
    c_s: *const f64,
    smooth: *const f64,
}

/// Rounds to Float32 and back (exact for values that are already Float32): the store of a Float32Array element.
#[inline(always)]
fn f32r(v: f64) -> f32 { v as f32 }

/// Copies row y of w into `buf` as Float64 with its wrap-around: buf[pad + x] = w[row + x], and `k` cells of the
/// row's other end on each side.
#[allow(unused_assignments, unused_mut)]
unsafe fn load_row(w: *const f32, row: usize, w_: usize, k: usize, pad: usize, buf: *mut f64) {
    let at = buf.add(pad);
    let mut x = 0;
    #[cfg(target_arch = "wasm32")]
    { x = w_ & !3; lanes::widen(w.add(row), at, x); }
    while x < w_ { *at.add(x) = *w.add(row + x) as f64; x += 1; }
    for j in 1..=k { *at.sub(j) = *at.add(w_ - j); }
    for j in 0..k { *at.add(w_ + j) = *at.add(j); }
}

/// Cells [x0, x1) of row `row`: new velocity from the old displacement (rows c, up, dn: this row with wrap, the row
/// above and below, all Float64 from `pad`), then the new displacement. Returns the peak |velocity| folded in.
#[inline(always)]
unsafe fn cells(x0: usize, x1: usize, row: usize, k: usize, c: *const f64, up: *const f64, dn: *const f64,
                w: *mut f32, wt: *mut f32, co: &Coef, mut peak: f64) -> f64 {
    for x in x0..x1 {
        let f = *c.add(x);
        let mut lap = co.e2 * ((*c.add(x + k) + *c.sub(k).add(x)) - 2. * f);
        if co.north { lap += co.cn * (*up.add(x) - f); }
        if co.south { lap += co.cs * (*dn.add(x) - f); }
        let vel = *wt.add(row + x) as f64 * co.keep + co.dt * lap;
        let v = if vel == vel { vel as f32 } else { 0. };
        *wt.add(row + x) = v;
        let v = v as f64;
        *w.add(row + x) = (f + co.dt * v) as f32;
        let a = if v < 0. { -v } else { v };
        if a > peak { peak = a; }
    }
    peak
}

struct Coef { e2: f64, cn: f64, cs: f64, keep: f64, dt: f64, north: bool, south: bool }

/// One substep (seismic.ts `substep`). The old displacement of rows y - 1, y and y + 1 sits in a ring of three
/// Float64 rows, so each row's velocity and displacement update run in one pass: the velocity of cell i reads only old
/// displacements and the displacement update of cell i only its own new velocity, as in the two TypeScript passes.
#[allow(unused_assignments, unused_mut)]
unsafe fn substep(w_: usize, h_: usize, rows: &Rows, w: *mut f32, wt: *mut f32, keep: f64, dt: f64, ring: *mut f64, pad: usize) -> f64 {
    let span = w_ + 2 * pad;
    let buf = |r: usize| ring.add((r % 3) * span);
    let k_of = |y: usize| *rows.stride.add(y) as usize;
    load_row(w, 0, w_, k_of(0), pad, buf(0));
    if h_ > 1 { load_row(w, w_, w_, k_of(1), pad, buf(1)); }
    let mut peak = 0.;
    for y in 0..h_ {
        let row = y * w_;
        let k = k_of(y);
        let co = Coef { e2: *rows.c_e.add(y), cn: *rows.c_n.add(y), cs: *rows.c_s.add(y), keep, dt, north: y > 0, south: y + 1 < h_ };
        let c = buf(y).add(pad) as *const f64;
        let up = if y > 0 { buf(y + 2).add(pad) as *const f64 } else { c };
        let dn = if y + 1 < h_ { buf(y + 1).add(pad) as *const f64 } else { c };
        let mut x = 0;
        #[cfg(target_arch = "wasm32")]
        {
            x = w_ & !3;
            peak = lanes::cells(x, row, k, c, up, dn, w, wt, &co, peak);
        }
        peak = cells(x, w_, row, k, c, up, dn, w, wt, &co, peak);
        // row y - 1 is no longer needed: its buffer takes row y + 2
        if y + 2 < h_ { load_row(w, (y + 2) * w_, w_, k_of(y + 2), pad, buf(y + 2)); }
    }
    peak
}

/// grid.ts `smoothReducedRows` without a bed (scale 1): every flux from the values before the row changes.
unsafe fn smooth(w_: usize, h_: usize, rows: &Rows, field: *mut f32) {
    for y in 0..h_ {
        if *rows.stride.add(y) <= 1. { continue; }
        let wgt = *rows.smooth.add(y);
        let (row, last) = (y * w_, y * w_ + w_ - 1);
        let flux = |a: usize, b: usize| wgt * (*field.add(a) as f64 - *field.add(b) as f64);
        let first = flux(last, row);
        let mut carry = first;
        for i in row..last {
            let f = flux(i, i + 1);
            *field.add(i) = f32r(*field.add(i) as f64 + (carry - f));
            carry = f;
        }
        *field.add(last) = f32r(*field.add(last) as f64 + (carry - first));
    }
}

// ---- two cells per vector (WebAssembly SIMD, f64x2). Each lane does the scalar operations in the same order; the
// Float32 rounding is a demote and promote, round to nearest like Math.fround; the ternaries are bit selects on the
// same comparisons. A host without SIMD fails to compile the module and keeps the TypeScript path.
#[cfg(target_arch = "wasm32")]
mod lanes {
    use core::arch::wasm32::*;

    #[inline(always)]
    unsafe fn ld(p: *const f32) -> v128 { f64x2_promote_low_f32x4(v128_load64_zero(p as *const u64)) }
    #[inline(always)]
    unsafe fn ld64(p: *const f64) -> v128 { v128_load(p as *const v128) }
    #[inline(always)]
    unsafe fn st(p: *mut f32, v: v128) { v128_store64_lane::<0>(f32x4_demote_f64x2_zero(v), p as *mut u64) }

    /// Cells [0, x1) of a row, x1 a multiple of 4 (see the scalar `cells`).
    #[target_feature(enable = "simd128")]
    pub unsafe fn cells(x1: usize, row: usize, k: usize, c: *const f64, up: *const f64, dn: *const f64,
                        w: *mut f32, wt: *mut f32, co: &super::Coef, peak: f64) -> f64 {
        let (e2v, cnv, csv, keepv, dtv, two) = (f64x2_splat(co.e2), f64x2_splat(co.cn), f64x2_splat(co.cs), f64x2_splat(co.keep), f64x2_splat(co.dt), f64x2_splat(2.));
        let zero = f64x2_splat(0.);
        let mut pk = [f64x2_splat(peak), f64x2_splat(peak)];
        let mut x = 0;
        while x < x1 {
            let mut f = [zero; 2];
            let mut lap = [zero; 2];
            for q in 0..2 {
                let j = x + 2 * q;
                f[q] = ld64(c.add(j));
                lap[q] = f64x2_mul(e2v, f64x2_sub(f64x2_add(ld64(c.add(j + k)), ld64(c.sub(k).add(j))), f64x2_mul(two, f[q])));
            }
            if co.north {
                for q in 0..2 { lap[q] = f64x2_add(lap[q], f64x2_mul(cnv, f64x2_sub(ld64(up.add(x + 2 * q)), f[q]))); }
            }
            if co.south {
                for q in 0..2 { lap[q] = f64x2_add(lap[q], f64x2_mul(csv, f64x2_sub(ld64(dn.add(x + 2 * q)), f[q]))); }
            }
            for q in 0..2 {
                let i = row + x + 2 * q;
                let vel = f64x2_add(f64x2_mul(ld(wt.add(i)), keepv), f64x2_mul(dtv, lap[q]));
                let v32 = f32x4_demote_f64x2_zero(v128_and(vel, f64x2_eq(vel, vel)));
                v128_store64_lane::<0>(v32, wt.add(i) as *mut u64);
                let v = f64x2_promote_low_f32x4(v32);
                st(w.add(i), f64x2_add(f[q], f64x2_mul(dtv, v)));
                let av = v128_bitselect(f64x2_neg(v), v, f64x2_lt(v, zero));
                pk[q] = v128_bitselect(av, pk[q], f64x2_gt(av, pk[q]));
            }
            x += 4;
        }
        let mut peak = peak;
        for q in 0..2 {
            for l in [f64x2_extract_lane::<0>(pk[q]), f64x2_extract_lane::<1>(pk[q])] {
                if l > peak { peak = l; }
            }
        }
        peak
    }

    /// Float32 at `from` to Float64 at `to`, n a multiple of 4.
    #[target_feature(enable = "simd128")]
    pub unsafe fn widen(from: *const f32, to: *mut f64, n: usize) {
        let mut i = 0;
        while i < n {
            let v = v128_load(from.add(i) as *const v128);
            v128_store(to.add(i) as *mut v128, f64x2_promote_low_f32x4(v));
            v128_store(to.add(i + 2) as *mut v128, f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(v, v)));
            i += 4;
        }
    }

}

/// Runs the substeps of one `step` call (seismic.ts): before each substep the clock advances by dt and the due
/// sources (slot 4, [cell, time, dv] in queue order) add their velocity; after the last, wt and then w are smoothed
/// along reduced rows. Writes the last substep's peak |velocity|, the number of sources fired and the clock.
#[no_mangle]
pub extern "C" fn step() {
    unsafe {
        let p = std::slice::from_raw_parts_mut(ptr::<f64>(PARAMS), PARAM_WORDS);
        let (w_, h_) = (p[P_W] as usize, p[P_H] as usize);
        let n = w_ * h_;
        let r = ptr::<f64>(ROWS) as *const f64;
        let rows = Rows { stride: r, c_e: r.add(h_), c_n: r.add(2 * h_), c_s: r.add(3 * h_), smooth: r.add(4 * h_) };
        let (w, wt) = (ptr::<f32>(W_), ptr::<f32>(WT));
        let src = ptr::<f64>(SOURCES) as *const f64;
        let count = p[P_SOURCES] as usize;
        let (substeps, dt, keep) = (p[P_SUBSTEPS] as usize, p[P_DT], p[P_KEEP]);
        let mut clock = p[P_CLOCK];
        // ring of three Float64 rows, each padded on both sides by the largest stride (1..=W / 2, checked by the
        // caller) for the wrap-around; reserved by the caller as 3 (2 W + 4) words, so step allocates nothing
        let mut pad = 0;
        for y in 0..h_ { pad = pad.max(*rows.stride.add(y) as usize); }
        pad = (pad + 1) & !1;
        let ring = ptr::<f64>(RING);
        let (mut fired, mut peak) = (0usize, 0.);
        for _ in 0..substeps {
            clock += dt;
            while fired < count && *src.add(3 * fired + 1) <= clock {
                let i = *src.add(3 * fired) as usize;
                if i < n { *wt.add(i) = f32r(*wt.add(i) as f64 + *src.add(3 * fired + 2)); }
                fired += 1;
            }
            peak = substep(w_, h_, &rows, w, wt, keep, dt, ring, pad);
        }
        smooth(w_, h_, &rows, wt);
        smooth(w_, h_, &rows, w);
        p[R_PEAK] = peak;
        p[R_FIRED] = fired as f64;
        p[R_CLOCK] = clock;
    }
}
