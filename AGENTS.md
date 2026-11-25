# Orbcraft

Use rtk for shell commands. This repository owns the shared planetary canvas.
Keep core independent of React, application databases and Earth datasets.
Coordinates are body-fixed east-positive longitude and north-positive latitude
in degrees; distances and elevations use metres. Planet radii are explicit.
Preserve source data; display simplification must not mutate inputs.
Changes to Homo/Evo/Solar require reconciling their active writer and work first.
Current scope: foundation only. World packs, editors and plate simulation are
future work, not implemented features. Do not introduce them into this increment.
Run npm run check and focused interaction tests after foundation changes.
