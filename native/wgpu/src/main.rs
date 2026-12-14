//! Headless production renderer. Everything about the planet lives in TypeScript
//! (`src/production/webgpuShaders.ts`): this program runs the WGSL it is sent on
//! wgpu and writes the frames. Protocol (little endian) on stdin:
//!   b"OCWG", u32 version = 1, u32 width, height, samples, count, faces, quads,
//!   generate, frames, then five blobs (u32 length + bytes): compute WGSL,
//!   render WGSL, params, tables, heights (empty when generated), colours
//!   (packed RGBA8 per vertex, empty when the palette colours), YUV WGSL (empty:
//!   RGBA frames; else yuv420p frames of width·height·3/2 bytes), then f32
//!   initial extent, then `frames` × (96-byte camera + u32 sky flag).
//! stdout: `frames` × width·height·4 bytes of RGBA (or yuv420p), rows top to bottom.
//! `--probe` prints the adapter as JSON; exit code 3 means no GPU adapter.
//! `-- <command> <args>…` spawns the command and writes the frames to its stdin
//! instead (FFmpeg), so that they do not pass through the caller.
use std::io::{self, BufWriter, Read, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

fn u32le(r: &mut impl Read) -> io::Result<u32> {
    let mut b = [0u8; 4];
    r.read_exact(&mut b)?;
    Ok(u32::from_le_bytes(b))
}
fn blob(r: &mut impl Read) -> io::Result<Vec<u8>> {
    let n = u32le(r)? as usize;
    let mut v = vec![0u8; n];
    r.read_exact(&mut v)?;
    Ok(v)
}

fn adapter_on(backends: Option<wgpu::Backends>) -> Option<(wgpu::Instance, wgpu::Adapter)> {
    let mut desc = wgpu::InstanceDescriptor::new_without_display_handle_from_env();
    if let Some(b) = backends {
        desc.backends = b;
    }
    let instance = wgpu::Instance::new(desc);
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        force_fallback_adapter: false,
        compatible_surface: None,
        apply_limit_buckets: false,
    }))
    .ok()?;
    // A software adapter is no faster than the Rust raster the caller falls back to.
    if adapter.get_info().device_type == wgpu::DeviceType::Cpu {
        return None;
    }
    Some((instance, adapter))
}

/// $WGPU_BACKEND when set; else Vulkan or Metal first (enumerating every backend costs about a second on Windows),
/// then D3D12.
fn adapter() -> Option<(wgpu::Instance, wgpu::Adapter)> {
    if std::env::var("WGPU_BACKEND").is_ok_and(|v| !v.is_empty()) {
        return adapter_on(None);
    }
    adapter_on(Some(wgpu::Backends::VULKAN | wgpu::Backends::METAL)).or_else(|| adapter_on(Some(wgpu::Backends::DX12)))
}

fn main() {
    if std::env::args().any(|a| a == "--probe") {
        match adapter() {
            Some((_, a)) => {
                let i = a.get_info();
                println!(
                    "{{\"name\":{:?},\"backend\":\"{:?}\",\"type\":\"{:?}\"}}",
                    i.name, i.backend, i.device_type
                );
            }
            None => std::process::exit(3),
        }
        return;
    }
    if let Err(e) = run() {
        eprintln!("orbcraft-wgpu: {e}");
        std::process::exit(if e.kind() == io::ErrorKind::NotFound { 3 } else { 1 });
    }
}

