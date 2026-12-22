//! CUDA Driver API, loaded at runtime from the display driver (nvcuda.dll /
//! libcuda.so.1). No CUDA Toolkit is needed: the committed PTX is JIT-compiled.
use libloading::Library;
use std::ffi::{c_char, c_int, c_uint, c_void, CStr};
use std::ptr::null_mut;
use std::sync::OnceLock;

pub type CUresult = c_int;
pub type CUdevice = c_int;
pub type CUdeviceptr = u64;
pub type Handle = *mut c_void;

macro_rules! api {
    ($($name:ident : fn($($arg:ty),*);)*) => {
        #[allow(non_snake_case)]
        pub struct Api { _lib: Library, $(pub $name: unsafe extern "system" fn($($arg),*) -> CUresult,)* }
        impl Api {
            #[allow(non_snake_case)]
            unsafe fn load(lib: Library) -> Result<Api, String> {
                $(let $name = *lib.get::<unsafe extern "system" fn($($arg),*) -> CUresult>(concat!(stringify!($name), "\0").as_bytes())
                    .map_err(|e| format!("missing {}: {e}", stringify!($name)))?;)*
                Ok(Api { _lib: lib, $($name,)* })
            }
        }
    };
}

api! {
    cuInit: fn(c_uint);
    cuDriverGetVersion: fn(*mut c_int);
    cuDeviceGetCount: fn(*mut c_int);
    cuDeviceGet: fn(*mut CUdevice, c_int);
    cuDeviceGetName: fn(*mut c_char, c_int, CUdevice);
    cuDeviceGetAttribute: fn(*mut c_int, c_int, CUdevice);
    cuDeviceTotalMem_v2: fn(*mut usize, CUdevice);
    cuDevicePrimaryCtxRetain: fn(*mut Handle, CUdevice);
    cuCtxSetCurrent: fn(Handle);
    cuModuleLoadDataEx: fn(*mut Handle, *const c_void, c_uint, *mut c_int, *mut *mut c_void);
    cuModuleGetFunction: fn(*mut Handle, Handle, *const c_char);
    cuMemAlloc_v2: fn(*mut CUdeviceptr, usize);
    cuMemAllocPitch_v2: fn(*mut CUdeviceptr, *mut usize, usize, usize, c_uint);
    cuMemFree_v2: fn(CUdeviceptr);
    cuMemHostAlloc: fn(*mut *mut c_void, usize, c_uint);
    cuMemFreeHost: fn(*mut c_void);
    cuMemGetInfo_v2: fn(*mut usize, *mut usize);
    cuMemcpyHtoDAsync_v2: fn(CUdeviceptr, *const c_void, usize, Handle);
    cuMemcpyDtoHAsync_v2: fn(*mut c_void, CUdeviceptr, usize, Handle);
    cuMemcpyDtoDAsync_v2: fn(CUdeviceptr, CUdeviceptr, usize, Handle);
    cuMemsetD8Async: fn(CUdeviceptr, u8, usize, Handle);
    cuMemsetD32Async: fn(CUdeviceptr, c_uint, usize, Handle);
    cuStreamCreate: fn(*mut Handle, c_uint);
    cuStreamDestroy_v2: fn(Handle);
    cuStreamSynchronize: fn(Handle);
    cuEventCreate: fn(*mut Handle, c_uint);
    cuEventRecord: fn(Handle, Handle);
    cuEventSynchronize: fn(Handle);
    cuEventElapsedTime: fn(*mut f32, Handle, Handle);
    cuEventDestroy_v2: fn(Handle);
    cuLaunchKernel: fn(Handle, c_uint, c_uint, c_uint, c_uint, c_uint, c_uint, c_uint, Handle, *mut *mut c_void, *mut *mut c_void);
    cuGetErrorName: fn(CUresult, *mut *const c_char);
}

