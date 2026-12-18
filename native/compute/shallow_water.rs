// Batched substeps of the shallow fluid layer of the planet-force simulation: the CFL-limited substep loop of
// `createFluidLayer().step` (src/simulation/planetForces/fluid.ts), operation for operation in Float64 with Float32
// stores where the TypeScript keeps Float32Array fields (u, v, the face fluxes, the crests), so the state after a call
// is bit-identical to the TypeScript reference (tests/unit/shallow-water-native.spec.ts compares every word).
// The rest state, the surface output, the rest check and snapshots stay in TypeScript.
//
// Calls are stateless except for the bed and its crests: JavaScript reserves the slots a call needs (reserve may grow
// memory, so it takes views only after the last reserve), copies the state, forcing and per-row constants in, runs
// `step` and copies h, u and v out. The bed is copied and its crests recomputed here only when the caller says the
// bed (or the layer using the instance) changed, so interleaved layers of different bodies each pay one bed copy
// when they take turns and never see each other's state. docs/shallow-water-native.md has the layout and timings.
use std::cell::RefCell;

const SLOTS: usize = 15;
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
const H_: usize = 2;
const U_: usize = 3;
const V_: usize = 4;
const BED: usize = 5;
const CREST: usize = 6;
const P_: usize = 7;
const TE: usize = 8;
const TN: usize = 9;
const FU: usize = 10;
const FV: usize = 11;
const OUT: usize = 12;
const ME: usize = 13;
const MN: usize = 14;

// parameter block (Float64): inputs, then results from 20
const P_W: usize = 0;
const P_H: usize = 1;
const P_SECONDS: usize = 2;
const P_MAX_SUBSTEPS: usize = 3;
const P_DT_MAX: usize = 4;
const P_G: usize = 5;
const P_RHO: usize = 6;
const P_CD: usize = 7;
const P_LIN: usize = 8;
const P_ROTATE: usize = 9;
const P_INV_SPAN: usize = 10;
const P_NORTH_M: usize = 11;
const P_HAS_P: usize = 12;
const P_HAS_TE: usize = 13;
const P_HAS_TN: usize = 14;
const P_CRESTS: usize = 15;
const R_DONE: usize = 20;
const R_SUBSTEPS: usize = 21;
const R_UMAX: usize = 22;
const R_DT_MAX: usize = 23;
const R_SPEED: usize = 24;
pub const PARAM_WORDS: usize = 32;

const DRY_M: f64 = 1e-3;
const CFL: f64 = 0.7;

/// `a < b ? a : b` (the Coriolis pair weight; masses are never NaN or -0).
#[inline(always)]
fn lesser(a: f64, b: f64) -> f64 { if a < b { a } else { b } }

/// `Math.max` (NaN if either is NaN).
#[inline(always)]
fn js_max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() { f64::NAN } else if a > b { a } else { b }
}

struct Grid {
    w: usize,
    h: usize,
    stride: *const f64,
    dx_e: *const f64,
    c_s: *const f64,
    c_n: *const f64,
    mean_cos: *const f64,
    f_face: *const f64,
    face_cos: *const f64,
}

struct Fields {
    h: *mut f64,
    // Float32 fields widened once per call (exact): u and v keep Float32 values, rounded at every store.
    u: *mut f64,
    v: *mut f64,
    bed: *const f64,
    crest: *const f64,
    p: *const f64,
    te: *const f64,
    tn: *const f64,
    /// Flux of each east and north face (Float64, as the TypeScript holds it before its Float32 store), then the
    /// limited flux.
    fe: *mut f64,
    fnn: *mut f64,
    /// Limiter of each cell: the share of its outgoing fluxes it can pay.
    lim: *mut f64,
    /// Coriolis face masses (cosine x depth over the crest, 0 when dry) of the state a substep starts from.
    me: *mut f64,
    mn: *mut f64,
}

struct Physics {
    g: f64,
    rho: f64,
    cd: f64,
    lin: f64,
    rotate: bool,
    north_m: f64,
    inv_span: f64,
}

/// Crest of each east face: the highest bed between i and i + stride (fluid.ts `updateCrests`).
unsafe fn crests(gr: &Grid, bed: *const f64, crest: *mut f64) {
    let w = gr.w;
    for y in 0..gr.h {
        let row = y * w;
        let k = *gr.stride.add(y) as usize;
        for x in 0..w {
            let mut m = *bed.add(row + x);
            for j in 1..=k {
                let b = *bed.add(row + (x + j) % w);
                if b > m { m = b; }
            }
            *crest.add(row + x) = m;
        }
    }
}

/// Coriolis face masses of the current state (fluid.ts `faceMasses`).
unsafe fn face_masses(gr: &Grid, f: &Fields) {
    let w = gr.w;
    let (h, bed) = (f.h, f.bed);
    for y in 0..gr.h {
        let row = y * w;
        let k = *gr.stride.add(y) as usize;
        let mc = *gr.mean_cos.add(y);
        let fc = *gr.face_cos.add(y);
        let mut x0 = 0;
        #[cfg(target_arch = "wasm32")]
        {
            x0 = (w - k) & !1;
            lanes::masses(row, k, w, x0, y > 0, mc, fc, f);
        }
        for x in x0..w {
            let i = row + x;
            let e = if x + k < w { i + k } else { i + k - w };
            let si = *bed.add(i) + *h.add(i);
            let se = *bed.add(e) + *h.add(e);
            let top = (if si > se { si } else { se }) - *f.crest.add(i);
            *f.me.add(i) = if top > DRY_M { mc * top } else { 0. };
            if y == 0 { *f.mn.add(i) = 0.; continue; }
            let j = i - w;
            let bi = *bed.add(i);
            let bj = *bed.add(j);
            let sj = bj + *h.add(j);
            let tn = (if si > sj { si } else { sj }) - (if bi > bj { bi } else { bj });
            *f.mn.add(i) = if tn > DRY_M { fc * tn } else { 0. };
        }
    }
}

