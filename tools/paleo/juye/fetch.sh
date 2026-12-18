#!/usr/bin/env bash
# Download the original JRC GSW inputs for the East Juyan Lake pack into
# .local/paleo/juye/raw/ (never into public/). One 10° x 10° tile per year
# (100-110 E, 40-50 N, JRC offset 0000120000-0001120000) plus the GSW
# 1984-2021 maximum water extent tile. The JRC FTP is slow and sometimes
# answers 503, so each file is retried; a file is kept only if it starts with
# a little-endian TIFF mark. build.py records sizes and SHA-256.
#
#   rtk bash tools/paleo/juye/fetch.sh             # every year 1984-2021 (survey needs all)
#   rtk bash tools/paleo/juye/fetch.sh 1990 2002   # chosen years only
set -u
ROOT=$(cd "$(dirname "$0")/../../.." && pwd)
RAW=$ROOT/.local/paleo/juye/raw
B=https://jeodpp.jrc.ec.europa.eu/ftp/jrc-opendata/GSWE/YearlyClassification/VER5-0/tiles
X=https://storage.googleapis.com/global-surface-water/downloads2021/extent
T=0000120000-0001120000
YEARS=${*:-$(seq 1984 2021)}
PAR=${JUYE_FETCH_PARALLEL:-4}
get() { # url file
  for i in 1 2 3 4 5 6 7 8; do
    [ -s "$2" ] && return 0
    curl -s -m 1500 -o "$2.part" "$1" -w "$(basename "$2") try$i %{http_code} %{size_download} B %{time_total} s\n"
    if [ -s "$2.part" ] && [ "$(head -c 2 "$2.part")" = "II" ]; then mv "$2.part" "$2"; else rm -f "$2.part"; sleep 5; fi
  done
  echo "FAILED $1" >&2; return 1
}
export -f get
mkdir -p "$RAW/jrc" "$RAW/extent"
get "$X/extent_100E_50Nv1_4_2021.tif" "$RAW/extent/extent_100E_50Nv1_4_2021.tif"
for y in $YEARS; do
  sep=-; [ "$y" -ge 2021 ] && sep=_   # JRC naming changes for 2021
  f=yearlyClassification$y$sep$T.tif
  printf '%s %s\n' "$B/yearlyClassification$y/$f" "$RAW/jrc/$f"
done | xargs -P "$PAR" -n 2 bash -c 'get "$0" "$1"'
[ -s "$RAW/copyright.txt" ] || curl -s -m 600 -o "$RAW/copyright.txt" https://jeodpp.jrc.ec.europa.eu/ftp/jrc-opendata/GSWE/YearlyClassification/copyright.txt || true
# Monthly Water History (same VER5-0 release; 0 no data, 1 not water, 2 water)
# for the years whose annual stage claims dryness or first arrival. Used only
# to count valid observation months on the lake bed; never drawn.
#   JUYE_MONTHLY="1992 1996 2001 2002" rtk bash tools/paleo/juye/fetch.sh 1990
MB=https://jeodpp.jrc.ec.europa.eu/ftp/jrc-opendata/GSWE/MonthlyHistory/VER5-0/tiles
if [ -n "${JUYE_MONTHLY:-}" ]; then
  mkdir -p "$RAW/monthly"
  for y in $JUYE_MONTHLY; do for m in 01 02 03 04 05 06 07 08 09 10 11 12; do
    f=${y}_$m-$T.tif; remote=$f
    [ "$y" -ge 2021 ] && remote=$T.tif   # JRC drops the year_month prefix for 2021
    printf '%s %s\n' "$MB/$y/${y}_$m/$remote" "$RAW/monthly/$f"
  done; done | xargs -P "$PAR" -n 2 bash -c 'get "$0" "$1"'
fi
