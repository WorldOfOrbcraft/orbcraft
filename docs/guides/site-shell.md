# 站点外壳：用库组件拼一整页

28 个站点的页头、菜单、面包屑、标签页、对话框、分享和快捷键原先各写一份，键盘和读屏行为也各不相同。0.49 把其中与作品无关的部分收进 `./react/shell`、`./react/ui`、`./react/map-ui` 和新入口 `./react/a11y`，外观全部取自 `--oc-*` 令牌，样式在 `styles/kit.css`。本页用这些组件拼出一个完整站点页面，代码与浏览器测试的页面 `tests/fixtures/ui-0490.tsx` 相同，测试见 `tests/browser/ui-0490.spec.ts`。作品自己的配色、字体、地图图层和文字仍由站点提供。

## 引入

```ts
import '@dajiaohuang/orbcraft/styles/tokens.css'
import '@dajiaohuang/orbcraft/styles/ui.css'
import '@dajiaohuang/orbcraft/styles/kit.css'        // 0.49 组件
import '@dajiaohuang/orbcraft/styles/components.css' // 条目卡片、标签、状态
```

四个样式表都在 CSS 层里（`oc.tokens`、`oc.components`），站点自己的未分层样式总是优先。只想要结构不要外观时可以不引入 `kit.css`，组件仍然能用键盘和读屏操作，只是没有布局。预设主题照旧加在 `tokens.css` 之后，例如 `styles/themes/parchment.css`。

明暗切换要在首次绘制前生效，否则深色用户会先看到一帧浅色。把 `themeScript(key)` 的结果放进 `<head>` 的内联脚本：

```tsx
import {themeScript} from '@dajiaohuang/orbcraft/react/shell'
// 服务端或构建时写进 index.html：
const head = `<script>${themeScript('atlas-theme')}</script>`
```

它只读本地保存的选择并设置 `<html data-oc-theme>`，没有选择时什么也不做，交给 `prefers-color-scheme`。

## 整页

```tsx
import {useMemo, useState} from 'react'
import {Breadcrumbs, KeyboardShortcuts, LanguageToggle, NavMenu, SearchBox, ShareButton, SiteShell, ThemeToggle, useLanguage, useTheme} from '@dajiaohuang/orbcraft/react/shell'
import {Dialog, Disclosure, SegmentedControl, Tabs} from '@dajiaohuang/orbcraft/react/ui'
import {Legend, MapCard, ScaleBar, TimeSlider, ZoomControls} from '@dajiaohuang/orbcraft/react/map-ui'

const NAV = [{to: '/', label: '地图', match: 'exact' as const}, {to: '/names', label: '名录'}, {to: '/timeline', label: '年表'}, {to: '/about', label: '关于'}]
const LANGUAGES = [{id: 'zh', label: '中文', name: '中文', lang: 'zh-Hans'}, {id: 'en', label: 'EN', name: 'English'}] as const

export function Page() {
  const [language, setLanguage] = useLanguage({languages: LANGUAGES, storageKey: 'atlas-language'})
  const [mode, setMode, scheme] = useTheme({storageKey: 'atlas-theme'})
  const [year, setYear] = useState(10191)
  const [note, setNote] = useState(false)
  const bindings = useMemo(() => [
    {keys: ['/', 'mod+k'], description: '搜索', handler: () => document.querySelector<HTMLInputElement>('.oc-shell-search input')?.focus()},
    {keys: 't', description: '切换明暗', handler: () => setMode(scheme === 'dark' ? 'light' : 'dark')},
  ], [scheme, setMode])
  const search = <SearchBox hits={hits} onChange={setQuery} placeholder="搜索地点…" />
  const languages = <LanguageToggle languages={LANGUAGES} value={language} onChange={setLanguage} />
  const theme = <ThemeToggle value={mode} onChange={setMode} compact />
  return <SiteShell brand="图集" nav={NAV} search={search} language={languages}
    actions={<>{theme}<ShareButton url={() => location.href} /></>}
    menu={<NavMenu items={NAV}>{search}{languages}{theme}</NavMenu>}>
    <KeyboardShortcuts bindings={bindings} />
    <Breadcrumbs items={[{label: '图集', href: '/'}, {label: '厄拉科斯', href: '/entry/arrakis'}, {label: '地图'}]} />
    <h1>厄拉科斯</h1>
    <SegmentedControl label="视图" options={[{id: 'surface', label: '地表'}, {id: 'sky', label: '天空'}]} value={frame} onChange={setFrame} />
    <section aria-label="地图" className="map">
      {/* 站点自己的地图画布 */}
      <ZoomControls onZoom={zoomBy} zoom={zoom} limits={{min: 0, max: 4}} position="top-left" />
      <Legend title="图例" items={legend} />
      <ScaleBar bar={bar} />
      <MapCard title="厄拉奇恩" headingLevel={2} position="top-right" onClose={closeCard}>……</MapCard>
    </section>
    <TimeSlider label="年份" value={year} min={10150} max={10200} onChange={setYear} format={value => `${value} AG`} play
      marks={[{value: 10175, label: '到来'}, {value: 10191, label: '归来'}]} />
    <Tabs label="条目" items={[
      {id: 'overview', label: '概览', panel: <p>……<button type="button" onClick={() => setNote(true)}>注释</button></p>},
      {id: 'sources', label: '来源', panel: <p>……</p>},
    ]} />
    <Disclosure summary="地图设置">……</Disclosure>
    <Dialog open={note} onClose={() => setNote(false)} title="注释" description="注释是站点自己的文字。">……</Dialog>
  </SiteShell>
}
```

