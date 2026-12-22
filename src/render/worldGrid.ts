// The standard ten-degree grid in paint order. Major meridians approach
// the poles, minor ones end at 80 degrees. Offset the ends to avoid seams.
let cached: GeoJSON.MultiLineString | undefined
export function worldGrid(): GeoJSON.MultiLineString {
  if (cached) return cached
  const coordinates: GeoJSON.Position[][] = []
  function meridian(lon: number, limit: number) {
    coordinates.push([[lon, -limit], [lon, 90 - limit], [lon, limit]])
  }
  function parallel(lat: number) {
    const line: GeoJSON.Position[] = []
    for (let lon = -180; lon <= 180; lon += 2.5) line.push([lon, lat])
    coordinates.push(line)
  }
  for (let lon = -180; lon < 180; lon += 90) meridian(lon, 90 - 1e-6)
  parallel(0)
  for (let lon = -170; lon < 180; lon += 10) if (lon % 90) meridian(lon, 80 + 1e-6)
  for (let lat = -80; lat <= 80; lat += 10) if (lat) parallel(lat)
  return cached = {type: 'MultiLineString', coordinates}
}
