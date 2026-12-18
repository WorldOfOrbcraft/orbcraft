# NAIF body gravity

bodyGravity(naif) returns the exact NAIF kernel assignment for the
standard gravitational parameter GM, in cubic metres per second squared.
bodyGravities() returns all 114 immutable entries in numeric NAIF order.
GM_DE440 identifies the pinned source, its SHA-256, and its units.

```ts
import {bodyGravity} from '@dajiaohuang/orbcraft/geodesy/body-gravity'

const earth = bodyGravity(399)
const earthMoon = bodyGravity(3)
const moon = bodyGravity(301)
```

These queries refer to different SPICE entities. Earth (399) has
GM 3.9860043550702266e14 m^3/s^2, the Moon (301) has
4.9028001184575496e12 m^3/s^2, and the Earth-Moon system barycenter (3) has
4.0350323562548019e14 m^3/s^2. Use the system row when representing the
system as one object, and the individual rows for independently represented
bodies. Adding the system row to its separately represented masses would
double count them.

The lookup returns undefined for absent keys. It does not reconstruct
missing values from radii or use another body's GM. It also preserves
original minor-planet numberings. The seven-digit key 2000001 is Ceres in
the kernel. The newer 20000001 Ceres identifier is valid under the NAIF
numbering rules, but it is absent from this file and receives no alias.
For multibody systems, 20065803 is the Didymos system barycenter, 920065803
its primary, and 120065803 Dimorphos. The table also preserves provisional
system keys and their prefixed components, such as 53031823 and
153031823. A component's permanentNumber, when available, refers to
its primary's minor-planet number. [NAIF ID numbering conventions](https://naif.jpl.nasa.gov/pub/naif/toolkit_docs/C/req/naif_ids.html)

## Measurement scope

The source is the [NAIF generic gm_de440.tpc kernel](https://naif.jpl.nasa.gov/pub/naif/generic_kernels/pck/gm_de440.tpc),
dated 2022-12-14. Its name describes the distributed text kernel. The
publisher's header identifies 14 entries restored to DE440 ASTRO-VALUES
(IDs 1 through 10, 199, 299, 301, and 399). Entries outside that group use
the Horizons-derived content identified in the kernel, which includes
satellite solutions, small-body perturbers and system/component estimates.
The kernel does not provide a homogeneous uncertainty model. Decimal
digits are preserved in the conversion where possible, without treating
the number of written digits as measured precision. [DE440 and DE441 ephemerides](https://doi.org/10.3847/1538-3881/abd414)

- kernel-value identifies a normal assignment in the pinned file.
- kernel-zero identifies an explicit zero adopted in that model. Eight
  rows have this status, including Pluto's moon Styx (905) and Eris's
  moon Dysnomia (120136199). These zeroes are model values rather than
  physical mass estimates.
- system-assigned identifies a minor-planet primary whose assigned
  parameter equals the separate system value and whose listed companions
  all have kernel-zero values. Seven primaries match this configuration.
  The classification flags the allocation in the source and keeps the
  independent keys. Callers requiring measured individual parameters can
  exclude both model-status cases.

No supplemental satellite or minor-planet tables are included. Coverage
is the set of active kernel assignments, and it is smaller than a general
catalogue of known NAIF bodies.

## Reproduce the audit

    rtk proxy curl.exe -fLsS -o .local/gravity/gm_de440.tpc https://naif.jpl.nasa.gov/pub/naif/generic_kernels/pck/gm_de440.tpc
    rtk bun tools/audit/body-gravity.ts .local/gravity/gm_de440.tpc D:/repo/solar-clean/src/data/gm_de440.tpc
    rtk bun test tests/unit/body-gravity.spec.ts

The two verified copies obtained on 2026-12-17 were byte-identical and
each measured 12,406 bytes with SHA-256
924ddf4fb9ead9fe8a1aa55780bcabde40b09d00065d58226e24b68d8092f140.
Create the local destination directory before running the download.
The audit checks the pinned hash, parses every active data block,
moves the decimal exponent by nine before conversion to binary64, and
compares all exact IDs and values. It checks the informational
BODY000_GMLIST separately. The list includes 920512687 without assigning
a GM, and omits the two active assignments 617 and 920612687.
The module follows the active assignments. [Pinned NAIF kernel](https://naif.jpl.nasa.gov/pub/naif/generic_kernels/pck/gm_de440.tpc)
