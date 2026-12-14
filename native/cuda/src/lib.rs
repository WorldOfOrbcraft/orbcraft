//! Orbcraft CUDA backend: N-API surface for src/native/cuda.ts.
#![deny(clippy::all)]
mod driver;
mod encode;
#[allow(clippy::all)]
mod layout;
mod nvenc;
mod raster;
mod surface;

use napi::bindgen_prelude::*;
use napi_derive::napi;
use std::sync::Arc;

fn err(e: String) -> Error { Error::from_reason(e) }

#[napi(object)]
pub struct CudaProbe {
    pub available: bool,
    pub reason: Option<String>,
    pub device: Option<String>,
    pub compute_capability: Option<String>,
    pub driver_version: Option<u32>,
    pub memory_bytes: Option<f64>,
    pub multiprocessors: Option<u32>,
    pub ptx: Option<String>,
    pub nvenc: Vec<String>,
    pub nvenc_reason: Option<String>,
}

/// Loads the driver, JIT-compiles the PTX and lists NVENC codecs. Never throws.
#[napi]
pub fn probe() -> CudaProbe {
    match driver::device() {
        Err(reason) => CudaProbe { available: false, reason: Some(reason), device: None, compute_capability: None, driver_version: None,
            memory_bytes: None, multiprocessors: None, ptx: None, nvenc: vec![], nvenc_reason: None },
        Ok(d) => {
            let (nvenc, nvenc_reason) = match nvenc::Encoder::codecs() {
                Ok(c) => (c.into_iter().map(|c| c.name().to_string()).collect(), None),
                Err(e) => (vec![], Some(e)),
            };
            CudaProbe { available: true, reason: None, device: Some(d.name.clone()), compute_capability: Some(format!("{}.{}", d.compute.0, d.compute.1)),
                driver_version: Some(d.driver as u32), memory_bytes: Some(d.memory as f64), multiprocessors: Some(d.multiprocessors as u32),
                ptx: Some(d.ptx.to_string()), nvenc, nvenc_reason }
        }
    }
}

/// [free, total] device memory in bytes.
#[napi]
pub fn memory() -> Result<Vec<f64>> {
    let (free, total) = driver::device().map_err(err)?.memory_info().map_err(err)?;
    Ok(vec![free as f64, total as f64])
}

#[napi(object)]
pub struct SurfaceData {
    pub positions: Float32Array,
    pub normals: Float32Array,
    pub colors: Uint8Array,
    pub indices: Uint32Array,
    pub elevations: Option<Float64Array>,
    pub extent: f64,
}

#[napi]
pub struct CudaSurface { inner: Option<Arc<surface::Surface>> }

impl CudaSurface {
    fn get(&self) -> Result<&Arc<surface::Surface>> { self.inner.as_ref().ok_or_else(|| err("CUDA surface disposed".into())) }
}

#[napi]
impl CudaSurface {
    #[napi(factory)]
    pub fn upload(positions: Float32Array, normals: Float32Array, colors: Uint8Array, indices: Uint32Array, extent: f64) -> Result<CudaSurface> {
        let s = surface::Surface::upload(&positions, &normals, &colors, &indices, extent).map_err(err)?;
        Ok(CudaSurface { inner: Some(Arc::new(s)) })
    }

    /// Generate (heights None) or take sampled heights, then brush, paint, mesh and normals on the GPU.
    #[napi(factory)]
    #[allow(clippy::too_many_arguments)]
    pub fn build(segments: u32, seed: u32, radius: f64, sea: f64, exaggeration: f64, angles: Float64Array, heights: Option<Float64Array>,
                 edits: Float64Array, palette: Uint32Array, stops: Float64Array) -> Result<CudaSurface> {
        let spec = surface::BuildSpec { segments: segments as usize, seed, radius, sea, exaggeration, angles: &angles,
            heights: heights.as_deref(), edits: &edits, palette: &palette, stops: &stops, keep_heights: true };
        Ok(CudaSurface { inner: Some(Arc::new(surface::Surface::build(&spec).map_err(err)?)) })
    }

    #[napi(getter)]
    pub fn extent(&self) -> Result<f64> { Ok(self.get()?.extent) }
    #[napi(getter)]
    pub fn vertices(&self) -> Result<u32> { Ok(self.get()?.count as u32) }

    /// Replace vertex colours, e.g. after a host colour callback.
    #[napi]
    pub fn set_colors(&self, colors: Uint8Array) -> Result<()> {
        let s = self.get()?;
        if colors.len() != s.count * 3 { return Err(err("Invalid colour count".into())); }
        let stream = driver::Stream::new().map_err(err)?;
        s.colors.upload(&colors, stream.0).map_err(err)?;
        stream.sync().map_err(err)
    }

