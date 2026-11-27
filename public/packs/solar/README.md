# Solar System atlas v1.0.0

English · [简体中文](locales/zh-Hans/README.md) · [Español](locales/es/README.md) · [日本語](locales/ja/README.md)

This pack covers the eight planets and the Moon. Open any *.orbcraft.json file in Studio using Save & Load → Open Project. These are Orbcraft 0.6.0 WorldProject files, based on commit ce6159a2d1bdbbccd7fc091c9200c180c9eafe15. The [catalog](catalog.json) records sources and uncertainties. The four *.gas.json files are inputs to parseGasSettings in @dajiaohuang/orbcraft/procedural for hosts using createGasPlanet. Studio project import does not apply them automatically.

The [JPL planetary physical parameters table](https://ssd.jpl.nasa.gov/planets/phys_par.html) gives volume-equivalent mean radii. The eight planet rows use reference D (Archinal et al. 2018, IAU/IAG 2015 report). The Moon uses the mean radius and sigma in the [JPL satellite physical parameters table](https://ssd.jpl.nasa.gov/sats/phys_par/), radius reference 1. Both tables leave the applicable epoch unspecified. The retrieval date, 2026-11-26, identifies the snapshot. Uncertainties are converted to metres from the reported ± values without assuming a confidence level. The pack reproduces numeric facts only. Papers and images may carry their own rights and the JPL site is not designated CC0 here. [NASA media guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) cover NASA media and insignia. Third-party rights require separate checks. The pack contains no NASA media or insignia.

The radius field planet.radiusM uses metres. The catalog and project notes record uncertainty. Coordinates are body-fixed degrees, with east and north positive and global bounds [-180, -90, 180, 90]. The projects have no geographic features. The default camera at 0°/0° is for viewing only. The 2×2 all-null grid indicates zero elevation coverage. Mean-radius spheres omit flattening and do not imply solid surfaces on giants. The pack provides no real surfaces, textures, orbits, stars, other moons, or applicable position or orientation epochs. The gas presets and seeds are original visual illustrations without observational or historical calibration. Colors, rings, and weather are unfitted. Uranus and Neptune differ only by seed. The presets do not encode retrieved physical parameters or historical states.

The original nine projects were loaded through the Studio file input, and the original four gas settings were checked through the procedural parser from the same source revision.

English files live at the pack root. Other languages use `locales/<BCP47>/` with the same filenames. Resolve catalog project links relative to the catalog file. Use name for display and nameZh for the original Simplified Chinese label.

Name references: [NASA planets](https://science.nasa.gov/solar-system/planets/) and [NASA Moon](https://science.nasa.gov/moon/).

[Full physical parameter atlas](physical-parameters/README.md)

[Solar source inventory](inventory/index.html)
