//! NVENC (Video Codec SDK API 13.0) loaded from the display driver. Input
//! surfaces are CUDA device pointers registered once, so frames never leave
//! video memory between the rasteriser and the encoder.
use crate::driver::{device, CUdeviceptr, Handle};
use crate::layout::*;
use libloading::Library;
use std::collections::VecDeque;
use std::ffi::{c_char, c_void, CStr};
use std::ptr::null_mut;
use std::sync::OnceLock;

type Status = i32;
const NEED_MORE_INPUT: Status = 17;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Codec { H264, Hevc, Av1 }

impl Codec {
    pub fn parse(s: &str) -> Result<Codec, String> {
        match s { "h264" => Ok(Codec::H264), "hevc" => Ok(Codec::Hevc), "av1" => Ok(Codec::Av1), _ => Err(format!("Unknown codec {s}")) }
    }
    fn guid(self) -> [u8; 16] {
        match self {
            Codec::H264 => guid(0x6bc82762, 0x4e63, 0x4ca4, [0xaa, 0x85, 0x1e, 0x50, 0xf3, 0x21, 0xf6, 0xbf]),
            Codec::Hevc => guid(0x790cdc88, 0x4522, 0x4d7b, [0x94, 0x25, 0xbd, 0xa9, 0x97, 0x5f, 0x76, 0x03]),
            Codec::Av1 => guid(0x0a352289, 0x0aa7, 0x4759, [0x86, 0x2d, 0x5d, 0x15, 0xcd, 0x16, 0xd2, 0x54]),
        }
    }
    pub fn name(self) -> &'static str { match self { Codec::H264 => "h264", Codec::Hevc => "hevc", Codec::Av1 => "av1" } }
}

fn guid(a: u32, b: u16, c: u16, d: [u8; 8]) -> [u8; 16] {
    let mut g = [0u8; 16];
    g[..4].copy_from_slice(&a.to_le_bytes());
    g[4..6].copy_from_slice(&b.to_le_bytes());
    g[6..8].copy_from_slice(&c.to_le_bytes());
    g[8..].copy_from_slice(&d);
    g
}
/// NV_ENC_PRESET_P1..P7 GUIDs (P4 default).
fn preset(level: u32) -> [u8; 16] {
    match level {
        1 => guid(0xfc0a8d3e, 0x45f8, 0x4cf8, [0x80, 0xc7, 0x29, 0x88, 0x71, 0x59, 0x0e, 0xbf]),
        2 => guid(0xf581cfb8, 0x88d6, 0x4381, [0x93, 0xf0, 0xdf, 0x13, 0xf9, 0xc2, 0x7d, 0xab]),
        3 => guid(0x36850110, 0x3a07, 0x441f, [0x94, 0xd5, 0x36, 0x70, 0x63, 0x1f, 0x91, 0xf6]),
        5 => guid(0x21c6e6b4, 0x297a, 0x4cba, [0x99, 0x8f, 0xb6, 0xcb, 0xde, 0x72, 0xad, 0xe3]),
        6 => guid(0x8e75c279, 0x6299, 0x4ab6, [0x83, 0x02, 0x0b, 0x21, 0x5a, 0x33, 0x5c, 0xf5]),
        7 => guid(0x84848c12, 0x6f71, 0x4c13, [0x93, 0x1b, 0x53, 0xe2, 0x83, 0xf5, 0x79, 0x74]),
        _ => guid(0x90a7b826, 0xdf06, 0x4862, [0xb9, 0xd2, 0xcd, 0x6d, 0x73, 0xa0, 0x86, 0x81]),
    }
}

/// 8-byte aligned zeroed struct image.
struct Blob(Vec<u64>);
impl Blob {
    fn new(bytes: usize) -> Blob { Blob(vec![0; bytes.div_ceil(8)]) }
    fn ptr(&mut self) -> *mut c_void { self.0.as_mut_ptr() as *mut c_void }
    fn set<T: Copy>(&mut self, offset: usize, v: T) { unsafe { (self.ptr() as *mut u8).add(offset).cast::<T>().write_unaligned(v) } }
    fn get<T: Copy>(&mut self, offset: usize) -> T { unsafe { (self.ptr() as *mut u8).add(offset).cast::<T>().read_unaligned() } }
    fn bytes(&mut self, offset: usize, v: &[u8]) { unsafe { std::ptr::copy_nonoverlapping(v.as_ptr(), (self.ptr() as *mut u8).add(offset), v.len()) } }
}

