/* ISC License

Copyright (c) 2019, Mapbox

Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright notice
and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.
*/
mod buffer;
type Point = (usize, usize);
type Triangle = [Point; 3];
fn mid(a: Point, b: Point) -> Point {
    ((a.0 + b.0) / 2, (a.1 + b.1) / 2)
}
fn split([a, b, c]: Triangle) -> [Triangle; 2] {
    let m = mid(a, b);
    [[c, a, m], [b, c, m]]
}
fn branch([a, _, c]: Triangle) -> bool {
    a.0.abs_diff(c.0) + a.1.abs_diff(c.1) > 1
}
// RTIN traversal compatible with Mapbox Martini. Resolve a whole level before
// its parents because adjacent triangles share the error at their midpoint.
fn compute(_: u32, d: &[f64], out: &mut Vec<f64>) {
    let w = d[0] as usize;
    let n = w - 1;
    let z = &d[2..];
    let idx = |(x, y): Point| y * w + x;
    let roots = [[(0, 0), (n, n), (n, 0)], [(n, n), (0, 0), (0, n)]];
    let mut errors = vec![0f32; w * w];
    // Scan edge midpoints and then square centres at each resolution.
    // This avoids retaining a triangle tree proportional to the source DEM.
    let mut step = 1;
    while step < n {
        for diagonal in [false, true] {
            let mut update = |a: Point, b: Point, c: Point| {
                let m = idx(mid(a, b));
                let e = ((z[idx(a)] + z[idx(b)]) / 2. - z[m]).abs() as f32;
                let mut err = errors[m];
                let mut include = |v: f32| {
                    if v.is_nan() || v > err {
                        err = v
                    }
                };
                include(e);
                if diagonal || step > 1 {
                    include(errors[idx(mid(a, c))]);
                    include(errors[idx(mid(b, c))]);
                }
                errors[m] = err;
            };
            for y in (step..n).step_by(2 * step) {
                for x in (step..n).step_by(2 * step) {
                    let a = (x - step, y - step);
                    let b = (x + step, y + step);
                    let c = (x + step, y - step);
                    let d = (x - step, y + step);
                    if !diagonal {
                        for (u, v) in [(a, c), (c, b), (b, d), (d, a)] {
                            update(u, v, (x, y))
                        }
                    } else if ((x / step + y / step) % 4) == 2 {
                        update(a, b, c);
                        update(a, b, d);
                    } else {
                        update(c, d, a);
                        update(c, d, b);
                    }
                }
            }
        }
        step *= 2;
    }
    let mut ids = vec![usize::MAX; w * w];
    let mut stack = vec![roots[1], roots[0]];
    let mut triangles = Vec::new();
    out.push(0.);
    while let Some(t) = stack.pop() {
        if branch(t) && errors[idx(mid(t[0], t[1]))] as f64 > d[1] {
            let [left, right] = split(t);
            stack.extend([right, left])
        } else {
            for p in t {
                let id = &mut ids[idx(p)];
                if *id == usize::MAX {
                    *id = out.len() / 2;
                    out.extend([p.0 as f64, p.1 as f64])
                }
                triangles.push(*id as u32);
            }
        }
    }
    out[0] = (out.len() - 1) as f64;
    out.extend(triangles.into_iter().map(f64::from));
}
