# 选用图谱视口或内核

[当前指南 · React 与图谱](guides/ui.md) · [手册](README.md)

使用 Canvas 内置手势时选择 `graphViewport`。自绘边、节点和标签时选择 `graph/kernel`。

**验收方法**　切换数据后检查节点 ID、视图复位与拾取，并在卸载时释放各自持有的资源。

## 相关入口

[`./graph`](guides/ui.md#graph) · [`./graph/kernel`](guides/ui.md#graph-kernel)

<details>
<summary>历史资料 · Orbcraft graph viewport</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

The `./graph` entry mounts one Rust/WASM viewport per canvas. Pass a scene to `setScene`, then call `fit` or `focus(id)`. Tree scenes supply unique numeric IDs and parent IDs for a connected visible ancestor closure. Dependency scenes supply coordinates and directed edges as [prerequisite, technology, alternativeGroup]. Zero denotes a required edge. Each positive group identifies alternatives for that technology. Call `dispose` when removing the canvas.

Run `bun run build:graph` after editing the native graph. This updates the WASM binary and the source and binary hashes checked by the library build.

Import `createGraphKernel` from `@dajiaohuang/orbcraft/graph/kernel` for a Node, Worker, or custom rendering host. Supply an object with `node`, `edge` and `label` callbacks, then call `setScene(scene)`, `fit(width, height)`, and `draw(width, height)`. The default loader shares the compiled WebAssembly module across cameras in the same realm. Each kernel owns its own memory and selection. Hosts can pass a precompiled WebAssembly module as the second argument to `createGraphKernel` or the fourth argument to `graphViewport`.

The native `catalogue` binary takes a released Evo catalogue directory and an empty output directory. It indexes the accepted hierarchy by parent and scientific name. Browser navigation reads 512-node blocks and queries 1,024-name blocks. The hierarchy represents classification. Fossil ages and phylogenetic evidence remain available in Evo's scientific tree.

The optional seventh field in a node row lists other blocks containing its ancestors, nearest first. The first row of each new block supplies a list (possibly empty). Subsequent rows inherit the preceding list until a new one appears. Selecting a search result reads its node block and requests the ancestor blocks in parallel. Older releases support sequential traversal through the parent IDs.

The explorer loads data from `graph-data/` under the Vite base URL. Set `VITE_GRAPH_DATA_BASE_URL` at build time to use a separate data origin or a different mount path. Configure CORS on cross-origin data hosts.

Configure the viewport at mount time or update the existing camera in place.
```ts
const view = await graphViewport(canvas, onSelect, { nodeRadius: 5 })
view.setAppearance({ edgeOpacity: 0.5, labelDensity: 1.5 })
```
Node radius uses CSS pixels. Edge opacity ranges from zero to one. Label density controls the zoom-dependent label quota. Set it to zero to hide ordinary labels. A four-color palette maps node groups to CSS colors. The showcase saves display settings locally.

Collect research definitions from a Stellaris installation with `go run ./tools/stellaris/main.go GAME_DIR input.json`. Run `cargo run --release --manifest-path native/graph/Cargo.toml --bin technology -- input.json technology.json` to generate the dependency layout. The versioned export includes bilingual names, alternative prerequisites, source files and direct unlock references. The native converter also accepts the older array format. Both public datasets load from /graph-data/ independently of application builds.

</details>
