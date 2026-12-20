// Native (x86-64) timing of the same kernel on synthetic Moon-like data, to separate the cost of the arithmetic
// from the cost of the WebAssembly engine:  cargo run --release --example native_bench -- [width height hours uniform]
use orbcraft_climate_batch::*;
use std::time::Instant;

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let arg = |i: usize, d: u32| a.get(i).and_then(|s| s.parse().ok()).unwrap_or(d);
    let (w, h, hours, uniform) = (arg(1, 180), arg(2, 90), arg(3, 240), arg(4, 1));
    let m = arg(5, 7);
    let n = (w * h) as usize;
    unsafe {
        let sim = cb_create(w, h, w * h * m, if uniform > 0 { m } else { 0 });
        let f =
            |id: u32, len: usize| std::slice::from_raw_parts_mut(cb_ptr(sim, id) as *mut f64, len);
        let nl = n * m as usize;
        let depth: Vec<f64> = (0..m).map(|k| 0.04 * 3f64.powi(k as i32)).collect();
        let ls = std::slice::from_raw_parts_mut(cb_ptr(sim, 0) as *mut u32, n + 1);
        let (cap, res, heat, temps) = (f(1, nl), f(2, nl), f(3, nl), f(4, nl));
        for i in 0..n {
            ls[i] = (i as u32) * m;
            for k in 0..m as usize {
                let slot = if uniform > 0 {
                    k * n + i
                } else {
                    i * m as usize + k
                };
                cap[slot] = 1.2e6 * depth[k];
                res[slot] = depth[k] / (2.0 * 0.01);
                heat[slot] = 1e-9 * 3000.0 * depth[k];
                temps[slot] = 250.0 + (i % 50) as f64;
            }
        }
        ls[n] = nl as u32;
        f(5, n).fill(0.12);
        f(6, n).fill(0.95);
        f(7, n).fill(0.015);
        let (phi, sin_phi, cos_phi, lon) = (
            f(10, h as usize),
            f(8, h as usize),
            f(9, h as usize),
            f(11, w as usize),
        );
        for y in 0..h as usize {
            phi[y] = (1.0 - 2.0 * (y as f64 + 0.5) / h as f64).asin();
            sin_phi[y] = phi[y].sin();
            cos_phi[y] = phi[y].cos();
        }
        for x in 0..w as usize {
            lon[x] = (360.0 * (x as f64 + 0.5) / w as f64 - 180.0) * 0.017453292519943295;
        }
        let e = 0.0167f64;
        let varpi: f64 = 282.94 * 0.017453292519943295;
        let e0 = 2.0 * (((1.0 - e) / (1.0 + e)).sqrt() * (-varpi / 2.0).tan()).atan();
        let p = f(12, 10);
        p.copy_from_slice(&[
            3.15576e7,
            2.55144e6,
            0.0,
            1.0,
            600.0,
            1361.0,
            e,
            varpi,
            (1.54f64 * 0.017453292519943295).sin(),
            e0 - e * e0.sin(),
        ]);
        assert_eq!(cb_prepare(sim), 0);
        let snap = f(4, nl).to_vec();
        for rep in 0..5 {
            f(4, nl).copy_from_slice(&snap);
            cb_set_time(sim, 0.0);
            let t = Instant::now();
            let status = cb_advance(sim, hours as f64 * 3600.0, 1e9);
            let ms = t.elapsed().as_secs_f64() * 1e3;
            let steps = f(13, 12)[1];
            println!(
                "rep {rep}: status {status} {ms:.2} ms, {steps} steps, {:.2} ns/layer-cell",
                ms * 1e6 / steps / nl as f64
            );
        }
    }
}