pub struct Kernels {
    pub surface_generate: Handle,
    pub surface_brush: Handle,
    pub surface_paint: Handle,
    pub surface_positions: Handle,
    pub surface_normals: Handle,
    pub sky: Handle,
    pub project: Handle,
    pub raster_depth: Handle,
    pub raster_resolve: Handle,
    pub rgba_to_nv12: Handle,
}

pub struct Device {
    pub api: Api,
    pub context: Handle,
    pub kernels: Kernels,
    pub name: String,
    pub compute: (i32, i32),
    pub driver: i32,
    pub memory: usize,
    pub ptx: &'static str,
    pub multiprocessors: i32,
}
// The primary context and module handles are process-wide and thread-safe in
// the Driver API; each entry point makes the context current on its thread.
unsafe impl Send for Device {}
unsafe impl Sync for Device {}

const PTX: [(i32, &str, &str); 4] = [
    (120, "compute_120", concat!(include_str!("../ptx/production.compute_120.ptx"), "\0")),
    (89, "compute_89", concat!(include_str!("../ptx/production.compute_89.ptx"), "\0")),
    (86, "compute_86", concat!(include_str!("../ptx/production.compute_86.ptx"), "\0")),
    (75, "compute_75", concat!(include_str!("../ptx/production.compute_75.ptx"), "\0")),
];

static DEVICE: OnceLock<Result<Device, String>> = OnceLock::new();

pub fn device() -> Result<&'static Device, String> {
    let device = DEVICE.get_or_init(|| unsafe { open() }).as_ref().map_err(|e| e.clone())?;
    device.current()?;
    Ok(device)
}

pub fn error_name(api: &Api, code: CUresult) -> String {
    let mut name: *const c_char = std::ptr::null();
    unsafe {
        if (api.cuGetErrorName)(code, &mut name) == 0 && !name.is_null() {
            return CStr::from_ptr(name).to_string_lossy().into_owned();
        }
    }
    format!("CUDA error {code}")
}

pub fn check(api: &Api, code: CUresult, what: &str) -> Result<(), String> {
    if code == 0 { Ok(()) } else { Err(format!("{what}: {}", error_name(api, code))) }
}