`hits`、`setQuery`、`frame`、`zoomBy`、`legend` 等是站点自己的状态和数据，省略了。组件都不认识具体作品：链接、文案、图例颜色和年代格式都从属性传入，默认文案是英文，中文站点通过各组件的 `labels` 或 `label` 改写。

## 每个组件的行为

| 组件 | 键盘 | 读屏 | 手机 |
| --- | --- | --- | --- |
| `Tabs` | 只有选中的标签在 Tab 顺序里；方向键、Home、End 移动并跳过禁用项，`activation="manual"` 时 Enter 或空格才切换；从右到左时左右反向 | `tablist`、`tab`、`tabpanel`，面板由标签命名；`aria-controls` 只指向页面上存在的面板 | 标签 44 px 高，放不下时换行 |
| `SegmentedControl` | 同上，方向键直接选中 | `radiogroup` 与 `radio`，必须给 `label` | 44 px |
| `Disclosure` | 一个按钮 | `aria-expanded`、`aria-controls`，收起的内容 `hidden` | 整行可点 |
| `Dialog` | 打开时焦点进入，Tab 在对话框内循环，Escape 关闭，关闭后焦点回到打开它的元素 | 浏览器原生 `<dialog>` 的模态，背景不可达；标题或 `label` 命名，`description` 作描述 | `placement="sheet"` 在窄屏从底部弹出，留出安全区 |
| `Breadcrumbs` | 普通链接 | `nav > ol`，最后一项 `aria-current="page"`，分隔符不朗读 | 可换行 |
| `NavMenu` + `SiteShell menu` | 宽度不超过 40rem 时导航收进按钮；面板内焦点循环，Escape、点链接、离开窄屏时关闭 | 按钮 `aria-expanded`，面板是有名称的模态区域 | 面板贴边，顶部和侧边让出安全区 |
| `ThemeToggle` / `useTheme` | 按钮组或单个按钮 | `aria-pressed`，图标不朗读 | 44 px |
| `ShareButton` | 一个按钮 | 复制成功时播报 “Link copied”；剪贴板被拒时显示带标签的只读地址框并选中 | 粗指针设备默认用系统分享面板 |
| `KeyboardShortcuts` | `?` 打开列表；绑定在输入框内和输入法组字时不触发 | 列表是 `Dialog` 里的 `dl`，键名用 `kbd`，苹果设备显示 ⌘ | — |
| `TimeSlider` | 原生滑块的方向键、PageUp/PageDown；前后一步的按钮；播放按钮 | `aria-valuetext` 读格式化后的年代，播放键 `aria-pressed` | 滑块和按钮 44 px |

动画都写在 `prefers-reduced-motion: no-preference` 里，用户要求减少动态时对话框和菜单直接出现。强制颜色模式下选中状态改用边框和系统色，不只靠颜色区分。打印时菜单、明暗切换、分享、时间滑块的按钮和对话框都不输出。

## 自动检查

`./react/a11y` 的 `auditA11y` 按 21 条规则检查 WCAG 2.2 AA 中能自动判定的部分。站点工具包把它包成三个冒烟检查，与已有检查一起交给 `runSmoke`：