// The TypeScript substep scatters: each face adds to the outflow of the cell it drains and moves water between its
// two cells, in face order. Here every face is computed independently (velocity and flux), and every cell then gathers
// its outflow and its new depth from its four faces in exactly the order the scatter would have applied them, so the
// sums round the same way. Two facts make that exact: IEEE addition is commutative (a cell's two east contributions
// may come in either order), and adding a zero (a face the TypeScript skips) leaves any value other than -0 unchanged;
// outflows and depths are never -0 (they start at +0 and x - x rounds to +0). Without the scatter the passes have no
// store-to-load chains and no data-dependent branches on the flow direction.

/// Velocity and flux of the east face of cell i (to e); returns the face's contribution to umax.
#[inline(always)]
unsafe fn east_face(i: usize, e: usize, below: usize, dt: f64, dx: f64, fnf: f64, fsf: f64, f: &Fields, ph: &Physics) -> f64 {
    let (h, u, v) = (f.h, f.u, f.v);
    let bi = *f.bed.add(i);
    let be = *f.bed.add(e);
    let si = bi + *h.add(i);
    let se = be + *h.add(e);
    let bf = *f.crest.add(i);
    let top = (if si > se { si } else { se }) - bf;
    let mut acc = -ph.g * (se - si) / dx;
    if !f.p.is_null() { acc -= (*f.p.add(e) - *f.p.add(i)) / (ph.rho * dx); }
    if ph.rotate {
        // energy-neutral pairs (fluid.ts header); `below` is 0 on the last row (no north face to the south)
        let (me, mn) = (f.me, f.mn);
        let ma = *me.add(i);
        let (mi, mee) = (*mn.add(i), *mn.add(e));
        let mut cor = fnf * (*v.add(i) * lesser(ma, mi) + *v.add(e) * lesser(ma, mee));
        if below != 0 {
            let (mi2, me2) = (*mn.add(i + below), *mn.add(e + below));
            cor += fsf * (*v.add(i + below) * lesser(ma, mi2) + *v.add(e + below) * lesser(ma, me2));
        }
        acc += 0.25 * cor / ma;
    }
    let hf = if top > 0.1 { top } else { 0.1 };
    if !f.te.is_null() { acc += 0.5 * (*f.te.add(i) + *f.te.add(e)) / (ph.rho * hf); }
    let mut un = *u.add(i) + dt * acc;
    let damp = 1. + dt * ph.lin;
    let kd = dt * ph.cd / top;
    un = 2. * un / (damp + (damp * damp + 4. * kd * (if un < 0. { -un } else { un })).sqrt());
    let up = (if un > 0. { si } else { se }) - bf;
    let wet = !(top <= DRY_M) && !(up <= DRY_M) && un == un;
    let flux = un * up;
    *u.add(i) = if wet { un as f32 as f64 } else { 0. };
    *f.fe.add(i) = if wet { flux } else { 0. };
    let a = if flux > 0. { un } else { -un };
    if wet { a } else { 0. }
}

/// Velocity and flux of the north face of cell i (row y, to j in row y - 1).
#[inline(always)]
unsafe fn north_face(i: usize, j: usize, ws: usize, wn: usize, dt: f64, ff: f64, f: &Fields, ph: &Physics) -> f64 {
    let (h, u, v) = (f.h, f.u, f.v);
    let bi = *f.bed.add(i);
    let bj = *f.bed.add(j);
    let si = bi + *h.add(i);
    let sj = bj + *h.add(j);
    let bf = if bi > bj { bi } else { bj };
    let top = (if si > sj { si } else { sj }) - bf;
    let mut acc = -ph.g * (sj - si) / ph.north_m;
    if !f.p.is_null() { acc -= (*f.p.add(j) - *f.p.add(i)) / (ph.rho * ph.north_m); }
    if ph.rotate {
        let (me, mb) = (f.me, *f.mn.add(i));
        let (m1, m2, m3, m4) = (*me.add(i), *me.add(ws), *me.add(j), *me.add(wn));
        acc -= ff * 0.25 * (((*u.add(i) * lesser(m1, mb) + *u.add(ws) * lesser(m2, mb)) + *u.add(j) * lesser(m3, mb)) + *u.add(wn) * lesser(m4, mb)) / mb;
    }
    let hf = if top > 0.1 { top } else { 0.1 };
    if !f.tn.is_null() { acc += 0.5 * (*f.tn.add(i) + *f.tn.add(j)) / (ph.rho * hf); }
    let mut vn = *v.add(i) + dt * acc;
    let damp = 1. + dt * ph.lin;
    let kd = dt * ph.cd / top;
    vn = 2. * vn / (damp + (damp * damp + 4. * kd * (if vn < 0. { -vn } else { vn })).sqrt());
    let up = (if vn > 0. { si } else { sj }) - bf;
    let wet = !(top <= DRY_M) && !(up <= DRY_M) && vn == vn;
    let flux = vn * up;
    *v.add(i) = if wet { vn as f32 as f64 } else { 0. };
    *f.fnn.add(i) = if wet { flux } else { 0. };
    let a = if flux > 0. { vn } else { -vn };
    if wet { a } else { 0. }
}

