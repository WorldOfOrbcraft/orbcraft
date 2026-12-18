# Paleo epoch tools

Builds and verifies `public/packs/paleo/epochs` (format and limits: that directory's `README.md`).

* `build.py` – needs numpy and netCDF4. Reads the pinned Scotese ZIP from
  `.local/paleo/epochs/raw/` and Homo's verified PaleoMIST ZIP (read-only). Checks the
  Scotese archive size, sha256 and md5, Evo's per-frame locks, and Homo's published
  assets before writing the manifest, provenance and level files. Scratch, extracted
  NetCDFs, logs and receipts stay in `.local/paleo/epochs/`.
* `verify.py` – without flags it needs only the public files. `--sources` compares
  every cell of every level with the original archives, Evo's decoded hashes and
  Homo's assets.

Run both as `rtk proxy python -I <script>` from the repository root.
