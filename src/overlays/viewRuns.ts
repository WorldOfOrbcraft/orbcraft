/**
 * Internal to `viewGeometry`, and exported from no entry: whether a view of a sphere judges runs
 * of stretches of a line, whole lines and groups of lines of a geometry of several as one before
 * it judges their stretches one by one, and how many stretches and lines it has left out that
 * way. Tests turn it off to compare with the stretches judged one by one, and read the counts
 * to see that the runs are judged at all.
 */
export const viewRuns = {on: true, stretches: 0, lines: 0}
