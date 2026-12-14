mod buffer;
// Climate inputs: parameters, zonal temperature, rain and three per-cell fields.
fn compute(_: u32, d: &[f64], out: &mut Vec<f64>) {
    let w = d[0] as usize;
    let h = d[1] as usize;
    let c = d[2] as usize;
    let periods = d[3] as usize;
    let sea = d[4];
    let edge = d[5];
    let recharge = d[6];
    let rainout = d[7];
    let gain = d[8];
    let loss = d[9];
    let continental = d[10];
    let ocean = d[11];
    let land_factor = d[12];
    let lapse = d[13];
    let n = w * h;
    let m = n * periods;
    let (wind, rest) = d[14..].split_at(h);
    let (east, rest) = rest.split_at(h);
    let (zonal, rest) = rest.split_at(h * periods);
    let (mean, rest) = rest.split_at(h);
    let (rain, rest) = rest.split_at(h * periods);
    let (land, rest) = rest.split_at(n);
    let (height, coast) = rest.split_at(n);
    out.resize(2 * m + 2 * n, 0.);
    for y in 0..h {
        let row = y * w;
        let dx = east[y] / 1000.;
        let mut start = if wind[y] > 0. { 0 } else { c - 1 };
        let mut moisture = edge;
        if c < w {
            if let Some(x) = (0..c).find(|&x| land[row + x] == 0.) {
                start = x;
                moisture = 1.
            } else {
                moisture = 0.
            }
        }
        let mut previous = height[row + start];
        let decay = (-dx / rainout).exp();
        let restore = 1. - (-dx / recharge).exp();
        for k in 0..if c < w { 2 * c } else { c } {
            let i = row
                + if wind[y] > 0. {
                    (start + k) % c
                } else {
                    (start + c - k % c) % c
                };
            let dry = land[i] != 0.;
            let z = if dry { height[i].max(sea) } else { sea };
            let humidity = if dry {
                let rise = (z - previous).max(0.) / 1000.;
                let amount = (moisture * (1. + gain * rise)).min(3.);
                moisture *= decay * (-loss * rise).exp();
                amount
            } else {
                moisture += (1. - moisture) * restore;
                1.
            };
            previous = z;
            if c < w && k < c {
                continue;
            }
            let factor = if dry {
                1. - (-coast[i] / continental).exp()
            } else {
                0.
            };
            let season = ocean + (land_factor - ocean) * factor;
            for p in 0..periods {
                let idx = y * periods + p;
                let t = mean[y] + season * (zonal[idx] - mean[y]) - lapse * (z - sea);
                let r = rain[idx] * humidity;
                out[p * n + i] = t;
                out[m + p * n + i] = r;
                out[2 * m + i] = (out[2 * m + i] + t / periods as f64) as f32 as f64;
                out[2 * m + n + i] = (out[2 * m + n + i] + r) as f32 as f64;
            }
        }
    }
}