unsafe fn open() -> Result<Device, String> {
    let names: &[&str] = if cfg!(windows) { &["nvcuda.dll"] } else { &["libcuda.so.1", "libcuda.so"] };
    let lib = names.iter().find_map(|&n| Library::new(n).ok()).ok_or("NVIDIA driver library not found (no CUDA-capable driver)")?;
    let api = Api::load(lib)?;
    check(&api, (api.cuInit)(0), "cuInit")?;
    let mut driver = 0;
    check(&api, (api.cuDriverGetVersion)(&mut driver), "cuDriverGetVersion")?;
    let mut count = 0;
    check(&api, (api.cuDeviceGetCount)(&mut count), "cuDeviceGetCount")?;
    if count < 1 { return Err("no CUDA device".into()); }
    let ordinal = std::env::var("ORBCRAFT_CUDA_DEVICE").ok().and_then(|v| v.parse().ok()).unwrap_or(0);
    let mut dev = 0;
    check(&api, (api.cuDeviceGet)(&mut dev, ordinal), "cuDeviceGet")?;
    let mut name = [0 as c_char; 256];
    check(&api, (api.cuDeviceGetName)(name.as_mut_ptr(), 256, dev), "cuDeviceGetName")?;
    let name = CStr::from_ptr(name.as_ptr()).to_string_lossy().into_owned();
    let attribute = |id: c_int| { let mut v = 0; (api.cuDeviceGetAttribute)(&mut v, id, dev); v };
    let compute = (attribute(75), attribute(76));
    let multiprocessors = attribute(16);
    let mut memory = 0usize;
    check(&api, (api.cuDeviceTotalMem_v2)(&mut memory, dev), "cuDeviceTotalMem")?;
    let cc = compute.0 * 10 + compute.1;
    let (_, arch, source) = *PTX.iter().find(|(min, _, _)| cc >= *min)
        .ok_or_else(|| format!("{name} (sm_{cc}) is older than the oldest shipped PTX (compute_75)"))?;
    let mut context = null_mut();
    check(&api, (api.cuDevicePrimaryCtxRetain)(&mut context, dev), "cuDevicePrimaryCtxRetain")?;
    check(&api, (api.cuCtxSetCurrent)(context), "cuCtxSetCurrent")?;
    let mut log = vec![0u8; 8192];
    let mut keys = [6 as c_int, 5];
    let mut values = [log.len() as *mut c_void, log.as_mut_ptr() as *mut c_void];
    let mut module = null_mut();
    let status = (api.cuModuleLoadDataEx)(&mut module, source.as_ptr() as *const c_void, 2, keys.as_mut_ptr(), values.as_mut_ptr());
    if status != 0 {
        let text = String::from_utf8_lossy(&log).trim_end_matches('\0').to_string();
        return Err(format!("PTX JIT ({arch}) failed: {} {text}", error_name(&api, status)));
    }
    let get = |n: &str| -> Result<Handle, String> {
        let mut f = null_mut();
        let c = format!("{n}\0");
        check(&api, (api.cuModuleGetFunction)(&mut f, module, c.as_ptr() as *const c_char), n)?;
        Ok(f)
    };
    let kernels = Kernels {
        surface_generate: get("surface_generate")?,
        surface_brush: get("surface_brush")?,
        surface_paint: get("surface_paint")?,
        surface_positions: get("surface_positions")?,
        surface_normals: get("surface_normals")?,
        sky: get("sky")?,
        project: get("project")?,
        raster_depth: get("raster_depth")?,
        raster_resolve: get("raster_resolve")?,
        rgba_to_nv12: get("rgba_to_nv12")?,
    };
    Ok(Device { api, context, kernels, name, compute, driver, memory, ptx: arch, multiprocessors })
}

impl Device {
    pub fn current(&self) -> Result<(), String> {
        unsafe { check(&self.api, (self.api.cuCtxSetCurrent)(self.context), "cuCtxSetCurrent") }
    }
    pub fn check(&self, code: CUresult, what: &str) -> Result<(), String> { check(&self.api, code, what) }
    pub fn memory_info(&self) -> Result<(usize, usize), String> {
        let (mut free, mut total) = (0, 0);
        unsafe { self.check((self.api.cuMemGetInfo_v2)(&mut free, &mut total), "cuMemGetInfo")?; }
        Ok((free, total))
    }
    /// Launch with arguments given as pointers to each parameter value.
    pub fn launch(&self, f: Handle, grid: (u32, u32), block: (u32, u32), stream: Handle, args: &mut [*mut c_void]) -> Result<(), String> {
        unsafe {
            self.check((self.api.cuLaunchKernel)(f, grid.0, grid.1, 1, block.0, block.1, 1, 0, stream, args.as_mut_ptr(), null_mut()), "cuLaunchKernel")
        }
    }
    pub fn launch_linear(&self, f: Handle, n: usize, stream: Handle, args: &mut [*mut c_void]) -> Result<(), String> {
        if n == 0 { return Ok(()); }
        self.launch(f, (n.div_ceil(256) as u32, 1), (256, 1), stream, args)
    }
}

