# JPL small-body physical parameters

[Browse the catalog](index.html) · [简体中文](README.zh-Hans.md) · [Machine-readable data](catalog.json)

This snapshot covers the 172 asteroid-class entries and two comets in Orbcraft’s Solar inventory. Open the HTML page locally or at `/packs/solar/sbdb/index.html`. Search by name, designation, or JPL SPK ID, and expand an entry to see the physical parameters and original response.

The catalog preserves every returned physical-parameter row, including the original value, units, 1σ uncertainty, reference, and notes when supplied. A dash indicates that JPL supplied no value for that column. “Not reported” lists fields seen elsewhere in this snapshot that SBDB did not provide for the selected body. This describes the database snapshot. A measurement may exist elsewhere. No missing measurements are estimated. Some returned parameters are modeled or assumed, as described in the source notes.

The UTC retrieval time is the time this snapshot was fetched. The original responses and timestamp receipts are in [raw/](raw/). The catalog records the registry source and SHA-256 digest. The registry designation and JPL SPK ID remain separate identifiers.

Identity is fixed by [identity.json](identity.json), not guessed from digits. Solar codes of the form 95xxxxxxx are binary-system codes, not MPC numbers. The two in this snapshot, 953031823 (1998 WW31) and 953092511 (2001 QW322), resolve through the reviewed SPK-IDs 50031846 and 50092534. An earlier version of this pack held the responses for 31823 Viete and 92511 (2000 NK20) under these codes; they were removed. The ledger in identity.json and `docs/sbdb-identity.md` give the cause and the evidence. One registry label, 120132, differs from SBDB’s own name and is listed there as well.

[NASA/JPL SBDB API documentation](https://ssd-api.jpl.nasa.gov/doc/sbdb.html) · [JPL API fair use](https://ssd-api.jpl.nasa.gov/doc/index.php)