struct Library_ { _lib: Library, list: Blob }
unsafe impl Send for Library_ {}
unsafe impl Sync for Library_ {}

static NVENC: OnceLock<Result<Library_, String>> = OnceLock::new();

fn library() -> Result<&'static Library_, String> {
    NVENC.get_or_init(|| unsafe {
        let name = if cfg!(windows) { "nvEncodeAPI64.dll" } else { "libnvidia-encode.so.1" };
        let lib = Library::new(name).map_err(|e| format!("NVENC library unavailable: {e}"))?;
        let max: libloading::Symbol<unsafe extern "system" fn(*mut u32) -> Status> =
            lib.get(b"NvEncodeAPIGetMaxSupportedVersion\0").map_err(|e| e.to_string())?;
        let mut version = 0u32;
        if max(&mut version) != 0 { return Err("NvEncodeAPIGetMaxSupportedVersion failed".into()); }
        if version < (13 << 4) { return Err(format!("driver NVENC API {}.{} is older than 13.0", version >> 4, version & 15)); }
        let create: libloading::Symbol<unsafe extern "system" fn(*mut c_void) -> Status> =
            lib.get(b"NvEncodeAPICreateInstance\0").map_err(|e| e.to_string())?;
        let mut list = Blob::new(NV_ENCODE_API_FUNCTION_LIST_SIZE);
        list.set(0, FUNCTION_LIST_VER);
        if create(list.ptr()) != 0 { return Err("NvEncodeAPICreateInstance failed".into()); }
        drop(max);
        drop(create);
        Ok(Library_ { _lib: lib, list })
    }).as_ref().map_err(|e| e.clone())
}

macro_rules! call {
    ($lib:expr, $off:expr, ($($t:ty),*), $($a:expr),*) => {{
        let f: unsafe extern "system" fn($($t),*) -> Status = std::mem::transmute(($lib).list.0[$off / 8]);
        f($($a),*)
    }};
}

struct Slot { surface: CUdeviceptr, registered: *mut c_void, bitstream: *mut c_void, mapped: *mut c_void, frame: u64 }

pub struct Encoder {
    lib: &'static Library_,
    enc: *mut c_void,
    width: u32,
    height: u32,
    pub pitch: usize,
    slots: Vec<Slot>,
    free: VecDeque<usize>,
    pending: VecDeque<usize>,
    ready: VecDeque<usize>,
    next: u64,
    _stream: Box<Handle>,
}
unsafe impl Send for Encoder {}

pub struct Settings { pub codec: Codec, pub width: u32, pub height: u32, pub fps: u32, pub quality: u32, pub preset: u32, pub bframes: bool, pub slots: usize }

impl Encoder {
    pub fn error(&self, status: Status, what: &str) -> String {
        let text = unsafe {
            let f: unsafe extern "system" fn(*mut c_void) -> *const c_char = std::mem::transmute(self.lib.list.0[FN_LAST_ERROR / 8]);
            let p = f(self.enc);
            if p.is_null() { String::new() } else { CStr::from_ptr(p).to_string_lossy().into_owned() }
        };
        format!("{what} failed (NVENC status {status}) {text}")
    }

    /// Supported codecs on this device, in h264/hevc/av1 order.
    pub fn codecs() -> Result<Vec<Codec>, String> {
        let lib = library()?;
        let d = device()?;
        unsafe {
            let enc = open(lib, d.context)?;
            let mut count = 0u32;
            call!(lib, 16usize, (*mut c_void, *mut u32), enc, &mut count);
            let mut guids = vec![[0u8; 16]; count as usize];
            let mut got = 0u32;
            call!(lib, 40usize, (*mut c_void, *mut [u8; 16], u32, *mut u32), enc, guids.as_mut_ptr(), count, &mut got);
            call!(lib, FN_DESTROY, (*mut c_void), enc);
            Ok([Codec::H264, Codec::Hevc, Codec::Av1].into_iter().filter(|c| guids[..got as usize].contains(&c.guid())).collect())
        }
    }

