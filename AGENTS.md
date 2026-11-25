# Orbcraft

Use rtk for shell commands. This repository owns the shared planetary canvas.
Keep core independent of React, application databases and Earth datasets.
Coordinates are body-fixed east-positive longitude and north-positive latitude
in degrees; distances and elevations use metres. Planet radii are explicit.
Preserve source data; display simplification must not mutate inputs.
Changes to Homo/Evo/Solar require reconciling their active writer and work first.
Current user scope includes modular, composable render backends, GPU layers,
terrain/data adapters, editing, world packs and simulation. Keep capability
declarations honest: an optional adapter is not proof of a working integration.
Scientific data, authored settings and illustrative simulations remain distinct.
Run npm run check and focused interaction tests after foundation changes.
