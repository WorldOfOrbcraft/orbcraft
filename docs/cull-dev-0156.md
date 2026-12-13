# 在开发环境排查裁剪

[当前指南 · 视口、矢量绘制与标注](guides/interaction.md) · [手册](README.md)

记录投影 ID、相机、视口和出现问题的要素，并在全新页面复现。

**验收方法**　比较开发和生产构建中公式的注册时机，排除热更新遗留的注册状态。

## 相关入口

[`./view`](guides/interaction.md#view) · [`./overlays`](guides/interaction.md#overlays) · [`./canvas`](guides/interaction.md#canvas)

<details>
<summary>历史资料 · The view culling in development (0.15.6)</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

Notes from the `lib-cull-dev` line: #48 (the culling turns off without a word when a host wraps `projection.stream`),
#49 (points counted per frame since 0.15.5 on globes and azimuthal maps), #46 (Ginzburg VI, IX and Van der Grinten IV
drawn wrong without a frame) and the Sphere of `planeFrameProjection` (#56, its first half).

## 1. Is this view culled? (#48)

`viewGeometry` and `drawRegions` leave out what d3 would draw nothing of. When they cannot judge a view they give d3
everything, which draws the same picture, only slower. Since 0.15.5 one such case is a projection whose
`stream(sink)` gives a new stream each time for the same sink: d3 keeps the stream it made for a sink, and the maps
that make one of their own each time (d3-geo-projection's polyhedral, interrupted and Gilbert maps, Armadillo,
Berghaus, Gingery, HEALPix) clip their own way. A host that wraps `projection.stream` to count or log points, and makes
a new wrapper on every call, looks the same, and its whole layer went unculled without a word (Arda, Warhammer).

### `cullingState(projection, options?)`

New in `/overlays`. It reads the projection as `viewGeometry(projection, options)` does, keeps nothing, and returns
`{mode, reason}`:

| `mode` | What is judged |
| --- | --- |
| `'frame'` | a map of a sphere whose formula is registered (`registerProjectionFrame`, or a definition that carries its frame: every map `createProjection` makes from the catalogue's frames) |
| `'caps'` | a map of a sphere without a registered formula: its clip circle and what its clip rectangle shows, carried back to the sphere |
| `'plane'` | a projection without `rotate`, by its clip rectangle or `view` (each geometry's box has to be mapped like a plane, which is found out on the first geometry) |
| `'off'` | nothing: d3 is given everything |

`reason` is null unless `mode` is `'off'`:

| `reason` | Why |
| --- | --- |
| `'own-stream'` | `projection.stream(sink)` gives a new stream for the same sink (the maps above, or a wrapper made anew on every call) |
| `'rotation'` | `rotate()` is not three finite angles |
| `'clip'` | `clipAngle()` is not 0 or an angle up to 180 (d3 reports NaN for clipping set with `preclip`) |
| `'circle'` | the projection clips to another circle than `rotate()` and `clipAngle()` say, or draws a point elsewhere than `projection(point)` puts it (Hammer retroazimuthal; a wrapped stream that moves points) |
| `'unjudged'` | no clip circle, and nothing can be told of the clip rectangle: none, or a map without a registered formula drawn with `precision(0)` or a coarse precision, or without `invert`; for a plane, neither a clip rectangle nor `view` |
| `'not-a-projection'` | not a function |

It is meant for development and tests. A site can assert it in a test of its own projections:

```js
import {cullingState} from '@dajiaohuang/orbcraft/overlays'
expect(cullingState(createProjection('orthographic', camera, viewport))).toEqual({mode: 'frame', reason: null})
```

### The warning

A build for development warns once per reason in the console when `viewGeometry`, `drawRegions` or the region painter
meet a view of a sphere they cannot cull:

```
orbcraft: view culling is off for this projection (own-stream): projection.stream(sink) gives a new stream for the same
sink, which is how maps that clip their own way (polyhedral, interrupted, Gilbert) behave. If you wrap
projection.stream (to count points, say), keep one wrapped stream per sink in a WeakMap and the view is culled again. …
```

The calls stand behind `(typeof process !== 'undefined' || nodeEnvWritten()) && process.env.NODE_ENV !== 'production'`.
The package keeps that test as it is (`dist/overlays/viewGeometry.js`), and the site's bundler decides: Vite, webpack,
Next, Rollup with `@rollup/plugin-replace` and Bun with `--define` put `"production"` there for a production build,
fold the test to false and leave the warning and `cullingState`'s module out (`tests/unit/view-shaking-0156.spec.mjs`
bundles the package that way). Vite's dev server writes `"development"` in but gives the browser no `process`, and
leaves `import.meta.env` out of the dependencies it pre-bundles: `nodeEnvWritten()` reads NODE_ENV in a `try` there and
finds the string, so the browser warns (the first cut tested `typeof process` alone and never warned under `vite dev`,
found before the release). A page loaded without a bundler has no `process` and nothing written in: the read throws, is
caught, and there is no warning. The call is marked `/* @__PURE__ */`, so a production build drops it with the rest of
the test (Bun kept it otherwise, 22 B). `tests/unit/view-dev-env-0156.spec.mjs` runs the three bundles in a realm without
`process`; by hand, a Vite 8.3 project with the tarball warned under `vite dev` (pre-bundled and with
`optimizeDeps.exclude`), and its `vite build` held no text of the warning. Tests run under `NODE_ENV=test` (Bun,
Vitest) and get it. Plane projections never warn: a plane without a clip rectangle or `view` is
the common case of a flat map drawn whole.

### Wrapped but the same stream

The culling cannot tell, in general, a wrapper that passes everything on unchanged from a stream that clips its own
way: both are a function that returns some object. What it can tell is a wrapper that keeps one wrapped stream per
sink, as d3 does: that passes the check, and the view is the one of the projection itself
(`view-cull-dev-0156.spec.mjs`: same marks and cap, wrapped or not). Arda's `counted` (scripts/perf/sphere-bench.ts) is
such a wrapper:

```js
function counted(projection, tally) {
  const original = projection.stream, made = new WeakMap()
  projection.stream = out => {
    if (made.has(out)) return made.get(out)
    const inner = original.call(projection, out)
    const counting = {point(x, y, z) {tally.n++; inner.point(x, y, z)}, lineStart: () => inner.lineStart(),
      lineEnd: () => inner.lineEnd(), polygonStart: () => inner.polygonStart(), polygonEnd: () => inner.polygonEnd(),
      sphere: () => inner.sphere()}
    made.set(out, counting)
    return counting
  }
}
```

Warhammer's `counted` (scripts/perf/globe-regions.ts) makes a new wrapper on every call, so its measurements ran with
the culling off; the six lines above fix that. The culling takes such a wrapper at its word: it assumes the wrapper
passes every call on unchanged. Under a clip circle on a map without a registered formula, one that moves points is
still caught (`'circle'`, the probes of `circleHolds`); anywhere else it is the host's to keep that promise.

## 2. The points counted since 0.15.5 (#49)

Arda counted 38–58 more points per frame on its globe and azimuthal maps after 0.15.5, with the same picture;
Warhammer 126–174 under clip circles. They were not ring points. 0.15.5 asks d3 whether a projection clips to the
circle that `rotate()` and `clipAngle()` say (`circleHolds`): up to 58 single points go through `projection.stream`
(the middle of the circle, 32 points a ten-thousandth of a radian either side of it, 25 under the clip rectangle) into a
sink of the culling's own. d3 draws nothing of them, but a host that counts what its stream is given counts them, once
for every view made: once a frame for Arda's `drawRegions`, more where a frame makes several views (one per
`viewGeometry` call, one per layer object a painter draws).

What is taken back: a map whose registered frame fits is no longer asked. The frame is fitted at ten points of the
turned sphere (`frameOf`), so the projection's own call turns the sphere as `turned` says; d3 makes the call and the
stream of a projection from the same rotation, and clips the stream to the circle of `clipAngle()` about the middle of
that rotation. So for a projection made by d3 (or d3-geo-projection) whose frame fits, the circle is the one assumed,
and the probes tell nothing new. Every map that `createProjection` makes from the catalogue under a clip circle has a
frame (orthographic, the four azimuthal maps of `/projections`, and the others under a circle a site sets), so these
views ask d3 nothing now (`view-cull-dev-0156.spec.mjs`: a host counting its stream counts 0 for the view of a globe).

What is not: a map without a registered frame under a clip circle is still asked, 34–58 points per view. Those probes
are what catches Hammer retroazimuthal and a turned Gilbert (docs/frames-core-0155.md), and nothing else tells those
maps apart. They cost a few microseconds and draw nothing. A host object that fits a frame with its call but gives a
stream of another projection would now pass; that was never a d3 projection.

Arda's own bench (`scripts/perf/sphere-bench.ts`, TA 3019, 40 frames per view, the release before against this line,
region path commands compared):

