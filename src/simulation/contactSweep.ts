// 0.35: the two shortcuts of the collision kernel's contact work (collisions.ts). `min`: from how many solid slots the
// start of a step finds its contacts by a sweep over swept boxes (`startContacts`) instead of testing every pair; below
// 32 solids the sweep does not pay for itself. `square`: `separate` passes over a pair whose squared distance
// exceeds R² without the `Math.hypot` that would only confirm it. Internal: not exported by any entry point. Tests set
// `min` to 2 and Infinity, and `square` to false, to compare the paths bit for bit.
// 0.38: from `min` solids on, `separate` first sweeps the solids along x for a pair its first pass would move, and
// returns at once when there is none (the usual case, since contacts are solved inside the drift); only then does the
// pass over every pair run, unchanged. `min: Infinity` turns this off too.
// 0.39: `cells`: from how many slots the step limit of a stepper run (`stepLimitSlots`) and the passes of `separate`
// take their pairs from a grid of cells instead of the loop over every pair (below it the loop is as fast). Tests set
// it to 2 and Infinity.
export const contactSweep = {min: 32, square: true, cells: 256}
