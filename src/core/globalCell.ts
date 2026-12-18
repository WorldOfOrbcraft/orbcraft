/** Cell index of the cell containing (lon, lat) on a global cell-centred grid, north row first. */
export function globalCellIndex(lon: number, lat: number, width: number, height: number) {
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || lat < -90 || lat > 90) throw Error('Invalid coordinate')
  const u = (((lon + 180) % 360) + 360) % 360
  const col = Math.min(width - 1, Math.floor(u * width / 360)), row = Math.min(height - 1, Math.floor((90 - lat) * height / 180))
  return row * width + col
}
