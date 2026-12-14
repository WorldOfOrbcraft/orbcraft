//! Turntable video jobs: render on the GPU and encode without leaving VRAM
//! (`nvenc`), or read back through pinned memory into FFmpeg (`ffmpeg`).
use crate::args;
use crate::driver::{device, Event, Pinned, Stream};
use crate::nvenc::{Codec, Encoder, Settings};
use crate::raster::{Camera, Light, Target};
use crate::surface::Surface;
use std::fs::File;
use std::io::{BufWriter, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::Arc;
use std::time::Instant;

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Mode { Nvenc, Ffmpeg }

pub struct Job {
    pub surface: Arc<Surface>,
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    pub seed: u32,
    pub background: u32,
    pub light: Light,
    pub cameras: Vec<Camera>,
    pub codec: Codec,
    pub mode: Mode,
    pub quality: u32,
    pub preset: u32,
    pub bframes: bool,
    pub output: String,
    pub ffmpeg: String,
}

pub struct Stats { pub frames: u32, pub bytes: f64, pub milliseconds: f64 }

enum Sink { File(BufWriter<File>), Ffmpeg(Child, Option<ChildStdin>) }

impl Sink {
    fn ffmpeg(program: &str, args: &[String]) -> Result<Sink, String> {
        let mut cmd = Command::new(program);
        cmd.args(args).stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::inherit());
        #[cfg(windows)]
        { use std::os::windows::process::CommandExt; cmd.creation_flags(0x0800_0000); }
        let mut child = cmd.spawn().map_err(|e| format!("cannot start {program}: {e}"))?;
        let stdin = child.stdin.take();
        Ok(Sink::Ffmpeg(child, stdin))
    }
    fn write(&mut self, data: &[u8]) -> Result<(), String> {
        match self {
            Sink::File(f) => f.write_all(data).map_err(|e| e.to_string()),
            Sink::Ffmpeg(_, Some(stdin)) => stdin.write_all(data).map_err(|e| format!("FFmpeg pipe: {e}")),
            Sink::Ffmpeg(_, None) => Err("FFmpeg pipe closed".into()),
        }
    }
    fn close(self) -> Result<(), String> {
        match self {
            Sink::File(mut f) => f.flush().map_err(|e| e.to_string()),
            Sink::Ffmpeg(mut child, stdin) => {
                drop(stdin);
                let status = child.wait().map_err(|e| e.to_string())?;
                if status.success() { Ok(()) } else { Err(format!("FFmpeg exited with {status}")) }
            }
        }
    }
    fn abort(self) {
        if let Sink::Ffmpeg(mut child, stdin) = self { drop(stdin); let _ = child.kill(); let _ = child.wait(); }
    }
}

fn container_args(output: &str) -> Vec<String> {
    if output.to_ascii_lowercase().ends_with(".mp4") || output.to_ascii_lowercase().ends_with(".mov") {
        vec!["-movflags".into(), "+faststart".into()]
    } else { vec![] }
}

