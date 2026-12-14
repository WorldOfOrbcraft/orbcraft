//! Device-resident production surface: generation, brushes, colours, mesh and
//! normals (production.rs + scene.ts semantics), or an uploaded host mesh.
use crate::args;
use crate::driver::{device, Buffer, Stream};
use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};

pub struct Surface {
    pub count: usize,
    pub positions: Buffer,
    pub normals: Buffer,
    pub colors: Buffer,
    pub indices: Buffer,
    pub index_count: usize,
    pub heights: Option<Buffer>,
    pub extent: f64,
}

/// Canonical pole-capped grid connectivity, identical to production.rs `connect`
/// and topology.ts `visitFaces`, plus the vertex -> faces table (ascending).
pub struct Topology { pub indices: Vec<u32>, pub offsets: Vec<u32>, pub faces: Vec<u32> }

pub fn connect(n: usize) -> Vec<u32> {
    let rows = n / 2;
    let count = 2 + n * (rows - 1);
    let mut out = Vec::with_capacity(6 * (count - 2));
    for j in 0..rows {
        let upper = 1 + j.saturating_sub(1) * n;
        let lower = 1 + j * n;
        for i in 0..n {
            let next = if i + 1 == n { 0 } else { i + 1 };
            let c = if j + 1 == rows { lower } else { lower + i };
            if j != 0 { out.extend_from_slice(&[(upper + i) as u32, c as u32, (upper + next) as u32]); }
            if j + 1 != rows {
                let b = if j == 0 { 0 } else { upper + next };
                out.extend_from_slice(&[b as u32, c as u32, (lower + next) as u32]);
            }
        }
    }
    out
}

pub fn topology(n: usize) -> Arc<Topology> {
    static CACHE: OnceLock<Mutex<HashMap<usize, Arc<Topology>>>> = OnceLock::new();
    let cache = CACHE.get_or_init(Default::default);
    if let Some(t) = cache.lock().unwrap().get(&n) { return t.clone(); }
    let indices = connect(n);
    let count = 2 + n * (n / 2 - 1);
    let mut offsets = vec![0u32; count + 1];
    for &v in &indices { offsets[v as usize + 1] += 1; }
    for i in 0..count { offsets[i + 1] += offsets[i]; }
    let mut fill = offsets.clone();
    let mut faces = vec![0u32; indices.len()];
    for (f, tri) in indices.chunks_exact(3).enumerate() {
        for &v in tri { faces[fill[v as usize] as usize] = f as u32; fill[v as usize] += 1; }
    }
    let t = Arc::new(Topology { indices, offsets, faces });
    cache.lock().unwrap().insert(n, t.clone());
    t
}

pub struct BuildSpec<'a> {
    pub segments: usize,
    pub seed: u32,
    pub radius: f64,
    pub sea: f64,
    pub exaggeration: f64,
    pub angles: &'a [f64],
    /// Host heights in metres (NaN = missing); None generates illustrative terrain.
    pub heights: Option<&'a [f64]>,
    /// 8 doubles per edit: x, y, z, limit, radiusM, strengthM, targetM, mode.
    pub edits: &'a [f64],
    /// Palette (u32 per stop) and stops in metres; empty skips painting.
    pub palette: &'a [u32],
    pub stops: &'a [f64],
    pub keep_heights: bool,
}

#[repr(C)]
#[derive(Clone, Copy)]
struct Edit { x: f64, y: f64, z: f64, limit: f64, radius: f64, strength: f64, target: f64, mode: i32, pad: i32 }

impl Surface {
    pub fn upload(positions: &[f32], normals: &[f32], colors: &[u8], indices: &[u32], extent: f64) -> Result<Surface, String> {
        let count = positions.len() / 3;
        if positions.len() % 3 != 0 || normals.len() != positions.len() || colors.len() != positions.len() || indices.len() % 3 != 0 {
            return Err("Invalid surface buffers".into());
        }
        if indices.iter().any(|&i| i as usize >= count) { return Err("Invalid triangle index".into()); }
        let stream = Stream::new()?;
        let s = Surface {
            count,
            positions: Buffer::new(positions.len() * 4)?,
            normals: Buffer::new(normals.len() * 4)?,
            colors: Buffer::new(colors.len())?,
            indices: Buffer::new(indices.len() * 4)?,
            index_count: indices.len(),
            heights: None,
            extent,
        };
        s.positions.upload(positions, stream.0)?;
        s.normals.upload(normals, stream.0)?;
        s.colors.upload(colors, stream.0)?;
        s.indices.upload(indices, stream.0)?;
        stream.sync()?;
        Ok(s)
    }

