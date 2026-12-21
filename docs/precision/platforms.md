# 平台状态：solar 与 doomsday 的 Android、iOS、Steam

核对日期 2026-12-21，在 Windows 10 开发机上只读检查，没有提交、安装、上传、签名，也没有改动已跟踪文件或覆盖已有产物。
下表只写本次实际跑过或读到的证据；没有证据的项标为未验证。

## 仓库状态与活跃写者

| 仓库 | 分支与提交 | 工作区 | 活跃写者 |
| --- | --- | --- | --- |
| `D:\repo\solar` | main `78c9d10` | 10 个已跟踪文件已改（`bodyRegistry.ts`、`TrajectoryCanvas*.tsx`、`ControlDrawer.tsx`、`ExplorerWorkspace.tsx`、`useStateTiles.ts`、`planetSurface3d.ts`、`trajectoryGeometry2d.ts`、`viewProjection.ts`、`simulation-store.ts`）；未跟踪 `docs/display-shapes.md`、`public/planet-bands/`、`src/data/displayShapes.json` 等；`android/`、`ios/` 无改动 | 进程表中无 bun、gradle、java、electron 写进程；未提交改动属于显示形状工作，与原生目录无交集 |
| `D:\repo\doomsday` | main `06cd962` | 干净（0 项） | 无；`dist/` 在 2026-12-21 02:27 被重建 |

规则来源：solar 的 `CLAUDE.md`（原生章节要求没有命令输出就不得声称构建成功、真机验证、签名或上架），doomsday 的 `AGENTS.md`（构建输出不进 git，测试命令不发布、不上传）。

## 验证结果

| 项 | 状态 | 证据 |
| --- | --- | --- |
| doomsday 类型检查 | 通过 | `rtk bun run check`（`tsc --noEmit`）无输出错误 |
| doomsday 移动外壳测试 | 通过 | `rtk bun test mobile/tests`：22 通过、0 失败，3 个文件 |
| doomsday 桌面文件测试 | 通过 | `rtk bun test tests/desktop-files.test.ts`：5 通过、0 失败 |
| doomsday Android 调试 APK（core、full） | 产物存在且自身校验通过，但相对当前 `dist/` 已过期 | 见下 |
| doomsday iOS | 阻塞：本机不是 macOS | 没有 `xcodebuild`、XcodeGen；`mobile/build/ios/` 只有 `Generated/Assets.xcassets`，没有工程或应用包 |
| doomsday Windows 包 | 产物存在，未重新验证 | `release/win-x64-swarm-03/Doomsday.exe` 等目录，ZIP 与 `.sha256` 最近为 2026-12-18；本次未解压、未启动 |
| doomsday Steam | 配置生成器存在，未生成、未上传 | 没有 `steamcmd`；`release/steam-preview` 不存在；`bun tools/prepare-steam.ts` 需要真实 App ID 与 Depot ID，本次未运行以免写入占位配置 |
| solar Android 调试 APK | 本次离线构建成功，包自身校验通过 | 见下 |
| solar iOS | 阻塞：本机不是 macOS | 源码与 `App.xcodeproj` 在位；没有 `xcodebuild`，本次没有任何 iOS 构建输出 |
| solar Steam | 不适用于当前仓库 | solar 源码、文档、脚本中没有 Steam 相关文件；solar 的原生范围只含 Android 与 iOS |
| 真机与商店 | 未验证 | `adb devices` 列表为空；没有签名发布包、没有上传 |

### doomsday Android

产物（本次只读核对，未重建）：

- `mobile/build/android/core/doomsday-core-debug.apk`，2,374,233 字节，SHA-256 `a1649968…b6fa8`。
- `mobile/build/android/full/doomsday-full-debug.apk`，813,667,749 字节，SHA-256 `8896814a…5fc19`。
- 两者 `zipalign -c -p 4` 通过，`apksigner verify` 通过（v3 方案，调试密钥）；`aapt2 dump badging` 为包名 `io.github.worldoforbcraft.doomsday`、版本 0.1.0（100）、minSdk 28、targetSdk 36、GLES 3，无权限申请。
- 构建于 2026-12-20 15:26。

阻塞与陈旧证据：

- `dist/build.json` 当前 SHA-256 为 `61a7c427…64d71a`，而 `mobile/build/stage/full/stage-report.json` 记录的 `buildJsonSha256` 是 `28341d2f…c1862`，二者不同。`dist/app.js` 与 `dist/build.json` 的修改时间是 2026-12-21 02:27，晚于 APK。`dist/build.json` 记录 packs 710 个文件，分档记录 700 个已收录。
- 所以现有 APK 不含最新 `dist/`。补救是在新的输出目录里重跑 `rtk bun mobile/scripts/android-build.ts --profile full`。本次没有这样做，因为它会重写 `mobile/build/stage` 和 `mobile/build/android`，违反不覆盖已有产物的约束。
- 没有连接的设备或模拟器（`adb devices` 为空），所以安装、启动、触屏和自动存档恢复都没有验证。
- 构建流程不含发布签名、AAB 和 Play 上传，文档也明确不在范围内。