/// The flux a face actually carries: its Float32 value scaled by the limiter of the cell it drains, which also scales
/// the face velocity (fluid.ts "apply").
#[inline(always)]
fn limited(raw: f64, from: f64, to: f64, vel: &mut f64) -> f64 {
    let mut flux = raw as f32 as f64;
    if flux == 0. { return 0.; }
    let t = if flux > 0. { from } else { to };
    if t < 1. { flux *= t; *vel = (*vel * t) as f32 as f64; }
    flux
}

/// Per-row coefficients of the cell passes: east faces dt / dx, the row's north face dt cS (row 0 has none) and the
/// face below dt cN of the next row (the last row has none).
struct RowCoef { c: f64, cs: f64, cb: f64, north: bool, south: bool }
impl RowCoef {
    unsafe fn new(gr: &Grid, y: usize, dt: f64) -> RowCoef {
        let north = y > 0;
        let south = y + 1 < gr.h;
        RowCoef {
            c: dt / *gr.dx_e.add(y),
            cs: if north { dt * *gr.c_s.add(y) } else { 0. },
            cb: if south { dt * *gr.c_n.add(y + 1) } else { 0. },
            north, south,
        }
    }
}

/// Outflow of cell i (its western neighbour `west`) and its limiter.
#[inline(always)]
unsafe fn outflow_cell(i: usize, west: usize, w: usize, rc: &RowCoef, f: &Fields) {
    let fa = *f.fe.add(i);
    let fb = *f.fe.add(west);
    let mut o = (if fa > 0. { rc.c * fa } else { 0. }) + (if fb > 0. { 0. } else { -(rc.c * fb) });
    if rc.north { let fv = *f.fnn.add(i); o = o + (if fv > 0. { rc.cs * fv } else { 0. }); }
    if rc.south { let fv = *f.fnn.add(i + w); o = o + (if fv > 0. { 0. } else { -(rc.cb * fv) }); }
    let d = *f.h.add(i);
    *f.lim.add(i) = if o > d { if o > 0. { d / o } else { 0. } } else { 1. };
}

/// New depth of cell i (column x, row stride k), stored and returned (0 when not positive).
#[inline(always)]
unsafe fn depth_cell(i: usize, x: usize, k: usize, w: usize, rc: &RowCoef, f: &Fields) -> f64 {
    let own = rc.c * *f.fe.add(i);
    let mut d = *f.h.add(i);
    // the face from the west (cell x - k) comes first unless it wraps around the row
    if x >= k { d = (d + rc.c * *f.fe.add(i - k)) - own; } else { d = (d - own) + rc.c * *f.fe.add(i + w - k); }
    if rc.north { d -= rc.cs * *f.fnn.add(i); }
    if rc.south { d += rc.cb * *f.fnn.add(i + w); }
    if !(d > 0.) { d = 0.; }
    *f.h.add(i) = d;
    d
}

// ---- two faces at a time (WebAssembly SIMD). Every lane does the scalar function's operations in the same order:
// IEEE arithmetic, comparisons and f64 -> f32 rounding are lane-wise identical, the ternaries become bit selects on the
// same comparisons (never min/max, whose NaN and -0 rules differ), and a dry lane is zeroed by the same mask. A host
// without SIMD fails to compile the module and keeps the TypeScript path.
#[cfg(target_arch = "wasm32")]
mod lanes {
    use super::{Fields, Physics, RowCoef, DRY_M};
    use core::arch::wasm32::*;

    #[inline(always)]
    unsafe fn f64s(p: *const f64) -> v128 { v128_load(p as *const v128) }
    /// a where m, else b
    #[inline(always)]
    fn sel(a: v128, b: v128, m: v128) -> v128 { v128_bitselect(a, b, m) }

    /// One Coriolis pair term: vel (a < b ? a : b), as the scalar `*vel * lesser(a, b)`.
    #[inline(always)]
    fn pair(vel: v128, a: v128, b: v128) -> v128 { f64x2_mul(vel, sel(a, b, f64x2_lt(a, b))) }

    /// `if un < 0 { -un } else { un }`
    #[inline(always)]
    fn abs_of(x: v128) -> v128 { sel(f64x2_neg(x), x, f64x2_lt(x, f64x2_splat(0.))) }

    /// Ends of a face given its new velocity: stores the velocity and flux (zero when dry) and returns the umax term.
    #[inline(always)]
    unsafe fn finish(un: v128, top: v128, near: v128, far: v128, bf: v128, vel: *mut f64, flux_out: *mut f64) -> v128 {
        let zero = f64x2_splat(0.);
        let dry = f64x2_splat(DRY_M);
        let up = f64x2_sub(sel(near, far, f64x2_gt(un, zero)), bf);
        let wet = v128_and(v128_and(v128_not(f64x2_le(top, dry)), v128_not(f64x2_le(up, dry))), f64x2_eq(un, un));
        let flux = f64x2_mul(un, up);
        v128_store(vel as *mut v128, f64x2_promote_low_f32x4(f32x4_demote_f64x2_zero(v128_and(un, wet))));
        v128_store(flux_out as *mut v128, v128_and(flux, wet));
        v128_and(sel(un, f64x2_neg(un), f64x2_gt(flux, zero)), wet)
    }

    /// Every lane of every pair has `top <= DRY_M` (false for NaN), so `finish` would store +0 for the velocity and the
    /// flux and return +0: the faces are dry whatever the rest of the computation gives.
    #[inline(always)]
    fn all_dry<const G: usize>(top: &[v128; G]) -> bool {
        let dry = f64x2_splat(DRY_M);
        let mut m = f64x2_le(top[0], dry);
        for q in 1..G { m = v128_and(m, f64x2_le(top[q], dry)); }
        i64x2_all_true(m)
    }

