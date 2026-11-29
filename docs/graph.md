# Orbcraft graph viewport

The `./graph` entry mounts one Rust/WASM viewport per canvas. Pass a scene to `setScene`, then call `fit` or `focus(id)`. Tree scenes supply unique numeric IDs and parent IDs for a connected visible ancestor closure. Dependency scenes supply coordinates and directed edges as [prerequisite, technology, alternativeGroup]. Zero denotes a required edge. Each positive group identifies alternatives for that technology. Call `dispose` when removing the canvas.

Build the browser kernel with `cargo build --locked --release --manifest-path native/graph/Cargo.toml --target wasm32-unknown-unknown --lib`. Copy the resulting `orbcraft_graph.wasm` to `src/graph/graph.wasm` before building the library or showcase.

The native `catalogue` binary takes a released Evo catalogue directory and an empty output directory. It indexes the accepted hierarchy by parent and scientific name. Browser navigation reads 512-node blocks and queries 1,024-name blocks. The hierarchy represents classification. Fossil ages and phylogenetic evidence remain available in Evo's scientific tree.

Configure the viewport at mount time or update the existing camera in place.
```ts
const view = await graphViewport(canvas, onSelect, { nodeRadius: 5 })
view.setAppearance({ edgeOpacity: 0.5, labelDensity: 1.5 })
```
Node radius uses CSS pixels. Edge opacity ranges from zero to one. Label density controls the zoom-dependent label quota. Set it to zero to hide ordinary labels. A four-color palette maps node groups to CSS colors. The showcase saves display settings locally.

Collect research definitions from a Stellaris installation with `python scripts/collect-stellaris-tech.py GAME_DIR input.json`. Run `cargo run --release --manifest-path native/graph/Cargo.toml --bin technology -- input.json technology.json` to generate the dependency layout. The versioned export includes bilingual names, alternative prerequisites, source files and direct unlock references. The native converter also accepts the older array format. Both public datasets load from /graph-data/ independently of application builds.