```ts
import {SMOKE_CHECKS, runSmoke} from '@dajiaohuang/orbcraft/site'

await runSmoke({
  // …站点原有的 routes、viewports、origin
  checks: [
    SMOKE_CHECKS.a11y({schemes: ['light', 'dark'], allow: ['heading-order']}),
    SMOKE_CHECKS.keyboard({maxTabs: 60, ignore: ['.map-host canvas']}),
  ],
})
```

- `a11y(options)` 在每个配色下跑一遍全部规则。默认 `minImpact: 'moderate'`，即除 `minor` 以外的发现都算问题；`allow` 按规则名或 “规则 选择器” 放行；`onReport` 拿到完整报告，其中有 `checked`（各规则看过的元素数）和 `incomplete`（无法判定，例如背景是图片或画布的文字）。
- `contrast(options)` 只跑文字对比度，默认浅色和深色各一遍。
- `keyboard(options)` 从页面顶部按 Tab 走一圈：第一站应是跳到正文的链接，每一站都要在屏幕内、有可见的轮廓或阴影、不在 `aria-hidden` 里，同一元素连按三次不动算键盘陷阱，最后检查 Shift+Tab 能退回。它会按键，所以排在截图之后。

不用冒烟流程时，`auditPage(page, options)` 直接在 Playwright 页面上返回报告。检查工具只在 Node 里加载，站点包不会带上它。

自动规则覆盖不到的仍要人工看：阅读顺序、替代文字是否说对了、焦点移动是否符合预期、读屏软件的实际朗读。

## 在现有站点上跑一遍

`tests/perf/site-a11y-0490.ts` 用上面的检查读取 `D:\repo` 下已经构建的站点，只读，从本地磁盘提供 `dist`，拦截所有外部请求，首页在 1280×800 与 390×844、浅色与深色下各审一次，再走一遍键盘检查。2026-12-20 的 27 个站点结果（evo 没有本地构建，未测）：

| 结果 | 站点 |
| --- | --- |
| 四种组合都没有违例 | arda、azeroth、continent、dune、glorantha、lands-between、megacity、nirn、ochre、open-worlds、orions-arm、paradox、rune-world、sagan4、scp、serina、snaiad、stellaris、teyvat、toril、traveller、westeros（22 个） |
| hyborian | 两个 `main`；浅色下跳转链接 1.99:1、图例标签 2.77:1；手机上 “更多” 按钮 22 px 高 |
| lovecraft | 浅色下跳转链接 1.91:1 |
| warhammer | 桌面上两个文字链接 18–20 px 高且相邻 |
| homo | 时间轴上的区段按钮只有 5 px 高（超过 200 个，按上限截断） |
| solar | 隐藏的场景文件输入框没有名称 |
| 键盘：地图画布可聚焦但没有焦点轮廓 | continent、dune、glorantha、lands-between、megacity、nirn、rune-world、scp、teyvat、toril、westeros |
| 键盘：第一站不是跳转链接 | homo（地图画布）、solar（首次引导的关闭按钮） |

跳转链接的问题来自站点只覆盖了一部分令牌：`style.css` 设了 `--oc-surface` 却没设 `--oc-raised`，浅色下跳转链接的底色回到了白色。画布没有焦点轮廓是因为站点样式写了 `.map-host canvas { outline: none }`，改成 `:focus-visible { outline: 2px solid var(--oc-focus) }` 即可。这两类都在站点里修。

## 体积

rolldown 压缩、摇树，React 等依赖外置，与 `tools/perf/entry-sizes.ts` 的量法相同（`bun tests/perf/ui-sizes-0490.ts`）：

| 引入 | 字节 | gzip |
| --- | ---: | ---: |
| `Tabs` | 2003 | 1031 |
| `SegmentedControl` | 1658 | 874 |
| `Disclosure` | 747 | 434 |
| `Dialog` | 2701 | 1207 |
| `Breadcrumbs` | 1891 | 924 |
| `ThemeToggle` + `useTheme` | 2771 | 1203 |
| `themeScript` | 235 | 198 |
| `ShareButton` | 2838 | 1385 |
| `KeyboardShortcuts`（含 `Dialog`、`useHotkeys`） | 6024 | 2539 |
| `NavMenu`（含焦点陷阱） | 5333 | 2206 |
| `TimeSlider` | 2373 | 1021 |
| `useFocusTrap` | 1490 | 748 |
| `useHotkeys` | 2071 | 1049 |
| `usePrefersReducedMotion` | 509 | 294 |
| `announce` + `VisuallyHidden` | 954 | 551 |
| `auditA11y`（开发用） | 16799 | 6125 |
| 本页整套外壳（`SiteShell`、`NavMenu`、`Breadcrumbs`、`ThemeToggle`、`ShareButton`、`KeyboardShortcuts`、`SearchBox`、`LanguageToggle`） | 21777 | 7604 |
| `styles/kit.css` | 16116 | 3695 |