    /// Backward-Euler drag and damping (fluid.ts): un = 2 un / (damp + sqrt(damp^2 + 4 kd |un|)), damp = 1 + dt lin,
    /// kd = dt Cd / depth, where un already holds u + dt acc and depth is the face's `top`.
    #[inline(always)]
    unsafe fn advance<const G: usize>(un: &mut [v128; G], depth: &[v128; G], dt: v128, ph: &Physics) {
        let (cd, lin, one, two, four) = (f64x2_splat(ph.cd), f64x2_splat(ph.lin), f64x2_splat(1.), f64x2_splat(2.), f64x2_splat(4.));
        let damp = f64x2_add(one, f64x2_mul(dt, lin));
        let dtcd = f64x2_mul(dt, cd);
        let mut den = [f64x2_splat(0.); G];
        for q in 0..G { den[q] = f64x2_mul(f64x2_mul(four, f64x2_div(dtcd, depth[q])), abs_of(un[q])); }
        for q in 0..G { den[q] = f64x2_add(damp, f64x2_sqrt(f64x2_add(f64x2_mul(damp, damp), den[q]))); }
        for q in 0..G { un[q] = f64x2_div(f64x2_mul(two, un[q]), den[q]); }
    }

    // A face's velocity is one long dependent chain (three divisions deep); out-of-order hardware overlaps only a
    // couple of them. The face passes therefore run G pairs at once, stage by stage, so the independent chains are
    // adjacent in the instruction stream. Each lane still does exactly the scalar operations. A run whose 2 G faces
    // are all dry (land: a third of Earth's cells, about 30 % of the runs) stores the zeros `finish` would store and
    // skips the six divisions and the square root of each face.

    /// East faces x0..x1 (a multiple of 2 G, no wrap: e = i + k) of the row starting at `row`; folds umax into `um`.
    #[target_feature(enable = "simd128")]
    pub unsafe fn east<const G: usize>(row: usize, k: usize, x0: usize, x1: usize, below: usize, dt: f64, dx: f64, fnf: f64, fsf: f64, f: &Fields, ph: &Physics, mut um: v128) -> v128 {
        let (h, u, v) = (f.h, f.u, f.v);
        let z = f64x2_splat(0.);
        let dtv = f64x2_splat(dt);
        let gneg = f64x2_splat(-ph.g);
        let dxv = f64x2_splat(dx);
        let rho_dx = f64x2_splat(ph.rho * dx);
        let rho = f64x2_splat(ph.rho);
        let (fnv, fsv, quarter) = (f64x2_splat(fnf), f64x2_splat(fsf), f64x2_splat(0.25));
        let tenth = f64x2_splat(0.1);
        let half = f64x2_splat(0.5);
        let mut x = x0;
        while x < x1 {
            let (mut si, mut se, mut bf, mut top, mut acc, mut hf, mut un) = ([z; G], [z; G], [z; G], [z; G], [z; G], [z; G], [z; G]);
            for q in 0..G {
                let i = row + x + 2 * q;
                si[q] = f64x2_add(f64s(f.bed.add(i)), f64s(h.add(i)));
                se[q] = f64x2_add(f64s(f.bed.add(i + k)), f64s(h.add(i + k)));
                bf[q] = f64s(f.crest.add(i));
            }
            for q in 0..G { top[q] = f64x2_sub(sel(si[q], se[q], f64x2_gt(si[q], se[q])), bf[q]); }
            if all_dry::<G>(&top) {
                // every face of the run is dry (top <= DRY_M): the face stores 0 whatever it would have computed
                for q in 0..G { let i = row + x + 2 * q; v128_store(u.add(i) as *mut v128, z); v128_store(f.fe.add(i) as *mut v128, z); }
                x += 2 * G;
                continue;
            }
            for q in 0..G { acc[q] = f64x2_div(f64x2_mul(gneg, f64x2_sub(se[q], si[q])), dxv); }
            if !f.p.is_null() {
                for q in 0..G {
                    let i = row + x + 2 * q;
                    acc[q] = f64x2_sub(acc[q], f64x2_div(f64x2_sub(f64s(f.p.add(i + k)), f64s(f.p.add(i))), rho_dx));
                }
            }
            if ph.rotate {
                for q in 0..G {
                    let i = row + x + 2 * q;
                    let ma = f64s(f.me.add(i));
                    let mut cor = f64x2_mul(fnv, f64x2_add(pair(f64s(v.add(i)), ma, f64s(f.mn.add(i))), pair(f64s(v.add(i + k)), ma, f64s(f.mn.add(i + k)))));
                    if below != 0 {
                        let s = f64x2_add(pair(f64s(v.add(i + below)), ma, f64s(f.mn.add(i + below))), pair(f64s(v.add(i + k + below)), ma, f64s(f.mn.add(i + k + below))));
                        cor = f64x2_add(cor, f64x2_mul(fsv, s));
                    }
                    acc[q] = f64x2_add(acc[q], f64x2_div(f64x2_mul(quarter, cor), ma));
                }
            }
            for q in 0..G { hf[q] = sel(top[q], tenth, f64x2_gt(top[q], tenth)); }
            if !f.te.is_null() {
                for q in 0..G {
                    let i = row + x + 2 * q;
                    acc[q] = f64x2_add(acc[q], f64x2_div(f64x2_mul(half, f64x2_add(f64s(f.te.add(i)), f64s(f.te.add(i + k)))), f64x2_mul(rho, hf[q])));
                }
            }
            for q in 0..G { un[q] = f64x2_add(f64s(u.add(row + x + 2 * q)), f64x2_mul(dtv, acc[q])); }
            advance::<G>(&mut un, &top, dtv, ph);
            for q in 0..G {
                let i = row + x + 2 * q;
                let a = finish(un[q], top[q], si[q], se[q], bf[q], u.add(i), f.fe.add(i));
                um = sel(a, um, f64x2_gt(a, um));
            }
            x += 2 * G;
        }
        um
    }

