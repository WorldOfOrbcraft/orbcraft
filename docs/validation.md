# Foundation validation — 2026-11-25

Current scope: planetary canvas, projections, terrain, camera and interaction.

Verified on Windows, Node 24.14.1:

- TypeScript type checking passed.
- 17 unit tests passed: projection matrix and anchored zoom, globe clipping,
  configured zoom bounds, legacy camera ordering, radius-dependent distances,
  terrain interpolation/coverage/noData, connected ocean, coastline codec,
  source geometry preservation and worker stale-frame/coalescing lifecycle.
- Library ES modules, type declarations, terrain worker and demo production build passed.
- 4 Chromium interaction tests passed: redraw while dragging before release,
  all five projections, keyboard pan, wheel zoom, terrain toggle and water level,
  mobile width, surface selection, native two-finger pinch, and built-library
  consumer loading the emitted worker.

Command: `rtk proxy powershell -NoProfile -File scripts/verify.ps1`.
Playwright's owned test server was stopped on completion.

The built-consumer test initially exposed an absolute `/assets/` worker URL.
The library now builds with a relative base; the same consumer test passed.

Limits: Chromium tested, not Firefox/WebKit or mobile hardware. No production
deployment, npm publication, Homo/Evo dependency replacement, 3D displacement,
streaming terrain tiles or scientific reconstruction validation is claimed.
