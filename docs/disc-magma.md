# Magma disc material

The `magma` biome of the [natural disc material](disc-natural.md) lives in `src/gpu/discs/magma.ts`. It is
pasted into `naturalMaterial`, so it reads that function's locals (`p`, `n`, `unit`, `toSphere`, the shared
terrain sum `h`, `spread`, `offset`, `clock`) and writes `result`, `slope`, `glow`, `spec` and `rough`. Lighting,
haze, limb and observation images stay in `natural.ts`. Everything is procedural from the disc's seed, colors and
`textureScale`. The look is illustrative, not a model of any measured world.

## What a viewer sees

| Distance | Surface |
| --- | --- |
| Orbit (disc tens of pixels) | Dark grey-brown basalt with a sparse network of open fissures and crusted lava lakes. Lakes average to a mottled glow and fissures to thin red-orange lines, as before this pass. |
| Mid range (hundreds to thousands of pixels) | Fissures break into hot stretches separated by cooled crust bridges and vary from dull red to orange. Finer generations of cooling joints split the crust into irregular slabs. They are dark grooves on old crust and glow only on the thin crust beside open fissures and on lakes, where dark plates float between incandescent seams. |
| Close up and surface lenses | The crust keeps its roughness at every distance, and its relief shades with the sun. Flow units stack as lobes with slightly different crust. A fissure many pixels wide becomes a channel of crusted slabs and glowing joints with ragged margins. A uniformly glowing band does not appear. |

Weathered basalt sits near linear albedo 0.05 (display about 0.25), so sunlit relief reads. Fresh glassy crust
near fissures and on lakes is darker and slightly glossier (`spec` 0.14, `rough` 0.32). Only open melt emits.
Its heat goes through the shared `lavaRamp`, so yellow appears only on the hottest short stretches.

## How detail stays continuous

- **Roughness past the shared sum.** The shared `ndFbmD` sum stops at 2.03^9 = 586 cycles per unit of `p`. Above
  that, octaves at 1024 x 2^k continue the spectrum. Each octave's height is proportional to its wavelength, so
  every octave adds about the same slope and the crust looks equally rough at any distance. Only the six finest
  octaves that span at least two pixels are summed. The coarsest fades out as the next fine one fades in, so the
  window slides with the footprint without a step. Octaves are fixed in the body, so detail never swims.
- **Joint generations.** Generation 0 is the orbital plate network. Generations j >= 1 are 2.7^j times finer, and
  the three finest whose plates span 8 to 157 pixels are searched. Each fades in from 8 to 21.6 pixels per plate
  and out from 58 to 157. Joint edges are displaced by the fine relief and bent by low-frequency noise, so cracks
  stay ragged at every scale instead of turning into smooth drawn curves.
- **Pixel coverage.** Lines use the exact box coverage `ndLine`, noise bands use `ndBand`/`ndNoise`, and bridges,
  tears and flow-unit boundaries fade to their mean once under a few pixels. Fine octaves sample `n` with a small
  seed phase instead of `p`, which holds float precision on surface lenses (`p` carries a seed offset of up to
  about 250).

## Compile cost

The material has two loops. Both bounds read a uniform (`ndLimit`), so drivers keep one body. The cell search is
the one `cells()` runs, flattened with the joint generations into a single loop of up to 4 x 27 steps. A loop
around a `cells()` call nests two dynamic loops. On D3D11 that measured about 2 s more to compile (8.6 s against
6.4 s for a single direct call, interleaved runs, 2026-12-18). The unit test
`tests/unit/disc-magma-webgl.spec.ts` checks for no `cells()` call, one `noiseD()` call, two flat loops and no
nested loop.

The whole natural program, cold D3D11 compile on the development machine, has these medians of interleaved
fresh-browser runs, 2026-12-18. Hardware compile times vary by about +/-2 s between sessions, so compare
versions only within one interleaved run.

| Material | Compile median |
| --- | --- |
| Before this pass | 7.2 s (6.1 to 9.4 s over five runs) |
| This pass | 8.7 s (8.3 to 12.6 s over five runs) |

SwiftShader compiles either version in about 15 ms.

## Verification

```sh
rtk bun test tests/unit/disc-magma-webgl.spec.ts                     # structure only
ORBCRAFT_DISC_WEBGL=1 rtk bun test tests/unit/disc-magma-webgl.spec.ts  # SwiftShader probe
```

The probe renders one magma disc from orbit to a grazing surface lens (a 600 m eye on a 6000 km body) and checks
these properties:

- Far disc: hot share between 0.004 and 0.05 (before 0.019, now 0.017), and two renders give identical pixels.
- Near and lens detail: mean absolute Laplacian above 3 near and 1.5 on the lens. Before this pass it was 0.88 and
  0.40, a flat crust.
- Light response: swapping the sun's azimuth at equal elevation changes the near image by more than 1.5 grey levels
  (before 0.16). A flat crust looks the same under both suns.
- Shimmer: under a 0.35-pixel motion, the image changes by less than 1.6 times what its gradient predicts. Central
  differences underestimate fine detail, so resolved detail sits near 1.3.
- Zoom: across 25 steps of 5 % zoom, no step differs from its rescaled predecessor by much more than the typical
  step. Popping windows would show up here.

The pass was also checked against renders of a consuming game's real stage (surface and chase lenses over a lava
world). Those local fixtures are not part of the repository.
