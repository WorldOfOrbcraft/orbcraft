/**
 * Mechanical consumer upgrade: swap the vendored orbcraft tarball in sibling
 * site repositories, refresh the lock file, run the site's own checks and,
 * when asked, commit and push. It never evaluates or adopts new features —
 * that is a separate, per-site task.
 *
 *   bun tools/sites/upgrade.ts --tarball <path/to/dajiaohuang-orbcraft-X.tgz>
 *     [--root D:/repo] [--sites a,b] [--config .local/sites.json]
 *     [--jobs 4] [--scripts check,build,test] [--dry-run] [--commit] [--push] [--url]
 *
 * --url points the dependency at the GitHub release asset instead of a vendored
 * copy (and removes the vendored tarball). Sites already on a release URL are
 * always kept on URLs, so after one --url run an upgrade is a one-line edit.
 *
 * Config (optional, JSON):
 *   { "root": "D:/repo", "exclude": ["solar"],
 *     "push": { "solar-clean": ["orbcraft-0.10", "orbcraft-0.10:main"] },
 *     "scripts": { "homo": ["check", "build"] } }
 *
 * A site is skipped when tracked files are modified, when it is already on the
 * new tarball, or when its orbcraft dependency is not a `file:` tarball.
 * On any failing step the site is left modified and uncommitted for a person
 * or agent to fix; the report names the step and the log file.
 */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';

