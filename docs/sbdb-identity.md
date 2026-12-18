# Legacy SBDB identity

Scope: `public/packs/solar/sbdb/`, the 174-body JPL SBDB physical-parameter snapshot built from the Solar inventory registry.
The newer `public/packs/solar/small-bodies/` pack and its tool were not touched.

## What was wrong

| Solar NAIF | Registry name | Old query | What SBDB answered | Correct SBDB object |
| --- | --- | --- | --- | --- |
| 953031823 | 1998 WW31 | `des=31823` | SPK 20031823, 31823 Viete (1999 TN3) | SPK 50031846, (1998 WW31) |
| 953092511 | 2001 QW322 | `des=92511` | SPK 20092511, 92511 (2000 NK20) | SPK 50092534, (2001 QW322) |

Both old rows were main-belt asteroids carrying diameters and albedos that belong to other bodies.

## Cause

The old `fetch.py` had a hand-written table from NAIF code to MPC number, and it took the digits after `95` as the number.
`verify.py` then computed the expected SPK-ID as 20000000 plus that same number, so the check confirmed the error. The SBDB
response was real; it was attached to the wrong body. A code of the form 9 + SPK-ID does not apply here either: SBDB has no
SPK 53031823 or 53092511. The link to the right object rests on the MPC provisional designation, which is why the
crosswalk stores it and states that basis.

## Evidence and what changed

- Evidence: `.local/solar-source/sbdb/raw/50031846.json` (sha256 `843c03e4…ecf4`) and `…/50092534.json` (sha256 `cb8717f5…97fa`),
  with their receipts (HTTP 200, 2026-12-17). The installed `raw/953031823.json` and `raw/953092511.json` are those bytes unchanged.
  Their only physical reading is H (6.50 and 7.73); SBDB holds no diameter or albedo for either, and none was added.
- The two mislabelled responses (and receipts) were moved to `.local/solar-source/sbdb/quarantine-legacy/` with a note.
  Nothing carrying Viete or NK20 values remains in the pack, the catalog or `index.html`.
- `catalog.json`: only those two rows changed (url, receipt fields, designation, `jpl`, `parameters`, `notReported`).
  `index.html` was re-rendered with `tools/pack-pages` into a scratch root and only the sbdb page copied back; the same
  renderer reproduced the previous page byte for byte from the previous catalog.
- Audit ledger: `public/packs/solar/sbdb/identity.json` (crosswalk, corrections, label conflicts; no physical values).

## Guard against it coming back

`identity.py` is the only place a registry code becomes an SBDB query, shared by `fetch.py` and `verify.py`:

- the two codes are queried by `spk=` through the crosswalk; any other 9-digit `95…` code stops with an error and a request for a reviewed entry;
- the answer is checked against the registry before it is written to the cache (des, SPK-ID, kind), and a registry name that is
  a provisional designation must appear in SBDB's full name, which an internally consistent wrong number map cannot satisfy;
- `verify.py` also checks the receipt hash and that the corrected-away objects are gone.

`tests/unit/sbdb-identity.spec.ts` covers these. `fetch.py` rebuilt `catalog.json` from the cache byte for byte.
The User-Agent no longer carries a personal address.

## Left as it is

- **Registry label, NAIF 20120132.** The registry calls asteroid:120132 "2004 GV9"; SBDB's 120132 is (2003 FY128), and 2004 GV9 is
  90568 Goibniu, which has its own row. The numeric identity agrees, so the physical rows are kept and the name conflict is
  listed in `labelConflicts`. The registry is a copied source and was not edited. The newer small-bodies pack records the same warning.
- **`src/geodesy/bodyGravity.ts`** lists GM values for 953031823 and 953092511 (1.77e8, 1.49e8). They do not come from this pack,
  and their source was not checked here. Whoever owns that table should confirm they describe the 1998 WW31 and 2001 QW322 systems.
- The 920xxxxxx codes (Quaoar, Orcus, Salacia, Kagara, 1999 OJ4, 2003 UN284, Patroclus) still follow the old 9 + SPK-ID rule; each
  resolved to the SBDB object with the expected MPC number and SPK-ID. 1999 OJ4 and 2003 UN284 also pass the provisional-designation name check; the others carry proper names, which that check skips.
