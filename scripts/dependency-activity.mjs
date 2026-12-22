export function npmDependencies(pkg) {
  return [...new Set(['dependencies','devDependencies','peerDependencies','optionalDependencies'].flatMap(key => Object.keys(pkg[key] ?? {})))]
}

// The Go proxy lists versions in arbitrary order. Ignore prereleases and
// do not count @latest twice. Bound network work even for long histories.
export function goHistory(list, latest) {
  return [...new Set(list.split(/\s+/))].filter(v=>/^v\d+\.\d+\.\d+$/.test(v)&&v!==latest)
    .sort((a,b)=>b.localeCompare(a,'en',{numeric:true})).slice(0,3)
}

// Only accept GitHub repository coordinates, never arbitrary registry URLs.
export function githubPackageRepository(repository) {
  const url = typeof repository === 'string' ? repository : repository?.url
  const directory = typeof repository === 'object' ? repository?.directory : undefined
  if (typeof url !== 'string') throw Error('repository URL unavailable')
  const match = /^(?:git\+)?(?:https:\/\/github\.com\/|git:\/\/github\.com\/|git@github\.com:|github:)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(url)
  if (!match) throw Error('repository is not a supported GitHub URL')
  if (directory !== undefined && (typeof directory !== 'string' || !directory || directory.split('/').some(p => !p || p === '.' || p === '..' || !/^[\w.@-]+$/.test(p))))
    throw Error('invalid repository directory')
  return {owner: match[1], repo: match[2], directory: directory ?? ''}
}

// Verify the package identity before querying commits, including at repository root.
export async function githubMaintenance(name, repository, json, now = Date.now()) {
  const {owner, repo, directory} = githubPackageRepository(repository)
  const base = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`
  const path = directory ? directory.split('/').map(encodeURIComponent).join('/') + '/' : ''
  const manifest = await json(`${base}/contents/${path}package.json`)
  if (manifest?.encoding !== 'base64' || typeof manifest.content !== 'string') throw Error('package manifest unavailable')
  let pkg
  try { pkg = JSON.parse(Buffer.from(manifest.content, 'base64').toString('utf8')) }
  catch { throw Error('invalid package manifest') }
  if (pkg.name !== name) throw Error('repository package name does not match')
  if (!directory && pkg.workspaces) throw Error('repository root declares workspaces; package scope is ambiguous')
  const since = new Date(now - 730 * 86400000).toISOString()
  const params = new URLSearchParams({since, per_page: '1'})
  if (directory) params.set('path', directory + '/')
  const commits = await json(`${base}/commits?${params}`)
  if (!Array.isArray(commits)) throw Error('invalid commits response')
  if (!commits.length) return {status: 'no-recent-commits', repository: `${owner}/${repo}`, directory, since}
  const commit = commits[0]
  const date = commit?.commit?.committer?.date
  const timestamp = Date.parse(date)
  if (!/^[0-9a-f]{40}$/i.test(commit?.sha ?? '') || !Number.isFinite(timestamp) || timestamp < Date.parse(since) || timestamp > now)
    throw Error('invalid commit evidence')
  return {status: 'recent-commit', repository: `${owner}/${repo}`, directory, since, sha: commit.sha, date}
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
