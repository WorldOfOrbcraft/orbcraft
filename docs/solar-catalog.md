# Solar System catalog

`@dajiaohuang/orbcraft/solar/catalog` gives every natural body of the Solar pack with its identity, the
physical values its sources publish and one geometric state vector. Solar and Doomsday share it, so
neither keeps its own copy of these constants. The module works offline and is pure data. It makes no
fetch, does not use node and does not load Earth datasets. It imports only `/geodesy/body-gravity`,
`/geodesy/bodies` and its generated rows.

```ts
import {solarBodies, solarBody, solarState} from '@dajiaohuang/orbcraft/solar/catalog'

solarBody(399)              // Earth by NAIF ID
solarBody('naif:901')       // Charon by Solar frame id
solarBody('asteroid:136472') // alias, resolves to the 'makemake' record
solarState('jupiter')       // {positionKm, velocityKmS, epochJd: 2461041.5, naif: 599, basis: 'spk'}
```

## Fields

`SolarBody` has these fields:

| field | meaning |
| --- | --- |
| `id` | Solar pack frame id, for example `earth`, `naif:901` or `asteroid:4` |
| `naif` | NAIF ID of the body itself, never a system barycentre. `null` only for S/2009 S1 |
| `kind` | `star`, `planet`, `dwarf`, `moon`, `asteroid` or `comet` |
| `name` | `{en, zh}` from the pack. Some zh values are descriptive labels, such as `冥王星卫星 NAIF 901 · Charon` |
| `parentId` | the body it orbits. `null` for the Sun and for the interstellar 2I/Borisov |
| `radiusM` | mean radius in m |
| `radiiM` | pck00011 semi-axes in m along body-fixed x, y and z |
| `massKg` | mass in kg |
| `gmM3S2` | GM of the body alone in m³/s² |
| `rotationHours` | rotation period in h. A negative value is retrograde, as in the JPL planet table. SBDB periods are synodic |
| `systemNaif` | the NAIF ID of the system barycentre when the body is the primary of a small-body system |
| `aliases` | other pack frame ids for the same body |
| `provenance[field]` | `{source, basis: 'measured' \| 'derived', sigma?, ref}` for each non-null value |
| `notes` | identity corrections, excluded values and other caveats |

`SolarState` holds `positionKm`, `velocityKmS`, `epochJd`, `naif` (the SPK target that was evaluated) and
`basis`. The state is geometric, with no light-time or aberration correction. It is given in J2000/ICRF
about the Solar System Barycentre (NAIF 0) at JD 2461041.5 TDB, which is 2026-01-01T00:00:00 TDB.
`solarCatalogSources` lists the pinned inputs, the source URLs, the counts, the primary offsets and the
state gaps.

## Sources and precedence

A value no source gives stays `null`. A value is `measured` when it was only converted to SI units or,
for SBDB, when a diameter was halved.

- **radiusM**: JPL planet table (`jpl-planet-phys`), then the JPL satellite table (`jpl-sat-phys`, via
  moon-elements), then SBDB diameters that count as measured (`sbdb`). If none of these applies, the
  value is derived from the pck00011 volume-equivalent sphere (abc)^⅓. The pack's own radius claim is
  the last fallback.
- **radiiM**: pck00011 through `bodyPreset`. Ida and Gaspra are found under their Galileo-era NAIF codes
  2431010 and 9511010.
- **gmM3S2**: gm_de440 through `bodyGravity`, using only `kernel-value` rows that are not system
  barycentres. Next come the JPL satellite table and then SBDB. Excluded values are: system-barycentre
  keys, the eight `kernel-zero` model zeroes (for example Styx and Dysnomia), seven `system-assigned`
  primaries (for example Eris), JPL upper limits (Kerberos, Styx), Nereid's printed `0.00000`, and SBDB
  GMs that SBDB flags as possibly system values (Kalliope, which is binary). Each exclusion is listed in
  `notes`.
- **massKg**: the JPL planet table for the 8 planets and 5 dwarf planets. For any other body with a GM,
  the mass is GM / G with `SOLAR_G` = 6.67430e-11 (CODATA 2018). Such a value has
  `provenance.massKg = {source: 'codata-2018', basis: 'derived'}`.
- **rotationHours**: sidereal periods from the JPL planet table, converted from days by exact decimal
  multiplication, then the synodic `rot_per` from SBDB. Pack rotation attributes are not used, because
  the pack labels SBDB synodic periods as sidereal.

A numbered asteroid n is written 2000000+n or 20000000+n. The two forms are matched to the gm_de440 and
pck00011 keys under the NAIF numbering rules, except where a 9-prefixed primary exists.

## Identities

- **9-prefixed primaries.** Under the NAIF ID rules, 9XXXXXXXX is the primary body of a small-body
  system. The 8-digit 2XXXXXXX (or 5XXXXXXX) code is the system barycentre, and the satellites are
  1XXXXXXXX, 2XXXXXXXX and so on. Three independent sources confirm this. CSPICE N0067 has built-in
  names for 20065803 `DIDYMOS BARYCENTER`, 920065803 `DIDYMOS` and 20000617 `PATROCLUS BARYCENTER`.
  gm_de440 says "primary Haumea= 920136108", and its 20136108 GM is the sum of the three bodies. Each
  JPL system kernel stores the primary and the satellites relative to 2XXXXXXX, and only 2XXXXXXX
  relative to the Sun. The states catalog (`tools/solar/states/build.ts`) applies the rule once. It
  evaluates Eris, Haumea, Quaoar, Orcus, Salacia, Kagara, 1998 WW31, 2001 QW322, 1999 OJ4 and
  2003 UN284 as their 9-prefixed primaries through the chain primary → barycentre → Sun in one
  kernel. These are `basis: 'spk-primary'`, and `systemNaif` names the barycentre. The generator
  copies those states without evaluating any kernel. The primary's offset from the barycentre is
  230.213 km for Haumea and exactly zero in the other nine kernels. A zero offset is the source
  model, not a measured offset. gm_de440 gives Weywot and Vanth non-zero GMs, yet the Quaoar and Orcus
  kernels still place their primaries at the barycentre. The pack gives Didymos as 20065803, which is
  the system barycentre, so the body uses 920065803. No kernel has that primary, so its state is the
  barycentre 20065803 with `basis: 'system-barycentre'`. From the gm_de440 mass ratio and the roughly
  1.2 km separation, the primary is about 11 m away; that is an estimate, not catalog data. A
  system-barycentre ID never resolves to the primary.
