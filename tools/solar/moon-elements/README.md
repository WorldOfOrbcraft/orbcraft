# Solar satellite evidence index

These tools build `public/packs/solar/moon-elements/catalog.json`. The catalog has one record per Solar satellite frame. Each record cites the JPL SSD satellite tables. Run the commands from the repository root. The scripts use only the Node standard library.

```sh
rtk proxy node tools/solar/moon-elements/fetch.mjs    # raw pages → .local/solar-source/moon-elements/raw, checks pinned SHA-256
rtk proxy node tools/solar/moon-elements/build.mjs    # catalog + .local/solar-source/moon-elements/build-report.json
rtk proxy node tools/solar/moon-elements/verify.mjs   # invariants + byte-identical rebuild (add --offline without raw pages)
```

`build.mjs` reads Solar from `../solar-clean/public/packs/solar.json` and `../solar-clean/src/data/satelliteCatalog.json`. Both files are read only, and `--solar` and `--identities` override the paths. A record matches a JPL row only when the NAIF code and the parent body both agree. Names are compared afterwards as a cross-check, and JPL spellings such as “Magaclite” are listed in `nameDisagreements` without affecting the match.

- **Mean elements** come from <https://ssd.jpl.nasa.gov/sats/elem/>. Each set is a precessing ellipse fitted by least squares to a numerically integrated orbit. It has an epoch and a reference plane: ecliptic, equatorial or local Laplace. It is not an SPK ephemeris and is not meant for computing positions. `fittedToEphemeris` names the integration the fit summarises. Solar's own SPK solutions appear separately in `solarIdentity.spkSolutions`.
- **GM, mean radius and density** come only from <https://ssd.jpl.nasa.gov/sats/phys_par/>. Upper limits such as “<0.0002” go to `physical.gmUpperLimitM3S2`. Nereid's “0.00000 ± 0.00000” is recorded as a gap rather than a zero. No radius is derived from magnitude, albedo or SPK.
- **Gaps** list every missing value with a reason. They cover bodies outside the scope of the JPL tables (satellites of dwarf planets other than Pluto, and of TNOs and asteroids), codes absent from the tables, the one Solar frame without a NAIF ID, and the duplicated JPL rows for Puck. The Puck rows are kept as `meanElementsCandidates` and not adjudicated.

The pinned bytes are in `sources.json`. If JPL changes a page, the fetch fails on the hash check. In that case refetch with `--force`, re-pin the hashes, rebuild and verify in one step, because the result is a new snapshot. The verifier recomputes every SI value from the published strings. It cross-checks the older `physical-parameters` snapshot and checks Kepler a(P, parent GM) to catch a wrong parent match. It also requires the Solar frame NAIF IDs and parents to match.