    /// North faces x0..x1 (a multiple of 2 G, x0 >= both strides) of row `row` (j = i - w).
    #[target_feature(enable = "simd128")]
    pub unsafe fn north<const G: usize>(row: usize, w: usize, ks: usize, kn: usize, x0: usize, x1: usize, dt: f64, ff: f64, f: &Fields, ph: &Physics, mut um: v128) -> v128 {
        let (h, u, v) = (f.h, f.u, f.v);
        let z = f64x2_splat(0.);
        let dtv = f64x2_splat(dt);
        let gneg = f64x2_splat(-ph.g);
        let nm = f64x2_splat(ph.north_m);
        let rho_nm = f64x2_splat(ph.rho * ph.north_m);
        let rho = f64x2_splat(ph.rho);
        let fq = f64x2_splat(ff * 0.25);
        let tenth = f64x2_splat(0.1);
        let half = f64x2_splat(0.5);
        let mut x = x0;
        while x < x1 {
            let (mut si, mut sj, mut bf, mut top, mut acc, mut hf, mut un) = ([z; G], [z; G], [z; G], [z; G], [z; G], [z; G], [z; G]);
            for q in 0..G {
                let i = row + x + 2 * q;
                let bi = f64s(f.bed.add(i));
                let bj = f64s(f.bed.add(i - w));
                si[q] = f64x2_add(bi, f64s(h.add(i)));
                sj[q] = f64x2_add(bj, f64s(h.add(i - w)));
                bf[q] = sel(bi, bj, f64x2_gt(bi, bj));
            }
            for q in 0..G { top[q] = f64x2_sub(sel(si[q], sj[q], f64x2_gt(si[q], sj[q])), bf[q]); }
            if all_dry::<G>(&top) {
                for q in 0..G { let i = row + x + 2 * q; v128_store(v.add(i) as *mut v128, z); v128_store(f.fnn.add(i) as *mut v128, z); }
                x += 2 * G;
                continue;
            }
            for q in 0..G { acc[q] = f64x2_div(f64x2_mul(gneg, f64x2_sub(sj[q], si[q])), nm); }
            if !f.p.is_null() {
                for q in 0..G {
                    let i = row + x + 2 * q;
                    acc[q] = f64x2_sub(acc[q], f64x2_div(f64x2_sub(f64s(f.p.add(i - w)), f64s(f.p.add(i))), rho_nm));
                }
            }
            if ph.rotate {
                for q in 0..G {
                    let i = row + x + 2 * q;
                    let mb = f64s(f.mn.add(i));
                    let s = f64x2_add(f64x2_add(f64x2_add(pair(f64s(u.add(i)), f64s(f.me.add(i)), mb), pair(f64s(u.add(i - ks)), f64s(f.me.add(i - ks)), mb)),
                        pair(f64s(u.add(i - w)), f64s(f.me.add(i - w)), mb)), pair(f64s(u.add(i - w - kn)), f64s(f.me.add(i - w - kn)), mb));
                    acc[q] = f64x2_sub(acc[q], f64x2_div(f64x2_mul(fq, s), mb));
                }
            }
            for q in 0..G { hf[q] = sel(top[q], tenth, f64x2_gt(top[q], tenth)); }
            if !f.tn.is_null() {
                for q in 0..G {
                    let i = row + x + 2 * q;
                    acc[q] = f64x2_add(acc[q], f64x2_div(f64x2_mul(half, f64x2_add(f64s(f.tn.add(i)), f64s(f.tn.add(i - w)))), f64x2_mul(rho, hf[q])));
                }
            }
            for q in 0..G { un[q] = f64x2_add(f64s(v.add(row + x + 2 * q)), f64x2_mul(dtv, acc[q])); }
            advance::<G>(&mut un, &top, dtv, ph);
            for q in 0..G {
                let i = row + x + 2 * q;
                let a = finish(un[q], top[q], si[q], sj[q], bf[q], v.add(i), f.fnn.add(i));
                um = sel(a, um, f64x2_gt(a, um));
            }
            x += 2 * G;
        }
        um
    }

    /// Cells x0..x1 (x0 >= k, an even count): outflow and limiter (`outflow_cell`).
    #[target_feature(enable = "simd128")]
    pub unsafe fn outflow(row: usize, w: usize, x0: usize, x1: usize, rc: &RowCoef, f: &Fields) {
        let zero = f64x2_splat(0.);
        let one = f64x2_splat(1.);
        let (c, cs, cb) = (f64x2_splat(rc.c), f64x2_splat(rc.cs), f64x2_splat(rc.cb));
        let k = x0; // the run starts at the first column whose western face does not wrap
        let mut x = x0;
        while x < x1 {
            let i = row + x;
            let fa = f64s(f.fe.add(i));
            let fb = f64s(f.fe.add(i - k));
            let mut o = f64x2_add(v128_and(f64x2_mul(c, fa), f64x2_gt(fa, zero)), sel(zero, f64x2_neg(f64x2_mul(c, fb)), f64x2_gt(fb, zero)));
            if rc.north { let fv = f64s(f.fnn.add(i)); o = f64x2_add(o, v128_and(f64x2_mul(cs, fv), f64x2_gt(fv, zero))); }
            if rc.south { let fv = f64s(f.fnn.add(i + w)); o = f64x2_add(o, sel(zero, f64x2_neg(f64x2_mul(cb, fv)), f64x2_gt(fv, zero))); }
            let d = f64s(f.h.add(i));
            // the limiter rarely acts: skip the division when neither cell pays more than it holds (both are then 1)
            let m = f64x2_gt(o, d);
            let l = if v128_any_true(m) { sel(sel(f64x2_div(d, o), zero, f64x2_gt(o, zero)), one, m) } else { one };
            v128_store(f.lim.add(i) as *mut v128, l);
            x += 2;
        }
    }

