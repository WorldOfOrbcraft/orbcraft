# Hex assembly geometry

Use `createHexAssembly(grid, {weight, radius, pitchScale})` from `@dajiaohuang/orbcraft/content/hexAssembly` with a grid from `hexLattice`. Cells can carry any caller-owned data. Supply pure accessors for positive finite weight and radius, plus safe integer `gx` and `gy` coordinates.

- `adjacent(cells, target)` checks whether the target shares an edge with an occupied cell.
- `connected(cells)` checks whether each occupied coordinate belongs to one edge-connected component. Empty lists and duplicate coordinates return false.
- `openSlots(cells)` returns unique, unoccupied neighbours around all components. An empty list has no finite perimeter.
- `centre(cells)` returns the weighted centre in scaled lattice coordinates. `layout(cells)` returns total weight as `mass`, the enclosing radius, and offsets from that centre in input order. With a unit lattice, spacing scales with the largest input radius multiplied by `pitchScale`.

`createHexAssemblyTransform(angle, scale)` precomputes the coefficients for rotating and scaling the offsets of one body. Angles are radians in the same plane as the lattice. Add the desired world translation to the transformed offsets.

The assembly retains computed geometry and topology in a weak cache keyed by the cell array. Warm calls scan coordinate, weight, and radius values to detect mutations in place. Reordering, adding or removing cells also invalidates the cached result. Unchanged layout and perimeter queries reuse the same frozen output objects. Use one assembly instance and keep array identities across frames to benefit from the cache.
