# Headless video benchmark

Run `rtk bun tools/perf/agent-video-028.ts` for a small 256 × 256, 12-frame comparison. Adjust `--width`, `--height`, `--frames`, `--fps`, and `--threads` for a representative job; dimensions must be even and threads at least 2. Set `FFMPEG` and `FFPROBE` to executable paths if they are not on PATH.

The sequential runs compare one rendering thread with multiple threads for fixed illustrative turntable and camera-path scenes. JSON lines report elapsed render and MP4 export time, pixel count, output size, and first/last raw frame hashes. Hashes must match between thread counts. FFprobe verifies dimensions, rate and decoded frame count; FFmpeg decodes the complete clip. Missing FFmpeg skips export explicitly; missing FFprobe leaves metadata unverified. Temporary MP4 files are removed after the run.

Timings include worker startup and, for export, rendering and encoding. They are single measurements, not hardware-independent guarantees. Repeat on an otherwise idle machine and record hardware and software versions. Pixel count is workload size, not peak memory; the decoded clip check establishes decodability, not visual equality of lossy frames.

## Where this fits

`rtk bun tools/perf/agent-video-028.ts` measures the library renderer, not the agent session. The agent writes MP4 and WebM through the same `renderFrames` and FFmpeg pipe, selected by `export` with `out:["mp4"]` or `["webm"]` and `options.threads` (1 to 16) and, for MP4, `options.encoder`. Stills and model files never start those workers or FFmpeg, and a failed export removes everything it wrote in that call.

A single measurement of the agent's presets on 2026-12-17 (Windows 10, i9-14900KF, Bun 1.4.4, warm disk cache, 8 render threads, one run each) is in [headless use](headless-agent.md#尺寸限制与时序). For example `orbit` (1280 × 720, 180 frames) took 1.29 s to export 1.70 MB of MP4. The numbers are not comparable with this script's 256 × 256 default. `h264_nvenc` and `auto` were not measured. On the same machine `h264_nvenc` was requested and rejected as `encoder_unavailable`, with no files left behind.