    pub fn new(s: &Settings, stream: Handle) -> Result<Encoder, String> {
        let lib = library()?;
        let d = device()?;
        let enc = unsafe { open(lib, d.context)? };
        let mut e = Encoder { lib, enc, width: s.width, height: s.height, pitch: 0, slots: vec![], free: VecDeque::new(),
            pending: VecDeque::new(), ready: VecDeque::new(), next: 0, _stream: Box::new(stream) };
        unsafe { e.initialize(s)?; }
        Ok(e)
    }

    unsafe fn initialize(&mut self, s: &Settings) -> Result<(), String> {
        let lib = self.lib;
        let d = device()?;
        let (codec, preset_guid) = (s.codec.guid(), preset(s.preset));
        let mut presets = Blob::new(NV_ENC_PRESET_CONFIG_SIZE);
        presets.set(0, PRESET_CONFIG_VER);
        presets.set(PRESET_CFG, CONFIG_VER);
        presets.set(PRESET_CFG + CFG_RC + RC_VERSION, RC_PARAMS_VER);
        let st = call!(lib, FN_PRESET_CONFIG_EX, (*mut c_void, [u8; 16], [u8; 16], u32, *mut c_void), self.enc, codec, preset_guid, 1, presets.ptr());
        if st != 0 { return Err(self.error(st, "nvEncGetEncodePresetConfigEx")); }
        let mut config = Blob::new(NV_ENC_CONFIG_SIZE);
        let image = std::slice::from_raw_parts((presets.ptr() as *const u8).add(PRESET_CFG), NV_ENC_CONFIG_SIZE);
        config.bytes(0, image);
        config.set(0, CONFIG_VER);
        let gop = (2 * s.fps).max(1);
        config.set(CFG_GOP, gop);
        if !s.bframes { config.set(CFG_FRAME_INTERVAL_P, 1u32); }
        let idr = match s.codec { Codec::H264 => CFG_H264_IDR, Codec::Hevc => CFG_HEVC_IDR, Codec::Av1 => CFG_AV1_IDR };
        config.set(idr, gop);
        // Constant-quality VBR: average 0 lets targetQuality drive the rate.
        config.set(CFG_RC + RC_VERSION, RC_PARAMS_VER);
        config.set(CFG_RC + RC_MODE, 1u32);
        config.set(CFG_RC + RC_AVERAGE, 0u32);
        config.set(CFG_RC + RC_MAX, 0u32);
        config.set(CFG_RC + RC_TARGET_QUALITY, s.quality.min(51) as u8);
        let mut init = Blob::new(NV_ENC_INITIALIZE_PARAMS_SIZE);
        init.set(0, INITIALIZE_VER);
        init.bytes(INIT_ENCODE_GUID, &codec);
        init.bytes(INIT_PRESET_GUID, &preset_guid);
        init.set(INIT_WIDTH, s.width);
        init.set(INIT_HEIGHT, s.height);
        init.set(INIT_DAR_WIDTH, s.width);
        init.set(INIT_DAR_HEIGHT, s.height);
        init.set(INIT_FPS_NUM, s.fps);
        init.set(INIT_FPS_DEN, 1u32);
        init.set(INIT_PTD, 1u32);
        init.set(INIT_CONFIG, config.ptr());
        init.set(INIT_MAX_WIDTH, s.width);
        init.set(INIT_MAX_HEIGHT, s.height);
        init.set(INIT_TUNING, 1u32);
        let st = call!(lib, FN_INITIALIZE, (*mut c_void, *mut c_void), self.enc, init.ptr());
        if st != 0 { return Err(self.error(st, "nvEncInitializeEncoder")); }
        // NVENC waits on our stream for input instead of a host synchronisation.
        let stream_ptr: *mut Handle = &mut *self._stream;
        let st = call!(lib, FN_SET_IO_STREAMS, (*mut c_void, *mut c_void, *mut c_void), self.enc, stream_ptr as *mut c_void, stream_ptr as *mut c_void);
        if st != 0 { return Err(self.error(st, "nvEncSetIOCudaStreams")); }
        for _ in 0..s.slots {
            let mut surface = 0;
            let mut pitch = 0usize;
            d.check((d.api.cuMemAllocPitch_v2)(&mut surface, &mut pitch, s.width as usize, s.height as usize * 3 / 2, 16), "cuMemAllocPitch")?;
            self.pitch = pitch;
            let mut reg = Blob::new(NV_ENC_REGISTER_RESOURCE_SIZE);
            reg.set(0, REGISTER_VER);
            reg.set(REG_TYPE, 1u32);
            reg.set(REG_WIDTH, s.width);
            reg.set(REG_HEIGHT, s.height);
            reg.set(REG_PITCH, pitch as u32);
            reg.set(REG_RESOURCE, surface as *mut c_void);
            reg.set(REG_FORMAT, 1u32);
            reg.set(REG_USAGE, 0u32);
            let st = call!(lib, FN_REGISTER, (*mut c_void, *mut c_void), self.enc, reg.ptr());
            if st != 0 { (d.api.cuMemFree_v2)(surface); return Err(self.error(st, "nvEncRegisterResource")); }
            let registered: *mut c_void = reg.get(REG_REGISTERED);
            let mut bs = Blob::new(NV_ENC_CREATE_BITSTREAM_BUFFER_SIZE);
            bs.set(0, CREATE_BITSTREAM_VER);
            let st = call!(lib, FN_CREATE_BITSTREAM, (*mut c_void, *mut c_void), self.enc, bs.ptr());
            if st != 0 { return Err(self.error(st, "nvEncCreateBitstreamBuffer")); }
            let bitstream: *mut c_void = bs.get(BITSTREAM_BUFFER);
            self.free.push_back(self.slots.len());
            self.slots.push(Slot { surface, registered, bitstream, mapped: null_mut(), frame: 0 });
        }
        Ok(())
    }

