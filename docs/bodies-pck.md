# PCK body shapes

`bodyPresets()` includes all 95 `BODYnnn_RADII` assignments in data blocks of [NAIF pck00011.tpc](https://naif.jpl.nasa.gov/pub/naif/generic_kernels/pck/pck00011.tpc), SHA-256 `3dff7b1dbeceaa01f25467767d3fa25816051c85d162d1edf04acb310ee28bb1`. The local comparison copy is `D:/repo/solar-clean/src/data/pck00011.tpc`; its `pck00011.source.json` records the same hash and 131226 bytes. Values are kilometres converted to metres, not fitted or rounded. Shapes and orientations are separate; approximations and uncertainty remain as described in the source kernel.

The original 38 IDs, names, values and order are preserved. Additional lowercase hyphenated IDs derive from the [NAIF ID/name table](https://naif.jpl.nasa.gov/pub/naif/toolkit_docs/C/req/naif_ids.html); `52-europa` distinguishes asteroid 2000052 from moon 502. The five comet presets use `kind: 'comet'`, an extension of the existing discriminated union. Common comet designations and `52 europa` resolve as string aliases. Numeric IDs are the exact kernel IDs; Ida 2431010 and Gaspra 9511010 are historical NAIF exceptions explicitly documented in that table. No alternate numeric IDs are inferred. Existing exact ID and numeric lookup behavior remains.

Comments are not assignments. Larissa 807 uses 96/96/96, not the incomplete historical tuple; Charon 901 uses 606/606/606, not the earlier 605 values. Hartley 2 (1000041) appears only in comments and is deliberately absent. Tempel 1 and Borrelly are source spherical approximations; the kernel discusses limits of the physical interpretation. The full 95-row check, with checksum and duplicate detection, is reproducible without runtime network access:

```sh
rtk proxy bun tools/audit/body-radii.ts D:/repo/solar-clean/src/data/pck00011.tpc
rtk proxy bun test tests/unit/bodies-pck.spec.ts tests/unit/bodies-0180.spec.ts
```

Changing an exhaustive `BodyPreset.kind` switch may be necessary for consumers. An added body or alias is not an ephemeris or evidence of a supported renderer; no consumer integration or release is implied.
