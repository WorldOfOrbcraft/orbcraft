export function npmDependencies(pkg) {
  return [...new Set(['dependencies','devDependencies','peerDependencies','optionalDependencies'].flatMap(key => Object.keys(pkg[key] ?? {})))]
}

// The Go proxy lists versions in arbitrary order. Ignore prereleases and
// do not count @latest twice. Bound network work even for long histories.
export function goHistory(list, latest) {
  return [...new Set(list.split(/\s+/))].filter(v=>/^v\d+\.\d+\.\d+$/.test(v)&&v!==latest)
    .sort((a,b)=>b.localeCompare(a,'en',{numeric:true})).slice(0,3)
}

// A recent release alone does not establish a history of maintenance.
export function assess({version, date, dates, deprecated, historyAvailable = true}, now = Date.now()) {
  const days = Math.floor((now - Date.parse(date)) / 86400000)
  if (!version || !Number.isFinite(days) || days < 0) throw Error('invalid release metadata')
  const releases = (dates ?? []).map(Date.parse).filter(t => Number.isFinite(t) && t <= now)
  const recentReleases = releases.filter(t => now - t <= 2 * 365 * 86400000).length
  const reasons = []
  if (deprecated) reasons.push('deprecated latest: ' + deprecated)
  if (days > 365) reasons.push('latest release older than 365 days')
  if (historyAvailable && recentReleases < 2) reasons.push('fewer than two releases in 730 days')
  if (!historyAvailable) reasons.push('release history unavailable')
  return {version, date, days, recentReleases: historyAvailable ? recentReleases : null, reasons,
    status: deprecated || days > 365 ? 'review' : !historyAvailable || recentReleases < 2 ? 'unknown' : 'recent'}
}