    /// Next free NV12 surface (luma rows, then interleaved chroma rows). Drains
    /// finished output into `sink` when every slot is in flight.
    pub fn acquire(&mut self, sink: &mut dyn FnMut(&[u8]) -> Result<(), String>) -> Result<(usize, CUdeviceptr), String> {
        while self.free.is_empty() {
            if self.ready.is_empty() { return Err("NVENC pipeline stalled".into()); }
            self.drain_one(sink)?;
        }
        let slot = self.free.pop_front().unwrap();
        Ok((slot, self.slots[slot].surface))
    }

    /// Submit a filled slot. `lag` outputs stay queued so the GPU keeps rendering
    /// the next frame while NVENC finishes this one.
    pub fn submit(&mut self, slot: usize, lag: usize, sink: &mut dyn FnMut(&[u8]) -> Result<(), String>) -> Result<(), String> {
        let lib = self.lib;
        unsafe {
            let mut map = Blob::new(NV_ENC_MAP_INPUT_RESOURCE_SIZE);
            map.set(0, MAP_INPUT_VER);
            map.set(MAP_REGISTERED, self.slots[slot].registered);
            let st = call!(lib, FN_MAP, (*mut c_void, *mut c_void), self.enc, map.ptr());
            if st != 0 { return Err(self.error(st, "nvEncMapInputResource")); }
            let mapped: *mut c_void = map.get(MAP_MAPPED);
            let frame = self.next;
            self.next += 1;
            self.slots[slot].mapped = mapped;
            self.slots[slot].frame = frame;
            let mut pic = Blob::new(NV_ENC_PIC_PARAMS_SIZE);
            pic.set(0, PIC_PARAMS_VER);
            pic.set(PIC_WIDTH, self.width);
            pic.set(PIC_HEIGHT, self.height);
            pic.set(PIC_PITCH, self.pitch as u32);
            pic.set(PIC_FRAME_IDX, frame as u32);
            pic.set(PIC_TIMESTAMP, frame);
            pic.set(PIC_INPUT, mapped);
            pic.set(PIC_OUTPUT, self.slots[slot].bitstream);
            pic.set(PIC_FORMAT, 1u32);
            pic.set(PIC_STRUCT, 1u32);
            let st = call!(lib, FN_ENCODE, (*mut c_void, *mut c_void), self.enc, pic.ptr());
            self.pending.push_back(slot);
            if st == 0 { self.ready.extend(self.pending.drain(..)); }
            else if st != NEED_MORE_INPUT { return Err(self.error(st, "nvEncEncodePicture")); }
        }
        while self.ready.len() > lag { self.drain_one(sink)?; }
        Ok(())
    }