pub fn run(job: &Job) -> Result<Stats, String> {
    let start = Instant::now();
    // FFmpeg's -n exits 0 when the output exists, so refuse before rendering.
    if std::path::Path::new(&job.output).exists() { return Err(format!("{}: output already exists", job.output)); }
    device()?;
    let stream = Stream::new()?;
    let mut target = Target::new(job.surface.clone(), job.width as usize, job.height as usize, job.light)?;
    let lower = job.output.to_ascii_lowercase();
    let raw = [".h264", ".264", ".hevc", ".265", ".obu", ".ivf"].iter().any(|e| lower.ends_with(e));
    let mut bytes = 0f64;
    // Containers: NVENC writes a raw elementary stream next to the output, then
    // FFmpeg stream-copies it (reading a file is far faster than a pipe here
    // and gives the demuxer the whole stream for timestamps).
    let raw_path = if job.mode == Mode::Nvenc && !raw {
        let ext = match job.codec { Codec::H264 => "h264", Codec::Hevc => "hevc", Codec::Av1 => "obu" };
        Some(format!("{}.{}.part", job.output, ext))
    } else { None };
    if lower.ends_with(".ivf") { return Err("IVF output is not supported; use .obu or a container".into()); }
    let mut sink = if job.mode == Mode::Nvenc {
        let path = raw_path.as_deref().unwrap_or(&job.output);
        Sink::File(BufWriter::with_capacity(1 << 22, File::options().write(true).create_new(true).open(path).map_err(|e| format!("{path}: {e}"))?))
    } else {
        let codec = format!("{}_nvenc", job.codec.name());
        let mut a: Vec<String> = ["-v", "error", "-n", "-f", "rawvideo", "-pix_fmt", "rgba", "-s"].iter().map(|s| s.to_string()).collect();
        a.extend([format!("{}x{}", job.width, job.height), "-r".into(), job.fps.to_string(), "-i".into(), "pipe:0".into(), "-an".into(),
            "-c:v".into(), codec, "-preset".into(), format!("p{}", job.preset), "-tune".into(), "hq".into(), "-rc".into(), "vbr".into(),
            "-cq".into(), job.quality.to_string(), "-b:v".into(), "0".into(), "-pix_fmt".into(), "yuv420p".into()]);
        if !job.bframes { a.extend(["-bf".into(), "0".into()]); }
        a.extend(container_args(&job.output));
        a.push(job.output.clone());
        Sink::ffmpeg(&job.ffmpeg, &a)?
    };
    let result = match job.mode {
        Mode::Nvenc => encode_nvenc(job, &stream, &mut target, &mut |d: &[u8]| { bytes += d.len() as f64; sink.write(d) }),
        Mode::Ffmpeg => encode_ffmpeg(job, &stream, &mut target, &mut |d: &[u8]| { bytes += d.len() as f64; sink.write(d) }),
    };
    let cleanup = |r: Result<(), String>| { if let Some(p) = &raw_path { let _ = std::fs::remove_file(p); } r };
    match result {
        Ok(()) => sink.close().or_else(|e| cleanup(Err(e)))?,
        Err(e) => { sink.abort(); return cleanup(Err(e)).map(|_| unreachable!()); }
    }
    if let Some(path) = &raw_path {
        let demux = match job.codec { Codec::H264 => "h264", Codec::Hevc => "hevc", Codec::Av1 => "obu" };
        let mut a: Vec<String> = ["-v", "error", "-n", "-fflags", "+genpts", "-f", demux, "-framerate"].iter().map(|s| s.to_string()).collect();
        a.extend([job.fps.to_string(), "-i".into(), path.clone(), "-c".into(), "copy".into()]);
        a.extend(container_args(&job.output));
        a.push(job.output.clone());
        let mut cmd = Command::new(&job.ffmpeg);
        cmd.args(&a).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::inherit());
        #[cfg(windows)]
        { use std::os::windows::process::CommandExt; cmd.creation_flags(0x0800_0000); }
        let status = cmd.status().map_err(|e| format!("cannot start {}: {e}", job.ffmpeg));
        let _ = std::fs::remove_file(path);
        let status = status?;
        if !status.success() { return Err(format!("FFmpeg mux exited with {status}")); }
    }
    Ok(Stats { frames: job.cameras.len() as u32, bytes, milliseconds: start.elapsed().as_secs_f64() * 1000. })
}

fn encode_nvenc(job: &Job, stream: &Stream, target: &mut Target, sink: &mut dyn FnMut(&[u8]) -> Result<(), String>) -> Result<(), String> {
    let d = device()?;
    let settings = Settings { codec: job.codec, width: job.width, height: job.height, fps: job.fps, quality: job.quality,
        preset: job.preset, bframes: job.bframes, slots: 8 };
    let mut enc = Encoder::new(&settings, stream.0)?;
    let (w, h) = (job.width as i32, job.height as i32);
    let pitch = enc.pitch;
    for cam in &job.cameras {
        let (slot, surface) = enc.acquire(sink)?;
        target.render(*cam, job.seed, job.background, stream.0)?;
        let (src, luma, chroma) = (target.pixels.ptr, surface, surface + (pitch * job.height as usize) as u64);
        d.launch(d.kernels.rgba_to_nv12, ((job.width / 2).div_ceil(16), (job.height / 2).div_ceil(16)), (16, 16), stream.0,
            &mut args!(src, w, h, luma, pitch, chroma))?;
        enc.submit(slot, 2, sink)?;
    }
    enc.finish(sink)?;
    stream.sync()
}

fn encode_ffmpeg(job: &Job, stream: &Stream, target: &mut Target, sink: &mut dyn FnMut(&[u8]) -> Result<(), String>) -> Result<(), String> {
    let d = device()?;
    let size = job.width as usize * job.height as usize * 4;
    let host = [Pinned::new(size)?, Pinned::new(size)?];
    let done = [Event::new(false)?, Event::new(false)?];
    for (i, cam) in job.cameras.iter().enumerate() {
        target.render(*cam, job.seed, job.background, stream.0)?;
        unsafe {
            d.check((d.api.cuMemcpyDtoHAsync_v2)(host[i % 2].ptr as *mut _, target.pixels.ptr, size, stream.0), "cuMemcpyDtoHAsync")?;
        }
        done[i % 2].record(stream.0)?;
        if i > 0 {
            done[(i - 1) % 2].sync()?;
            sink(host[(i - 1) % 2].slice())?;
        }
    }
    if let Some(last) = job.cameras.len().checked_sub(1) {
        done[last % 2].sync()?;
        sink(host[last % 2].slice())?;
    }
    Ok(())
}
