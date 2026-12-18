# Earth lighting: the Sun and the Moon at a UTC instant

`src/geodesy/earthLighting.ts` turns a UTC instant into where the Sun and the Moon stand over the Earth. It reads a
precomputed pack (`earth.bin`, about 0.8 MB). The Worlds of Orbcraft Earth site serves the pack as
`assets/lighting/earth.bin`. The pack is built by `tools/solar/lighting/`.

```ts
import {createEarthLighting, lightingRange} from '<orbcraft>/src/geodesy/earthLighting'

const light = createEarthLighting(await (await fetch('assets/lighting/earth.bin')).arrayBuffer())
const {sun, moon, illuminated, sunDistanceKm, moonDistanceKm} = light(Date.now())
// sun, moon: [east longitude, north latitude] in degrees. illuminated: 0..1. Distances in km.
```

- `lightingRange` is `[946688400000, 2556140400000]`, from 2000-01-01T01:00Z to 2050-12-31T23:00Z, with both ends
  included. Outside this range, and for a non-finite instant, the reader throws `RangeError`. The hour trimmed at each
  end keeps the light-time solution inside the DE440s subset's coverage (2000-01-01 to 2051-01-01 TDB).
- `readEarthLightingHeader(data)` returns the pack's JSON header: sources, hashes, the EOP and leap-second limits and
  the series layout.
- The reader copies what it needs and does not modify the input buffer. One evaluation takes about 0.5 µs with Bun
  on a desktop.

## What the numbers mean

- **Apparent and geocentric.** Each direction runs from the Earth's centre to the body's apparent place: corrected for
  light time and annual (stellar) aberration, like SPICE `LT+S`. Gravitational deflection, diurnal aberration,
  topocentric parallax and **atmospheric refraction are not included**. For an observer on the surface the Moon is
  displaced by up to about 1° of parallax and the Sun by up to 8.8″. Near the horizon refraction lifts both by about
  0.5°. Add these at the observer if needed.
- **Body-fixed axes (ITRS).** Longitude is east-positive and latitude is the geocentric latitude of the direction.
  The point beneath the Sun on WGS84 has a different (geodetic) latitude. Use
  `subsolarPoint(sun, triaxialEllipsoid(...))` from `src/guides/terminator.ts` to convert, and pass `sun` as the
  star direction to `nightHemisphere`/`terminator`.
- **`illuminated`** is the lit fraction of the Moon's disc seen from the Earth's centre: (1 + cos i) / 2, where i is
  the phase angle at the Moon. It is computed from the same apparent vectors.
- **Distances** are light-time-corrected geocentric distances. The float32 storage limits their precision to about
  ±10 km for the Sun and ±0.03 km for the Moon.

## Time: UTC, leap seconds, UT1

- The input is unix milliseconds of UTC, as `Date.now()` returns. A leap second has no unix label of its own. The
  instant 2016-12-31T23:59:59.999Z is followed by 2017-01-01T00:00:00.000Z one real second plus 1 ms later, and the
  reader moves the Sun by that whole second (a unit test checks this).
- TT = UTC + (TAI − UTC) + 32.184 s. The pack carries the leap-second table (ERFA, through TAI − UTC = 37 s). IERS
  Bulletin C 72 (2026-07-06) confirms this table up to 2027-06-30 (`leapSecondsKnownUntil`). After that date, future
  leap seconds are unknown. One missing leap second would shift TT by 1 s. That moves the Moon by about 0.00015° and
  the Sun by less, so the main effect of a missed leap second is on UT1 (see below).
- The Earth's rotation uses the Earth Rotation Angle at UT1 (IERS Conventions 2010, eq. 5.15). UT1 − UTC and the
  pole (xp, yp) come from IERS finals2000A (Bulletin A). Daily values are interpolated linearly, with UT1 − TAI as
  the interpolated quantity so that it stays continuous across leap seconds. Linear interpolation ignores the
  sub-daily tidal UT1 and pole terms (under 0.1 ms and 1 mas). The TIO locator s′ (under 0.1 mas) is also omitted.
- **Beyond the IERS predictions** (2027-12-17 for the published pack), UT1 − UTC is held at the last predicted
  value (−0.2993 s) and the pole at its mean (0, 0). The true UT1 − UTC is unknown there. Each second of error moves
  both longitudes by 0.00418° (at the equator). While leap seconds keep |UT1 − UTC| < 0.9 s, the error stays below
  about 1.2 s, or 0.005°. The CGPM intends to stop inserting leap seconds by 2035, and after that the error can
  grow without a known bound. **The precision target is met only through the IERS prediction window. Beyond it the
  error is limited by UT1, not by the pack.** `header.eop.observedEnd` and `predictedEnd` give the limits.

