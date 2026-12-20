/**
 * One-command release: gate, pack, pre-flight site typecheck, tag, push, GitHub
 * release, verify, then upgrade every site repository through tools/sites/upgrade.ts.
 *
 *   bun tools/release.ts 0.32.0 [--no-sites] [--skip-gate] [--dry-run [--preflight]]
 *     [--allow-breaking] [--skip-preflight] [--preflight-build] [--sites-root D:/repo] [--sites-config .local/sites.json]
 *
 * 0.43: before anything is committed or tagged, tools/sites/preflight.ts installs the packed
 * tarball into a scratch worktree of every site the upgrade would touch and runs its
 * typecheck in parallel. A site that the release would break (or that could not be checked)
 * stops the release and the version strings are put back, unless --allow-breaking.
 * `--dry-run --preflight` packs the current tree (as `bun pm pack`, which builds it) and runs
 * only the pre-flight; --skip-preflight is for a release that has to go out regardless.
 *
 * Preconditions (checked): on branch `next`, no unrelated tracked changes, and
 * docs/releases.md already has a `### <version>` section written by a person.
 * The script fills in everything else: package.json version, README install
 * lines, the integration-contract title, and the GitHub release notes (taken
 * from the releases.md section with doc links pinned to the tag).
 *
 * Run it from PowerShell or cmd on Windows: the browser package test unpacks
 * tarballs with the system tar, and Git Bash's GNU tar misreads `C:` paths.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { loadSites } from './sites/sites';
import { preflight } from './sites/preflight';

const TRAILER = 'Co-authored-by: PohpeDJH <361383054+PohpeDJH@users.noreply.github.com>';
const REPO = 'WorldOfOrbcraft/orbcraft';
const root = resolve(import.meta.dir, '..');
const version = process.argv[2];
const flag = (name: string) => process.argv.includes(`--${name}`);
if (!version || !/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(version)) {
  console.error('usage: bun tools/release.ts <x.y.z> [--no-sites] [--skip-gate] [--dry-run [--preflight]] [--allow-breaking] [--skip-preflight] [--preflight-build]');
  process.exit(2);
}
const dryRun = flag('dry-run');
const tag = `v${version}`;
const sitesArgv = ['', '', ...(arg('sites-root') ? ['--root', arg('sites-root')!] : []), ...(arg('sites-config') ? ['--config', arg('sites-config')!] : [])];
function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

/**
 * The pre-flight site typecheck of a packed tarball; whether the release may go on. The worktrees go to the system
 * temp folder, not under this checkout, so that no module is found in orbcraft's own node_modules.
 */
async function sitesPreflight(tgz: string): Promise<boolean> {
  const { config, root } = loadSites(sitesArgv);
  // 0.44: the sites' builds only on request (--preflight-build); the typecheck alone by default.
  const { blocking } = await preflight({ tarball: tgz, root, config, build: flag('preflight-build') });
  if (!blocking.length) return true;
  if (flag('allow-breaking')) {
    console.log(`--allow-breaking: going on although ${blocking.length} site(s) would break`);
    return true;
  }
  return false;
}

function sh(cmd: string, opts: { quiet?: boolean; allowFail?: boolean } = {}): string {
  if (!opts.quiet) console.log(`$ ${cmd}`);
  const r = spawnSync(cmd, { cwd: root, shell: true, encoding: 'utf8', stdio: opts.quiet ? 'pipe' : ['ignore', 'inherit', 'inherit'], maxBuffer: 1 << 28 });
  if (r.status !== 0 && !opts.allowFail) {
    console.error(`\n✗ ${cmd} exited ${r.status}${opts.quiet ? `\n${r.stderr}` : ''}`);
    process.exit(1);
  }
  return r.stdout ?? '';
}
const step = (title: string) => console.log(`\n== ${title}`);