源码路径：`D:\repo\doomsday\mobile\android\`、`mobile\scripts\android-build.ts`、`mobile\scripts\stage.ts`、`docs\mobile.md`。

### doomsday iOS 与 Steam

- iOS：`mobile/ios/project.yml` 与 Swift 源码在位，`mobile/scripts/ios-build.ts` 在非 macOS 上只做分档和图标目录。本机没有 macOS、Xcode、XcodeGen，所以工程生成、模拟器构建和逐文件校验都没有输出。需要 macOS 主机，签名与 TestFlight 另由开发者处理。
- Steam：`tools/package-win.ts` 与 `tools/prepare-steam.ts` 存在，`docs/windows-release.md` 写明需要官方 Electron 压缩包与实际分配的 App ID、Depot ID。登录、SteamPipe 预览和发版需要 Steamworks 操作者，本机没有 `steamcmd`。已有 `release/` 下的 Windows 包没有经过本次启动验证，`docs/windows-release.md` 也说正式验收还需要手动核对 F11、系统对话框和 SteamPipe 预览清单。

源码路径：`D:\repo\doomsday\mobile\ios\`、`mobile\scripts\ios-build.ts`、`tools\package-win.ts`、`tools\prepare-steam.ts`、`docs\windows-release.md`。

### solar Android

- 命令：在 `D:\repo\solar\android` 里只设置环境变量 `ANDROID_HOME`（不写 `local.properties`），执行 `./gradlew.bat --offline :app:assembleDebug`。Gradle 使用本机已缓存的 8.14.3 包，没有下载。
- 结果：`BUILD SUCCESSFUL`，33 个任务。输出 `android/app/build/outputs/apk/debug/app-debug.apk`，5,208,386 字节，SHA-256 `08ea7ff6…ab378fa`。`android/app/build`、`android/build`、`android/.gradle` 均被 `android/.gitignore` 忽略，`git status` 中 `android/` 与 `ios/` 仍无改动。这是一个新目录，没有覆盖任何已有产物。
- 校验：`zipalign -c -p 4` 通过；`apksigner verify` 通过（仅 v2 方案，调试密钥）；`aapt2 dump badging` 为包名 `io.github.dajiaohuang.solaratlas`、版本 0.11.0（1）、minSdk 24、targetSdk 36；权限只有 `INTERNET`。
- 编译告警：Java 26 对 source/target 8 报弃用，另有 `MainActivity.java` 弃用 API 与 `StateTileDecoder.java` 未检查操作的提示。它们是告警，不是失败。
- 未验证：没有设备或模拟器，所以真实 SPK 的 HTTPS 状态瓦片加载、GLES 点渲染和缓存都没有在本次复测。`MOBILE.md` 提到的 2026-09-05 模拟器证据没有在本次重现。`MOBILE.md` 还提到的 CI 运行也无法核对，因为 solar 的 `.github` 下没有 `workflows/` 目录。
- 本次只构建 Android 调试包，没有运行 Gradle 的单元测试任务。

源码路径：`D:\repo\solar\android\app\src\main\java\io\github\dajiaohuang\solaratlas\`（含 `MainActivity.java`、`StateTileDecoder.java`）、`android\app\build.gradle`、`android\variables.gradle`、`MOBILE.md`。

### solar iOS

`D:\repo\solar\ios\App\App\` 下有 Swift 源码（`StateTileService.swift`、`StateTileCache.swift`、`StateTileDecoder.swift`、`Native*.swift` 等）和 `App.xcodeproj`。构建、协议检查和模拟器测试都需要 macOS，本机没有，所以本次没有 iOS 输出。`MOBILE.md` 中的 macOS CI 与模拟器证据只能算仓库内的旧声明，本次无法核对。

## 真正的阻塞项

1. 没有 macOS 主机：两个仓库的 iOS 构建与模拟器验证都无法在这台机器上做。
2. doomsday 的 Android APK 与当前 `dist/` 不一致，需要在新的输出目录里重新分档并构建，之后再校验。这一步需要用户授权重写 `mobile/build/` 下的已有产物，或者增加一个新输出目录选项。
3. 没有 Android 设备或模拟器：两个 APK 的安装、启动与交互都没有验证。
4. Steam 需要真实 App ID、Depot ID、`steamcmd` 与 Steamworks 操作者，本机没有这些条件。solar 没有 Steam 目标。
5. solar 的 Android 构建依赖环境变量 `ANDROID_HOME`；仓库里没有 `local.properties`，本机也没有设置这个变量，直接运行 `gradlew` 会报 `SDK location not found`。这是环境配置问题，不是代码缺陷。
