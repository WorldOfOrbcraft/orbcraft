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
  const match = /^(?:git\+)?(?:https:\/\/github\.com\/|git:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/|github:)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(url)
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

// This is a repository-wide sample, never evidence that a particular
// workspace package changed. A quiet sample calls for review, not removal.
export async function githubCommunity(repository, json, now = Date.now()) {
  const {owner,repo} = githubPackageRepository(repository)
  const slug = owner + '/' + repo
  const base = 'https://api.github.com/repos/' + slug
  const info = await json(base)
  if (typeof info?.archived !== 'boolean' || typeof info.disabled !== 'boolean') throw Error('invalid repository response')
  const result = {repository:slug, scope:'repository', archived:info.archived, disabled:info.disabled}
  if (info.archived || info.disabled) return {...result,status:'review'}
  const since = now - 365 * 86400000
  const closed = await json(base + '/issues?state=closed&sort=updated&direction=desc&per_page=30')
  if (!Array.isArray(closed)) throw Error('invalid issues response')
  const withinYear = date => Date.parse(date) >= since && Date.parse(date) <= now
  const human = closed.filter(item => item?.user?.type === 'User' && !item.user.login?.endsWith('[bot]'))
  const merged = human.filter(item => withinYear(item.pull_request?.merged_at))
  const completed = human.filter(item => !item.pull_request && item.state_reason === 'completed' && withinYear(item.closed_at))
  const authors = new Set(merged.map(item => item.user.login).filter(Boolean))
  const external = merged.filter(item => ['NONE','CONTRIBUTOR','FIRST_TIMER','FIRST_TIME_CONTRIBUTOR'].includes(item.author_association))
  return {...result,status:merged.length + completed.length >= 2 ? 'recent-activity' : 'unknown',
    since:new Date(since).toISOString(), sampled:closed.length, merged:merged.length,
    mergedAuthors:authors.size, externalMerges:external.length, completed:completed.length,
    example:(external[0] ?? merged[0] ?? completed[0])?.html_url}
}