    fn drain_one(&mut self, sink: &mut dyn FnMut(&[u8]) -> Result<(), String>) -> Result<(), String> {
        let slot = self.ready.pop_front().unwrap();
        let lib = self.lib;
        unsafe {
            let mut lock = Blob::new(NV_ENC_LOCK_BITSTREAM_SIZE);
            lock.set(0, LOCK_BITSTREAM_VER);
            lock.set(LOCK_OUTPUT, self.slots[slot].bitstream);
            let st = call!(lib, FN_LOCK, (*mut c_void, *mut c_void), self.enc, lock.ptr());
            if st != 0 { return Err(self.error(st, "nvEncLockBitstream")); }
            let size: u32 = lock.get(LOCK_SIZE);
            let data: *const u8 = lock.get(LOCK_PTR);
            let result = sink(std::slice::from_raw_parts(data, size as usize));
            call!(lib, FN_UNLOCK, (*mut c_void, *mut c_void), self.enc, self.slots[slot].bitstream);
            call!(lib, FN_UNMAP, (*mut c_void, *mut c_void), self.enc, self.slots[slot].mapped);
            self.slots[slot].mapped = null_mut();
            self.free.push_back(slot);
            result
        }
    }

    pub fn finish(&mut self, sink: &mut dyn FnMut(&[u8]) -> Result<(), String>) -> Result<(), String> {
        let lib = self.lib;
        unsafe {
            let mut pic = Blob::new(NV_ENC_PIC_PARAMS_SIZE);
            pic.set(0, PIC_PARAMS_VER);
            pic.set(PIC_FLAGS, 8u32);
            let st = call!(lib, FN_ENCODE, (*mut c_void, *mut c_void), self.enc, pic.ptr());
            if st != 0 { return Err(self.error(st, "nvEncEncodePicture(EOS)")); }
        }
        self.ready.extend(self.pending.drain(..));
        while !self.ready.is_empty() { self.drain_one(sink)?; }
        Ok(())
    }
}

impl Drop for Encoder {
    fn drop(&mut self) {
        let lib = self.lib;
        let Ok(d) = device() else { return };
        unsafe {
            for s in &self.slots {
                if !s.mapped.is_null() { call!(lib, FN_UNMAP, (*mut c_void, *mut c_void), self.enc, s.mapped); }
                call!(lib, FN_DESTROY_BITSTREAM, (*mut c_void, *mut c_void), self.enc, s.bitstream);
                call!(lib, FN_UNREGISTER, (*mut c_void, *mut c_void), self.enc, s.registered);
                (d.api.cuMemFree_v2)(s.surface);
            }
            call!(lib, FN_DESTROY, (*mut c_void), self.enc);
        }
    }
}

unsafe fn open(lib: &Library_, context: Handle) -> Result<*mut c_void, String> {
    let mut params = Blob::new(NV_ENC_OPEN_ENCODE_SESSION_EX_PARAMS_SIZE);
    params.set(0, OPEN_SESSION_VER);
    params.set(OPEN_DEVICE_TYPE, 1u32);
    params.set(OPEN_DEVICE, context);
    params.set(OPEN_API_VERSION, API_VERSION);
    let mut enc = null_mut();
    let st = call!(lib, FN_OPEN_EX, (*mut c_void, *mut *mut c_void), params.ptr(), &mut enc);
    if st != 0 { return Err(format!("nvEncOpenEncodeSessionEx failed (NVENC status {st})")); }
    Ok(enc)
}
