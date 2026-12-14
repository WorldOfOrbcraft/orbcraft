//! Frame target: raster.rs semantics on the GPU. One target per clip/stream.
use crate::args;
use crate::driver::{device, Buffer, Event, Handle};
use crate::surface::Surface;
use std::sync::Arc;

/// Mirrors `struct Light` in kernels/production.cu (200 bytes).
#[repr(C)]
#[derive(Clone, Copy, Default)]
pub struct Light {
    pub values: [f64; 23],
    pub glint_power: u32,
    pub star_threshold: u32,
    pub star_mask: u32,
    pub pad: u32,
}
const _: () = assert!(std::mem::size_of::<Light>() == 200);

impl Light {
    /// 26 numbers in the order of src/production/cudaContract.ts `lightTable`.
    pub fn from_table(t: &[f64]) -> Result<Light, String> {
        if t.len() != 26 || t.iter().any(|v| !v.is_finite()) { return Err("Invalid light table".into()); }
        let mut values = [0.; 23];
        values.copy_from_slice(&t[..23]);
        let int = |v: f64| if v >= 0. && v <= u32::MAX as f64 && v.fract() == 0. { Ok(v as u32) } else { Err("Invalid light integer".to_string()) };
        Ok(Light { values, glint_power: int(t[23])?, star_threshold: int(t[24])?, star_mask: int(t[25])?, pad: 0 })
    }
}

#[derive(Clone, Copy)]
pub struct Camera { pub a: f64, pub b: f64, pub c: f64, pub d: f64, pub radius: f64, pub scale: f64 }

pub struct Target {
    pub surface: Arc<Surface>,
    pub width: usize,
    pub height: usize,
    pub light: Light,
    projected: Buffer,
    lit: Buffer,
    keys: Buffer,
    pub pixels: Buffer,
    sky: Buffer,
    sky_key: Option<(u64, u32)>,
}

impl Target {
    pub fn new(surface: Arc<Surface>, width: usize, height: usize, light: Light) -> Result<Target, String> {
        if width == 0 || height == 0 || width > 4096 || height > 4096 { return Err("Invalid frame dimensions".into()); }
        let px = width * height;
        Ok(Target {
            projected: Buffer::new(surface.count * 16)?,
            lit: Buffer::new(surface.count * 16)?,
            keys: Buffer::new(px * 8)?,
            pixels: Buffer::new(px * 4)?,
            sky: Buffer::new(px * 4)?,
            sky_key: None,
            surface, width, height, light,
        })
    }

    /// Enqueue one frame into `self.pixels` on `stream`. background: 0 transparent, else space.
    pub fn render(&mut self, cam: Camera, seed: u32, background: u32, stream: Handle) -> Result<(), String> {
        self.render_marked(cam, seed, background, stream, None)
    }

    /// render() with events recorded after the background, project, depth and resolve stages.
    pub fn render_marked(&mut self, cam: Camera, seed: u32, background: u32, stream: Handle, marks: Option<&[Event; 4]>) -> Result<(), String> {
        let mark = |i: usize| marks.map_or(Ok(()), |m| m[i].record(stream));
        let d = device()?;
        let k = &d.kernels;
        let (w, h) = (self.width as i32, self.height as i32);
        let px = self.width * self.height;
        let light = self.light;
        unsafe {
            if background == 0 {
                d.check((d.api.cuMemsetD8Async)(self.pixels.ptr, 0, px * 4, stream), "cuMemsetD8")?;
            } else {
                // The star field depends only on size, disc radius and seed.
                if self.sky_key != Some((cam.radius.to_bits(), seed)) {
                    let (sp, r) = (self.sky.ptr, cam.radius);
                    d.launch(k.sky, ((self.width as u32).div_ceil(16), (self.height as u32).div_ceil(16)), (16, 16), stream,
                        &mut args!(sp, w, h, r, seed, light))?;
                    self.sky_key = Some((cam.radius.to_bits(), seed));
                }
                d.check((d.api.cuMemcpyDtoDAsync_v2)(self.pixels.ptr, self.sky.ptr, px * 4, stream), "cuMemcpyDtoD")?;
            }
            d.check((d.api.cuMemsetD32Async)(self.keys.ptr, 0, px * 2, stream), "cuMemsetD32")?;
        }
        mark(0)?;
        let s = &self.surface;
        let (pp, np, cp, count) = (s.positions.ptr, s.normals.ptr, s.colors.ptr, s.count as i32);
        let (prj, lit) = (self.projected.ptr, self.lit.ptr);
        let (a, b, c, dd, radius, scale) = (cam.a, cam.b, cam.c, cam.d, cam.radius, cam.scale);
        d.launch_linear(k.project, s.count, stream, &mut args!(pp, np, cp, count, a, b, c, dd, radius, scale, w, h, prj, lit, light))?;
        mark(1)?;
        let (ip, tris, kp) = (s.indices.ptr, (s.index_count / 3) as i32, self.keys.ptr);
        d.launch_linear(k.raster_depth, s.index_count / 3, stream, &mut args!(prj, ip, tris, w, h, kp))?;
        mark(2)?;
        let out = self.pixels.ptr;
        d.launch(k.raster_resolve, ((self.width as u32).div_ceil(16), (self.height as u32).div_ceil(16)), (16, 16), stream,
            &mut args!(kp, prj, lit, ip, w, h, out))?;
        mark(3)
    }
}
