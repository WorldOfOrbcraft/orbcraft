#!/usr/bin/env bash
# Download the original JRC GSW inputs for the Aral pack into .local/paleo/aral/raw/
# (never into public/). The JRC FTP is slow (1-3 min latency per request) and
# sometimes answers 503, so each file is retried. Files are kept only if they
# start with a TIFF byte-order mark; build.py records their SHA-256.
#
#   rtk bash tools/paleo/aral/fetch.sh            # all stage years + max extent
#   rtk bash tools/paleo/aral/fetch.sh 2014 1989  # chosen years only
set -u
ROOT=$(cd "$(dirname "$0")/../../.." && pwd)
RAW=$ROOT/.local/paleo/aral/raw
B=https://jeodpp.jrc.ec.europa.eu/ftp/jrc-opendata/GSWE/YearlyClassification/VER5-0/tiles
X=https://storage.googleapis.com/global-surface-water/downloads2021/extent
YEARS=${*:-1989 2000 2006 2009 2014 2018 2021}
get() { # url file
  for i in 1 2 3 4 5 6 7 8; do
    [ -s "$2" ] && return 0
    curl -s -m 1500 -o "$2.part" "$1" -w "$(basename "$2") try$i %{http_code} %{size_download} B %{time_total} s\n"
    if [ -s "$2.part" ] && head -c 2 "$2.part" | grep -q "II"; then mv "$2.part" "$2"; else rm -f "$2.part"; sleep 5; fi
  done
  echo "FAILED $1" >&2; return 1
}
mkdir -p "$RAW/jrc" "$RAW/extent"
for t in 50E 60E; do get "$X/extent_${t}_50Nv1_4_2021.tif" "$RAW/extent/extent_${t}_50Nv1_4_2021.tif"; done
for y in $YEARS; do for t in 0000120000-0000920000 0000120000-0000960000; do
  sep=-; [ "$y" -ge 2021 ] && sep=_   # JRC naming changes for 2021
  f=yearlyClassification$y$sep$t.tif
  get "$B/yearlyClassification$y/$f" "$RAW/jrc/$f"
done; done
curl -s -m 600 -o "$RAW/copyright.txt" https://jeodpp.jrc.ec.europa.eu/ftp/jrc-opendata/GSWE/YearlyClassification/copyright.txt || true
