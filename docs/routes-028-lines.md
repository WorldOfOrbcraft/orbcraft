# Great-circle GeoJSON lines

`greatCircleLine` in `@dajiaohuang/orbcraft/guides` joins an ordered sequence of geographic waypoints along the shorter great-circle arc between each pair.

```ts
import {greatCircleLine} from '@dajiaohuang/orbcraft/guides'

const geometry = greatCircleLine([[168, 18], [-174, 40], [-165, 52]], {precision: 1})
```

The function returns a GeoJSON `LineString` when the samples form one continuous part and a `MultiLineString` when they cross the antimeridian or change longitude at a pole. Antimeridian crossings use the same latitude at `180` and `-180`. Coordinates remain in geographic degrees. Interpolated positions are at most one degree apart by default. The input coordinates are unchanged.

Supply at least two waypoints. Repeated positions are skipped along the route, and a wholly stationary route retains two coincident positions. An antipodal pair needs an intermediate waypoint. `isAntipodalRoute` exposes the same ambiguity test used by `greatCircleRoute` and `greatCircleLine`. Precision must be positive and finite, and the complete result is capped at 1,000,000 positions.
