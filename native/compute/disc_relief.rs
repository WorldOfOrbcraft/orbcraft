// Disc relief slopes: a whole-globe cell grid (north first, 2:1, wrapped at the
// date line) to two signed slope bytes per cell. Operation for operation the
// TypeScript path of `createDiscRelief` (src/gpu/discs/relief.ts, through
// `visitGridSlopes` in src/terrain/hillshade.ts with the gradient style), so the
// bytes are identical:
// - the per-row east-west spacing `dx` and the north-south spacing `dy` come from
//   JavaScript (no `cos` here, so no libm against V8 difference);
// - `pack` rounds like JavaScript `Math.round` (half toward +infinity).
//
// The host streams the grid in bands of rows. A band holds its rows plus one halo
// row above and below where they exist, in the source sample type (i16, f32 or
// f64, all exact in f64), so an 8192 × 4096 Int16 DEM never needs a full copy in
// WebAssembly memory. Single-threaded instance: prepare, fill input and dx, run.
use std::cell::RefCell;

#[derive(Default)]
struct Buffers {
    /// Raw band samples, f64-aligned; read as i16, f32 or f64 by `kind`.
    input: Vec<f64>,
    /// East-west spacing in metres of each output row of the band.
    dx: Vec<f64>,
    /// Two bytes (east, north) per output cell of the band.
    output: Vec<u8>,
}
thread_local! { static BUFFERS: RefCell<Buffers> = RefCell::default(); }

/// Sizes the scratch for bands of at most `rows` output rows of `width` cells
/// (plus the two halo rows) of `size`-byte samples. Buffers only grow; see
/// input_ptr, dx_ptr, output_ptr.
#[no_mangle]
pub extern "C" fn prepare(width: usize, rows: usize, size: usize) {
    BUFFERS.with_borrow_mut(|b| {
        let words = (width * (rows + 2) * size + 7) / 8;
        if b.input.len() < words { b.input.resize(words, 0.) }
        if b.dx.len() < rows { b.dx.resize(rows, 0.) }
        if b.output.len() < width * rows * 2 { b.output.resize(width * rows * 2, 0) }
    });
}
#[no_mangle]
pub extern "C" fn input_ptr() -> *const f64 { BUFFERS.with_borrow(|b| b.input.as_ptr()) }
#[no_mangle]
pub extern "C" fn dx_ptr() -> *const f64 { BUFFERS.with_borrow(|b| b.dx.as_ptr()) }
#[no_mangle]
pub extern "C" fn output_ptr() -> *const u8 { BUFFERS.with_borrow(|b| b.output.as_ptr()) }

