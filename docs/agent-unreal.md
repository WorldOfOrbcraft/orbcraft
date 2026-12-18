# Unreal Engine 导出

`writeUnreal(scene, path, diameterM)`（`src/agent/unreal.ts`）写出一个自包含的 `planet-unreal.glb`，供 Unreal Engine 的 glTF（Interchange）导入器使用。
输出只有一个文件，贴图全部嵌入。返回值只含元数据。

**状态**：只验证到 glTF 容器层。本机没有可运行的 Unreal 编辑器，下文凡写“UE”“预期”的单位、轴向、材质、法线通道和焊接行为都没有在编辑器里实测。这个入口位于开发分支，尚未发布。

## 最短闭环

不需要写代码，一条无头请求就能得到文件。先在源码目录运行 `rtk bun run build:agent`，再用一次求值（命令和参数见[无头用法](headless-agent.md)）：

```sh
echo '{"preset":"prop","name":"prop-ue","out":["unreal"],"options":{"diameterM":2}}' | rtk proxy node artifacts/agent/scripts/agent.mjs eval --dir ./outputs
```

`prop` 预设是 128 段的小道具。要看贴图细节，改用 `scene:{"segments":256}` 之类的覆盖。同一会话里再出视频或 Unity 包，用不同的 `name` 另发一次 `export`，图、视频和模型就互不影响。

```ts
import {writeUnreal} from '../src/agent/unreal'
const details = await writeUnreal(scene, 'out/planet-unreal.glb', 2) // 最长轴 2 m，导入后为 200 UE 单位
```

## 约定

| 项目 | 值 |
| --- | --- |
| 文件 | 路径须以 `.glb` 结尾，按 `wx` 写入，目标已存在时报 `EEXIST`，不覆盖 |
| 尺寸 | `diameterM` 为有限数，范围 0.01 到 10000。顶点均匀缩放，使轴对齐包围盒的最长边等于 `diameterM` 米。默认值 `unrealDefaultDiameterM = 2` |
| 源数据 | 只在新的 `Float32Array` 副本上缩放。`scene.mesh`、`elevations` 和 `settings` 保持不变 |
| 网格 | 1 个 mesh、1 个 node、1 个材质，不写 `MSFT_lod`，也不叠加多级 LOD。属性为 `POSITION`、`NORMAL`、`TANGENT` 和 `TEXCOORD_0`，索引为 uint32 |
| 材质 | 复用 `production/gltf.gltfPbr` 的单级输出。贴图 0 是 sRGB 底色；贴图 1 是切线空间法线，切线朝东、副切线朝北、绿色通道按 glTF/OpenGL 约定；贴图 2 是 ORM（R 遮蔽，G 粗糙度，B 金属度）。U 方向重复，V 方向截断 |
| 贴图 | 按未缩放的场景烘焙。均匀缩放不改变法线，所以贴图与直接调用 `gltfPbr(scene)` 逐字节一致 |
| glTF 坐标 | 米，右手系。+Y 指北极，+Z 指经度 0，+X 指东经 90° |
| UE 坐标（预期） | 厘米（×100），左手系，Z 向上。X = glTF X（东经 90°），Y = glTF Z（经度 0），Z = glTF Y（北） |

UE 一栏是根据引擎 glTF 导入器的惯例推出的：米乘 100 换算成厘米，Y 轴与 Z 轴互换（同时完成换手性）。返回值里写作 `unreal.verified: false`，尚未在真实编辑器中导入核实。

## 返回值要点

- `scale`、`sourceLongestM`、`dimensionsM`：缩放比例、源网格的最长边和输出网格的三轴尺寸（米）。
- `unreal.expectedDiameterCm`：导入后最长边的预期长度，单位厘米。
- `mesh.shortestEdgeCm`：缩放后的最短边，单位厘米，通常出现在极点扇面。
- `warnings` 有两类：
  - **工程启发式**：最短边小于 0.0002 cm（UE 数学库常量 `THRESH_POINTS_ARE_SAME`，0.00002，的 10 倍）时发出警告，提示极点附近的小三角形可能出问题。这个 10 倍的余量是本项目自定的经验值。没有权威材料说明 glTF 导入器会按这个阈值焊接顶点，也没有在编辑器里观察到焊接或删除退化面，所以它不是 UE 的固定规则。例如 512 段、直径 0.01 m 时最短边约 7.5e-5 cm，会触发警告。遇到警告时，可以增大 `diameterM` 或减少段数，并在编辑器里检查两极。
  - 贴图为 `(n+1) × (n/2+1)`，不是 2 的幂时发出提示。按 UE 文档对非 2 的幂贴图的一般说明，这类贴图默认不生成 mip、不做流送。没有在本机核实。

