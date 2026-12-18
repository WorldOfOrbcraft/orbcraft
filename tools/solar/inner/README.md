# Solar inner bodies: Mercury and Venus measured base maps

Reproducible fetch and transform for the shared high-precision Solar base maps of
Mercury and Venus. Source data are NASA mission products (MESSENGER, Magellan)
published as global GeoTIFFs by the USGS Astrogeology Science Center (Astropedia).
This tool only writes under `.local/solar-source/inner/` (git-ignored). Wiring the
results into Orbcraft is a separate step.

```sh
rtk uv run tools/solar/inner/build_inner.py fetch  [mercury venus]   # download + sha256 (resumable)
rtk uv run tools/solar/inner/build_inner.py build  [mercury venus]   # transform -> <id>.png, <id>.coverage.png, <id>.nodata.json, <id>.i16, <id>.json (--layers color|elevation)
rtk uv run tools/solar/inner/build_inner.py verify [mercury venus]   # sizes, JSON, re-hash sources
```

`uv` resolves `rasterio`, `numpy` and `pillow` from the script header (PEP 723).
`--root DIR` replaces `.local/solar-source/inner`. About 1.6 GB of downloads,
about 2 minutes to build on a desktop (peak RAM a few GB).

## Layout under `.local/solar-source/inner/`

| Path | Content |
| --- | --- |
| `raw/<body>/*.tif` and `*.sha256` | untouched downloads and their SHA-256 |
| `labels/`, `pages/` | PDS3 labels and Astropedia record pages kept as provenance |
| `mercury.png`, `venus.png` | normalised colour / SAR image, 8192×4096, lossless; no data is exactly 0, observed pixels are ≥ 1 |
| `mercury.coverage.png`, `venus.coverage.png` | 8-bit L observation mask, 255 = at least half of the output pixel's footprint had data, 0 = no data |
| `mercury.nodata.json`, `venus.nodata.json` | the source GeoTIFF's GDAL_NODATA tag, compression, source no-data counts and the rule used |
| `mercury.i16`, `venus.i16` | normalised elevation, little-endian Int16 metres, 8192×4096, no data = -32768 |
| `mercury.json`, `venus.json` | `{id, naif, name, color?, elevation?}` metadata (`build --layers color` rewrites only the colour entry), each layer carries `file, width, height, sourceUrl, downloadUrl, sha256, credit, licenseUrl, description` and elevation also `datum` |

`sha256` in the JSON is the hash of the downloaded source file, not of the output.

## Normalised grid

- 2:1, pixel **edges** at west -180, east 180, north 90, south -90 (pixel centres are
  half a pixel inside), longitude east positive, planetocentric latitude, row 0 north.
- Long side at most 8192. Sources are never enlarged; larger sources are reduced by
  exact area-weighted box averaging that ignores no-data cells (cells with less than 50 %
  valid support become no-data). Nothing is filled, inpainted or synthesised.
- Each source's georeference is checked in the script (full 2:1 globe, centred on its
  central meridian) before use.

## Sources, coordinates and terms

