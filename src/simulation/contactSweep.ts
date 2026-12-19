// 0.35: the two shortcuts of the collision kernel's contact work (collisions.ts). `min`: from how many solid slots the
// start of a step finds its contacts by a sweep over swept boxes (`startContacts`) instead of testing every pair; below
// 32 solids the sweep does not pay for itself. `square`: `separate` passes over a pair whose squared distance
// exceeds R² without the `Math.hypot` that would only confirm it. Internal: not exported by any entry point. Tests set
// `min` to 2 and Infinity, and `square` to false, to compare the paths bit for bit.
export const contactSweep = {min: 32, square: true}
