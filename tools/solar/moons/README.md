# Galilean and Saturnian moon basemaps

This tool downloads official global mosaics for Io, Europa, Ganymede, Callisto,
Mimas, Enceladus, Tethys, Dione, Rhea, Titan and Iapetus, and regrids them to
one global grid. The output is intermediate data for Orbcraft's Solar assets.
It is not a published package.

## Sources and licence

Every image comes from the USGS Astrogeology Science Center map archive. The
archive's download links, `planetarymaps.usgs.gov/mosaic/...`, redirect to the
`asc-pds-services` S3 bucket. The FGDC records under `mosaic/FGDC_metadata/`
mark most of these products `Public domain`, with "Please cite authors". The
underlying images are NASA mission data, from Galileo SSI, Voyager and
Cassini ISS. The licence reference for each output is the
[USGS copyright and credits policy](https://www.usgs.gov/information-policy-statements/copyrights-and-credits).
Keep the `credit` line from each JSON next to any display of the image.

The Mimas map comes from a zip in the USGS archive that holds the DLR Cassini
basemap dated 2017-06-30. It is the same map NASA released as PIA17214, credited
NASA/JPL-Caltech/Space Science Institute. The zip has no FGDC record or md5, so
its integrity rests on the recorded sha256 alone.

| id | NAIF | USGS product | Source grid | Colour |
| --- | --- | --- | --- | --- |
| io | 501 | Io GalileoSSI-Voyager Global Mosaic ClrMerge 1 km | 11445×5723 | enhanced false colour |
| europa | 502 | Europa Voyager-GalileoSSI global mosaic 500 m | 19631×9816 | monochrome |
| ganymede | 503 | Ganymede Voyager-GalileoSSI Global ClrMosaic 1435 m | 11520×5760 | colour, filters not documented |
| callisto | 504 | Callisto Voyager-GalileoSSI global mosaic 1 km | 15138×7569 | monochrome |
| mimas | 601 | DLR Cassini basemap (PIA17214) | 5760×2880 | monochrome |
| enceladus | 602 | Enceladus Cassini mosaic global 110 m | 14401×7201 | monochrome |
| tethys | 603 | Tethys Cassini mosaic global 293 m | 11520×5760 | monochrome |
| dione | 604 | Dione Cassini-Voyager mosaic global 154 m | 23040×11520 | monochrome |
| rhea | 605 | Rhea Cassini-Voyager mosaic global 417 m | 11520×5760 | monochrome |
| titan | 606 | Titan ISS P19658 Mosaic Global 4 km | 4040×2020 | 938 nm near-infrared |
| iapetus | 608 | Iapetus Cassini-Voyager mosaic global 783 m | 5760×2880 | monochrome |

The archive has no global equirectangular image map for Hyperion (607), Phoebe
(609) or the small ring moons, so they are left out.

The archive also has a Titan ISS 450 m mosaic, but it covers only 65° S to 45° N.
It is not used, because the output must be global and gaps must not be filled
from another product.

## Reproducing

Run from the Orbcraft checkout root:

```sh
rtk uv run --with rasterio --with scipy --with pillow python -I tools/solar/moons/moons.py fetch
rtk uv run --with rasterio --with scipy --with pillow python -I tools/solar/moons/moons.py build
rtk uv run --with rasterio --with scipy --with pillow python -I tools/solar/moons/moons.py verify
```

To process selected moons only, add their ids after the command, for example
`build titan mimas`. The downloads total about 1.3 GB.

The tool writes these files:

- `.local/solar-source/moons/raw/<id>/` holds the untouched download and its
  PDS3 label. It also holds the IAU Gazetteer centre-point KMZ for that body,
  and `fetch.json`, which records the size, the sha256 and, when USGS publishes
  one, the verified md5.
- `.local/solar-source/moons/<id>.png` is the regridded image.
- `.local/solar-source/moons/<id>.json` is
  `{id, naif, name, color:{file,width,height,sourceUrl,downloadUrl,sha256,credit,licenseUrl,description}}`.
  Its `sha256` is the hash of the raw download.
- `.local/solar-source/moons/check/` holds a `<id>.stats.json` with source
  geometry and coverage for each moon. It also holds a 2048-pixel
  `<id>.gazetteer.jpg` with IAU feature centres drawn on the map.

## Grid convention and checks

The output is 2:1 equirectangular. Pixel centres run from longitude −180 in the
west to +180 in the east, with east positive. Rows run from latitude +90 in the
north to −90 in the south, planetocentric, on each product's sphere. The output
width is the smaller of 4096 and the source's columns per 360°, rounded down to
an even number. A source is never enlarged, so Titan stays 4040×2020.

Many PDS3 labels declare `POSITIVE_LONGITUDE_DIRECTION = WEST`. That only
changes how longitude is written: every product is a normal map with east to
the right. The tool reads the longitude of the left edge from the GeoTIFF
transform and the central meridian of the CRS. It stops unless that edge equals
the value derived from the label's `WESTERNMOST_LONGITUDE`, which is recorded as
`expectedLeftEdgeEast` in `sources.json`. It then rolls the map so the seam sits
at ±180°.

Each output pixel is the area-weighted mean of the source pixels it covers. The
weights are exact interval overlaps, periodic in longitude. This handles a
half-pixel offset, as in Europa's odd width, and a duplicated seam column, as in
Enceladus. A source pixel whose bands are all 0 counts as no-data, which
matches the GeoTIFF nodata value of 0. An output pixel with less than half of
its area covered becomes transparent: the PNG gains an alpha channel. Nothing is
filled, and the tool changes no contrast, colour or sharpness.

The `verify` command draws the largest IAU features on the map, such as craters,
paterae, maculae and regiones. Compare each marker with the feature under it.
These checks were run on the images listed above. Herschel on Mimas, Menrva on
Titan, Engelier on Iapetus and Loki Patera on Io each sit on their markers. That
confirms east-positive longitude and the seam position. The `verify` command
also prints the mean brightness difference across the ±180° seam beside the
mean difference between neighbouring columns.

## Known source defects

These defects come from the published products and are left in place. Each
JSON `description` repeats the defects for its moon.

- Tethys and Rhea: the source's own ±180° edge is a mosaic boundary with a
  brightness and texture mismatch. Testing shifts of up to ±6 columns gave no
  better match, so it is not a georeferencing offset. Iapetus has a milder
  mismatch at the same seam.
- Ganymede: source columns from 0 to 0.06° E are partly no-data and brighter
  than their neighbours. The output column at 0° E shows a faint line.
- Europa has no data south of about 84° S. Callisto has polar no-data areas.
  Many polar regions on every body are smeared, low-resolution fill.
- Titan's 938 nm mosaic has visible tile boundaries and very smooth areas, for
  example near 50–70° N between 40° W and 25° E.
- The Saturnian mosaics have a strongly contrast-enhanced, high-pass
  appearance as published. Their brightness is not albedo.
- Mimas is credited to NASA (PIA17214), so its `licenseUrl` points to NASA's
  media usage guidelines rather than the USGS policy.