| View | ring points 0.15.5 → 0.15.6 | lines | region paths differing |
| --- | --- | --- | --- |
| 1280×860 globe far / mid / near | 16,703 → 16,659 / 15,347 → 15,289 / 3,624 → 3,566 | the same | 0 of 40 each |
| 390×844 globe far / mid / near | 16,697 → 16,659 / 14,121 → 14,063 / 3,504 → 3,446 | the same | 0 of 40 each |
| 1280×860 Lambert azimuthal home / +1.5 (`AZIMUTHAL=1`) | 16,612 → 16,570 / 6,202 → 6,160 | the same | 0 of 40 each |
| 1280×860 azimuthal equidistant home / +1.5 | 16,419 → 16,377 / 6,124 → 6,082 | the same | 0 of 40 each |
| 390×844 Lambert / equidistant, home and +1.5 | 42 fewer on each | the same | 0 of 40 each |
| equirectangular (no clip circle), all six | unchanged | the same | 0 of 40 each |

38–58 points fewer on every globe view and 42 on every azimuthal one: Arda's numbers, gone. Frame times are within the
noise of the bench (3 rounds).

## 3. The rectangle of a map without a frame (#46)

0.15.5 found Ginzburg VI and IX and Van der Grinten IV drawn wrong without a frame in 2–4 of 250 views. The cause is in
`extentCap` (`src/overlays/caps.ts`), which carries the rectangle's border back to the sphere and takes a cap round it.
Seen from the cap's centre, the farthest point of what the rectangle shows lies on that border unless the point
opposite the centre is shown, so the cap is told only when that point is not. 0.15.5 took the point as shown when the
map put it into the rectangle and its inverse brought it back as itself.

