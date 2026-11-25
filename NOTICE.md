# Source attribution

Orbcraft is the shared planetary canvas extracted from the user's Homo and Evo
projects. Evo-derived source retains the MIT copyright in LICENSE.
Exact copied inputs and SHA-256 values are in docs/extraction.json.

- Homo source head inspected: 80ff2ee7f15ac21e2761d1377d472884863ecee7.
- Evo source head inspected: a521e67bce22bc4a1eddb0d459895028c2d3d7d7.
- Camera/projection implementation adapts Homo shared/map.ts and Evo
  src/utils/mapProjection.ts to named camera fields and configurable limits.
- Other extracted foundation modules are individually identified in the manifest.

Evo had unrelated work in progress during extraction; source hashes, rather
than the commit alone, identify the copied inputs. The extractor never writes
to either original repository. Planetary datasets are not included or relicensed.

The Pelagos demo terrain is a procedural mathematical example. It does not
represent Earth, an observed planet, or a published geological reconstruction.