    /// Cells x0..x1 (x0 >= k, an even count): new depths (`depth_cell`); returns hmax folded in.
    #[target_feature(enable = "simd128")]
    pub unsafe fn depth(row: usize, w: usize, x0: usize, x1: usize, rc: &RowCoef, f: &Fields, hmax: f64) -> f64 {
        let zero = f64x2_splat(0.);
        let (c, cs, cb) = (f64x2_splat(rc.c), f64x2_splat(rc.cs), f64x2_splat(rc.cb));
        let k = x0;
        let mut hm = zero;
        let mut x = x0;
        while x < x1 {
            let i = row + x;
            let own = f64x2_mul(c, f64s(f.fe.add(i)));
            let mut d = f64x2_sub(f64x2_add(f64s(f.h.add(i)), f64x2_mul(c, f64s(f.fe.add(i - k)))), own);
            if rc.north { d = f64x2_sub(d, f64x2_mul(cs, f64s(f.fnn.add(i)))); }
            if rc.south { d = f64x2_add(d, f64x2_mul(cb, f64s(f.fnn.add(i + w)))); }
            d = v128_and(d, f64x2_gt(d, zero));
            v128_store(f.h.add(i) as *mut v128, d);
            hm = sel(d, hm, f64x2_gt(d, hm));
            x += 2;
        }
        fold(hm, hmax)
    }

    /// Coriolis face masses of cells x in 0..x1 of a row (an even count, no wrap: e = i + k), as `face_masses`.
    #[target_feature(enable = "simd128")]
    pub unsafe fn masses(row: usize, k: usize, w: usize, x1: usize, north: bool, mc: f64, fc: f64, f: &Fields) {
        let dry = f64x2_splat(DRY_M);
        let (mcv, fcv, z) = (f64x2_splat(mc), f64x2_splat(fc), f64x2_splat(0.));
        let mut x = 0;
        while x < x1 {
            let i = row + x;
            let bi = f64s(f.bed.add(i));
            let si = f64x2_add(bi, f64s(f.h.add(i)));
            let se = f64x2_add(f64s(f.bed.add(i + k)), f64s(f.h.add(i + k)));
            let top = f64x2_sub(sel(si, se, f64x2_gt(si, se)), f64s(f.crest.add(i)));
            v128_store(f.me.add(i) as *mut v128, v128_and(f64x2_mul(mcv, top), f64x2_gt(top, dry)));
            let mn = if north {
                let bj = f64s(f.bed.add(i - w));
                let sj = f64x2_add(bj, f64s(f.h.add(i - w)));
                let tn = f64x2_sub(sel(si, sj, f64x2_gt(si, sj)), sel(bi, bj, f64x2_gt(bi, bj)));
                v128_and(f64x2_mul(fcv, tn), f64x2_gt(tn, dry))
            } else { z };
            v128_store(f.mn.add(i) as *mut v128, mn);
            x += 2;
        }
    }

    /// n (a multiple of 4) Float32 to Float64, four at a time (all four read before any is written).
    #[target_feature(enable = "simd128")]
    pub unsafe fn widen(from: *const f32, to: *mut f64, n: usize) {
        let mut i = 0;
        while i < n {
            let a = v128_load(from.add(i) as *const v128);
            v128_store(to.add(i) as *mut v128, f64x2_promote_low_f32x4(a));
            v128_store(to.add(i + 2) as *mut v128, f64x2_promote_low_f32x4(i64x2_shuffle::<1, 1>(a, a)));
            i += 4;
        }
    }

    /// n (a multiple of 4) Float64 to Float32 (round to nearest, as `as f32`), four at a time.
    #[target_feature(enable = "simd128")]
    pub unsafe fn narrow(from: *const f64, to: *mut f32, n: usize) {
        let mut i = 0;
        while i < n {
            let a = f32x4_demote_f64x2_zero(f64s(from.add(i)));
            let b = f32x4_demote_f64x2_zero(f64s(from.add(i + 2)));
            v128_store(to.add(i) as *mut v128, i64x2_shuffle::<0, 2>(a, b));
            i += 4;
        }
    }

    pub fn start() -> v128 { f64x2_splat(0.) }
    pub fn fold(um: v128, mut umax: f64) -> f64 {
        for a in [f64x2_extract_lane::<0>(um), f64x2_extract_lane::<1>(um)] { if a > umax { umax = a; } }
        umax
    }
}