`tests/unit/shaking-0490-ui.spec.ts` 保证每个组件只带自己的代码：0.27 的 `SiteShell`、`SearchBox` 和地图控件不含任何 0.49 组件，没有组件带上审查代码。

## 可替换的站点代码

下表是 2026-12-20 对 28 个站点源码的只读检索结果，列出每个组件可以替换的位置。替换由各站点自己安排。

| 组件 | 站点代码 |
| --- | --- |
| `Breadcrumbs` | continent `src/pages/EntryPage.tsx:44`、megacity `src/pages/EntryPage.tsx:47`、toril `src/pages/EntryPage.tsx:47`、ochre `src/pages/EntryPage.tsx:26`、open-worlds `src/app/pages/EntryPage.tsx:50`、`src/app/pages/TimelinePage.tsx:25`、`src/map/MapPage.tsx:239`、traveller `src/Pages.tsx:106`、`:279` |
| `SegmentedControl`（只有标签没有面板的 `tablist`） | glorantha `src/pages/MapPage.tsx:330`、`src/pages/PlanesPage.tsx:92`、lands-between `src/pages/MapPage.tsx:352`、warhammer `src/app/ChroniclePage.tsx:76` |
| `Tabs` | orions-arm `src/App.tsx:129`、solar `src/features/body-inspector/BodyInspector.tsx:217` |
| `TimeSlider` | arda `src/ui.tsx:85-91`、`src/map/MapPage.tsx:216`、stellaris `src/GalaxyExplorer.tsx:141-145`（带播放）、solar `src/features/about/CometUncertaintyEvidence.tsx:49` |
| `ShareButton` / `shareLink` | evo `src/components/explorer/ExplorerWorkspace.tsx:374-384`、`src/components/catalog/StoryStudio.tsx:96`、`:181`、solar `src/lib/platform.ts:15-17`、`src/app/PreviewAvailability.tsx:46` |
| `useHotkeys` / `KeyboardShortcuts` | evo `src/components/search/GlobalSearch.tsx:150-160`、`src/components/layout/AppLayout.tsx:21-24`、homo `src/App.tsx:156`、solar `src/app/AppShell.tsx:140-152`、`src/features/home/FirstRunGuide.tsx:37` |
| `Dialog` / `useFocusTrap` | evo `src/components/search/GlobalSearch.tsx:244`、`src/components/tree/WikipediaWindow.tsx:140`、solar `src/app/CommandPalette.tsx:35-50`、`:91`、`src/app/PreviewAvailability.tsx:24`、`src/features/home/FirstRunGuide.tsx:50` |
| `NavMenu` | homo `src/App.tsx:230`、solar `src/app/AppShell.tsx:192`、evo `src/components/explorer/ExplorerWorkspace.tsx:573-578` |
| `Disclosure` | homo `src/App.tsx:234-235`、hyborian `src/map/MapPage.tsx:345`、lovecraft `src/map/MapPage.tsx:454`、solar `src/features/explorer/ExplorerWorkspace.tsx:633`、stellaris `src/Article.tsx:69` |
| `ThemeToggle` | 没有站点自写明暗切换；令牌早已支持 `data-oc-theme`，可直接加 |

同一次检索里，各站点自写的搜索框（arda、azeroth、hyborian、lovecraft、ochre、open-worlds、paradox、sagan4、scp、stellaris、warhammer、evo，共 15 处）、图例（dune、ochre、orions-arm、scp、paradox、serina、stellaris、solar，共 9 处）和图层勾选（megacity、ochre、homo）可以改用 0.27 起已有的 `SearchBox`、`Legend` 和 `LayerToggles`，行号见 [0.49 界面说明](../release-notes/0.49-ui.md)。

## 限制

- 浏览器测试只在 Chromium 里跑，没有测 Firefox、Safari 和真实读屏软件（NVDA、VoiceOver）。
- 对比度检查合成祖先背景色，遇到背景图、画布、视频和半透明浮层时记为 `incomplete`，不判定。
- 目标尺寸按 2.5.8 的 24 px 与间距例外判定；库自己的控件在手机上按 44 px 设计，测试单独检查。
- 站点审查只看了首页，各站点的条目页、地图浮层和对话框打开后的状态还没有审。
