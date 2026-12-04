# Solar source inventory in Orbcraft

Open [the inventory](./index.html) to browse the bundled snapshot. Search by exact name,
designation or source ID, page through results, and expand any row to see
its original record. An empty search browses the entire inventory in Solar's
source order. Load the matching `manifest.json` to see the retrieval dates,
source URLs, hashes and audit profile. The browser verifies its SHA-256 against
the API and reads the manifest locally.

The static reader checks a shard filter for exact searches, verifies each match against
the original row and keeps one decompressed shard in memory. The total displayed is the snapshot total.
Records retain source IDs, aliases, elements, status, nulls, and any kernel
evidence as Solar published them. The count includes candidate, unresolved
and aliased identities. Audit-epoch state availability describes that epoch.
The browser performs no propagation, simulation, radius inference or terrain
generation. The existing Orbcraft worlds have their own rendering and data
contracts.

## Run against an existing snapshot

Use an existing inventory-enabled Solar backend, or run Solar's backend
locally using the documented v2 inventory format. Run these commands from
Solar with a supported Go version and Node.js 22.18+:

```powershell
rtk bun scripts/validate-body-inventory.mjs .cache/body-inventory-1 .cache/body-sources-1
rtk go run ./cmd/solar-backend -listen 127.0.0.1:8787 -inventory-dir .cache/body-inventory-1
```

If only the retained source snapshot is available, generate a fresh inventory
offline before validation. If you need a new source capture, append
`--download` and use new directories for both sources and output.

```powershell
rtk node --experimental-strip-types scripts/build-body-inventory.mjs --sources .cache/body-sources-1 --output .cache/body-inventory-1
```

Start `rtk bun run dev` from Orbcraft, then open `/packs/solar/inventory/` at
the address Vite prints and click Search. For an HTTPS Orbcraft deployment,
use an HTTPS inventory-enabled Solar origin reachable by the browser.
Leave the service URL empty to use the bundled [snapshot selected by the current pointer](snapshot/current.json).
The [fixed registry](registry.md) also links the mapped bodies to available Studio projects.
To reproduce the static bundle, install Go 1.24+ and run `bun scripts/solar-inventory/bundle.mjs <inventory-dir> [output-dir]` from Orbcraft. The launcher runs the Go packer. The packer completes an immutable generation under `versions/` before replacing `current.json`. Readers pin its directory while paging. The original flat snapshot is selected by `{"directory":"."}`. Keep earlier generations while readers may still need them. With no output directory it writes the inventory snapshot beside this README.

From Orbcraft, verify the service against the inventory it serves:

```powershell
rtk bun scripts/solar-inventory/verify.mjs http://127.0.0.1:8787 path/to/body-inventory-1
```

The verifier compares the first two pages and final page with the verified
compressed blocks, checks the total and manifest binding, rejects a token
reused for a different query, and checks representative search/detail records.
Solar's validator separately checks all rows, hashes and source counts.

## Verified capture

The 2026-11-27 local run used JPL element tables dated 2026-11-26 10:32:32 UTC,
with 1,594,670 source records across 319 shards. The manifest SHA-256 was
`64d68a30b708bacffa78166905595999587fd2ce5e85590e196b93129f1125cc`.
Solar validated every block and the captured source files. The reader verifier
matched the first two pages and the final block, checked the query-bound
cursor, and matched search and detail records for Ceres, Pluto, and Earth.
It also verified the last row's detail by its unresolved component ID.

## Sources and terms

Solar's inventory is derived from JPL's element tables, planetary satellite
discovery table, small-body satellite API, and bundled Solar/NAIF identities.
The manifest records the source snapshots and exact retrieval times.
Solar source code has an MIT license. Source data and any associated
media retain their original terms and attribution.

- [Solar inventory specification and source links](https://github.com/WorldOfOrbcraft/solar/blob/main/docs/all-body-inventory.md)
- [Solar software license](https://github.com/WorldOfOrbcraft/solar/blob/main/LICENSE)
- [JPL API fair-use terms](https://ssd-api.jpl.nasa.gov/doc/index.php)
- [NASA media and attribution guidance](https://www.nasa.gov/nasa-brand-center/images-and-media/)
