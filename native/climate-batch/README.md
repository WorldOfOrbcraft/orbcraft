# Dry airless heat columns

Build from the root with the Rust wasm32-unknown-unknown target available.

```sh
rtk proxy node native/climate-batch/build.mjs
rtk proxy cargo test --release --locked --manifest-path native/climate-batch/Cargo.toml
rtk proxy bun test ./native/climate-batch/tests/parity.test.ts
rtk proxy bun native/climate-batch/bench.ts --width 72 --height 36 --hours 12 --reps 3
```

The bridge uses double precision and keeps columns in WASM memory. Check climateBatchUnsupported first. Use advanceAirlessClimate for a one-shot run or createClimateBatch for repeated calls and dispose the batch after use. This source adapter cannot integrate an atmosphere, ocean, volatile inventory or custom forcing callback. Use the general TypeScript solver for those models. Benchmarks separate setup, advance and state readback. Native synthetic examples are not end-to-end application benchmarks.