/// One substep (fluid.ts `substep`); returns umax and leaves the new CFL bound in `dt_max`/`speed`.
#[inline(never)]
unsafe fn substep(dt: f64, gr: &Grid, f: &Fields, ph: &Physics, dt_max: &mut f64, speed: &mut f64) -> f64 {
    let (w, hh) = (gr.w, gr.h);
    let (h, u, v, fe, fnn, lim) = (f.h, f.u, f.v, f.fe, f.fnn, f.lim);
    let mut umax = 0.0f64;
    if ph.rotate { face_masses(gr, f); }
    // ---- east faces
    for y in 0..hh {
        let row = y * w;
        let k = *gr.stride.add(y) as usize;
        let dx = *gr.dx_e.add(y);
        let fnf = *gr.f_face.add(y);
        let fsf = if y < hh - 1 { *gr.f_face.add(y + 1) } else { 0. };
        let below = if y < hh - 1 { w } else { 0 };
        #[cfg(target_arch = "wasm32")]
        let x0 = {
            let n4 = (w - k) / 8 * 8;
            let n = (w - k) & !1;
            let um = lanes::east::<4>(row, k, 0, n4, below, dt, dx, fnf, fsf, f, ph, lanes::start());
            umax = lanes::fold(lanes::east::<1>(row, k, n4, n, below, dt, dx, fnf, fsf, f, ph, um), umax);
            n
        };
        #[cfg(not(target_arch = "wasm32"))]
        let x0 = 0;
        for x in x0..w - k {
            let a = east_face(row + x, row + x + k, below, dt, dx, fnf, fsf, f, ph);
            if a > umax { umax = a; }
        }
        for x in w - k..w {
            let a = east_face(row + x, row + x + k - w, below, dt, dx, fnf, fsf, f, ph);
            if a > umax { umax = a; }
        }
    }
    // ---- north faces (row 0 has none: no flux crosses the pole)
    for x in 0..w { *fnn.add(x) = 0.; }
    for y in 1..hh {
        let row = y * w;
        let nrow = row - w;
        let ks = *gr.stride.add(y) as usize;
        let kn = *gr.stride.add(y - 1) as usize;
        let ff = *gr.f_face.add(y);
        // faces whose western neighbours do not wrap, two at a time; the rest one at a time
        let (mut x0, mut x1) = (w, w);
        #[cfg(target_arch = "wasm32")]
        {
            x0 = if ks > kn { ks } else { kn };
            let x4 = x0 + (w - x0) / 8 * 8;
            x1 = x0 + ((w - x0) & !1);
            let um = lanes::north::<4>(row, w, ks, kn, x0, x4, dt, ff, f, ph, lanes::start());
            umax = lanes::fold(lanes::north::<1>(row, w, ks, kn, x4, x1, dt, ff, f, ph, um), umax);
        }
        for x in (0..x0).chain(x1..w) {
            let ws = if x < ks { x + w - ks } else { x - ks };
            let wn = if x < kn { x + w - kn } else { x - kn };
            let a = north_face(row + x, row + x - w, row + ws, nrow + wn, dt, ff, f, ph);
            if a > umax { umax = a; }
        }
    }
    // ---- outflow of each cell and its limiter, in the scatter's order: its east faces, its north face, then the
    // face below it. Cells x >= k (whose western face does not wrap) go two at a time.
    for y in 0..hh {
        let row = y * w;
        let k = *gr.stride.add(y) as usize;
        let rc = RowCoef::new(gr, y, dt);
        let mut x1 = k;
        #[cfg(target_arch = "wasm32")]
        {
            x1 = k + ((w - k) & !1);
            lanes::outflow(row, w, k, x1, &rc, f);
        }
        for x in (0..k).chain(x1..w) {
            let i = row + x;
            outflow_cell(i, if x >= k { i - k } else { i + w - k }, w, &rc, f);
        }
    }
    // ---- limited fluxes (each face scaled by the limiter of the cell it drains; one at a time measured faster)
    for y in 0..hh {
        let row = y * w;
        let k = *gr.stride.add(y) as usize;
        for x in 0..w {
            let i = row + x;
            let e = if x + k < w { i + k } else { i + k - w };
            *fe.add(i) = limited(*fe.add(i), *lim.add(i), *lim.add(e), &mut *u.add(i));
        }
    }
    for i in w..w * hh {
        *fnn.add(i) = limited(*fnn.add(i), *lim.add(i), *lim.add(i - w), &mut *v.add(i));
    }
    // ---- new depths, each cell taking its faces in the scatter's order
    let mut hmax = 0.0f64;
    for y in 0..hh {
        let row = y * w;
        let k = *gr.stride.add(y) as usize;
        let rc = RowCoef::new(gr, y, dt);
        let mut x1 = k;
        #[cfg(target_arch = "wasm32")]
        {
            x1 = k + ((w - k) & !1);
            hmax = lanes::depth(row, w, k, x1, &rc, f, hmax);
        }
        for x in (0..k).chain(x1..w) {
            let i = row + x;
            let d = depth_cell(i, x, k, w, &rc, f);
            if d > hmax { hmax = d; }
        }
    }
    *speed = (ph.g * hmax).sqrt() + umax;
    *dt_max = if *speed > 0. { CFL / (*speed * ph.inv_span) } else { f64::INFINITY };
    umax
}