    pub fn build(spec: &BuildSpec) -> Result<Surface, String> {
        let n = spec.segments;
        if !(12..=768).contains(&n) || n % 2 != 0 { return Err("Invalid segments".into()); }
        if spec.angles.len() != 3 * n + 2 { return Err("Invalid angle table".into()); }
        let count = 2 + n * (n / 2 - 1);
        if spec.heights.is_some_and(|h| h.len() != count) { return Err("Invalid height count".into()); }
        if spec.edits.len() % 8 != 0 || (!spec.palette.is_empty() && spec.palette.len() != spec.stops.len()) {
            return Err("Invalid edits or palette".into());
        }
        let d = device()?;
        let k = &d.kernels;
        let topo = topology(n);
        let stream = Stream::new()?;
        let s0 = stream.0;
        let angles = Buffer::new(spec.angles.len() * 8)?;
        angles.upload(spec.angles, s0)?;
        let heights = Buffer::new(count * 8)?;
        let (ap, hp, ni, ci) = (angles.ptr, heights.ptr, n as i32, count as i32);
        match spec.heights {
            Some(h) => heights.upload(h, s0)?,
            None => {
                let seed = spec.seed;
                d.launch_linear(k.surface_generate, count, s0, &mut args!(ap, ni, ci, seed, hp))?;
            }
        }
        let edits: Vec<Edit> = spec.edits.chunks_exact(8).map(|e| Edit {
            x: e[0], y: e[1], z: e[2], limit: e[3], radius: e[4], strength: e[5], target: e[6], mode: e[7] as i32, pad: 0,
        }).collect();
        let edit_buffer = Buffer::new(edits.len().max(1) * std::mem::size_of::<Edit>())?;
        if !edits.is_empty() {
            edit_buffer.upload(&edits, s0)?;
            let (ep, ec, r) = (edit_buffer.ptr, edits.len() as i32, spec.radius);
            d.launch_linear(k.surface_brush, count, s0, &mut args!(ap, ni, ci, hp, ep, ec, r))?;
        }
        let colors = Buffer::new(count * 3)?;
        let palette = Buffer::new(spec.palette.len().max(1) * 4)?;
        let stops = Buffer::new(spec.stops.len().max(1) * 8)?;
        if !spec.palette.is_empty() {
            palette.upload(spec.palette, s0)?;
            stops.upload(spec.stops, s0)?;
            let (pp, sp, sc, cp, sea) = (palette.ptr, stops.ptr, spec.stops.len() as i32, colors.ptr, spec.sea);
            d.launch_linear(k.surface_paint, count, s0, &mut args!(hp, ci, sea, pp, sp, sc, cp))?;
        }
        let positions = Buffer::new(count * 12)?;
        let normals = Buffer::new(count * 12)?;
        let indices = Buffer::new(topo.indices.len() * 4)?;
        let offsets = Buffer::new(topo.offsets.len() * 4)?;
        let faces = Buffer::new(topo.faces.len() * 4)?;
        indices.upload(&topo.indices, s0)?;
        offsets.upload(&topo.offsets, s0)?;
        faces.upload(&topo.faces, s0)?;
        // Extent starts at the radius; positive doubles order like their bits.
        let extent = Buffer::new(8)?;
        let flags = Buffer::new(4)?;
        extent.upload(&[spec.radius.to_bits()], s0)?;
        flags.upload(&[0i32], s0)?;
        let (pp, ep, r, sea, ex) = (positions.ptr, extent.ptr, spec.radius, spec.sea, spec.exaggeration);
        d.launch_linear(k.surface_positions, count, s0, &mut args!(ap, ni, ci, hp, r, sea, ex, pp, ep))?;
        let (ip, op, fp, np, bad) = (indices.ptr, offsets.ptr, faces.ptr, normals.ptr, flags.ptr);
        d.launch_linear(k.surface_normals, count, s0, &mut args!(pp, ip, op, fp, ci, np, bad))?;
        let mut bits = [0u64];
        let mut invalid = [0i32];
        extent.download(&mut bits, s0)?;
        flags.download(&mut invalid, s0)?;
        stream.sync()?;
        if invalid[0] != 0 { return Err("Invalid mesh normal".into()); }
        Ok(Surface {
            count, positions, normals, colors, indices, index_count: topo.indices.len(),
            heights: if spec.keep_heights { Some(heights) } else { None }, extent: f64::from_bits(bits[0]),
        })
    }
}