/// Owned device allocation.
pub struct Buffer { pub ptr: CUdeviceptr, pub bytes: usize }
impl Buffer {
    pub fn new(bytes: usize) -> Result<Buffer, String> {
        let d = device()?;
        let mut ptr = 0;
        unsafe { d.check((d.api.cuMemAlloc_v2)(&mut ptr, bytes.max(4)), "cuMemAlloc")?; }
        Ok(Buffer { ptr, bytes })
    }
    pub fn upload<T: Copy>(&self, data: &[T], stream: Handle) -> Result<(), String> {
        let bytes = std::mem::size_of_val(data);
        assert!(bytes <= self.bytes);
        let d = device()?;
        unsafe { d.check((d.api.cuMemcpyHtoDAsync_v2)(self.ptr, data.as_ptr() as *const c_void, bytes, stream), "cuMemcpyHtoD") }
    }
    pub fn download<T: Copy>(&self, out: &mut [T], stream: Handle) -> Result<(), String> {
        let bytes = std::mem::size_of_val(out);
        assert!(bytes <= self.bytes);
        let d = device()?;
        unsafe { d.check((d.api.cuMemcpyDtoHAsync_v2)(out.as_mut_ptr() as *mut c_void, self.ptr, bytes, stream), "cuMemcpyDtoH") }
    }
}
impl Drop for Buffer {
    fn drop(&mut self) {
        if let Ok(d) = device() { unsafe { (d.api.cuMemFree_v2)(self.ptr); } }
    }
}

/// Page-locked host memory for asynchronous copies.
pub struct Pinned { pub ptr: *mut u8, pub bytes: usize }
unsafe impl Send for Pinned {}
impl Pinned {
    pub fn new(bytes: usize) -> Result<Pinned, String> {
        let d = device()?;
        let mut ptr = null_mut();
        unsafe { d.check((d.api.cuMemHostAlloc)(&mut ptr, bytes.max(4), 0), "cuMemHostAlloc")?; }
        Ok(Pinned { ptr: ptr as *mut u8, bytes })
    }
    pub fn slice(&self) -> &[u8] { unsafe { std::slice::from_raw_parts(self.ptr, self.bytes) } }
}
impl Drop for Pinned {
    fn drop(&mut self) {
        if let Ok(d) = device() { unsafe { (d.api.cuMemFreeHost)(self.ptr as *mut c_void); } }
    }
}

pub struct Stream(pub Handle);
unsafe impl Send for Stream {}
impl Stream {
    pub fn new() -> Result<Stream, String> {
        let d = device()?;
        let mut s = null_mut();
        unsafe { d.check((d.api.cuStreamCreate)(&mut s, 1), "cuStreamCreate")?; }
        Ok(Stream(s))
    }
    pub fn sync(&self) -> Result<(), String> {
        let d = device()?;
        unsafe { d.check((d.api.cuStreamSynchronize)(self.0), "cuStreamSynchronize") }
    }
}
impl Drop for Stream {
    fn drop(&mut self) {
        if let Ok(d) = device() { unsafe { (d.api.cuStreamDestroy_v2)(self.0); } }
    }
}

pub struct Event(pub Handle);
unsafe impl Send for Event {}
impl Event {
    pub fn new(timing: bool) -> Result<Event, String> {
        let d = device()?;
        let mut e = null_mut();
        unsafe { d.check((d.api.cuEventCreate)(&mut e, if timing { 0 } else { 2 }), "cuEventCreate")?; }
        Ok(Event(e))
    }
    pub fn record(&self, stream: Handle) -> Result<(), String> {
        let d = device()?;
        unsafe { d.check((d.api.cuEventRecord)(self.0, stream), "cuEventRecord") }
    }
    pub fn sync(&self) -> Result<(), String> {
        let d = device()?;
        unsafe { d.check((d.api.cuEventSynchronize)(self.0), "cuEventSynchronize") }
    }
    pub fn since(&self, start: &Event) -> Result<f32, String> {
        let d = device()?;
        let mut ms = 0f32;
        unsafe { d.check((d.api.cuEventElapsedTime)(&mut ms, start.0, self.0), "cuEventElapsedTime")?; }
        Ok(ms)
    }
}
impl Drop for Event {
    fn drop(&mut self) {
        if let Ok(d) = device() { unsafe { (d.api.cuEventDestroy_v2)(self.0); } }
    }
}

/// Erase a parameter for cuLaunchKernel.
#[macro_export]
macro_rules! args {
    ($($v:expr),* $(,)?) => { [$(&$v as *const _ as *mut std::ffi::c_void),*] };
}
