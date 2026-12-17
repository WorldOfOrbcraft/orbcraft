# Separate graticule edge labels

Use `edges: 'split'` when a viewport edge should carry only one kind of graticule label. Meridian labels use the bottom and top. Parallel labels use the left and right. Set `extent` to generate candidates at canvas crossings. Labels can also fall back to positions along the line.

```ts
labels.graticule(lines, projection, {
  measure,
  extent: [[0, 0], [width, height]],
  edges: 'split',
})
```

The same option works directly with `graticuleLabelRequests`. A chart that needs individual edge preferences can pass lists such as `edges: {meridian: ['top'], parallel: ['left', 'right']}`. This option governs the canvas edges. For labels on a projection's own clipped rim, use the separate `rim` option.
