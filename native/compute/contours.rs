mod buffer;
// Walk clockwise edges. A crossing from outside to inside starts a directed
// segment (north points up, grid rows increase southward).
fn compute(_: u32, d: &[f64], out: &mut Vec<f64>) {
    let w = d[0] as i32;
    let h = d[1] as i32;
    let t = d[2];
    let pad = d[3] as i32;
    let get = |x: i32, y: i32| {
        if x < 0 || x >= w || y < 0 || y >= h {
            return f64::NEG_INFINITY;
        }
        let v = d[5 + (y * w + x) as usize];
        if v.is_finite() && v != d[4] {
            v
        } else {
            f64::NEG_INFINITY
        }
    };
    for y in -pad..h - 1 + pad {
        for x in -pad..w - 1 + pad {
            let v = [get(x, y), get(x + 1, y), get(x + 1, y + 1), get(x, y + 1)];
            if pad == 0 && v.contains(&f64::NEG_INFINITY) {
                continue;
            }
            let inside = v.map(|a| a >= t);
            let mut edges = [0; 4];
            let mut n = 0;
            for i in 0..4 {
                if inside[i] != inside[(i + 1) % 4] {
                    edges[n] = i;
                    n += 1
                }
            }
            let mut emit = |a: usize, b: usize| {
                let (s, e) = if inside[a] { (b, a) } else { (a, b) };
                out.extend([x as f64, y as f64, s as f64, e as f64])
            };
            if n == 2 {
                emit(edges[0], edges[1])
            } else if n == 4 {
                let center = v.iter().sum::<f64>() / 4. >= t;
                for i in 0..4 {
                    if inside[i] != center {
                        emit((i + 3) % 4, i)
                    }
                }
            }
        }
    }
}