    #[napi]
    pub fn download(&self) -> Result<SurfaceData> {
        let s = self.get()?;
        let stream = driver::Stream::new().map_err(err)?;
        let mut positions = vec![0f32; s.count * 3];
        let mut normals = vec![0f32; s.count * 3];
        let mut colors = vec![0u8; s.count * 3];
        let mut indices = vec![0u32; s.index_count];
        let mut elevations = s.heights.as_ref().map(|_| vec![0f64; s.count]);
        s.positions.download(&mut positions, stream.0).map_err(err)?;
        s.normals.download(&mut normals, stream.0).map_err(err)?;
        s.colors.download(&mut colors, stream.0).map_err(err)?;
        s.indices.download(&mut indices, stream.0).map_err(err)?;
        if let (Some(h), Some(out)) = (&s.heights, elevations.as_mut()) { h.download(out, stream.0).map_err(err)?; }
        stream.sync().map_err(err)?;
        Ok(SurfaceData { positions: positions.into(), normals: normals.into(), colors: colors.into(), indices: indices.into(),
            elevations: elevations.map(Into::into), extent: s.extent })
    }

    /// Free device memory now; renderers holding the surface keep it alive until disposed.
    #[napi]
    pub fn dispose(&mut self) { self.inner = None; }
}

#[napi]
pub struct CudaRenderer { target: Option<raster::Target>, stream: driver::Stream, host: driver::Pinned }

#[napi]
impl CudaRenderer {
    #[napi(constructor)]
    pub fn new(surface: &CudaSurface, width: u32, height: u32, light: Float64Array) -> Result<CudaRenderer> {
        let light = raster::Light::from_table(&light).map_err(err)?;
        let target = raster::Target::new(surface.get()?.clone(), width as usize, height as usize, light).map_err(err)?;
        Ok(CudaRenderer { target: Some(target), stream: driver::Stream::new().map_err(err)?, host: driver::Pinned::new(width as usize * height as usize * 4).map_err(err)? })
    }

    /// camera = [cos lon, sin lon, cos lat, sin lat, disc radius px, px per metre]; background 0 transparent, 1 space.
    #[napi]
    pub fn render_into(&mut self, mut out: Uint8Array, camera: Float64Array, seed: u32, background: u32) -> Result<()> {
        let t = self.target.as_mut().ok_or_else(|| err("CUDA renderer disposed".into()))?;
        let size = t.width * t.height * 4;
        if out.len() != size { return Err(err("Invalid target length".into())); }
        if camera.len() != 6 { return Err(err("Invalid camera".into())); }
        let cam = raster::Camera { a: camera[0], b: camera[1], c: camera[2], d: camera[3], radius: camera[4], scale: camera[5] };
        t.render(cam, seed, background, self.stream.0).map_err(err)?;
        let d = driver::device().map_err(err)?;
        unsafe {
            d.check((d.api.cuMemcpyDtoHAsync_v2)(self.host.ptr as *mut _, t.pixels.ptr, size, self.stream.0), "cuMemcpyDtoHAsync").map_err(err)?;
        }
        self.stream.sync().map_err(err)?;
        // SAFETY: the caller owns the view for the duration of this synchronous call.
        let dst = unsafe { out.as_mut() };
        dst.copy_from_slice(self.host.slice());
        Ok(())
    }

    #[napi]
    pub fn dispose(&mut self) { self.target = None; }
}

#[napi(object)]
pub struct FrameProfile {
    /// Median GPU milliseconds per stage over the iterations.
    pub background: f64,
    pub project: f64,
    pub depth: f64,
    pub resolve: f64,
    pub readback: f64,
    pub total: f64,
}