## 导入设置

- 在编辑器中，从内容浏览器导入，或直接把 `.glb` 拖进去。保持默认 glTF 管线，不要再设额外的统一缩放。轴向和单位换算预期由导入器完成，需要在编辑器里确认。
- 需要 mip 时，把导入后三张贴图的 Power Of Two Mode 设为 *Stretch to power of two*。UV 落在纹素中心，按比例拉伸后仍然对齐。
- 法线贴图需要确认是否做了绿色通道翻转（glTF 为 OpenGL 约定，UE 为 DirectX 约定），并确认压缩设置为 `TC_Normalmap`。下面的脚本会把这两项写进报告。

## 实测脚本（隔离工程）

`scratchpad/ue-import/` 已被 gitignore，只存在于开发者本机，不随仓库或包发布。里面有：

- `make-samples.ts`：生成 2 m、0.01 m 和 10000 m 三个样本。
- `validate.mjs`：用 Khronos glTF Validator 校验样本。
- `ue_import.py`：在 UE 中用 `AssetImportTask` 自动导入，报告包围盒（厘米）、极点和经度 0 顶点的位置、LOD 数、材质槽绑定，以及每张贴图的 sRGB、压缩、绿色通道翻转、寻址和 Power of Two 设置。
- `run-ue-import.ps1`：每次在新的 `run-<时间>/` 子目录下创建无代码工程，只启用 `PythonScriptPlugin` 和 `EditorScriptingUtilities`，不触碰用户工程、全局配置或安装目录。

```powershell
rtk bun scratchpad/ue-import/make-samples.ts
rtk proxy node scratchpad/ue-import/validate.mjs scratchpad/ue-import/samples/d2/planet-unreal.glb
rtk proxy powershell -NoProfile -ExecutionPolicy Bypass -File scratchpad/ue-import/run-ue-import.ps1 -Glb scratchpad/ue-import/samples/d2/planet-unreal.glb
# 等价的核心命令：
# UnrealEditor-Cmd.exe <tmp>\OrbUE.uproject -run=pythonscript -script=ue_import.py -unattended -nullrhi -nosplash -nop4 -nosourcecontrol -stdout
```

2 m 样本的验收标准：

- 包围盒最长边约 200 cm，`maxZ` 顶点在 (0, 0, ≈100)，`maxY` 顶点靠近经度 0。
- 只有 1 个 LOD 和 1 个材质槽 `surface`，绑定的材质实例引用 3 张贴图。
- 底色贴图为 sRGB，法线贴图为 `TC_Normalmap`，ORM 贴图为线性。

## 验证状态（2026-12-17）

- 已验证（脚本层）：
  - `rtk bun test tests/unit/agent-unreal.spec.ts` 全部 4 项通过，当日重跑结果相同。覆盖尺寸边界、源数据不变、朝向、外法线绕序、与单级 `gltfPbr` 逐字节一致的贴图、`wx`，以及对非法参数和非产品网格的拒绝。
  - glTF Validator 2.0.0-dev.3.10 校验 2 m、0.01 m 和 10000 m 三个样本，均为 0 错误、0 警告，只有 3 条 `IMAGE_NPOT_DIMENSIONS` 信息。这只证明容器合法，不证明引擎里的显示。
  - 工作室示例（`docs/examples/agent-studio.jsonl`）里 `diameterM:1.5` 的导出在源码会话里成功，包围盒最长边为 1.5 m。
- 未验证（阻塞）：UE 实机导入。本机 `C:\Program Files\Epic Games\UE_5.7` 只装了 Fab 和 Bridge 插件（约 347 MB），没有 `Engine\Binaries\Win64\UnrealEditor-Cmd.exe`。注册表中的 UE_5.5 和 UE_5.6 目录也不存在。因此单位与轴映射、材质绑定、法线绿色通道和极点焊接都还是预期，没有实测。本文不记录这个文件的 Blender 读回结果。
