# Rebuild shelf histories

Use Python 3.11+, NumPy and Pillow in the repository root.

```sh
rtk proxy python -I -X utf8 tools/paleo/shelves/shelves.py build --sources
rtk proxy python -I -X utf8 tools/paleo/shelves/shelves.py verify
```

The build fetches the [SLW140 mosaic](https://doi.org/10.21942/uva.20029220.v1) if absent. Pass `--zip path/to/SLW_mosaic.zip` to use a local copy. A SHA-256 check locks the archive before decoding. The second command runs offline. Adding `--sources` checks all 224,857,800 regional cell times directly against the 53 original TIFFs, including wraparound and the uncovered columns.

Edit [regions.json](regions.json) for degree-aligned windows. Keep the eastern bound greater than the western bound even across the date line. See the [encoding, source and licence](../../../public/packs/paleo/shelves/README.md).
