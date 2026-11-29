# Orbcraft graph viewport

The `./graph` entry mounts one Rust/WASM viewport per canvas. Pass a scene to `setScene`, then call `fit` or `focus(id)`. Tree scenes supply unique numeric IDs and parent IDs for a connected visible ancestor closure. Dependency scenes supply coordinates and directed edges as [prerequisite, technology, alternativeGroup]. Zero denotes a required edge. Each positive group identifies alternatives for that technology. Call `dispose` when removing the canvas.

Build the browser kernel with `cargo build --locked --release --manifest-path native/graph/Cargo.toml --target wasm32-unknown-unknown --lib`. Copy the resulting `orbcraft_graph.wasm` to `src/graph/graph.wasm` before building the library or showcase.

The native `catalogue` binary takes a released Evo catalogue directory and an empty output directory. It indexes the accepted hierarchy by parent and scientific name. Browser navigation reads 512-node blocks and queries 1,024-name blocks. The hierarchy represents classification. Fossil ages and phylogenetic evidence remain available in Evo's scientific tree.

The native `technology` binary takes the source techs.json and an output JSON path. The demonstration uses AgentMystia/StellarisTechTree revision 04144a6ed4e7451c2a2b701d0525fb409d68a441. It projects names, costs and dependency groups into research tiers and discipline/category lanes. The two public datasets are delivered through /graph-data/ independently of application builds.