/// grid.ts `smoothReducedRows(g, h, bed, DRY_M, scale)`: on rows with stride k > 1, each pair of neighbouring wet cells
/// exchanges w (surface difference), w = 0.125 (1 - 1 / k) scale, at most a quarter of the giving cell, all fluxes from
/// the depths before the pass (the TypeScript carries one flux along the row). Bit-identical to the TypeScript.
unsafe fn smooth_rows(gr: &Grid, f: &Fields, scale: f64) {
    let (w, h, bed) = (gr.w, f.h, f.bed);
    let flux = |a: usize, b: usize, wt: f64| -> f64 {
        let ha = *h.add(a);
        let hb = *h.add(b);
        if ha <= DRY_M || hb <= DRY_M { return 0.; }
        let fl = wt * (((*bed.add(a) + ha) - *bed.add(b)) - hb);
        if fl > 0. {
            let cap = 0.25 * ha;
            if cap < fl { cap } else { fl } // Math.min(fl, cap): both positive
        } else {
            let cap = -(0.25 * hb);
            if fl < cap { cap } else { fl } // Math.max(fl, cap): fl <= 0 < -cap, keeps a -0 flux
        }
    };
    for y in 0..gr.h {
        let k = *gr.stride.add(y);
        if k <= 1. { continue; }
        let wt = 0.125 * (1. - 1. / k) * scale;
        let row = y * w;
        let last = row + w - 1;
        let first = flux(last, row, wt);
        let mut carry = first;
        for i in row..last {
            let fl = flux(i, i + 1, wt);
            *h.add(i) += carry - fl;
            carry = fl;
        }
        *h.add(last) += carry - first;
    }
}

/// Widens the n Float32 values stored from byte 4 n of `slot` to n Float64 values from its start. Going forward, each
/// write [8 i, 8 i + 8) ends at or before the first value still unread (4 n + 4 (i + 1)), for i < n.
unsafe fn widen(slot: *mut f64, n: usize) {
    let from = (slot as *const f32).add(n);
    let mut i = 0;
    #[cfg(target_arch = "wasm32")]
    { i = n & !3; lanes::widen(from, slot, i); }
    while i < n { *slot.add(i) = *from.add(i) as f64; i += 1; }
}

/// Narrows n Float64 values holding Float32 values (exact) to n Float32 values from the start of the same slot.
unsafe fn narrow(slot: *mut f64, n: usize) {
    let to = slot as *mut f32;
    let mut i = 0;
    #[cfg(target_arch = "wasm32")]
    { i = n & !3; lanes::narrow(slot, to, i); }
    while i < n { *to.add(i) = *slot.add(i) as f32; i += 1; }
}

/// Integrates up to `seconds` in at most `maxSubsteps` substeps (fluid.ts `step`), each followed by the row smoothing.
/// Reads the parameter block of slot 0 and writes done, substeps, umax, dtMax and speed into it.
#[no_mangle]
pub extern "C" fn step() {
    unsafe {
        let p = std::slice::from_raw_parts_mut(ptr::<f64>(PARAMS), PARAM_WORDS);
        let (w, hh) = (p[P_W] as usize, p[P_H] as usize);
        let rows = ptr::<f64>(ROWS) as *const f64;
        let gr = Grid {
            w, h: hh, stride: rows, dx_e: rows.add(hh), c_s: rows.add(2 * hh), c_n: rows.add(3 * hh),
            mean_cos: rows.add(4 * hh), f_face: rows.add(5 * hh), face_cos: rows.add(6 * hh),
        };
        // u, v, the bed and the forcing arrive as Float32 in the upper half of their slots and widen in place (exact);
        // u and v hold Float32 values throughout and narrow in place to the start of their slots at the end
        let n_cells = w * hh;
        for (slot, on) in [(U_, true), (V_, true), (BED, true), (P_, p[P_HAS_P] != 0.), (TE, p[P_HAS_TE] != 0.), (TN, p[P_HAS_TN] != 0.)] {
            if on { widen(ptr::<f64>(slot), n_cells); }
        }
        let fields = Fields {
            h: ptr(H_), u: ptr(U_), v: ptr(V_), bed: ptr::<f64>(BED), crest: ptr::<f64>(CREST),
            p: if p[P_HAS_P] != 0. { ptr::<f64>(P_) } else { std::ptr::null() },
            te: if p[P_HAS_TE] != 0. { ptr::<f64>(TE) } else { std::ptr::null() },
            tn: if p[P_HAS_TN] != 0. { ptr::<f64>(TN) } else { std::ptr::null() },
            fe: ptr(FU), fnn: ptr(FV), lim: ptr(OUT), me: ptr(ME), mn: ptr(MN),
        };
        if p[P_CRESTS] != 0. { crests(&gr, fields.bed, ptr::<f64>(CREST)); }
        let ph = Physics {
            g: p[P_G], rho: p[P_RHO], cd: p[P_CD], lin: p[P_LIN], rotate: p[P_ROTATE] != 0.,
            north_m: p[P_NORTH_M], inv_span: p[P_INV_SPAN],
        };
        let seconds = p[P_SECONDS];
        let max_substeps = p[P_MAX_SUBSTEPS];
        let mut dt_max = p[P_DT_MAX];
        let mut speed = f64::NAN;
        let (mut done, mut n, mut umax) = (0.0f64, 0.0f64, 0.0f64);
        while done < seconds * (1. - 1e-9) && n < max_substeps {
            let left = seconds - done;
            // split what is left into equal steps under the current bound, so the last step is not a sliver
            let parts = js_max(1., (left / (if dt_max > 0. { dt_max } else { left })).ceil());
            let dt = left / parts;
            let bound = dt_max;
            umax = substep(dt, &gr, &fields, &ph, &mut dt_max, &mut speed);
            let ratio = dt / bound;
            smooth_rows(&gr, &fields, if ratio < 1. { ratio } else { 1. });
            done += dt;
            n += 1.;
        }
        narrow(fields.u, n_cells);
        narrow(fields.v, n_cells);
        p[R_DONE] = done;
        p[R_SUBSTEPS] = n;
        p[R_UMAX] = umax;
        p[R_DT_MAX] = dt_max;
        p[R_SPEED] = speed;
    }
}
