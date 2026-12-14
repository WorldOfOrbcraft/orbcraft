"""Publish prepared public files independently to a Vercel data project.
Usage: python publish-data.py REPO OWNER/REPO PROJECT SCOPE OUTPUT_DIRECTORY DATA_ROOT PATH...
Pass only reviewed public paths relative to DATA_ROOT. GitHub CLI and Vercel CLI must be authenticated.
"""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit
from urllib.request import Request, build_opener, HTTPRedirectHandler
from urllib.error import HTTPError

class DirectResponse(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None

def run(command, cwd, **kwargs):
    return subprocess.run(command, cwd=cwd, check=True, **kwargs)

def main():
    repo, slug, project, scope, output, root, *paths = sys.argv[1:]
    root, output = Path(root).resolve(), Path(output).resolve()
    run(['bun', 'run', 'build:runtime'], Path(__file__).resolve().parents[1])
    output.mkdir(exist_ok=True, parents=True)
    archive = output / 'data.tar.gz'
    with tarfile.open(archive, 'w:gz', compresslevel=1) as tar:
        for name in sorted(paths):
            source = (root / name).resolve()
            if not source.is_relative_to(root) or not source.exists():
                raise ValueError(name)
            for file in sorted(source.rglob('*')) if source.is_dir() else [source]:
                if file.is_symlink():
                    raise ValueError(file)
                if file.is_file():
                    tar.add(file, arcname=file.relative_to(root).as_posix(), recursive=False)
    with archive.open('rb') as stream:
        digest = hashlib.file_digest(stream, 'sha256').hexdigest()
    tag = 'atlas-data-' + digest[:16]
    def gh(*args, **kwargs):
        return run(['gh', *args, '--repo', slug], repo, **kwargs)
    sha = run(['git', 'rev-parse', 'HEAD'], repo, capture_output=True, text=True).stdout.strip()
    gh('release', 'create', tag, str(archive), '--target', sha, '--latest=false', '--title', tag, '--notes', 'Public data archive. SHA-256 ' + digest)
    asset, = json.loads(gh('release', 'view', tag, '--json', 'assets', capture_output=True).stdout)['assets']
    assert asset['digest'] == 'sha256:' + digest and asset['size'] == archive.stat().st_size
    descriptor = {'url': asset['url'], 'sha256': digest, 'bytes': asset['size'], 'sourceCommit': sha}
    (output / 'data-release.json').write_text(json.dumps(descriptor, indent=2)+'\n')
    token = run(['gh','auth','token'],repo,capture_output=True,text=True).stdout.strip()
    req = Request(asset['apiUrl'],headers={'Accept':'application/octet-stream','Authorization':'Bearer '+token})
    try:
        build_opener(DirectResponse).open(req)
    except HTTPError as response:
        if response.code != 302:
            raise
        signed = response.headers['Location']
    assert urlsplit(signed).scheme == 'https' and urlsplit(signed).hostname == 'release-assets.githubusercontent.com'
    cli = ['bun', os.environ['VERCEL_CLI_JS']] if 'VERCEL_CLI_JS' in os.environ else ['vercel']
    with TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        shutil.copyfile(Path(__file__).with_name('install-data-release.mjs'), Path(tmp)/'install.mjs')
        shutil.copyfile(output/'data-release.json', Path(tmp)/'data-release.json')
        (Path(tmp)/'vercel.json').write_text(json.dumps({'framework':None,'installCommand':'bun --version','buildCommand':'bun install.mjs','outputDirectory':'site'}))
        run(cli+['link','--yes','--scope',scope,'--project',project],tmp)
        run(cli+['deploy','--yes','--prod','--scope',scope,'--build-env','DATA_ARCHIVE_URL'],tmp,env=dict(os.environ,DATA_ARCHIVE_URL=signed))
if __name__ == '__main__':
    main()