const TRAILER = 'Co-authored-by: PohpeDJH <361383054+PohpeDJH@users.noreply.github.com>';
const PACKAGE = '@dajiaohuang/orbcraft';
const NAME_RE = /dajiaohuang-orbcraft-([0-9][^"/\\]*?)\.tgz/;

type Config = {
  root?: string;
  exclude?: string[];
  push?: Record<string, string[]>;
  scripts?: Record<string, string[]>;
};

type Result = {
  site: string;
  status: 'upgraded' | 'committed' | 'pushed' | 'skipped' | 'failed' | 'planned';
  from?: string;
  detail: string;
  log?: string;
};

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const flag = (name: string) => process.argv.includes(`--${name}`);

const tarballArg = arg('tarball');
if (!tarballArg) {
  console.error('usage: bun tools/sites/upgrade.ts --tarball <tgz> [--sites a,b] [--dry-run] [--commit] [--push]');
  process.exit(2);
}
const tarball = resolve(tarballArg);
const newName = basename(tarball);
const newVersion = NAME_RE.exec(newName)?.[1];
if (!existsSync(tarball) || !newVersion) {
  console.error(`tarball not found or not named dajiaohuang-orbcraft-<version>.tgz: ${tarball}`);
  process.exit(2);
}

const configPath = arg('config') ?? resolve(import.meta.dir, '../../.local/sites.json');
const config: Config = existsSync(configPath) ? JSON.parse(readFileSync(configPath, 'utf8')) : {};
const root = resolve(arg('root') ?? config.root ?? resolve(import.meta.dir, '../../..'));
const jobs = Math.max(1, Number(arg('jobs') ?? 4));
const defaultScripts = (arg('scripts') ?? 'check,build,test').split(',').filter(Boolean);
const dryRun = flag('dry-run');
const commit = flag('commit') || flag('push');
const push = flag('push');
const useUrl = flag('url');
const releaseUrl = `https://github.com/WorldOfOrbcraft/orbcraft/releases/download/v${newVersion}/${newName}`;
const logDir = join(tmpdir(), `orbcraft-upgrade-${newVersion}-${Date.now()}`);
mkdirSync(logDir, { recursive: true });

const fileHash = (path: string, algo: 'sha256' | 'sha512') => createHash(algo).update(readFileSync(path));
const newSha256 = fileHash(tarball, 'sha256').digest('hex');
const newIntegrity = `sha512-${fileHash(tarball, 'sha512').digest('base64')}`;

function run(cwd: string, cmd: string, log: string): Promise<{ ok: boolean; code: number }> {
  appendFileSync(log, `$ ${cmd}\n`);
  return new Promise((done) => {
    const child = spawn(cmd, { cwd, shell: true, env: { ...process.env, CI: '1' } });
    child.stdout.on('data', (d) => appendFileSync(log, d));
    child.stderr.on('data', (d) => appendFileSync(log, d));
    child.on('close', (code) => {
      appendFileSync(log, `\nexit ${code}\n\n`);
      done({ ok: code === 0, code: code ?? -1 });
    });
  });
}

function git(cwd: string, args: string): string {
  const r = spawnSync(`git ${args}`, { cwd, shell: true, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args}: ${r.stderr.trim()}`);
  return r.stdout;
}

function discover(): string[] {
  const only = arg('sites')?.split(',').filter(Boolean);
  const names = only ?? readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  return names.filter((name) => {
    if (!only && config.exclude?.includes(name)) return false;
    const pkg = join(root, name, 'package.json');
    if (!existsSync(pkg) || !existsSync(join(root, name, '.git'))) return false;
    const text = readFileSync(pkg, 'utf8');
    return text.includes(`"${PACKAGE}": "file:`) || text.includes(`"${PACKAGE}": "https://github.com/WorldOfOrbcraft/orbcraft/releases/`);
  });
}

async function upgrade(site: string): Promise<Result> {
  const dir = join(root, site);
  const log = join(logDir, `${site}.log`);
  try {
    const pkgPath = join(dir, 'package.json');
    const pkgText = readFileSync(pkgPath, 'utf8');
    const pkg = JSON.parse(pkgText);
    const spec: string | undefined = pkg.dependencies?.[PACKAGE] ?? pkg.devDependencies?.[PACKAGE];
    const isUrl = !!spec?.startsWith('https://');
    if (!spec || !(spec.startsWith('file:') || isUrl) || !NAME_RE.test(spec)) return { site, status: 'skipped', detail: `dependency is ${spec}` };
    const relOld = isUrl ? undefined : spec.slice(5);
    const oldName = basename(spec);
    const from = NAME_RE.exec(oldName)![1];
    const toUrl = isUrl || useUrl;
    const newSpec = toUrl ? releaseUrl : `file:${dirname(relOld!).replaceAll('\\', '/')}/${newName}`;
    if (spec === newSpec) return { site, status: 'skipped', from, detail: 'already on this version' };
    const dirty = git(dir, 'status --porcelain -uno').trim();
    if (dirty) return { site, status: 'skipped', from, detail: `tracked changes present:\n${dirty}` };

    const oldPath = relOld ? join(dir, relOld) : undefined;
    const lock = existsSync(join(dir, 'bun.lock')) ? 'bun.lock' : existsSync(join(dir, 'package-lock.json')) ? 'package-lock.json' : undefined;
    const pm = lock === 'package-lock.json' ? 'npm' : 'bun';
    const scripts = (config.scripts?.[site] ?? defaultScripts).filter((s) => pkg.scripts?.[s]);
    if (dryRun) {
      return { site, status: 'planned', from, detail: `${from} → ${newVersion} ${toUrl ? 'via release URL' : `in ${dirname(relOld!)}`}, ${pm}, run ${scripts.join(', ') || '(none)'}` };
    }

    // Exact old-version references (file name, sha256, integrity) in tracked text files.
    const replacements: [string, string][] = [[oldName, newName]];
    if (oldPath && existsSync(oldPath)) {
      replacements.push([fileHash(oldPath, 'sha256').digest('hex'), newSha256]);
      replacements.push([`sha512-${fileHash(oldPath, 'sha512').digest('base64')}`, newIntegrity]);
    }
    const changed = new Set<string>();
    for (const [from_] of replacements) {
      const r = spawnSync(`git grep -l -I -F -e "${from_}"`, { cwd: dir, shell: true, encoding: 'utf8' });
      for (const f of (r.stdout ?? '').split('\n').filter(Boolean)) changed.add(f);
    }
    for (const f of changed) {
      if (f === lock) continue; // regenerated by the package manager
      const p = join(dir, f);
      let text = readFileSync(p, 'utf8');
      for (const [a, b] of replacements) text = text.split(a).join(b);
      writeFileSync(p, text);
    }
    // package.json: rewrite the dependency spec itself (covers vendored → URL).
    writeFileSync(pkgPath, readFileSync(pkgPath, 'utf8').split(`"${spec}"`).join(`"${newSpec}"`));
    changed.add('package.json');

    if (!toUrl) {
      mkdirSync(join(dir, dirname(relOld!)), { recursive: true });
      copyFileSync(tarball, join(dir, dirname(relOld!), newName));
    }
    const oldTracked = !!oldPath && existsSync(oldPath) && git(dir, `ls-files -- "${relOld}"`).trim() !== '';
    if (oldPath && existsSync(oldPath)) rmSync(oldPath);

    const install = pm === 'npm' ? 'npm install --no-audit --no-fund' : 'bun install';
    const steps: [string, string][] = [['install', install], ...scripts.map((s) => [s, `${pm} run ${s}`] as [string, string])];
    for (const [name, cmd] of steps) {
      const r = await run(dir, cmd, log);
      if (!r.ok) return { site, status: 'failed', from, detail: `${name} exited ${r.code}; left uncommitted`, log };
    }
    if (!commit) return { site, status: 'upgraded', from, detail: `checks passed: ${steps.map((s) => s[0]).join(', ')}`, log };

    const paths = [...changed];
    if (!toUrl) paths.push(join(dirname(relOld!), newName).replaceAll('\\', '/'));
    if (lock) paths.push(lock);
    for (const p of paths) git(dir, `add -- "${p}"`);
    if (oldTracked) git(dir, `rm -q --cached --ignore-unmatch -- "${relOld}"`);
    const unexpected = git(dir, 'status --porcelain -uno').split('\n').filter((l) => /^.[MD]/.test(l));
    if (unexpected.length) return { site, status: 'failed', from, detail: `unstaged tracked changes after checks:\n${unexpected.join('\n')}`, log };
    const msgFile = join(logDir, `${site}.msg`);
    writeFileSync(msgFile, `Upgrade orbcraft to ${newVersion}\n\n${toUrl ? 'Release asset' : 'Vendored tarball'} ${from} → ${newVersion}; site checks: ${steps.map((s) => s[0]).join(', ')}.\n\n${TRAILER}\n`);
    git(dir, `commit -q -F "${msgFile}"`);
    const sha = git(dir, 'rev-parse --short HEAD').trim();
    if (!push) return { site, status: 'committed', from, detail: sha, log };
    for (const ref of config.push?.[site] ?? ['HEAD']) git(dir, `push -q origin ${ref}`);
    return { site, status: 'pushed', from, detail: sha, log };
  } catch (error) {
    return { site, status: 'failed', detail: (error as Error).message, log };
  }
}

const sites = discover();
console.log(`orbcraft ${newVersion} → ${sites.length} sites under ${root}${dryRun ? ' (dry run)' : ''}; logs in ${logDir}`);
const results: Result[] = [];
let next = 0;
await Promise.all(Array.from({ length: Math.min(jobs, sites.length) }, async () => {
  while (next < sites.length) {
    const site = sites[next++];
    const r = await upgrade(site);
    results.push(r);
    console.log(`${r.status.padEnd(9)} ${site}${r.from ? ` (${r.from})` : ''}: ${r.detail.split('\n')[0]}`);
  }
}));
writeFileSync(join(logDir, 'report.json'), JSON.stringify(results, null, 2));
const failed = results.filter((r) => r.status === 'failed');
console.log(`\n${results.length - failed.length} ok/skipped, ${failed.length} failed. Report: ${join(logDir, 'report.json')}`);
process.exit(failed.length ? 1 : 0);
