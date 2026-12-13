# 天体与球面分区

[当前指南 · 坐标、投影与测地](guides/map.md) · [手册](README.md)

先记录所用预设及半径，再把种子和掩膜统一到同一坐标系。跨极区使用球面运算。

**验收方法**　将日界线两侧的站点设为相邻种子，检查扩张是否跨越地图接缝。

## 相关入口

[`./geodesy/bodies`](guides/map.md#geodesy-bodies) · [`./content/seeds`](guides/geometry.md#content-seeds)

<details>
<summary>历史资料 · Bodies, spherical seed partitions and portable refinement (0.18.0)</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

Line `lib-bodies-0180`, from `next` at fd2e73c. Brief items: #18 and the rest of the guides on ellipsoids, the 89°
limit of spherical `seedPartition` (geometry-0170, "Limit"), engine-independent `sphereSurface`, and body presets.
Proof: `tests/unit/bodies-0180.spec.mjs`.

| Capability | Where |
|---|---|
| The point beneath the star on any body; the star's direction from it; the star's declination | `subsolarPoint`, `starDirection`, `solarDeclination` (`/guides`) |
| Spherical partitions whose cells reach past a hemisphere (seeds on one side, one or two seeds in a mask, lunes) | `seedPartition` (`/content/seeds`), no new option |
| Refinement on the sphere that replays to the same bytes in Bun and Node | `sphereSurface` (`/content/sphere-surface`) on `portableMath` |
| Shapes of 38 real bodies from pck00011, kept apart from authored worlds | `/geodesy/bodies` (new entry): `bodyPresets`, `bodyPreset`, `bodyShape`, `volumetricRadius`, `PCK00011` |

## #18: what was already there, and what was added

Checked first against `next`: `nightHemisphere`, `terminator`, `solarAltitude` and `scaleBar` take a triaxial body
since 0.15.4–0.15.5 (`triaxialEllipsoid`, tests/unit/guides-triaxial.spec.mjs, triaxial-0155.spec.mjs);
`distortion`/`localFrame` (#39), lengths, areas, rhumb lines and circles on a triaxial body (#44, `/geodesy/triaxial`)
since 0.15.9 (geodesy-0159.md); an ellipsoid of revolution is the case a = b of the same code, and Karney's
`Ellipsoid` covers it independently. What was missing was the subsolar point and published reference values:

- `subsolarPoint(star, body?)`: where the star stands at the zenith. On a sphere and in planetographic coordinates it
  is the star's direction; in planetocentric coordinates it is the surface point whose normal points at the star.
  `starDirection(subsolar, body?)` is its inverse (a subsolar point published in planetocentric coordinates → the
  `subsolar` that `nightHemisphere` takes with a body). `solarDeclination(obliquity, Ls)`: sin δ = sin ε sin Ls
  (Meeus, *Astronomical Algorithms*, eq. 13.4 with β = 0).
- Tests against published values: the normal at `subsolarPoint` is the star's direction to 1e-12 (Mimas, Miranda,
  WGS84, 2,000 cases) and `starDirection` returns the star to 1e-9°; on WGS84 the planetocentric latitude is
  tan ψ = (1 − e²) tan φ (Snyder 1987, eq. 3-28) to 1e-12°; the night polygon holds the antipodal point and not the
  subsolar point (Mimas, 400 cases); `scaleBar` on WGS84 gives the length of a degree of the NGA table (110,574 /
  111,320 m at 0°, 111,132 / 78,847 m at 45°, 111,412 / 55,800 m at 60°) within 0.6 m; `triaxialSurfaceArea` of
  WGS84 is 510,065,621.724 km² (GeographicLib) to 1e-11; Karney's meridian quadrant 10,001,965.729 m to 1 mm.

## Spherical seed partitions past 89°

0.17.0 cut each cell from a square in its seed's gnomonic plane, which ends at 89°: a seed whose neighbours in its
mask all lie to one side (a continent's coastal seeds, a mask with one or two seeds) was refused. Now a cell that
reaches the square's edge is cut again on the sphere itself (`wideSphereCell` in src/content/seeds.ts): the
intersection of the hemispheres x·(p − s) ≥ 0, started from the nearest seed's hemisphere as six corners on its great
circle, each further seed (nearest first, until none can reach) cutting it along its own great circle by the chord
crossing put back on the sphere. New edges longer than a quarter turn get corners a quarter turn apart, so no edge
nears half a turn. Corners run counter-clockwise and carry the neighbour, as the gnomonic cells' do, so the rest of
the pipeline is unchanged. Cells that fit in the square are computed as before, to the bit; a mask with one seed is
the whole mask. A great-circle border that ends at a pole (the cells of seeds on one great circle meet there) no longer
subdivides to depth 24 on the undefined longitude of the pole: it is limited by its arc, and the pole takes its
neighbour's longitude (no other arc changes).

Proof: three continents, each mask's seeds only in it, the sea the rest, 260 and 400 seeds (0.17.0: `RangeError`):
audit clean, no empty regions, areas add to 4π within 1e-9, more than 2,000 of 3,000 random points (away from coasts
and near-ties) in the region of their mask's nearest seed. One seed per mask, two seeds (hemispheres to 1e-9), six
seeds on the equator and on a tilted great circle (lunes of 4π/6 to 1e-9). The 0.17.0 tests of seeds pass unchanged.
Time: 260 seeds 85–120 ms (all wide-cell work included); 400 random seeds, no wide cells, 65–78 ms against 70–76 ms in
0.17.0 (noise).

## `sphereSurface` the same on every engine (`portableMath`)

ECMAScript leaves `Math.sin`, `cos`, `tan`, `atan2`, `acos` and `hypot` implementation-approximated: the 0.17.0
`sphereSurface` gave different bytes in Bun and Node (the test layer below: SHA-256 dec56125… in Bun, 441067… in
Node). `src/content/portableMath.ts` gives sin, cos, tan (Cody–Waite reduction, Taylor series to r¹⁹/r²⁰), atan2
(two reductions, series to v²⁷) and acos from +, −, ×, ÷ and `Math.sqrt` alone, which IEEE 754 rounds exactly and the
language forbids fusing. `sphereSurface` uses them. Accuracy over 200,000 arguments: sin, cos 1.0 ulp, tan 2.0,
atan2 2.2, acos 2.5 ulp of Math's. A 50-region layer refined on the sphere and its recipe replay (1.42 MB of JSON):
SHA-256 feb9e247… in Bun and in Node (the test bundles the source and runs both). Against 0.17.0 the same edges and
points within 9.7e-13° (35,816 numbers): recipes made with 0.17.0 replay to those points within that. Cost: the
sphere refinement of 400 regions at 0.5° takes 35–38 ms against 23–26 ms (Math's trigonometry is native). The plane
surface is unchanged. Extension point unchanged (`RefineSurface`); a third-party surface that wants engine-independent
bytes can import nothing from here (portableMath is internal) — it copies the technique: only exactly rounded
operations.

## Body presets (`/geodesy/bodies`)

```ts
import {bodyShape, bodyPreset, volumetricRadius} from '@dajiaohuang/orbcraft/geodesy/bodies'
import {triaxialEllipsoid, nightHemisphere} from '@dajiaohuang/orbcraft/guides'
const mimas = triaxialEllipsoid(bodyShape('mimas', 'planetocentric'))     // 207.8 × 196.7 × 190.6 km
const arrakis = triaxialEllipsoid(bodyShape({id: 'arrakis', radii: [6e6, 6e6, 5.95e6], source: 'my world'}, 'planetographic'))
```

38 bodies: the Sun, eight planets, Pluto, Ceres, Vesta, the Moon, Phobos, Deimos, the Galileans and Amalthea, Saturn's
nine regular satellites to Phoebe, Uranus's five, Triton, Nereid, Proteus and Charon. Radii are the `BODYnnn_RADII` of
the data blocks of NAIF's pck00011.tpc (2022-12-27, SHA-256 3dff7b1d…acb310ee28bb1, principal source Archinal et al.
2018, IAU WGCCRE 2015 report), kilometres turned to metres through the decimal exponent (207.8 km is exactly 207,800 m).
Radii have no epoch (orientation, which has, is not included). Equal axes are the source's spherical approximation.
Eris, Haumea, Makemake have no shape in pck00011 and are not given. When a copy of the kernel is at hand (Solar's,
`D:\repo\solar\src\data\pck00011.tpc`) the test checks its hash, parses all 95 assignments and compares every
preset; the volumetric radii agree with the report's mean radii (Mimas 198.2, Miranda 235.8, Enceladus 252.1 km to
0.1 km). Scientific and authored data stay apart: every preset has `source: 'pck00011'`; an authored world is any
`BodyRadii` with its own `source`, passed to `bodyShape`, and is never added to the table.

## #82 (plane partitions on the sphere)

Already covered: `transformRegionLayer` + `densifyEdge` (`/content/transform`, worlds2-0160.md #82) move a plane
partition with shared edges computed alike from both sides; `sphereSurface` refines it on the sphere afterwards. No gap
found; nothing added.

## Sizes (min / gzip bytes, tools/perf/entry-sizes.mjs, Bun minify)

| Import | 0.17 (next) | 0.18 line | Δ gzip |
|---|---|---|---|
| `/guides nightHemisphere, scaleBar` | 1,578 / 888 | 1,578 / 888 | 0 |
| `/guides subsolarPoint, starDirection` | — | 656 / 382 | new |
| `./guides` (all) | 12,556 / 5,360 | 13,306 / 5,580 | +220 (the three new functions) |
| `./geodesy`, `./geodesy/triaxial` and every `/geodesy` probe | unchanged | unchanged | 0 |
| `/geodesy/bodies bodyShape` | — | 2,731 / 1,460 | new (the table is most of it) |
| `/content/seeds seedPartition` | 17,414 / 7,397 | 19,165 / 8,096 | +699 (wide cells, pole arcs) |
| `/content/sphere-surface sphereSurface` | 2,214 / 1,099 | 3,597 / 1,721 | +622 (portable trigonometry) |

Every other row of the tool (all entries and probes) is byte for byte the same: `./content` does not carry
`portableMath` (only `/content/sphere-surface` does; the shaking test checks for its π/2 constant), and an import of
all of `/geodesy`, `/geodesy/triaxial` or `/guides` carries none of the preset table (test). `seedPartition` grows
for every importer, also plane-only ones: the wide-cell code sits in the same function's module; splitting it out
would need a dynamic import in a synchronous function.

## Files

src/content/seeds.ts, src/content/sphereSurface.ts, src/content/portableMath.ts (new), src/guides/terminator.ts,
src/geodesy/bodies.ts (new), tests/unit/bodies-0180.spec.mjs (new), docs/bodies-0180.md; package.json (export
`./geodesy/bodies`), tests/browser/package.spec.mjs (entry list), tools/perf/entry-sizes.mjs (5 probes). Tests of
earlier lines changed for the new behaviour: worlds-seeds-0160 ("a cell larger than a hemisphere is refused" → now cut,
two hemispheres of 2π), shaking-0160-worlds (seeds bound 8,000 → 8,500 gzip), shaking-0170-geometry (sphereSurface
bound 1,200 → 1,800 gzip).

## Not done, and why

- An exact triaxial containment / centroid / crossing (geodesy-0159 "not done"): no site asked; unchanged.
- `seedPartition` itself is not engine-independent (it uses Math's trigonometry); only `sphereSurface` was asked.
- `portableMath` is not exported: an entry for five functions would be public surface no site needs yet.

## For sites

- Solar: `bodyShape('mimas' | 'miranda', …)` can replace its own radius constants for these guides (its pck loader
  stays the source for its scientific pipeline); `subsolarPoint` / `starDirection` where it converts subsolar points.
- Continent, Toril, Westeros, Teyvat: spherical partitions with seeds only inside each continent no longer need
  dummy seeds spread round the globe.
- Any site that refines on the sphere (`surface: sphereSurface`) at build time and replays the recipe in the browser:
  the replay now gives the build's bytes whatever the engine; points move from 0.17.0's by at most 1e-12°.

</details>