/// Time each render stage with CUDA events (median of `iterations` frames, one warm-up).
#[napi]
pub fn profile(surface: &CudaSurface, width: u32, height: u32, camera: Float64Array, light: Float64Array, seed: u32, background: u32,
               iterations: u32) -> Result<FrameProfile> {
    if camera.len() != 6 || iterations == 0 { return Err(err("Invalid camera or iterations".into())); }
    let light = raster::Light::from_table(&light).map_err(err)?;
    let mut t = raster::Target::new(surface.get()?.clone(), width as usize, height as usize, light).map_err(err)?;
    let stream = driver::Stream::new().map_err(err)?;
    let host = driver::Pinned::new(width as usize * height as usize * 4).map_err(err)?;
    let start = driver::Event::new(true).map_err(err)?;
    let marks = [driver::Event::new(true).map_err(err)?, driver::Event::new(true).map_err(err)?,
        driver::Event::new(true).map_err(err)?, driver::Event::new(true).map_err(err)?];
    let done = driver::Event::new(true).map_err(err)?;
    let cam = raster::Camera { a: camera[0], b: camera[1], c: camera[2], d: camera[3], radius: camera[4], scale: camera[5] };
    let d = driver::device().map_err(err)?;
    let mut samples: Vec<[f64; 6]> = Vec::new();
    for i in 0..=iterations {
        // Vary the seed so the cached star field is redrawn: the profile covers a cold background.
        let seed = seed.wrapping_add(i);
        start.record(stream.0).map_err(err)?;
        t.render_marked(cam, seed, background, stream.0, Some(&marks)).map_err(err)?;
        unsafe {
            d.check((d.api.cuMemcpyDtoHAsync_v2)(host.ptr as *mut _, t.pixels.ptr, host.bytes, stream.0), "cuMemcpyDtoHAsync").map_err(err)?;
        }
        done.record(stream.0).map_err(err)?;
        done.sync().map_err(err)?;
        if i == 0 { continue; }
        let at = |e: &driver::Event, from: &driver::Event| e.since(from).map(f64::from).map_err(err);
        samples.push([at(&marks[0], &start)?, at(&marks[1], &marks[0])?, at(&marks[2], &marks[1])?, at(&marks[3], &marks[2])?,
            at(&done, &marks[3])?, at(&done, &start)?]);
    }
    let median = |k: usize| { let mut v: Vec<f64> = samples.iter().map(|s| s[k]).collect(); v.sort_by(f64::total_cmp); v[v.len() / 2] };
    Ok(FrameProfile { background: median(0), project: median(1), depth: median(2), resolve: median(3), readback: median(4), total: median(5) })
}

#[napi(object)]
pub struct EncodeOptions {
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    pub seed: u32,
    pub background: u32,
    pub codec: String,
    /// "nvenc" (zero-copy, default) or "ffmpeg" (pinned readback into FFmpeg's *_nvenc).
    pub mode: Option<String>,
    pub quality: Option<u32>,
    pub preset: Option<u32>,
    pub bframes: Option<bool>,
    pub output: String,
    pub ffmpeg: Option<String>,
}

#[napi(object)]
pub struct EncodeStats { pub frames: u32, pub bytes: f64, pub milliseconds: f64 }

pub struct EncodeTask(Option<encode::Job>);

impl Task for EncodeTask {
    type Output = encode::Stats;
    type JsValue = EncodeStats;
    fn compute(&mut self) -> Result<Self::Output> {
        let job = self.0.take().ok_or_else(|| err("encode task reused".into()))?;
        encode::run(&job).map_err(err)
    }
    fn resolve(&mut self, _env: Env, s: Self::Output) -> Result<Self::JsValue> {
        Ok(EncodeStats { frames: s.frames, bytes: s.bytes, milliseconds: s.milliseconds })
    }
}

/// Render and encode a clip on a libuv worker thread. cameras holds 6 numbers per frame.
#[napi]
pub fn encode(surface: &CudaSurface, options: EncodeOptions, cameras: Float64Array, light: Float64Array) -> Result<AsyncTask<EncodeTask>> {
    if cameras.len() % 6 != 0 || cameras.is_empty() { return Err(err("Invalid camera list".into())); }
    if options.width % 2 != 0 || options.height % 2 != 0 || options.fps == 0 { return Err(err("Expected even frame size and positive fps".into())); }
    let mode = match options.mode.as_deref().unwrap_or("nvenc") {
        "nvenc" => encode::Mode::Nvenc, "ffmpeg" => encode::Mode::Ffmpeg, m => return Err(err(format!("Unknown mode {m}"))),
    };
    let job = encode::Job {
        surface: surface.get()?.clone(),
        width: options.width, height: options.height, fps: options.fps, seed: options.seed, background: options.background,
        light: raster::Light::from_table(&light).map_err(err)?,
        cameras: cameras.chunks_exact(6).map(|c| raster::Camera { a: c[0], b: c[1], c: c[2], d: c[3], radius: c[4], scale: c[5] }).collect(),
        codec: nvenc::Codec::parse(&options.codec).map_err(err)?,
        mode,
        quality: options.quality.unwrap_or(19),
        preset: options.preset.unwrap_or(4).clamp(1, 7),
        bframes: options.bframes.unwrap_or(false),
        output: options.output,
        ffmpeg: options.ffmpeg.unwrap_or_else(|| "ffmpeg".into()),
    };
    Ok(AsyncTask::new(EncodeTask(Some(job))))
}