| Layer | Source (Astropedia record, GeoTIFF) | Native grid | Output | Notes |
| --- | --- | --- | --- | --- |
| Mercury colour | [MDIS Global Color Mosaic 665m v3](https://astrogeology.usgs.gov/search/map/mercury_messenger_mdis_global_color_mosaic_665m), `Mercury_MESSENGER_ClrMosaic_global_665m_v3.tif` (797 MB) | 23054×11527, 3×uint8, lon -180..180, R = 2440 km | `mercury.png` + `mercury.coverage.png` | 1000/750/430 nm in R/G/B. **Not natural colour.** 3.99 % of source pixels are no data by the uncompressed GeoTIFF's GDAL_NODATA = 0 (all three bands together, never only some); 3.98 % of the 8192 grid. Stored as lossless PNG (55 MB, local only) so no-data stays exactly 0; until 2026-12-17 it was JPEG q95, where no-data was only near-black and 1.3 M observed source pixels are ≤ 3 in every band, so no threshold could separate them. |
| Mercury elevation | [MESSENGER Global DEM 665m v2](https://astrogeology.usgs.gov/search/map/mercury_messenger_global_dem_665m), `Mercury_Messenger_USGS_DEM_Global_665m_v2.tif` (531 MB) | 23040×11520, Int16, lon **0..360** (GeoTIFF central meridian 180), R = 2439.4 km | `mercury.i16` | Rotated half a width to -180..180 (lossless). Photogrammetric (MDIS bundle adjustment, Becker et al.), **not MLA laser altimetry**; extremes (-10758/8968 m after downsampling) look artefact-driven. Full coverage. |
| Venus SAR | [Magellan C3-MDIR Global Mosaic 2025m](https://astrogeology.usgs.gov/search/map/venus_magellan_global_c3_mdir_mosaic_2025m), `Venus_Magellan_C3-MDIR_Global_Mosaic_2025m.tif` (176 MB) | 18775×9388, uint8, lon -180..180, R = 6051 km | `venus.png` | **Radar backscatter, not visible light.** 8.13 % of source pixels are no data by GDAL_NODATA = 0 (unmapped gaps, stripes, polar caps); kept as DN 0 and listed in `venus.coverage.png`. Source rows overhang 180° by 0.46 px; treated as edge-aligned. Venus's opaque atmosphere means no surface imaging in visible light exists. |
| Venus elevation | [Magellan Global Topography 4641m v02](https://astrogeology.usgs.gov/search/map/venus_magellan_global_topography_4641m), `Venus_Magellan_Topography_Global_4641m_v02.tif` (67 MB) | 8192×4096, Int16, lon -180..180, R = 6051 km | `venus.i16` | Native grid, copied without resampling. Radar altimetry (GTDR-SINUS.3;2, 1997); the non-gap-filled file, 8.3 % no-data, range -2951..11687 m. |

Elevation datum: metres above the reference **sphere** (Mercury 2439400 m, Venus
6051000 m, i.e. `radius = DN + 6051000` for Venus), not an ellipsoid or geoid.

Terms: the Astropedia records list access constraints as "public domain" (Mercury colour,
Venus SAR, Venus topography) or "None" (Mercury DEM) with "Please cite authors" as the use
constraint. NASA/PDS mission data and USGS-authored products are US-government
works and generally public domain; the USGS
[copyrights and credits](https://www.usgs.gov/information-policies-and-instructions/copyrights-and-credits)
page asks for credit to the source. `credit` in each JSON is the attribution to show.
Limitation: that USGS page returns 403 to scripted clients, so its current wording was not
machine-read here; confirm in a browser before wide redistribution.

## What was checked

- Re-downloading from scratch yields byte-identical files and hashes to the ones used.
- `verify` re-hashes the sources and checks dimensions, byte counts and JSON.
- Mercury colour shows Hokusai (57.5°N, 17°E) and Kuiper (11°S, 31°W) at the right places.
- DEM vs colour edge cross-correlation over longitude shifts peaks sharply at 0 (0.144 vs
  <0.04 elsewhere), confirming the 0..360 to -180..180 rotation. Venus elevation vs radar
  brightness correlation (0.33) is flat around 0 shift; Maxwell Montes and Aphrodite line up.

## Not done / limits

- The elevation grids are 8192×4096 (1.9 km/px at Mercury, 4.6 km native at Venus); the
  higher-resolution 166/256 ppd Mercury basemaps and 75 m Venus F-MIDR mosaics were not used.
- No monochrome Mercury basemap (BDR) or MD3/enhanced colour variants were added; one
  colour layer per body fits the JSON schema.
- Mercury colour and Venus SAR contain real gaps; no gap-filling or temporary colouring.
- The Astropedia record pages and PDS3 labels do not state a no-data value in prose; the GeoTIFF's own GDAL_NODATA tag is
  the only declaration, so the masks rest on it.
