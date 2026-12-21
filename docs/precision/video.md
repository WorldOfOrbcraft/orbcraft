# 视频编码器选择与画质实测

本页只说 MP4 编码器怎么选，以及 FFmpeg 各编码器在本机的实测画质。像素本身由 CPU 渲染器决定，见 [production.md](production.md)。

## `runProduction` 的 `mp4.encoder`

`encoder` 取 `libx264`（默认）、`h264_nvenc`、`auto`，在 `runRecipe.ts` 校验。`run.ts` 现在按下表解析，实现是 `videoCodec.ts` 的 `pickEncoder(choice, ffmpeg, settings)`。

| 取值 | 结果 |
| --- | --- |
| 省略、`libx264` | `libx264`，FFmpeg 缺失则 `encoder_unavailable` |
| `h264_nvenc` | 以配方的真实宽高、帧率各编码一帧，成功才用；否则 `encoder_unavailable`，不改用 `libx264` |
| `auto` | `h264_nvenc` 在该尺寸上探测成功时用它，否则 `libx264`；`libx264` 也不可用时报 `encoder_unavailable` |

此前 `'auto'` 被静默当作 `libx264`，现已改正。探测按真实尺寸做，因为 NVENC 有最小分辨率，且探测一个编码器不会初始化其他编码器或设备。同一次运行里相同尺寸只探测一次。

**复用与哈希**：`auto` 的结果取决于本机 FFmpeg 和显卡，所以解析出的编码器写进该输出的输入哈希（只在 `auto` 时；显式取值的哈希不变）。在没有 NVENC 的机器上复用带 NVENC 产物的运行时，哈希不同，会重新编码，而不是拷贝旧字节。`details.encoder` 记录实际用的编码器。

## 画质实测

命令：`bun tools/benchmark-video-quality.ts [尺寸=512] [帧数=24] [分段=96]`。

方法：CPU 渲染器输出 RGBA 帧，用 `videoArgs` 与 `mp4Args`（与 `runProduction` 相同的参数和 `+bitexact`）交给 FFmpeg 编码。解码后在 RGB 空间用 FFmpeg 的 `psnr` 滤镜与原始帧逐帧比较。“yuv420p only”一行不经过任何编码器，只做 4:2:0 转换再转回，是任何 yuv420p 编码器在这段内容上的上限。`runProduction` 的 `auto` 一行必须和它报告的编码器逐位一致，工具会校验。

环境（2026-12-21）：FFmpeg 8.0 full build（gyan.dev），NVIDIA GeForce RTX 5070 Ti，Windows 10。一次运行，没有重复取中位数，PSNR 与大小是确定的，编码耗时含进程启动，有波动。

| 编码器（参数） | 512×512，24 帧 PSNR 平均 / 最低 dB | 大小 KiB | 1024×1024，48 帧 PSNR 平均 / 最低 dB | 大小 KiB |
| --- | --- | --- | --- | --- |
| yuv420p only（上限） | 42.66 / 42.49 | — | 44.38 / 44.16 | — |
| `libx264` crf 17 | 40.82 / 40.40 | 163 | 43.02 / 42.58 | 658 |
| `h264_nvenc` p5 hq vbr cq 19 | 41.38 / 41.15 | 224 | 43.30 / 43.13 | 920 |
| `hevc_nvenc` p5 hq vbr cq 21 | 41.09 / 40.81 | 148 | 43.00 / 42.79 | 511 |
| `av1_nvenc` p5 vbr cq 28 | 40.58 / 40.22 | 97 | 42.89 / 42.66 | 361 |
| `runProduction` `auto` | 41.38 / 41.15（选 `h264_nvenc`，与上行相同） | 224 | 43.30 / 43.13（同） | 920 |

读法：
- 在 `auto` 的两个候选里，本机 `h264_nvenc` 的 PSNR 高 0.3 到 0.6 dB，文件大 1.4 倍左右，并不是更省空间。选 `auto` 的理由是速度和释放 CPU，不是体积。
- `hevc_nvenc`、`av1_nvenc` 用更小的文件换来相近的 PSNR，但不在 `run` 的可选值里，只能经 `EncoderOptions.video` 使用。
- 各编码器离上限 1.1 到 2.1 dB，画质差异小于内容本身（4:2:0 色度）带来的损失。

## 限制

- **只有一台机器、一套内容**：行星球体渲染，色块平滑，边缘锐利。PSNR 不代表噪声多的纹理或文字叠加；没测 SSIM、VMAF，PSNR 与观感不总一致。
- **编码耗时不可比**：数十到数百毫秒，包含进程启动和管道，帧数太少，不能当吞吐结论。
- **NVENC 字节不保证跨环境一致**：编码器由驱动和硬件实现，本次没有跨驱动、跨显卡比较，不能假定字节相同；`libx264` 同样依赖 FFmpeg 构建。含 NVENC 的运行，其输出哈希只在同一环境内有意义。
- **未测**：无 NVENC 的机器（`auto` 回退路径由单元测试覆盖选择逻辑，缺失 FFmpeg 时的错误也有测试，但没有在无 NVENC 的真实机器上测画质）；`webm`（VP9）；WebCodecs 浏览器路径；`gpu: 'auto'` 的 wgpu 渲染帧（CUDA/wgpu 帧与 CPU 位对位另见 production.md）。
- **来源**：`src/agent/video.ts` 有一份相同的 `auto` 判断，尚未改为调用 `pickEncoder`；`production.md` §2.2 与缺口清单仍写着旧行为，需要同步修改。
