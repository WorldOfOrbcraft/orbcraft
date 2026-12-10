/**
 * Internal to `viewGeometry`, and exported from no entry: whether a view of a sphere judges runs
 * of stretches of a line, whole lines and groups of lines of a geometry of several as one before
 * it judges their stretches one by one, and how many stretches and lines it has left out that
 * way; and whether a view that shows most of the sphere gives lines to d3 as they are
 * (`LINES_WHOLE_FROM`), and how many views have done so. Tests turn them off to compare with the
 * stretches judged one by one, and read the counts to see that the runs and the rule are used.
 */
export const viewRuns = {on: true, stretches: 0, lines: 0, whole: true, wholeViews: 0}
