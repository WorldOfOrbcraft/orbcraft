# Installed package checks

Run `rtk proxy powershell -NoProfile -File scripts/build.ps1` followed by `rtk proxy node scripts/package-test.mjs`. The package check copies the built artifacts and package files to a temporary directory, creates the tarball, and installs it in three independent consumers. It prints the workspace path and installed footprint.

| Check | Coverage |
| --- | --- |
| Core-only install | npm installs the tarball without renderer or data-adapter peers. Strict NodeNext resolves the core and selected types. Node ESM uses projections and sampling and imports the editor, simulation, worlds, data and lazy bridge entries. |
| One bridge | A Vite consumer installs only MapLibre and the tarball, then builds the MapLibre bridge entry. |
| Strict TypeScript NodeNext | Root and all typed subpaths compile from the installed declarations without `skipLibCheck`, including the gas renderer's Three.js host lifecycle. |
| Node ESM | Each manifest import resolves to a real file inside the installed package and exports an API. |
| Public API | Camera adaptation and projection, terrain interpolation, and procedural gas settings and object lifecycle. |
| Simulation asset | The installed public simulation entry starts its bundled worker and checks the result of one diffusion step. Node worker threads supply the browser-style message interface. |

The installed-package checks exercise module resolution and runtime packaging. Browser rendering, GPU passes and browser worker integration are exercised separately by the browser suite.

## Installation footprint

Fresh Windows npm 11.11.0 consumers measured the following file sizes. MB is decimal, and the counts include transitive packages. Install size excludes npm's lock metadata and filesystem allocation overhead.

| Consumer | Dependency packages | Dependencies | Total installed |
| --- | --- | --- | --- |
| Previous default policy | 151 | 368.01 MB | 369.01 MB |
| Core only | 7 | 0.59 MB | 1.59 MB |
| Core with MapLibre | 30 | 41.30 MB | 42.29 MB |
| Full host | 152 | 341.26 MB | 342.26 MB |

The tested package was a 0.335 MB tarball and expanded to about 1.00 MB. The previous-policy row uses the same build with the former required-dependency set. That install resolved a second Three version for iTowns. The full host explicitly installs and tests each feature dependency, including React and its declarations, and applies the documented host npm override for iTowns.
