# Relation graph labels

Long captions in a radial graph can overlap near the top and bottom. The layout keeps labels readable while preserving node order and the original relationships.

`RelationGraph` from `@dajiaohuang/orbcraft/react/graph` still places the nodes on the caller's circle. Exact top and bottom nodes get centred captions outside the circle. Side labels stay attached to their own node. When a side caption would cover a node or another caption, the layout picks the nearest free vertical position and uses a small leader for shifted labels. Multiple lines and a fitted SVG view box keep long captions in the drawing at either side of the circle. Dense rings reduce the marker size when there is little spacing between nodes.

`labelLength` still governs ellipsizing. Set `labelLength={0}` to show the entire name across as many lines as it needs. Every linked node has its full name and relation as its accessible name and keeps its original Tab order and Enter action. Node captions and circles take precedence over optional `edgeLabels` when space is tight. The full relation is still available in the linked node's accessible name and tooltip.

The whole reserved label box is clickable, including spaces between rows. Decorative leaders ignore pointer events. The browser fixture checks keyboard navigation and clicks every label at phone width.

Layout uses estimated widths for the library's 11 px SVG text, with separate allowances for CJK and wide Latin glyphs. It can run during server rendering before fonts load. Custom fonts or styles that substantially increase font size or glyph width can exceed those estimates.

Run `rtk bun test tests/unit/graph-0280.spec.ts tests/unit/ui-0270.spec.ts tests/unit/shaking-0270-ui.spec.ts` for deterministic geometry, server markup, and bundle isolation. `tests/browser/graph-0280.spec.ts` checks actual rendered boxes and keyboard navigation on the 24-node multilingual fixture.

Labels are part of the drawing, so long names also make the whole graph smaller on screen. `minLabelPx` keeps them at a minimum size; see [ui-0300](ui-0300.md).
