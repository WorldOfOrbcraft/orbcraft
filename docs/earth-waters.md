# Water on the modern Earth

Use the measured bed, a water volume model and a reflectance mask independently. This separation lets sediment-laden shelf water reflect light and keeps sub-sea deserts dry in the simulation. A water classification carries no depth.

## Initialize a field

```ts
import {earthForceWaters} from '@dajiaohuang/orbcraft/solar/surface'
import {createAdvectedForces, reduceForceBed} from '@dajiaohuang/orbcraft/simulation/forces'

const width = 512
const elevation = reduceForceBed(overview, 1024, 512, 1024 / width)
const waters = earthForceWaters(elevation)
if (!waters) throw Error('Supply anchors for this elevation product')
const field = createAdvectedForces({width, height: width / 2, elevation, ...waters})
```

The two known 1024 × 512 overviews use [NOAA ETOPO 2022](https://doi.org/10.25921/fd45-gt74). Heights are in metres relative to EGM2008. The site and the Solar pack round some samples differently. A fingerprint recognizes their 2 × 2 or 4 × 4 equal-weight reductions. The input files have separate cryptographic checksums. An unrelated, edited or differently resampled grid gets no automatic preset. A host can still supply its own anchors. Keep the returned configuration read-only.

### Ocean

For each negative four-connected component on each actual reduced bed, choose the cell with the largest mean ocean fraction. Break ties by greater depth. A component qualifies if at least one cell has 25% ocean coverage. This threshold is a display-model choice that retains narrow marine inlets. The input is the 21600 × 10800 **ocean** mask in the [NASA BMNG archive](https://web.archive.org/web/20240509231232/https://neo.gsfc.nasa.gov/archive/bluemarble/bmng/landmask/). The generator integrates the published fractions over the exact overlaps in longitude and latitude. Latitude weighting within a cell is omitted. Source data and bed heights are unchanged.

The grid splits even major seas at narrow straits. Separate anchors keep the Black Sea, Red Sea and Baltic filled. Each marine component starts at 0 m. The 256 × 128 bed has 22 components with 21,562 marine cells. The 512 × 256 bed has 50 with 86,205 cells on the site or 86,207 in the Solar pack. A marine pixel over a nonnegative mean bed cannot hold initial water. The coarse grid can still join channels across unresolved barriers or isolate bays. Component membership cannot resolve individual ports, ice shelves or dykes.

### Closed lakes

| Body | Reference | Cells at 256 × 128 | Cells at 512 × 256 |
| --- | --- | --- | --- |
| Caspian | −29 m, rounded from [Kazhydromet observations for January–March 2024](https://www.kazhydromet.kz/en/post/2603) | 18 | 75 |
| Superior | 183.2 m, [NOAA / Canadian Great Lakes low-water datum, IGLD 1985](https://www.co-ops.nos.noaa.gov/publications/Establishment_of_International_Great_Lakes_Datum_1985.pdf#page=45) | omitted | 17 |
| Michigan and Huron | 176 m, same low-water datum, one anchor per lobe | omitted | 25 |

These levels are indicative. No precise vertical transformation from the Caspian or Great Lakes gauge datum to EGM2008 is applied. Observations, chart datums and the colour photograph have different dates. The northern Caspian is especially sensitive to a few metres of level change. At 256 columns, the low divide between Superior and Michigan–Huron disappears. At 512 columns, the Mackinac connection breaks at the low-water datum. Smaller or poorly resolved lake floors, including Erie, Ontario, the Dead Sea and Baikal, have no assigned volume here. A visible water pixel may therefore have no modeled water column.

### After initialization

`waterDatumM` stores the fixed reference in each cell. It defaults to zero, uses the lake level in a seeded basin and the initial ground height in isolated dry negative cells. Wet surface elevation is `max(groundElevationM, waterDatumM) + wave`. The solver keeps the bed in the common vertical coordinate, initializes positive depth once, and uses free-surface gradients for all subsequent flow. A cut through a sill or overtopping can flood land. No imposed lake level replenishes lost water. A reset recreates the initial volume. The worker sends the reference array once per new field. GPU and software renderers use the same level gradients, breaking fraction and wetness threshold of 1 cm.

## Static reflection coverage

The optional Solar water levels use the separate NASA Earth Observatory / Goddard BMNG **water** mask including inland waters. See the [manual, section 1.5](https://web.archive.org/web/20211123051000id_/https://neo.gsfc.nasa.gov/archive/bluemarble/bmng/readme.pdf#page=3) and the pack's Earth evidence. Coverage is an unsigned byte per cell from dry (0) to water (255). The raster begins at the north-west corner, with samples at cell centres. The mask is static and may disagree with the image date, especially around receding lakes and dry basins. The original also has polar and date-line artefacts. `readSolarWaterMask` verifies both compressed and decoded bytes when both pins are present. The catalogue reader admits only exact matching widths. Older catalogues may omit this layer.

## Reproduce

Place the [archived NASA ocean mask](https://web.archive.org/web/20240509231232id_/https://neo.gsfc.nasa.gov/archive/bluemarble/bmng/landmask/world.oceanmask.21600x10800.png) and the site overview on disk. Pass their paths to the generator. It uses Python with NumPy and Pillow for the raster integral. The generator verifies all three input SHA-256 values before publishing. Use `--write` to regenerate the anchor table.

```sh
rtk proxy bun tools/solar/earthOceanSeeds.ts path/to/world.oceanmask.21600x10800.png path/to/overview.i16
rtk proxy bun test tests/unit/earth-waters.spec.ts tests/unit/force-ocean.spec.ts tests/unit/solar-water.spec.ts
```
