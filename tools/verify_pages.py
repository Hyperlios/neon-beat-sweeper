"""Check each published response against the committed file, including the itch.io ZIP."""
from argparse import ArgumentParser
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import subprocess
from urllib.parse import quote
import zipfile

parser = ArgumentParser(description=__doc__)
parser.add_argument('--url', default='https://hyperlios.github.io/neon-beat-sweeper/')
parser.add_argument('--report', type=Path)
args = parser.parse_args()
root = Path(__file__).resolve().parent.parent


def git(*cmd):
    return subprocess.check_output(['git', *cmd], cwd=root)


commit = git('rev-parse', 'HEAD').decode().strip()
base = args.url.rstrip('/') + '/'
# Dotfiles are repository metadata, not game or distribution URLs.
paths = [p.decode() for p in git('ls-tree', '-rz', '--name-only', commit).split(b'\0')
         if p and not any(part.startswith(b'.') for part in p.split(b'/'))]
sources = {p: git('show', f'{commit}:{p}') for p in paths}
sources[''] = sources['index.html']
with zipfile.ZipFile(BytesIO(sources['itch-io-upload.zip'])) as archive:
    entries = archive.namelist()
    if archive.testzip() or any(archive.read(p) != sources[p] for p in entries):
        raise ValueError('The committed ZIP and the site files disagree')


def check(path):
    # Keep canonical URLs (including the bare root). Request decompressed bytes
    # so gzip and Brotli transport encodings do not affect equality.
    url = base + quote(path)
    expected = sources[path]
    r = subprocess.run(['curl', '--silent', '--show-error', '--compressed',
                        '--connect-timeout', '12', '--max-time', '35', '--retry', '2',
                        '--header', 'Cache-Control: no-cache', '--write-out', '%{http_code}',
                        url], capture_output=True)
    data, code = r.stdout[:-3], r.stdout[-3:].decode('ascii', errors='replace')
    ok = r.returncode == 0 and code == '200' and data == expected
    check = dict(url=url, path=path or '/', status=code, match=ok, size=len(data),
                 sha256=sha256(data).hexdigest())
    if not ok:
        check.update(expected=sha256(expected).hexdigest(), error=r.stderr.decode(errors='replace'))
    return check


with ThreadPoolExecutor(max_workers=4) as pool:
    results = list(pool.map(check, sources))
for item in results:
    print(item['status'], 'OK' if item['match'] else 'MISMATCH', item['path'], item['size'], item['sha256'])
passed = sum(r['match'] for r in results)
print(f'{commit} · {passed}/{len(results)} HTTP 200 and byte-identical · {len(entries)} ZIP entries')
if args.report:
    args.report.write_text(json.dumps(dict(commit=commit, base=base, passed=passed, files=results,
                                          package=entries), ensure_ascii=False, indent=2) + '\n',
                           encoding='utf-8')
raise SystemExit(0 if passed == len(results) else 1)
