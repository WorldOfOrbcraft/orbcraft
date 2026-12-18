# Reading a simulated surface

Use `readForceProbe` to inspect a single cell after applying a gesture, during a preview or after a replay.
The reader requires only the published fields. It works with or without a renderer.

```ts
import {createAdvectedForces, readForceProbe, formatForceProbe} from '@dajiaohuang/orbcraft/simulation/forces'

const field = createAdvectedForces({width: 256, height: 128, material: 'ocean'})
field.apply({kind: 'tsunami', lon: 179.8, lat: -18, radiusDeg: 4, strength: 1})
field.step(1 / 30)
const p = readForceProbe(field, -179.9, -18)
if (p) console.log(p.lon, p.lat, p.widthDeg, formatForceProbe(p, 'en'))
```

## Which values are read

Coordinates are east-positive longitude and north-positive latitude in degrees. Longitudes wrap and the
poles use the polar rows. A non-finite coordinate or a latitude outside ±90° returns `null`. The location
in the result is the centre of the containing cell. The result is a snapshot of numbers and labels.

| Reading | Meaning |
| --- | --- |
| `terrainChangeM` | Signed cumulative displacement of the model bed in metres |
| `depthM` | Column thickness, including any liquid too shallow to mark the cell wet |
| `levelChangeM` | Free surface relative to the higher of bed and local still level (default zero), in metres. Dry cells give `null`. Gas layers use equivalent height |
| `shore` | `flooded`, `exposed` or `null` relative to the supplied bed |
| `waterSpeedMps` | Depth-averaged horizontal speed at the centre of a wet water cell in m/s. Dry cells, other materials and frames without a velocity diagnostic give `null` |
| `windEastMps`, `windNorthMps`, `windSpeedMps` | Tangent components and their magnitude in m/s |
| `temperatureChangeK` | Signed anomaly in kelvins using the material's heat scale |
| `shakeMps` | Magnitude of the published ground velocity, clipped at 1 m/s |

The wet threshold is `WET_DEPTH_M` (0.01 m). A water column must exceed it for a level reading.
A cell can include both a beach and a hill. Sampling one cell avoids blending their heights with
neighbouring water. The displayed shoreline can still be finer because the renderer tests the water
surface against local topography. Keep surveyed elevation and simulated deformation in separate labels.

`formatForceProbe(p, 'zh' | 'en')` gives a compact display string. It hides changes that round to zero,
reports depth on newly flooded ground and marks saturated seismic readings with ≥. A blank string
indicates no visible change at the displayed precision or an invalid location. Use the numeric fields
for calculations. These are model outputs. Their spatial and time scales follow the
[force solver](planet-forces.md) and its [surface sources](surface-sources.md).
