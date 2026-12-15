# lib-content-0270: canonical ring starts, works' data out of the library

Branch `lib-content-0270`, from `next` at e84140e (0.26.0 plus the lib-perf-0270 merge). Tests:
`tests/unit/content-0270.spec.ts`.

## What each need became

| Need (site) | API | Where |
| --- | --- | --- |
| A canonical ring start for `seedPartition` (continent, lovecraft: need 2 of their `library-needs.md`) | `seedPartition({..., ringStart: 'lowest-left'})` | `src/content/seeds.ts` |
| `src/worlds/fantasy.ts` carries a work's name and data (azeroth, warhammer) | gone; the mechanism stays as `outlineWorldPack(options)` of `./worlds`, the data is the sites' | `src/worlds/outlines.ts`, `.local/drafts-0270/fantasy-worlds/` |

### Ring starts

`buildRegionTopology` already ends arcs only at junctions (`ringStarts: false`, the default since 0.20.0, #161), so the
arcs of a partition no longer follow where its rings start; what is left is that a ring with no junction (an island, a
lake) starts, when decoded, at its first-seen vertex, and that `refineRegionLayer` draws a ring's detail along the
ring's course from its start. `seedPartition` traced each ring from whichever border half-edge it met first, which
moves with the order of the cells, so the same seeds and masks given with other ring starts gave other starts, other
refinements and other bytes. continent and lovecraft kept an 18-line `startLowLeft` / `orient` post-pass for this.

`ringStart: 'lowest-left'` (default `'input'`, the old behaviour) turns every ring of the output to start at its vertex
with the smallest longitude (x), the smallest latitude (y) among those, and puts the holes of each polygon in the order
of their starts. The vertices and their direction (exteriors counter-clockwise, holes clockwise) are as before.

Why this rule and not "arcs only at nodes": the arcs already are (0.20.0); what a topology cannot decide is the start
of a ring with no node, and the start the refinement reads. A rule on coordinates only is independent of seed order, of
how the masks' rings start and of the partition's internal order, and it is the rule the two sites already used, so
their `continent.bin` does not change when they drop the post-pass. A vertex that a ring passes twice (two outlines
touching) is told apart by the vertex after it. Polygons of a multi-polygon keep their order (the partition's, by
cells), as the sites' post-pass left them.

Tests: the output without the option, and with `ringStart: 'input'`, has the same hash as 0.26.0 on a plane and a
sphere partition (hashes taken before the change); with the option every ring starts at its lowest-left vertex and
holes follow in order of their starts, `sameRegionLayers` holds against the default output, masks whose rings start
elsewhere give the same geometry and the same encoded bytes (and, without the option, other bytes), and an unknown value
is a `RangeError`.

### Works' data

`src/worlds/fantasy.ts` held the `azeroth-study` and `warhammer-study` packs with their titles, places and reference
links, and the generator behind them. The generator is general (outlines on a sphere: coast, land and sea by
great-circle polygons, relief by distance from the coast, seeded variation), so it stays, as `outlineWorldPack` in
`./worlds`, with the planet radius passed in (`radiusM`, it was a fixed 4,200,000 m) and the outline colours optional
(`stroke`, `fill`; default those of `draftFeature`). `worldPacks` now holds `pelagos`, `two-seas` (two invented
lands, so that the demos that show two bodies have two original ones) and the stellaris packs.

The packs' data moved unchanged to `D:\repo\orbcraft\.local\drafts-0270\fantasy-worlds\` for the site round
(`azeroth-study.ts`, `warhammer-study.ts`, written with `outlineWorldPack`; `fantasy.original.ts`, the file as it was; the
doc `fantasy-worlds.md`, removed from `docs/`). `create()` of the moved `azeroth-study` gives the same JSON as 0.26.0.

Who used what (grep over `src` and `scripts` of every site and of homo, evo-neon, solar-clean, 2026-12-15): nobody
imports `./worlds/fantasy`, `fantasyWorldPacks` or `worldPacks` from `./worlds`; stellaris-atlas uses
`./worlds/stellaris` (unchanged). azeroth-atlas has the string `'azeroth-study'` as a frame id in `src/catalog.ts` and
`src/model.ts`, which is the site's own and does not depend on the library pack.

## Behaviour changes

- **`seedPartition`**: none without the option. With `ringStart: 'lowest-left'` the rings start as above. Sites that
  post-process rings (continent's `orient` / `startLowLeft`, lovecraft's ring-start rule) pass the option and delete the
  post-pass; check that `build-map --check` shows no change in the built bytes.
- **Removed export `./worlds/fantasy`** (entry, `fantasyWorldPacks`): the entry is gone from `package.json` `exports`.
  A site that wants those packs copies `.local/drafts-0270/fantasy-worlds/<pack>.ts` into its own `src/` and puts the
  pack in its own list. There is no pack registry in this branch (`registerWorldPack` is another line's); until it
  lands, the list is a plain array: `[...worldPacks, azerothStudy]`.
- **`worldPacks` (`./worlds`)** no longer holds `azeroth-study` and `warhammer-study`; it now holds `two-seas` after
  `pelagos`. Anything that read `worldPacks[1]` gets the invented pack instead of the Azeroth one (the demos, which use
  `worldPacks[0]` and `worldPacks.slice(0, 2)`, work as before).
- **New in `./worlds`**: `outlineWorldPack`, `OutlineRegion`, `OutlineWorldPackOptions` (`radiusM` is required).
- **Docs**: `docs/fantasy-worlds.md` and the `worlds/fantasy` section of `docs/guides/world.md` and `docs/README.md` are
  gone; `docs/stellaris.md` pointed at neither.
- **Not done here**: the works' hosted packs under `public/packs/{warcraft,warhammer}` and the `public/packs/README*`
  rows that name them are data of the demo's pack index, not code of `./worlds`; they are left for the lead to decide
  (move to the sites like these, or keep as hosted sample data).
