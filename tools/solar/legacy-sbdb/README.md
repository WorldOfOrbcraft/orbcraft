# Legacy SBDB identity repair

`correct.py` repaired `public/packs/solar/sbdb/` for Solar NAIF 953031823 (1998 WW31) and 953092511 (2001 QW322), which the
old generator had resolved to 31823 Viete and 92511 (2000 NK20). See [docs/sbdb-identity.md](../../../docs/sbdb-identity.md).

```
rtk python -I tools/solar/legacy-sbdb/correct.py
rtk bun tools/pack-pages/build.ts <scratch root containing solar/sbdb/catalog.json>   # then copy solar/sbdb/index.html back
rtk python public/packs/solar/sbdb/verify.py
```

It reads the reviewed crosswalk in `public/packs/solar/sbdb/identity.json` and the SBDB responses already cached under
`.local/solar-source/sbdb/raw` (SHA-256 checked). It contacts no server. The mislabelled responses go to
`.local/solar-source/sbdb/quarantine-legacy`. Running it twice changes nothing. The pack is rebuilt for new data by
`public/packs/solar/sbdb/fetch.py`, which now takes every query from `identity.py`.