- **Prefix fix, 2026-12-17.** Until this date the states builder read the prefixes the other way
  round. It used the ten barycentre states as the primaries, which put Haumea 230 km off, and it
  treated Didymos 20065803 as a body. The catalog generator had used the correct reading and added
  the offset itself, so `src/solar/records.ts` already had the right numbers. Now one algorithm,
  in the states builder, decides the identity, and the state rows are byte-identical to before.
- **Makemake.** The pack has the dwarf-planet frame `makemake`, which has no NAIF ID, and the asteroid
  frame `asteroid:136472` (NAIF 20136472, zh `小行星 Makemake`). Both are the same body with the same SPK
  target. The catalog keeps one record, `makemake`, with NAIF 20136472 from the ephemeris manifest. It
  lists `asteroid:136472` as an alias that resolves to that record.
- **Menoetius.** The pack spells it "Manoetius" and types it as an asteroid that orbits the Sun. NAIF
  120000617 is the first satellite of the (617) Patroclus system, so the record is the moon Menoetius
  with parent `naif:920000617`. No source gives its radius, mass, GM or state.

## Coverage

| | count |
| --- | --- |
| non-inertial pack frames | 663, covering 662 bodies and 1 alias. The 9 `spk-*-j2000` inertial frames are excluded |
| bodies | 662: 1 star, 8 planets, 5 dwarf planets, 474 moons, 172 asteroids and 2 comets |
| states-catalog records | 660, giving 659 body states. Makemake and its alias share one |
| states by basis | 648 `spk`, 10 `spk-primary` and 1 `system-barycentre` |
| state gaps | Patroclus (no kernel in the manifest has 920000617 or 20000617; Solar keeps its JPL082 file source-only), Menoetius and S/2009 S1 |
| radiusM | 183 bodies |
| radiiM | 90 bodies |
| gmM3S2 | 85 bodies, 78 of them from gm_de440 |
| massKg | 13 measured and 74 derived from GM / G |
| rotationHours | 151 bodies |

Sample ids: `sun`, `earth`, `moon`, `jupiter`, `io`, `titan`, `naif:901` (Charon), `pluto`, `ceres`,
`haumea`, `makemake`, `asteroid:4` (Vesta), `asteroid:65803` (Didymos), `67p` and `borisov`.

The pack also has six natural entities that have no frame: Mathilde, Bennu, 1P, 9P, 81P and 103P. They
are not part of the 663 frames and are not included.

## Rebuild and verify

```sh
rtk bun tools/solar/catalog.ts            # writes src/solar/records.ts
rtk bun tools/solar/catalog.ts --check    # fails unless records.ts reproduces byte for byte
rtk uv run --with spiceypy python -I tools/solar/catalog/verify.py   # CSPICE check of every state row
rtk bun test tests/unit/solar-catalog.spec.ts
```

The generator reads the Solar pack, pinned by SHA-256 f6c30ff4… (solar-clean `orbcraft-0.10`
f4d3a4f), and the four Orbcraft catalogs under `public/packs/solar/`. It takes NAIF identities, system
barycentres, primary offsets and states from the states catalog. It reads no kernel and never writes
to Solar. The CSPICE check furnishes each record's declared kernel pool from the Solar manifest,
re-hashes those kernels and calls `spkgeo(target, et, 'J2000', 0)` for every one of the 659 rows. It
also calls `spkgeo(primary, et, 'J2000', system)` for the ten primary offsets. In the current run
(CSPICE N0067) every row agrees within 1.5×10⁻⁶ km and 1.8×10⁻¹⁰ km/s. Each row also equals its
states-catalog record exactly.

## Limits

- The catalog has one epoch only. It is not an ephemeris and does not propagate states. The state
  sources combine several solutions (DE440S, DE441, DE442, satellite and Horizons fits). They are not
  one dynamical fit, and no error bounds are claimed (see `public/packs/solar/states/README.md`).
- gm_de440 is used before the newer JPL satellite table so that the library has a single GM per key.
  Where both give a value, the two can differ within their stated uncertainties.
- For pck00011 bodies with no measured mean radius, `radiusM` is derived from the radii. pck00011 uses
  equal axes as a spherical approximation, which does not mean the body is a sphere.
- SBDB GMs other than Kalliope's are taken as body values, as SBDB reports them. Some of them were
  derived from a satellite's orbit, for example Ida–Dactyl and Dinkinesh–Selam, where the satellite's
  share of the mass is small.
- `rotationHours` mixes sidereal periods (JPL planet table) and synodic periods (SBDB). Check
  `provenance.rotationHours.source`.
- Names come from the pack and are not translated further. Many zh names are labels.
- `records.ts` is 160 KB, or 60 KB gzip. Most of it is the full float64 states. Body objects are built at
  import, and state objects on the first `solarState` call.
