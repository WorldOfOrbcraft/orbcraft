use m1_rust::PeriodicM1;

#[test]
fn invalid_inputs_and_failed_steps_preserve_state() {
    assert!(PeriodicM1::new([3, 1, 1], [1.0; 3], 0.34).is_err());
    assert!(PeriodicM1::new([0, 1, 1], [1.0; 3], 0.0).is_err());
    let solver = PeriodicM1::new([3, 1, 1], [1.0; 3], 0.25).unwrap();
    let mut state = vec![1.0; 12];
    let before = state.clone();
    assert!(solver.advance(&mut state, 0).is_err());
    assert_eq!(state, before);
    let solver = PeriodicM1::new([3, 1, 1], [1.0, f64::MAX, f64::MAX], 1.0).unwrap();
    let mut state = vec![1., 1., 1., -1., 1., 1., 0., 0., 0., 0., 0., 0.];
    let before = state.clone();
    assert!(solver.advance(&mut state, 1).is_err());
    assert_eq!(state, before);
}

#[test]
fn exact_streaming_wraps_across_every_axis() {
    for axis in 0..3 {
        let mut shape = [1; 3];
        shape[axis] = 4;
        let solver = PeriodicM1::new(shape, [1.0; 3], 0.25).unwrap();
        let mut state = vec![0.0; 16];
        let initial = [1.0, 2.0, 4.0, 8.0];
        let flux = (axis + 1) * 4;
        state[..4].copy_from_slice(&initial);
        state[flux..flux + 4].copy_from_slice(&initial);
        solver.advance(&mut state, 1).unwrap();
        let expected = [2.75, 1.75, 3.5, 7.0];
        assert_eq!(state[..4], expected);
        assert_eq!(state[flux..flux + 4], expected);
    }
}

#[test]
fn isotropic_energy_gradient_produces_expected_flux() {
    let solver = PeriodicM1::new([3, 1, 1], [1.0; 3], 0.25).unwrap();
    let mut state = vec![1., 2., 4., 0., 0., 0., 0., 0., 0., 0., 0., 0.];
    solver.advance(&mut state, 1).unwrap();
    assert_eq!(state[..3], [1.5, 2.125, 3.375]);
    for (actual, expected) in state[3..6].iter().zip([1. / 12., -1. / 8., 1. / 24.]) {
        assert!((actual - expected).abs() < 1e-15);
    }
    assert_eq!(state[6..], [0.; 6]);
}

#[test]
fn anisotropic_3d_grid_conserves_all_four_moments() {
    let n = 3 * 4 * 5;
    let solver = PeriodicM1::new([3, 4, 5], [1., 1.5, 2.], 0.4).unwrap();
    let mut state: Vec<_> = (0..4 * n)
        .map(|p| {
            let perturbation = ((p * 13 % 17) as f64 - 8.0) * 0.0125;
            if p < n {
                1.0 + perturbation
            } else {
                perturbation + 0.15
            }
        })
        .collect();
    let totals: Vec<_> = state
        .chunks_exact(n)
        .map(|block| block.iter().sum::<f64>())
        .collect();
    solver.advance(&mut state, 25).unwrap();
    for (block, total) in state.chunks_exact(n).zip(totals) {
        assert!((block.iter().sum::<f64>() - total).abs() < 1e-12);
    }
}
