//! Periodic, transparent Levermore M1 in Minkowski spacetime (c = 1).
//! External state consists of four contiguous blocks in E, Fx, Fy, Fz order.

pub struct PeriodicM1 {
    shape: [usize; 3],
    cells: usize,
    half_courant: [f64; 3],
    center_weight: f64,
    neighbors: [Vec<[usize; 2]>; 3],
}

impl PeriodicM1 {
    pub fn new(shape: [usize; 3], spacing: [f64; 3], dt: f64) -> Result<Self, String> {
        if shape.contains(&0) {
            return Err("grid dimensions must be positive".into());
        }
        let cells = shape
            .into_iter()
            .try_fold(1usize, usize::checked_mul)
            .filter(|&count| count <= isize::MAX as usize / 32)
            .ok_or("grid size overflow")?;
        if !dt.is_finite() || dt < 0.0 || spacing.iter().any(|&h| !h.is_finite() || h <= 0.0) {
            return Err(
                "spacing must be finite and positive, and dt finite and nonnegative".into(),
            );
        }
        let courant = spacing.map(|h| dt / h);
        if courant.iter().sum::<f64>() > 1.0 {
            return Err("CFL requires dt/dx + dt/dy + dt/dz <= 1".into());
        }
        let stride = [shape[1] * shape[2], shape[2], 1];
        let active =
            std::array::from_fn::<_, 3, _>(|a| if shape[a] > 1 { courant[a] } else { 0.0 });
        let neighbors = std::array::from_fn(|a| {
            let n = shape[a];
            (0..n)
                .map(|i| {
                    let minus = if i == 0 { n - 1 } else { i - 1 };
                    let plus = if i + 1 == n { 0 } else { i + 1 };
                    [minus * stride[a], plus * stride[a]]
                })
                .collect()
        });
        Ok(Self {
            shape,
            cells,
            half_courant: active.map(|c| 0.5 * c),
            center_weight: 1.0 - active.iter().sum::<f64>(),
            neighbors,
        })
    }

    pub fn value_count(&self) -> usize {
        4 * self.cells
    }

    /// Advances in place on success. Errors leave the input slice intact.
    pub fn advance(&self, soa: &mut [f64], steps: usize) -> Result<(), String> {
        if soa.len() != self.value_count() {
            return Err(format!(
                "expected {} f64 values, got {}",
                self.value_count(),
                soa.len()
            ));
        }
        let n = self.cells;
        let mut state: Vec<[f64; 4]> = (0..n)
            .map(|p| std::array::from_fn(|q| soa[q * n + p]))
            .collect();
        let mut pressure = vec![[[0.0; 3]; 3]; n];
        let mut next = vec![[0.0; 4]; n];
        for step in 0..=steps {
            for (p, (&u, tensor)) in state.iter().zip(&mut pressure).enumerate() {
                *tensor = pressure_tensor(u)
                    .ok_or_else(|| format!("invalid state at step {step}, cell {p}: {u:?}"))?;
            }
            if step == steps || self.center_weight == 1.0 && self.half_courant == [0.0; 3] {
                break;
            }
            self.step(&state, &pressure, &mut next);
            std::mem::swap(&mut state, &mut next);
        }
        for (p, u) in state.into_iter().enumerate() {
            for q in 0..4 {
                soa[q * n + p] = u[q];
            }
        }
        Ok(())
    }

    fn step(&self, state: &[[f64; 4]], pressure: &[[[f64; 3]; 3]], next: &mut [[f64; 4]]) {
        let [_, ny, nz] = self.shape;
        for (p, out) in next.iter_mut().enumerate() {
            let x = p / (ny * nz);
            let y = (p / nz) % ny;
            let z = p % nz;
            let origins = [p - x * ny * nz, p - y * nz, p - z];
            let coords = [x, y, z];
            *out = state[p].map(|u| self.center_weight * u);
            // Split the Rusanov stencil into weighted U+F and U-F terms.
            // Apply weights before addition to avoid overflowing representable sums.
            for a in 0..3 {
                let w = self.half_courant[a];
                if w == 0.0 {
                    continue;
                }
                let [minus, plus] = self.neighbors[a][coords[a]].map(|offset| origins[a] + offset);
                let [pmx, pmy, pmz] = pressure[minus][a];
                let [ppx, ppy, ppz] = pressure[plus][a];
                let fm = [state[minus][a + 1], pmx, pmy, pmz];
                let fp = [state[plus][a + 1], ppx, ppy, ppz];
                for q in 0..4 {
                    out[q] += (w * state[minus][q] + w * fm[q]) + (w * state[plus][q] - w * fp[q]);
                }
            }
        }
    }
}

fn pressure_tensor([e, fx, fy, fz]: [f64; 4]) -> Option<[[f64; 3]; 3]> {
    if !e.is_finite() || e <= 0.0 {
        return None;
    }
    let [x, y, z] = [fx / e, fy / e, fz / e];
    let f2 = x * x + y * y + z * z;
    // Allow binary64 roundoff at the realizability boundary without changing U.
    if !f2.is_finite() || f2 > 1.0 + 8.0 * f64::EPSILON {
        return None;
    }
    let gap = (1.0 - f2).max(0.0);
    let s = (1.0 + 3.0 * gap).sqrt();
    let iso = e * (gap / (1.0 + s));
    let b = 3.0 / (2.0 + s);
    let xx = iso + (b * x * x) * e;
    let yy = iso + (b * y * y) * e;
    let zz = iso + (b * z * z) * e;
    let xy = (b * x * y) * e;
    let xz = (b * x * z) * e;
    let yz = (b * y * z) * e;
    Some([[xx, xy, xz], [xy, yy, yz], [xz, yz, zz]])
}