On wide views of these maps the cap's centre lies opposite the middle of the map, so the point looked at is that very
middle, and there Ginzburg IX's inverse misses (it carries the middle pixel back to another place of the globe) and Van
der Grinten IV's formula does (it puts the very middle 380 px from where it puts every point round it). The point was
taken for unseen, the cap lay round the far side of the globe and lines in the middle of the map were left out.

Now the point is shown also when d3 draws it where the map puts it into the rectangle: always without a clip circle,
and under one when it lies inside the circle (a millionth of a radian of room); and four points a thousandth of a radian
round it are looked at the same way, so that a formula singular at one point does not hide the place. Taking more
points for shown only tells fewer caps, never a wrong one. Behind a clip circle, as on the far side of an orthographic
globe, a point the map puts into the rectangle is shown only when it comes back as itself, as before.

frames-core proposed checking that the border carried back lies inside the clip circle. That was tried and left out:
under a circle that runs through the rectangle what is shown is what the rectangle shows without the circle, less what
lies beyond the circle, so a cap that holds the first holds the second; the check discarded caps that hold
(`sphere-caps.spec.mjs`, stereographic under its 142° circle) and no scan found a view it was needed for (all 91 makers,
200 views each, every view under a clip circle, without it: wrong 0).

Proof:

- `.local/scan.mjs` (not committed; frames-core's scan of all 91 makers of d3-geo and d3-geo-projection with no frame
  registered, random views with clip circles on half of them, against d3 command by command): the three maps, 2,000 views each on three seeds, wrong 0 (0.15.5: Ginzburg IX 4 of
  250 on seed 7, Van der Grinten IV 2 of 1,000); all 91 makers, 250 views each, wrong 0; all 91 makers, 200 views each,
  every view under a clip circle, wrong 0.
- With each part weakened in turn (the same scan, the three maps, 1,000 views): without the four points round the
  opposite one, Van der Grinten IV is drawn wrong again (2 of 1,000). Without the points d3 draws though they do not
  come back, the scans found nothing wrong (the four points round the middle come back on Ginzburg IX): the rule is
  kept because it is exact (d3 draws a point inside its circle where the map puts it) and takes no cap the corpus uses
  (its counts are unchanged), and its test is an azimuthal map whose inverse misses within 5° of the middle.
- `view-cull-dev-0156.spec.mjs`: the three views the scans found, and 120 random views of each of the three maps.
- The 20-seed corpus with and without frames: see Proof below.

The three maps are culled by caps as before, not turned off: the fix is general, and it holds of them on every view
scanned.

## 4. The Sphere of a plane frame (#56)

`planeFrameProjection` is d3's `geoIdentity`, which passes the Sphere on to the path, whose bounds stream and context
have no `sphere`: `geoPath(projection).bounds({type: 'Sphere'})` threw. Its stream now draws the Sphere as the outline
of the frame's extent (the unit square without one), through the projection as it stands, so `geoPath` draws,
measures, bounds and fits the Sphere as that rectangle. The stream is still the one d3 keeps per sink, so plane culling
is unchanged. The other half of #56 (no 180° at the right end of a linear plane frame's graticule labels) is not this
line's.

## Proof