// 1. Preconditions.
step('preconditions');
const branch = sh('git branch --show-current', { quiet: true }).trim();
if (branch !== 'next') throw new Error(`release from next, not ${branch}`);
const releases = readFileSync(join(root, 'docs/releases.md'), 'utf8').replace(/\r\n/g, '\n');
const head = `### ${version}\n`;
const start = releases.indexOf(head);
if (start < 0) throw new Error(`docs/releases.md has no "### ${version}" section; write the notes first`);
const end = releases.indexOf('\n### ', start + head.length);
const notes = releases.slice(start + head.length, end < 0 ? undefined : end).trim()
  .replace(/\]\(((?!https?:)[^)#]+\.md)(#[^)]*)?\)/g, (_m, path, hash = '') => `](https://github.com/${REPO}/blob/${tag}/docs/${path}${hash})`);
if (/草稿|尚未发布|\bdraft\b/i.test(notes.split("\n")[0])) throw new Error(`docs/releases.md "### ${version}" still says draft; rewrite the intro first`);
const pkgPath = join(root, 'package.json');
const previous = JSON.parse(readFileSync(pkgPath, 'utf8')).version as string;
if (previous === version) throw new Error(`package.json is already ${version}`);
if (sh(`git tag -l ${tag}`, { quiet: true }).trim()) throw new Error(`tag ${tag} exists`);
const allowedDirty = new Set(['docs/releases.md', 'README.md', 'docs/README.md', 'docs/integration-contract.md', 'package.json']);
const dirty = sh('git status --porcelain -uno', { quiet: true }).split('\n').filter(Boolean).map((l) => l.slice(3));
const unrelated = dirty.filter((f) => !allowedDirty.has(f) && !f.startsWith('docs/'));
if (unrelated.length) throw new Error(`unrelated tracked changes: ${unrelated.join(', ')}`);
console.log(`${previous} → ${version}; notes ${notes.length} chars`);
if (dryRun) {
  console.log(`\n--- release notes ---\n${notes}`);
  if (flag('preflight')) {
    step('pre-flight (dry run: the current tree, packed)');
    const dir = join(tmpdir(), `orbcraft-preflight-pack-${Date.now()}`);
    mkdirSync(dir, { recursive: true });
    sh(`bun pm pack --destination "${dir}"`);
    const tgz = join(dir, `dajiaohuang-orbcraft-${previous}.tgz`);
    if (!existsSync(tgz)) throw new Error(`pack did not produce ${tgz}: ${readdirSync(dir).join(', ')}`);
    process.exit((await sitesPreflight(tgz)) ? 0 : 1);
  }
  process.exit(0);
}

// 2. Version strings.
step('version strings');
const originals = new Map<string, string>();
const swap = (file: string, pairs: [string | RegExp, string][]) => {
  const p = join(root, file);
  let text = readFileSync(p, 'utf8');
  if (!originals.has(p)) originals.set(p, text);
  for (const [a, b] of pairs) text = text.replace(a as never, b);
  writeFileSync(p, text);
};
swap('package.json', [[`"version": "${previous}"`, `"version": "${version}"`]]);
swap('README.md', [
  [`## 安装 ${previous}`, `## 安装 ${version}`],
  [new RegExp(`v${previous.replaceAll('.', '\\.')}( --repo)`, 'g'), `v${version}$1`],
  [new RegExp(`dajiaohuang-orbcraft-${previous.replaceAll('.', '\\.')}\\.tgz`, 'g'), `dajiaohuang-orbcraft-${version}.tgz`],
]);
swap('docs/integration-contract.md', [[`集成契约 · ${previous}`, `集成契约 · ${version}`]]);

// 3. Gate.
if (!flag('skip-gate')) {
  step('gate');
  sh('bun run check');
  sh('bun run build:lib');
  // 0.33: the guides against the built package (docs/README.md and each entry's export list).
  sh('bun run check:guides');
  sh('bun run test:unit');
  // 0.49: the portable agent the package spec unpacks is built from this tree, not left from an earlier build.
  sh('bun run build:agent');
  sh('bun node_modules/@playwright/test/cli.js test tests/browser/package.spec.ts --workers=1');
}

// 4. Pack.
step('pack');
const relDir = join(root, 'scratchpad', `rel${version.replace(/\D/g, '').padEnd(4, '0')}`);
mkdirSync(relDir, { recursive: true });
sh(`bun pm pack --destination "${relDir}"`);
const tgzName = `dajiaohuang-orbcraft-${version}.tgz`;
const tgz = join(relDir, tgzName);
if (!existsSync(tgz)) throw new Error(`pack did not produce ${tgz}: ${readdirSync(relDir).join(', ')}`);
const bytes = readFileSync(tgz);
const sha256 = createHash('sha256').update(bytes).digest('hex');
const integrity = `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
console.log(`sha256 ${sha256}\nintegrity ${integrity}`);

// 4b. Pre-flight: the sites' typecheck against this tarball, before anything is committed or tagged.
if (!flag('skip-preflight')) {
  step('pre-flight site typecheck');
  if (!(await sitesPreflight(tgz))) {
    for (const [p, text] of originals) writeFileSync(p, text);
    console.error(`\n✗ the release would break the sites above; nothing was committed or tagged and the version strings are back at ${previous}. Fix them (or the library), or pass --allow-breaking.`);
    process.exit(1);
  }
}

// 5. Commit, tag, push.
step('commit and push');
for (const f of ['package.json', 'README.md', 'docs/integration-contract.md', 'docs/releases.md', ...dirty.filter((f) => f.startsWith('docs/'))]) {
  sh(`git add -- "${f}"`, { quiet: true });
}
const msg = join(relDir, 'commit.txt');
writeFileSync(msg, `${version}\n\nRelease notes: docs/releases.md.\n\n${TRAILER}\n`);
sh(`git commit -q -F "${msg}"`);
sh(`git tag ${tag}`);
sh('git push -q origin next');
sh('git push -q origin next:main');
sh(`git push -q origin ${tag}`);

// 6. GitHub release and verification.
step('github release');
const notesFile = join(relDir, 'notes.md');
writeFileSync(notesFile, `${notes}\n\nsha256 \`${sha256}\`\n\nintegrity \`${integrity}\`\n`);
sh(`gh release create ${tag} "${tgz}" --repo ${REPO} --title ${version} --notes-file "${notesFile}"`);
const dl = join(relDir, 'verify');
mkdirSync(dl, { recursive: true });
sh(`gh release download ${tag} --repo ${REPO} --pattern "*.tgz" --dir "${dl}" --clobber`);
const remote = createHash('sha256').update(readFileSync(join(dl, tgzName))).digest('hex');
if (remote !== sha256) throw new Error(`downloaded asset sha256 ${remote} != ${sha256}`);
console.log('release asset verified');

// 7. Sites.
if (!flag('no-sites')) {
  step('sites');
  sh(`bun tools/sites/upgrade.ts --tarball "${tgz}" --url --push`, { allowFail: true });
}
console.log(`\n✓ ${version} released: https://github.com/${REPO}/releases/tag/${tag}`);
