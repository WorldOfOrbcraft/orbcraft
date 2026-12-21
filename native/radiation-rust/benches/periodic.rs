use m1_rust::PeriodicM1;
use std::hint::black_box;
use std::time::Instant;

fn main() {
    let n = 64usize.pow(3);
    let steps = 40;
    let solver = PeriodicM1::new([64; 3], [1.0; 3], 0.25).unwrap();
    let mut state = vec![0.0; 4 * n];
    for p in 0..n {
        state[p] = 1.0 + (p % 127) as f64 * 0.001;
        state[n + p] = 0.2;
        state[2 * n + p] = -0.1;
    }
    let start = Instant::now();
    solver.advance(black_box(&mut state), steps).unwrap();
    let seconds = start.elapsed().as_secs_f64();
    println!(
        "64^3 × {steps} steps: {seconds:.3} s, {:.2} million cell steps/s",
        (n * steps) as f64 / seconds / 1e6
    );
    black_box(state);
}