fn run() -> io::Result<()> {
    let clock = std::time::Instant::now();
    let timing = std::env::var_os("ORBCRAFT_WGPU_TIMING").is_some();
    let mark = |what: &str| if timing { eprintln!("{what}: {:.1} ms", clock.elapsed().as_secs_f64() * 1e3) };
    let mut input = io::BufReader::new(io::stdin().lock());
    let mut magic = [0u8; 4];
    input.read_exact(&mut magic)?;
    if &magic != b"OCWG" || u32le(&mut input)? != 1 {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "bad header"));
    }
    let [width, height, samples, count, faces, quads, generate, frames] =
        std::array::from_fn::<_, 8, _>(|_| 0u32).map(|_| u32le(&mut input).unwrap_or(0));
    let compute_src = String::from_utf8(blob(&mut input)?).map_err(|_| io::ErrorKind::InvalidData)?;
    let render_src = String::from_utf8(blob(&mut input)?).map_err(|_| io::ErrorKind::InvalidData)?;
    let params = blob(&mut input)?;
    let tables = blob(&mut input)?;
    let heights = blob(&mut input)?;
    let colors = blob(&mut input)?;
    let yuv_src = String::from_utf8(blob(&mut input)?).map_err(|_| io::ErrorKind::InvalidData)?;
    let extent0 = u32le(&mut input)?;
    let mut cameras = vec![0u8; frames as usize * 100];
    input.read_exact(&mut cameras)?;
    let yuv = !yuv_src.is_empty();
    if width == 0 || height == 0 || count < 3 || !(samples == 1 || samples == 4) || (yuv && (width % 8 != 0 || height % 2 != 0)) {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "bad sizes"));
    }

    mark("input");
    let (_instance, adapter) = adapter().ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "no GPU adapter"))?;
    let (device, queue) = pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor::default()))
        .map_err(|e| io::Error::other(e.to_string()))?;
    mark("device");
    use wgpu::BufferUsages as U;
    let buffer = |size: u64, usage: U| {
        device.create_buffer(&wgpu::BufferDescriptor { label: None, size: size.max(16).div_ceil(4) * 4, usage, mapped_at_creation: false })
    };
    let param_buf = buffer(64, U::UNIFORM | U::COPY_DST);
    let table_buf = buffer(tables.len() as u64, U::STORAGE | U::COPY_DST);
    let height_buf = buffer(count as u64 * 4, U::STORAGE | U::COPY_DST);
    let pos_buf = buffer(count as u64 * 16, U::STORAGE | U::VERTEX);
    let nrm_buf = buffer(count as u64 * 16, U::STORAGE | U::VERTEX);
    let col_buf = buffer(count as u64 * 4, U::STORAGE | U::VERTEX | U::COPY_DST);
    let idx_buf = buffer(faces as u64 * 12, U::STORAGE | U::INDEX);
    let ext_buf = buffer(4, U::STORAGE | U::COPY_DST);
    queue.write_buffer(&param_buf, 0, &params);
    queue.write_buffer(&table_buf, 0, &tables);
    queue.write_buffer(&ext_buf, 0, &extent0.to_le_bytes());
    if !heights.is_empty() {
        queue.write_buffer(&height_buf, 0, &heights);
    }
    if !colors.is_empty() {
        queue.write_buffer(&col_buf, 0, &colors);
    }

    let entry = |binding: u32, visibility: wgpu::ShaderStages, ty: wgpu::BufferBindingType| wgpu::BindGroupLayoutEntry {
        binding,
        visibility,
        ty: wgpu::BindingType::Buffer { ty, has_dynamic_offset: false, min_binding_size: None },
        count: None,
    };
    let cs = wgpu::ShaderStages::COMPUTE;
    let storage = wgpu::BufferBindingType::Storage { read_only: false };
    let mut entries = vec![entry(0, cs, wgpu::BufferBindingType::Uniform), entry(1, cs, wgpu::BufferBindingType::Storage { read_only: true })];
    entries.extend((2..8).map(|b| entry(b, cs, storage)));
    let compute_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: None, entries: &entries });
    let compute_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: None,
        layout: &compute_layout,
        entries: &[&param_buf, &table_buf, &height_buf, &pos_buf, &nrm_buf, &col_buf, &idx_buf, &ext_buf]
            .iter()
            .enumerate()
            .map(|(i, b)| wgpu::BindGroupEntry { binding: i as u32, resource: b.as_entire_binding() })
            .collect::<Vec<_>>(),
    });
    let compute_module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: None, source: wgpu::ShaderSource::Wgsl(compute_src.into()) });
    let compute_pl = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: None, bind_group_layouts: &[Some(&compute_layout)], ..Default::default() });
    let kernel = |name: &str| {
        device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: None,
            layout: Some(&compute_pl),
            module: &compute_module,
            entry_point: Some(name),
            compilation_options: Default::default(),
            cache: None,
        })
    };
    let kernels = ["generate", "surface", "normal", "connect"].map(kernel);
    mark("compute pipelines");
    {
        let mut enc = device.create_command_encoder(&Default::default());
        {
            let mut pass = enc.begin_compute_pass(&Default::default());
            pass.set_bind_group(0, &compute_group, &[]);
            let groups = count.div_ceil(64);
            if generate != 0 {
                pass.set_pipeline(&kernels[0]);
                pass.dispatch_workgroups(groups, 1, 1);
            }
            for k in &kernels[1..3] {
                pass.set_pipeline(k);
                pass.dispatch_workgroups(groups, 1, 1);
            }
            pass.set_pipeline(&kernels[3]);
            pass.dispatch_workgroups(quads.div_ceil(64), 1, 1);
        }
        queue.submit([enc.finish()]);
    }

    let format = wgpu::TextureFormat::Rgba8Unorm;
    let texture = |f: wgpu::TextureFormat, sample_count: u32, usage: wgpu::TextureUsages| {
        device.create_texture(&wgpu::TextureDescriptor {
            label: None,
            size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count,
            dimension: wgpu::TextureDimension::D2,
            format: f,
            usage,
            view_formats: &[],
            texture_binding_view_dimension: None,
        })
    };
    let resolved = texture(format, 1, wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC | wgpu::TextureUsages::TEXTURE_BINDING);
    let msaa = (samples > 1).then(|| texture(format, samples, wgpu::TextureUsages::RENDER_ATTACHMENT));
    let depth = texture(wgpu::TextureFormat::Depth24Plus, samples, wgpu::TextureUsages::RENDER_ATTACHMENT);
    let (resolved_view, depth_view) = (resolved.create_view(&Default::default()), depth.create_view(&Default::default()));
    let msaa_view = msaa.as_ref().map(|t| t.create_view(&Default::default()));
    let camera_buf = buffer(96, U::UNIFORM | U::COPY_DST);
    let vf = wgpu::ShaderStages::VERTEX | wgpu::ShaderStages::FRAGMENT;
    let render_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
        label: None,
        entries: &[entry(0, vf, wgpu::BufferBindingType::Uniform), entry(1, wgpu::ShaderStages::VERTEX, wgpu::BufferBindingType::Storage { read_only: true })],
    });
    let render_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: None,
        layout: &render_layout,
        entries: &[
            wgpu::BindGroupEntry { binding: 0, resource: camera_buf.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 1, resource: ext_buf.as_entire_binding() },
        ],
    });
    let render_module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: None, source: wgpu::ShaderSource::Wgsl(render_src.into()) });
    let render_pl = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: None, bind_group_layouts: &[Some(&render_layout)], ..Default::default() });
    let multisample = wgpu::MultisampleState { count: samples, ..Default::default() };
    let attr = |location: u32, format: wgpu::VertexFormat, stride: u64| (stride, [wgpu::VertexAttribute { format, offset: 0, shader_location: location }]);
    let layouts = [attr(0, wgpu::VertexFormat::Float32x4, 16), attr(1, wgpu::VertexFormat::Float32x4, 16), attr(2, wgpu::VertexFormat::Unorm8x4, 4)];
    let buffers: Vec<_> = layouts
        .iter()
        .map(|(stride, a)| Some(wgpu::VertexBufferLayout { array_stride: *stride, step_mode: wgpu::VertexStepMode::Vertex, attributes: a }))
        .collect();
    let target = [Some(wgpu::ColorTargetState { format, blend: None, write_mask: wgpu::ColorWrites::ALL })];
    let pipeline = |vs: &str, fs: &str, vertex_buffers: &[Option<wgpu::VertexBufferLayout>], depth_write: bool, compare: wgpu::CompareFunction, cull: Option<wgpu::Face>| {
        device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: None,
            layout: Some(&render_pl),
            vertex: wgpu::VertexState { module: &render_module, entry_point: Some(vs), compilation_options: Default::default(), buffers: vertex_buffers },
            fragment: Some(wgpu::FragmentState { module: &render_module, entry_point: Some(fs), compilation_options: Default::default(), targets: &target }),
            primitive: wgpu::PrimitiveState { cull_mode: cull, front_face: wgpu::FrontFace::Ccw, ..Default::default() },
            depth_stencil: Some(wgpu::DepthStencilState {
                format: wgpu::TextureFormat::Depth24Plus,
                depth_write_enabled: Some(depth_write),
                depth_compare: Some(compare),
                stencil: Default::default(),
                bias: Default::default(),
            }),
            multisample,
            multiview_mask: None,
            cache: None,
        })
    };
    let planet = pipeline("planet", "lit", &buffers, true, wgpu::CompareFunction::Less, Some(wgpu::Face::Back));
    let sky = pipeline("fullscreen", "sky", &[], false, wgpu::CompareFunction::Always, None);
    mark("render pipelines");

    // Optional RGBA → yuv420p conversion on the GPU (the WGSL of `yuvWgsl`).
    let frame_bytes = if yuv { width as u64 * height as u64 * 3 / 2 } else { width as u64 * height as u64 * 4 };
    let yuv_stage = yuv.then(|| {
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: None, source: wgpu::ShaderSource::Wgsl(yuv_src.as_str().into()) });
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: None,
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: cs,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: false },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                entry(1, cs, storage),
            ],
        });
        let out = buffer(frame_bytes, U::STORAGE | U::COPY_SRC);
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: None,
            layout: &layout,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(&resolved_view) },
                wgpu::BindGroupEntry { binding: 1, resource: out.as_entire_binding() },
            ],
        });
        let pl = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: None, bind_group_layouts: &[Some(&layout)], ..Default::default() });
        let make = |name: &str| {
            device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                label: None,
                layout: Some(&pl),
                module: &module,
                entry_point: Some(name),
                compilation_options: Default::default(),
                cache: None,
            })
        };
        (make("luma"), make("chroma"), group, out)
    });

    // A ring of readback buffers: frame k + DEPTH renders while frame k is mapped and written.
    const DEPTH: usize = 3;
    let row = (width * 4).div_ceil(256) * 256;
    let ring: Vec<_> = (0..DEPTH).map(|_| buffer(if yuv { frame_bytes } else { row as u64 * height as u64 }, U::MAP_READ | U::COPY_DST)).collect();
    let mut pending: Vec<Option<(Arc<AtomicBool>, wgpu::SubmissionIndex)>> = (0..DEPTH).map(|_| None).collect();
    let args: Vec<String> = std::env::args().collect();
    let mut child = match args.iter().position(|a| a == "--") {
        Some(i) if i + 1 < args.len() => Some(
            std::process::Command::new(&args[i + 1])
                .args(&args[i + 2..])
                .stdin(std::process::Stdio::piped())
                .stdout(std::process::Stdio::null())
                .spawn()?,
        ),
        _ => None,
    };
    let sink: Box<dyn Write> = match child.as_mut() {
        Some(c) => Box::new(c.stdin.take().unwrap()),
        None => Box::new(io::stdout().lock()),
    };
    let mut out = BufWriter::with_capacity(1 << 23, sink);
    let mut drain = |slot: usize, pending: &mut Vec<Option<(Arc<AtomicBool>, wgpu::SubmissionIndex)>>| -> io::Result<()> {
        let Some((ready, index)) = pending[slot].take() else { return Ok(()) };
        while !ready.load(Ordering::Acquire) {
            device
                .poll(wgpu::PollType::Wait { submission_index: Some(index.clone()), timeout: None })
                .map_err(|e| io::Error::other(e.to_string()))?;
        }
        {
            let data = ring[slot].slice(..).get_mapped_range().map_err(|e| io::Error::other(format!("{e:?}")))?;
            if yuv {
                out.write_all(&data[..frame_bytes as usize])?;
            } else if row == width * 4 {
                out.write_all(&data[..(width * height * 4) as usize])?;
            } else {
                for y in 0..height as usize {
                    out.write_all(&data[y * row as usize..y * row as usize + width as usize * 4])?;
                }
            }
        }
        ring[slot].unmap();
        Ok(())
    };
    for k in 0..frames as usize {
        let slot = k % DEPTH;
        drain(slot, &mut pending)?;
        let block = &cameras[k * 100..k * 100 + 100];
        queue.write_buffer(&camera_buf, 0, &block[..96]);
        let draw_sky = u32::from_le_bytes(block[96..100].try_into().unwrap()) != 0;
        let mut enc = device.create_command_encoder(&Default::default());
        {
            let (view, resolve_target, store) = match &msaa_view {
                Some(m) => (m, Some(&resolved_view), wgpu::StoreOp::Discard),
                None => (&resolved_view, None, wgpu::StoreOp::Store),
            };
            let mut pass = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: None,
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view,
                    depth_slice: None,
                    resolve_target,
                    ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT), store },
                })],
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                    view: &depth_view,
                    depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Clear(1.0), store: wgpu::StoreOp::Discard }),
                    stencil_ops: None,
                }),
                ..Default::default()
            });
            pass.set_bind_group(0, &render_group, &[]);
            if draw_sky {
                pass.set_pipeline(&sky);
                pass.draw(0..3, 0..1);
            }
            pass.set_pipeline(&planet);
            pass.set_vertex_buffer(0, pos_buf.slice(..));
            pass.set_vertex_buffer(1, nrm_buf.slice(..));
            pass.set_vertex_buffer(2, col_buf.slice(..));
            pass.set_index_buffer(idx_buf.slice(..), wgpu::IndexFormat::Uint32);
            pass.draw_indexed(0..faces * 3, 0, 0..1);
        }
        if let Some((luma, chroma, group, yuv_out)) = &yuv_stage {
            {
                let mut pass = enc.begin_compute_pass(&Default::default());
                pass.set_bind_group(0, group, &[]);
                pass.set_pipeline(luma);
                pass.dispatch_workgroups((width / 4).div_ceil(8), height.div_ceil(8), 1);
                pass.set_pipeline(chroma);
                pass.dispatch_workgroups((width / 8).div_ceil(8), (height / 2).div_ceil(8), 1);
            }
            enc.copy_buffer_to_buffer(yuv_out, 0, &ring[slot], 0, frame_bytes);
        } else {
            enc.copy_texture_to_buffer(
                wgpu::TexelCopyTextureInfo { texture: &resolved, mip_level: 0, origin: wgpu::Origin3d::ZERO, aspect: wgpu::TextureAspect::All },
                wgpu::TexelCopyBufferInfo { buffer: &ring[slot], layout: wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(row), rows_per_image: None } },
                wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
            );
        }
        let index = queue.submit([enc.finish()]).ok_or_else(|| io::Error::other("device lost"))?;
        let ready = Arc::new(AtomicBool::new(false));
        let flag = ready.clone();
        ring[slot].slice(..).map_async(wgpu::MapMode::Read, move |r| {
            if r.is_ok() {
                flag.store(true, Ordering::Release)
            }
        });
        pending[slot] = Some((ready, index));
    }
    for i in 0..DEPTH {
        drain((frames as usize + i) % DEPTH, &mut pending)?;
    }
    mark("frames");
    drop(drain);
    out.flush()?;
    drop(out);
    if let Some(mut c) = child {
        let status = c.wait()?;
        if !status.success() {
            return Err(io::Error::other(format!("{} exited with {status}", args[args.iter().position(|a| a == "--").unwrap() + 1])));
        }
    }
    Ok(())
}
