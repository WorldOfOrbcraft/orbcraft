# Solar barycentric state builder

Builds `public/packs/solar/states/catalog.json` and `verification.json` from a clean
Solar Atlas checkout. Solar is only read, and its kernels are never copied into Orbcraft.

```sh
# Solar checkout: SOLAR_ROOT, default D:/repo/solar-clean, branch orbcraft-0.10
rtk bun tools/solar/states/build.ts                 # optional: --epoch-jd 2461041.5
rtk uv run --with spiceypy python -I tools/solar/states/verify.py
```

`build.ts` refuses a Solar checkout with tracked modifications unless `ALLOW_DIRTY_SOLAR=1`
is set. It hashes all 685 kernels in `src/data/ephemeris-manifest-full.json`, loads them
with Solar's `SpkKernel`, and uses Solar's `createKernelResolver` to select each body's root
kernel and center chain. It evaluates every link and sums the links in J2000. A body is
recorded only when its chain reaches NAIF 0 within its declared pool. Otherwise the body
goes into `gaps` with a reason. The output is byte-identical across runs for the same
inputs.

Small-body systems follow the NAIF rule: `9XXXXXXXX` is the primary body and the 8-digit
`XXXXXXXX` (`2…` or `5…`) is the system barycentre. The builder decides this from the loaded
segment tables (`9XXXXXXXX -> XXXXXXXX`) and gm_de440 keys (`src/geodesy/bodyGravity.ts`),
evaluates the primary itself, and records `systems[]` with the primary's offset from the
barycentre. A pack identity that is a system barycentre (Didymos 20065803) is moved to the
primary in `identityCorrections`; when no kernel has the primary, the record is the
barycentre with `target: "system-barycentre"`. `tools/solar/catalog.ts` reads these
identities and states as they are and does not evaluate kernels itself.

`verify.py` is the independent CSPICE check. It exits non-zero on any failure. It also reads
every manifest kernel's DAF segment summaries, Solar's `gm_de440.tpc` and CSPICE's built-in
body names to recheck each system identity without the builder's code, and CSPICE-evaluates
each primary offset. Its
per-record CSPICE states and the builder's internal comparison are written to
`.local/solar-source/states/`.
