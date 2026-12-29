"""Build the itch.io HTML package with repeatable ordering, times and permissions."""
import os
import zipfile
from pathlib import Path
from tempfile import NamedTemporaryFile

root = Path(__file__).resolve().parent.parent
out = root / 'itch-io-upload.zip'
files = ['index.html', 'styles.css', 'THIRD_PARTY_NOTICES.md']
for folder, pattern in (('src', '*.js'), ('fonts', '*.woff2'), ('fonts', 'OFL-*.txt')):
    files += sorted(p.relative_to(root).as_posix() for p in (root / folder).glob(pattern)
                    if p.is_file() and not p.name.startswith('.'))

with NamedTemporaryFile(dir=root, prefix='.itch-', suffix='.tmp', delete=False) as stream:
    temp = Path(stream.name)
try:
    with zipfile.ZipFile(temp, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for name in files:
            info = zipfile.ZipInfo(name, (2026, 1, 1, 0, 0, 0))
            info.external_attr = 0o644 << 16
            info.create_system = 3
            info.compress_type = zipfile.ZIP_DEFLATED
            z.writestr(info, (root / name).read_bytes(), compresslevel=9)
    with zipfile.ZipFile(temp) as z:
        if z.namelist() != files or z.testzip() is not None:
            raise ValueError('Archive failed the directory or CRC check')
        for name in files:
            if z.read(name) != (root / name).read_bytes():
                raise ValueError(f'Content changed in {name}')
    temp.chmod(0o644)
    os.replace(temp, out)
finally:
    if temp.exists():
        temp.unlink()
print(f'{out.name} · {len(files)} files · {out.stat().st_size:,} bytes · CRC and content OK')
