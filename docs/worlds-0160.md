# 设定站点的数据边界

[当前指南 · 编辑、世界包与模拟](guides/world.md) · [手册](README.md)

用独立世界 ID 隔离同名地点，保留世界自有时间、坐标和来源。

**验收方法**　切换世界后检查选择、时间轴和缓存没有沿用上一份包。

## 相关入口

[`./worlds`](guides/world.md#worlds) · [`./content`](guides/content.md#content) · [`./content/frames`](guides/content.md#content-frames)

<details>
<summary>历史资料 · Library needs of the new setting sites (0.16.0)</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

Line `lib-worlds-0160`, from `next` at 7c186a6 (0.15.9). Backlog #73–#77, raised by the Toril atlas
(`docs/library-needs.md` there) and the Traveller atlas. Four new entries, one changed type, no change to any existing
module's code:

| Entry | What | min B | gzip B |
|---|---|---:|---:|
| `./content/seeds` | `seedPartition` (#73) | 15,694 | 6,870 |
| `./content/days` | day calendars (#74) | 5,071 | 2,191 |
| `./content/frames` | nested frames (#75) | 3,881 | 1,482 |
| `./perf`, bin `orbcraft-phone-perf` | phone measurement, Node only (#77) | — | — |

Sizes as `tools/perf/entry-sizes.mjs` measures them (each entry alone, minified, dependencies external). The 151
other rows of that tool (every existing entry and probe) are byte for byte the 0.15.9 numbers, and every `.js` file
of `dist/` that 0.15.9 had is byte-identical after the build: the new modules are new files, and `/content` does not
re-export them (`tests/unit/shaking-0160-worlds.spec.mjs`). The only change to an existing source file is a type:
`WorldFrame.parent` gains an optional `link` (`FrameLink`), which compiles to nothing.

## #73 `seedPartition` (`/content/seeds`)

```ts
import {seedPartition} from '@dajiaohuang/orbcraft/content/seeds'
const {layer, empty} = seedPartition({
  surface: 'plane',                         // or 'sphere': [lon, lat] degrees, great-circle distance
  masks: [{id: 'land', geometry: landMultiPolygon, kind: 'land'}, {id: 'water', geometry: water, kind: 'water'}],
  seeds: [{id: 'waterdeep#0', point: [0, 0], region: 'waterdeep', mask: 'land'}, /* … */],
  layer: {id: 'regions', title: {en: 'Regions'}, frame: 'faerun', claims: []},
  region: (id, seeds, mask) => ({name: names[id]}),   // optional extra fields; name defaults to {en: id}
})
```

Every seed owns the part of its mask nearer to it than to any other seed of the same mask; seeds naming the same
`region` merge. The result is a `RegionLayer` ready for `checkRegionTopology`, `buildRegionTopology`,
`refineRegionLayer`, `dissolveRegions` and the encoders: neighbouring regions (also across masks, land against water)
share their border vertex for vertex, there are no gaps inside the masks and no overlaps. `empty` lists regions whose
cells miss their mask.

How: the Voronoi cell of each seed is cut from a box (plane) or from a gnomonic square about the seed (sphere) by the
bisectors of its neighbours, found in a grid in growing rings. Mask rings, cell borders and the box become one planar
graph: crossings and vertices lying on other segments split the segments, vertices within `tolerance` merge (default
a billionth of the plane's extent, 1e-9° on the sphere). Faces are labelled by walking in from outside: crossing a
mask ring says whether the far side is in that mask, crossing a cell border says which seed owns it, so every face
gets one consistent owner without point-in-polygon tests near borders. Borders between faces of different owners are
traced into rings (exteriors counter-clockwise, holes clockwise and placed in their exterior); a vertex made where a
cell border crossed a mask edge is dropped again when it ends in the middle of one straight border. No new
dependency (no d3-delaunay, no polygon-clipping). Masks are taken as valid polygons; where masks overlap the first
owns the overlap.

Sphere: cell borders are great-circle arcs written as lon/lat polylines of at most `maxSegment` degrees of arc and of
longitude (default 1), cut at the antimeridian; the cell holding a pole runs along the top or bottom of the lon/lat
rectangle. A cell reaching 89° from its seed is refused (`RangeError`): add seeds. Masks must not cross the
antimeridian (split them there, as every partition of the library).

Proof (`tests/unit/worlds-seeds-0160.spec.mjs`): a ragged continent with a lake, an islet in the lake and islands, 74
seeds in two masks: the audit finds nothing, the regions add up to the box (and land to the land mask) within 1e-9,
4,000 random points each lie in the region of the nearest seed of their mask, the layer goes through topology,
encoding and refinement and is still clean; on the sphere 210 seeds in a continent, an island cut at the antimeridian,
a polar cap and the ocean: audit clean, areas add up to 4π within 1e-9, 4,000 points in the region of their nearest
seed along great circles (except within 1e-3 rad of a border). The Toril atlas's own geography (`data/geography.ts`,
85 regions from 247 seeds, masks made with polygon-clipping as `scripts/build-map.ts` makes them): 0 problems, every
region's area within 5.7e-14 of the site's d3-delaunay + polygon-clipping result, 16 ms, and no `snapRegionLayer`
needed.

The Toril atlas can replace `cells()` and the `snapRegionLayer` call in `scripts/build-map.ts` with one
`seedPartition` call and drop `d3-delaunay` (it still needs polygon-clipping to make its masks).

## #74 Day calendars (`/content/days`)

A calendar is plain data: the year's slots in order (months, and `intercalary` days outside the months, with
`leapDays` for days that exist only in leap years), leap rules (`{every, offset, leap}`, the last rule that applies
wins: Gregorian is every 4 leap, every 100 common, every 400 leap), eras (`{zero, backward, from, to}`), an optional
week that runs on or starts again with each month (`reset: 'slot'`, Harptos's tendays) and may leave intercalary days
out, `firstDay` (the day number of year 0's first day) and `epochOffset` (the axis value of year 0's start, as the
world's `year-count` calendar has it).

```ts
import {createDayCalendar, dayToAxis, formatDay} from '@dajiaohuang/orbcraft/content/days'
const harptos = createDayCalendar({
  id: 'harptos', epochOffset: 1489,
  slots: [{id: 'hammer', days: 30}, {id: 'midwinter', days: 1, intercalary: true}, /* … */
    {id: 'flamerule', days: 30}, {id: 'midsummer', days: 1, intercalary: true}, {id: 'shieldmeet', days: 0, leapDays: 1, intercalary: true}, /* … */],
  leap: [{every: 4, leap: true}], eras: [{id: 'dr', zero: 0}], week: {length: 10, reset: 'slot'},
})
const n = harptos.dayNumber({year: 1372, slot: 'shieldmeet', day: 1})
formatDay(harptos, n, {slots: {shieldmeet: 'Shieldmeet'}, eras: {dr: 'DR'}})            // 'Shieldmeet 1372 DR'
formatDay(harptos, n + 1, {slots: {eleasis: '埃莱西斯月'}, eras: {dr: '谷地纪年'}}, {template: '{era} {year} 年 {slot} {day} 日'})
```

`date(n)` gives year, slot, day, day of year, intercalary, weekday and (with `reset`) the week of the month;
`dayNumber` goes back from a slot and day or a day of the year. Names are the caller's (`formatDay` takes slot, era and
weekday names and a template), so any language works. `dayToAxis` puts the start of a day on the world's time axis
(`epochOffset - (year + d / n)`, as `dateToBP` places Earth's days), so the start of year y is exactly
`yearToAxis(yearCountCalendar, y)`, and `dayInterval` makes an `AgeInterval` for packs and `createTimeIndex`;
`axisToDay` goes back. `gregorianDays` is the proleptic Gregorian calendar with day numbers counted from 1970-01-01 (a
`Date`'s time over 86,400,000) and `epochOffset` 1950.

The time systems of `/content` still count years: `formatTime` and `Calendar` are unchanged (so `/content` is unchanged
byte for byte); a site shows a day-dated record with `formatDay` and files it on the same axis.

Proof (`tests/unit/worlds-days-0160.spec.mjs`): 100,000 random days within ±10⁸ days of 1970 agree with `Date` in year,
month, day and weekday, and go back through `dayNumber` and through the axis; `dayToAxis` equals `dateToBP` for six
dates from -9999 to 2000. Harptos against the Toril atlas's own `src/calendar/harptos.ts` (copied into the test) on
every day from -10 to 1500 DR: same month or festival, day, tenday; 7,933 festival days. A 367/368-day calendar
(eleven months of 33 days, four festival days, a leap day every 6th year except every 30th, a six-day week without
the festival days) against a day-by-day count over 420 years. Harptos days in a `createTimeIndex`.

The Toril atlas can replace `src/calendar/harptos.ts` with a definition built from its `data/calendar.ts` (as the test
does) and file day-dated events on the DR axis.

## #75 Nested frames (`/content/frames`)

`WorldFrame.parent` takes an optional `link` saying how the frame lies in its parent:

- `{kind: 'local-plane', projection, center, origin?, metresPerUnit, rotation?}`: a plane on a sphere parent,
  azimuthal equidistant, orthographic, azimuthal equal-area, stereographic or gnomonic about `center`, plane point
  `origin` at the centre, `metresPerUnit` metres a unit at the centre (true scale there; d3's stereographic is half
  that), +y at `rotation` degrees clockwise from north. Distances use the parent's `radiusM`.
- `{kind: 'affine', origin, scale, rotation?}`: a plane in a plane.
- `{kind: 'body'}` (also the meaning of a parent without `link`): the child is one point of its parent, at `position`.

`frameToParent(child, parent, p)` and `parentToFrame(child, parent, p)` convert one step; `frameConverter(frames,
from, to)` goes up to the nearest common ancestor and down again, any number of steps (`converter.path` lists the
frames). Null where a position has no counterpart (the far side of an orthographic plane; anything of a body seen from
its system). `frameAncestry` lists a frame's ancestors and refuses cycles.

```ts
{id: 'faerun', shape: 'plane', unit: '100 mi', /* … */ parent: {frame: 'toril', position: [0, 40],
  link: {kind: 'local-plane', projection: 'azimuthal-equidistant', center: [0, 40], origin: [6.5, -4.5], metresPerUnit: 160934.4}}}
frameConverter(frames, 'faerun', 'toril')([x, y])        // what faerunToToril computes
frameConverter(frames, 'faerun', 'realmspace')([x, y])   // [0, 3]: Toril's place in Realmspace
```

Proof (`tests/unit/worlds-frames-0160.spec.mjs`): the Toril atlas's frames with the Faerûn link against its own
`faerunToToril` (without its 6-decimal rounding) on 16,000+ plane points: within 1e-9°, and back within 1e-9 units;
each of the five projections against d3's (`rotate`, `scale`, `translate`, y flipped) on 1,000 random positions within
1e-9 of the plane radius, and back within 1e-9 rad; where each projection stops; affine chains through three planes
and a body; mistakes named.

The Toril atlas can declare the Faerûn link in `src/world/frames.ts` and drop `faerunToToril`; its About page can show
the same numbers the converter uses.

## #76 Point labels and region labels

Already covered by 0.15.8 (`mapLabelBoxes`, #57): place the point labels first, then give their boxes to the region
painter as `labelKeepOut`. Region labels then never meet a point label; point labels win where both want a place.

```ts
const placed = placeMapLabels(pointLabels, width, height, {keepOut: controls})
painter.draw(ctx, projection, {label: r => names[r.id], labelKeepOut: [...controls, ...mapLabelBoxes(placed, 2)]})
```

Proof (`tests/unit/worlds-labels-0160.spec.mjs`): 40 maps of 30 `seedPartition` regions and 60 points: over 1,500
point labels and 400 region labels, no region label meets a point label; without the keep-out, more than 100 do.
Not done: the other order (region labels first, point labels keeping clear of them) needs the painter to report the
boxes it placed (`RegionPaintResult` has only a count); that changes `/overlays`, which this line was to leave as it
is. The Toril atlas can use the order above instead of its own box test.

## #77 Phone measurement (`./perf`, `orbcraft-phone-perf`)

```sh
npx orbcraft-phone-perf --dist dist --pages /,/map --runs 5            # serves dist/ itself (.br/.gz beside files)
npx orbcraft-phone-perf --url https://example.org --pages / --mark map-drawn --json perf.json
```

Lighthouse's mobile preset applied in the browser: 412 × 823 at 1.75×, CPU 4× slower, 150 ms round trips, 1.6 Mbit/s
down (1,638.4 kbit/s, Lighthouse's figure) and 750 kbit/s up, an empty cache and a new context each run; median of N
runs of FCP, LCP, the page's first-frame mark (`performance.mark('map-drawn')` by default), blocking time after FCP,
bytes and script bytes. Presets `mobile-devtools` (562.5 ms, 1,474.56 kbit/s: what Lighthouse uses when it throttles
in the browser, and `tools/perf/site.mjs`'s profile), `desktop` and `none`. It is not Lighthouse (whose default run
simulates the network from a fast load), so compare numbers taken on one machine. Programmatic: `measurePages`,
`visit`, `serveStatic`, `launchBrowser`, `median`, `PRESETS` from `@dajiaohuang/orbcraft/perf` (types beside it).

Node only. It uses the site's own Playwright (`playwright-core`, `playwright` or `@playwright/test`; the library adds no
dependency) and Chromium: `--browser`, `CHROME_PATH`, Playwright's own, or an installed Chrome or Edge.

Proof (`tests/unit/worlds-perf-0160.spec.mjs`): the preset numbers; the server (routes fall back to `index.html`,
`.gz` when accepted, no way out of the folder); a page with a 200 kB script that marks `map-drawn` measured with
`none` and `mobile`: under `mobile` the mark comes after more than a second and more than 800 ms later than without.
The Toril (`scripts/perf/measure.ts`) and Traveller (`scripts/perf.ts`) scripts can be replaced by this command; their
numbers will move a little (Toril used 390 × 844 at 3× and 1.6 × 10⁶ bit/s, Traveller 390 × 844 at 2× and 1.6 × 2²⁰
bit/s).

## Files

New: `src/content/seeds.ts`, `src/content/days.ts`, `src/content/frames.ts`, `scripts/phone-perf.mjs`,
`scripts/phone-perf.d.mts`, the six tests above and this file. Changed: `src/content/types.ts` (the `link` type),
`package.json` (four exports, the bin, `files`), `vite.config.ts` and `tools/perf/entry-sizes.mjs` (leave out the export
that is not in `dist/`), `tests/browser/package.spec.mjs` (the new entries in its list).

</details>