trait Sample: Copy { fn value(self) -> f64; }
impl Sample for i16 { #[inline(always)] fn value(self) -> f64 { self as f64 } }
impl Sample for f32 { #[inline(always)] fn value(self) -> f64 { self as f64 } }
impl Sample for f64 { #[inline(always)] fn value(self) -> f64 { self } }

/// JavaScript `128 + min(127, max(-127, Math.round(254 * s)))`, 128 when `s` is not finite.
/// Branch-free: on real relief the rounding direction is noise, so a branch mispredicts.
#[inline(always)]
fn pack(s: f64) -> u8 {
    let v = 254. * s;
    // Clamping the floor first keeps the integer exact; outside ±128 the result is ±127 either way.
    let f = v.floor().max(-128.).min(128.);
    let r = (f as i32 + (v - f >= 0.5) as i32).clamp(-127, 127);
    let r = if s.is_finite() { r } else { 0 };
    (128 + r) as u8
}

struct Settings { nodata: f64, water: f64, has_water: bool, exaggeration: f64, dy: f64 }

/// One cell from its centre and four neighbours, as `visitGridSlopes` emits it. Rows
/// beyond a pole pass `up_row`/`down_row` false. `two_run` and `two_dy` are 2·dx and
/// 2·dy, exact doublings, so the quotients are those of `(b − a) / (2 * run)`.
#[inline(always)]
fn cell(c: f64, l: f64, r: f64, u: f64, d: f64, up_row: bool, down_row: bool, run: f64, two_run: f64, two_dy: f64, s: &Settings, o: &mut [u8]) {
    let valid = |v: f64| v.is_finite() && v != s.nodata;
    if !valid(c) || s.has_water && c <= s.water {
        o[0] = 128;
        o[1] = 128;
        return;
    }
    let lift = |v: f64| if s.has_water && s.water > v { s.water } else { v };
    let (has_left, has_right, has_up, has_down) = (valid(l), valid(r), up_row && valid(u), down_row && valid(d));
    let (l, r, u, d) = (lift(l), lift(r), lift(u), lift(d));
    // Numerator and run as visitGridSlopes picks them; 0 / run is its +0 when neither side is valid.
    let (ne, de) = if has_left && has_right { (r - l, two_run) } else if has_left { (c - l, run) } else if has_right { (r - c, run) } else { (0., run) };
    let (nn, dn) = if has_down && has_up { (u - d, two_dy) } else if has_down { (c - d, s.dy) } else if has_up { (u - c, s.dy) } else { (0., s.dy) };
    let (mut se, mut sn) = (ne / de, nn / dn);
    if s.exaggeration != 1. {
        se *= s.exaggeration;
        sn *= s.exaggeration;
    }
    o[0] = pack(se);
    o[1] = pack(sn);
}

#[inline(always)]
fn band<T: Sample>(input: &[T], dx: &[f64], out: &mut [u8], w: usize, h: usize, y0: usize, y1: usize, first: usize, s: &Settings) {
    let two_dy = 2. * s.dy;
    for y in y0..y1 {
        let local = (y - first) * w;
        let row = &input[local..local + w];
        // A missing pole neighbour row reads the centre row and is flagged absent.
        let (above, up_row) = if y > 0 { (&input[local - w..local], true) } else { (row, false) };
        let (below, down_row) = if y + 1 < h { (&input[local + w..local + 2 * w], true) } else { (row, false) };
        let run = dx[y - y0];
        let two_run = 2. * run;
        let o = &mut out[(y - y0) * w * 2..(y - y0 + 1) * w * 2];
        let at = |x: usize, l: usize, r: usize, o: &mut [u8]| cell(row[x].value(), row[l].value(), row[r].value(),
            above[x].value(), below[x].value(), up_row, down_row, run, two_run, two_dy, s, o);
        // Cell registration over 360°: the edge columns are neighbours across the seam.
        at(0, w - 1, 1 % w, &mut o[0..2]);
        let (row_i, above_i, below_i) = (&row[..w], &above[..w], &below[..w]);
        for (x, o) in o.chunks_exact_mut(2).enumerate().take(w - 1).skip(1) {
            cell(row_i[x].value(), row_i[x - 1].value(), row_i[x + 1].value(), above_i[x].value(), below_i[x].value(),
                up_row, down_row, run, two_run, two_dy, s, o);
        }
        if w > 1 { at(w - 1, w - 2, 0, &mut o[2 * (w - 1)..2 * w]) }
    }
}

/// Slopes of output rows `y0..y1` of a `w × h` grid. The input band starts at
/// global row `first` (y0 − 1, or 0 at the north edge) and runs to row
/// min(y1 + 1, h). `kind`: 0 f64, 1 f32, 2 i16. `nodata` NaN when absent;
/// `has_water` selects the water plane at `water`. Returns the output pointer.
#[no_mangle]
pub extern "C" fn relief(kind: u32, w: usize, h: usize, y0: usize, y1: usize, first: usize, nodata: f64, water: f64,
    has_water: bool, exaggeration: f64, dy: f64) -> *const u8 {
    BUFFERS.with_borrow_mut(|b| {
        let s = Settings { nodata, water, has_water, exaggeration, dy };
        let kind = kind.min(2);
        let last = (y1 + 1).min(h);
        let cells = (last - first) * w;
        let base = b.input.as_ptr() as *const u8;
        let out = &mut b.output[..(y1 - y0) * w * 2];
        let dx = &b.dx[..y1 - y0];
        let size = [8, 4, 2][kind as usize];
        assert!(cells * size <= b.input.len() * 8, "band larger than prepared");
        // SAFETY: `input` holds `cells` samples of `size` bytes (checked above) at its
        // f64-aligned start.
        unsafe {
            match kind {
                2 => band(std::slice::from_raw_parts(base as *const i16, cells), dx, out, w, h, y0, y1, first, &s),
                1 => band(std::slice::from_raw_parts(base as *const f32, cells), dx, out, w, h, y0, y1, first, &s),
                _ => band(std::slice::from_raw_parts(base as *const f64, cells), dx, out, w, h, y0, y1, first, &s),
            }
        }
        b.output.as_ptr()
    })
}