- The 20-seed corpus of 0.15.5 (`.local/corpus20.mjs`, not committed: `runCorpus` 650 views a seed with meridians and
  crowds 0.3, again with `whole`; Winkel tripel 100; the conic maps and transverse Mercator 130; `runPolarCorpus` 600;
  the four as cylinders under clip circles 60), with the frames registered and again with none (`FRAMELESS=1`): wrong
  0 and differs 0 in all twelve runs, and every count of points given the same as 0.15.5's (ca94858, run beside it):
  thirteen maps 60,838,994 of 178,555,598 framed, 103,921,566 frameless; the four maps 11,735,695 framed, 21,549,853
  frameless; ring points 9,878,801 / 12,521,139 of 17,330,874; polar 10,626,417 / 12,951,020 of 17,015,412. The corpus
  draws views whose frame fits without its circle being asked, and the opposite point takes no cap from them.
- Arda's bench above: region paths the same command for command on all 18 views.
- `bun run check`, `bun run build:lib` and `bun run test:unit` pass; `node tools/weakenings.mjs`: see Weakenings.

## Size

Bun, minified, d3 external, bytes minified / gzip, on each checkout's built `dist` inside a package directory (as a
site's bundler meets it), with `process.env.NODE_ENV` defined as a site's production and development builds define it.
0.15.5 is ca94858. "Fixes alone" is this line with the warning calls taken out, built the same way.

| Import | 0.15.5 | fixes alone, production | branch, production | branch, development |
| --- | ---: | ---: | ---: | ---: |
| `/overlays` `viewGeometry` | 36,664 / 14,469 | 37,012 / 14,635 | 37,012 / 14,635 | 38,599 / 15,465 |
| `/overlays` `drawRegions` | 31,859 / 12,951 | 32,210 / 13,124 | 32,210 / 13,126 | 33,828 / 13,864 |
| `/overlays` `createRegionPainter` | 58,020 / 23,523 | 58,382 / 23,697 | 58,382 / 23,596 | 60,000 / 24,330 |
| `/overlays` `planeFrameProjection` | 264 / 220 | 447 / 302 | 447 / 302 | 447 / 302 |
| `/overlays` `viewGeometry, cullingState` | — | — | 37,767 / 14,890 | 38,933 / 15,579 |
| `/overlays` (`export *`) | 95,693 / 37,931 | 96,225 / 38,179 | 96,982 / 38,283 | 98,204 / 38,930 |

- A production build that does not import `cullingState` carries none of the diagnosis: the same minified bytes as the
  fixes alone (the gzip differs by a few bytes either way with the names the minifier hands out).
- The fixes: the opposite point of `extentCap` (+348 B / +166 B gzip on every import that judges views of a sphere;
  the frame's skip of the circle probes is a few bytes of it), `planeFrameProjection`'s Sphere (+183 / +82).
- `cullingState` costs +755 / +255 over `viewGeometry`; a development build carries the warning (+1.6 kB / +0.8 kB).
- `export *` carries `cullingState` (+757 / +104 over the fixes).

## Weakenings

New in `tools/weakenings.mjs`, caught by `tests/unit/view-cull-dev-0156.spec.mjs` (added to `SPECS`):

| Weakening | What it removes |
| --- | --- |
| opposite-shown | the point opposite the cap, shown in the rectangle, tells no cap |
| opposite-drawn | the point opposite the cap tells no cap when d3 draws it there, though it does not come back as itself |
| opposite-around | four points round the opposite one are looked at too |
| framed-circle | a map whose frame fits is not asked points of its clip circle |
| warn-view | viewGeometry warns in development when a view of a sphere is not culled |
| warn-regions | drawRegions warns in development when a view of a sphere is not culled |
| plane-sphere | a plane frame draws the Sphere as its outline |

`node tools/weakenings.mjs`: 64 weakenings, 64 caught, and without a weakening the tests pass. `circle-holds` now
names the line with `!frame`. The bundling tests live in `tests/unit/view-shaking-0156.spec.mjs`, outside `SPECS`, since
the copies the script makes have no `dist`.

## For the sites

- **Arda**: `counted` in scripts/perf/sphere-bench.ts already keeps a stream per sink; its globe and azimuthal views now
  count no probes, so the 38–58 points go. Nothing to delete; `cullingState` can replace a hand check that the layer is
  culled.
- **Warhammer**: `counted` in scripts/perf/globe-regions.ts (and draw-entry.ts if it wraps the same way) makes a new
  stream per call, so those measurements ran unculled; keep one per sink (the six lines of 1) and the warning goes.
- Every site: a development build warns once when a view of a sphere is not culled, which is how this was missed.

</details>