## Precision (measured, published pack)

Truth comes from `tools/solar/lighting/chain.py`: CSPICE `spkpos(…, 'J2000', 'LT+S', 'EARTH')` on DE440s,
ERFA `c2t06a` (IAU 2006/2000A, frame bias included) with UT1 and the pole from the same finals2000A. No series or
approximation is involved. `tools/solar/lighting/measure.ts` compares the TypeScript reader with this truth at 20,000
uniformly random instants from 2000 to 2050:

| | max error | target |
| --- | --- | --- |
| Sun direction | 2.8 × 10⁻⁶° (0.010″) | < 0.005° |
| Moon direction | 3.8 × 10⁻⁶° (0.014″) | < 0.02° |
| `illuminated` | 4 × 10⁻⁸ | |
| Sun / Moon distance | 8.3 km / 0.023 km | |
| jump at a segment seam (582 Sun, 2328 Moon) | 3.7 × 10⁻⁶° / 5.9 × 10⁻⁶° | |

The error budget is set by float32 rounding of the coefficients. The truncation error of the series is smaller.

Independent check of the truth chain: Skyfield 1.55 has its own nutation, Earth rotation, polar motion, aberration
and light deflection. On the same kernel and finals file it agrees with the chain to 8.7 × 10⁻⁸° (Sun) and
2.3 × 10⁻⁷° (Moon) at 600 instants from 2000-01-01 to 2027-12-17. Its `fraction_illuminated` agrees to 6.5 × 10⁻⁵.

The accuracy relative to the real sky also depends on things the comparison above does not cover:

- DE440 itself, at the metre to kilometre level, which is negligible here.
- The IAU 2000A nutation against the observed celestial pole offsets (dX, dY in finals, under 1 mas, not applied).
- The UT1 assumptions beyond the predictions, described above.

## Pack layout (version 1)

`'OELP'`, then u32 version (1), then u32 header length, then the UTF-8 JSON header padded to 4 bytes, then
little-endian float32 arrays at the element offsets the header gives:

- Per body, `segments × 3 × (degree + 1)` Chebyshev coefficients of the apparent CIRS position in km (x, y, z).
  Segment i covers TT seconds past J2000 TT `[ttStart + i·segmentSeconds, ttStart + (i+1)·segmentSeconds]`. The Sun
  uses 583 segments of about 32 days at degree 16. The Moon uses 2329 segments of about 8 days at degree 20. Each
  segment interpolates the truth at Chebyshev–Lobatto nodes, so neighbouring segments agree at their shared end
  node.
- `count` daily values each of UT1 − TAI (s), xp and yp (arcsec), from MJD `startMjd` at 0h UTC.

The header also holds `range`, `leapSeconds` ([unix ms, TAI − UTC]), `heldUt1MinusUtc`, the sources with their
SHA-256 and the software versions.

## Sources and licences

- JPL DE440s planetary and lunar ephemeris: Park et al. 2021, AJ 161:105. Public JPL data. The 2000–2051 subset used
  is Solar Atlas `public/data/ephemerides/de440s-2000-01-01-2051-01-01.bsp`, SHA-256 `8724d2d1…1069`, read in place
  and not copied. The original is at `https://naif.jpl.nasa.gov/pub/naif/generic_kernels/spk/planets/de440s.bsp`.
- IERS finals2000A (Bulletin A), `https://datacenter.iers.org/data/9/finals2000A.all`, retrieved 2026-12-17,
  SHA-256 `74671baa…7a7d`. Observed UT1 runs to 2026-12-10 and predictions to 2027-12-17. IERS products are free to
  use with acknowledgement of the IERS.
- Leap seconds: the ERFA 2.0.1.5 table, confirmed by IERS Bulletin C 72.
- Software: CSPICE N0067 (NAIF, free use) via spiceypy 8.4.0 (MIT), pyerfa 2.0.1.5 (ERFA, BSD-3-Clause, derived from
  IAU SOFA but not SOFA software), numpy, and Skyfield 1.55 (MIT) for the independent check.

The pack is data derived from these sources. Cite JPL DE440 and the IERS when you publish results made with it.

## Rebuilding

See `tools/solar/lighting/README.md`. For the same inputs the build is byte-identical (published pack SHA-256
`d094a9cc824ceef36780278d3296afc4e2609cb07700e46dd0e8a8cb3f832b26`). A newer finals2000A extends the observed and
predicted UT1. A new leap second needs a newer ERFA table and a rebuild.
