# Terrain brush input

`paintTerrain` and `TerrainStroke.paint` require a finite positive radius and a finite nonnegative strength, in metres. Flatten accepts a finite target elevation; when omitted, the target is zero. Invalid brush settings throw before changing the grid or the current stroke preview. Zero strength is valid and makes no change.
