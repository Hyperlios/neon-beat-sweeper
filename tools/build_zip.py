"""Builds itch-io-upload.zip: only what the game needs, index.html at the root, same bytes every time."""
import sys
import zipfile
from pathlib import Path

root = Path(__file__).resolve().parent.parent
out = root / 'itch-io-upload.zip'
files = ['index.html', 'styles.css', 'THIRD_PARTY_NOTICES.md']
for folder, pattern in (('src', '*.js'), ('fonts', '*.woff2'), ('fonts', '*.txt'), ('assets/art/slime_b', '*.webp'), ('assets/art/rig', '*.webp'), ('assets/art/rig', '*.json')):
    files += sorted(p.relative_to(root).as_posix() for p in (root / folder).glob(pattern) if not p.name.startswith('.'))
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    for name in files:
        info = zipfile.ZipInfo(name, (2026, 1, 1, 0, 0, 0))
        info.external_attr = 0o644 << 16
        info.compress_type = zipfile.ZIP_DEFLATED
        z.writestr(info, (root / name).read_bytes(), compresslevel=9)
size = out.stat().st_size
print(f'{out.name}: {len(files)} files, {size / 1024 / 1024:.2f} MB')
sys.exit(size >= 3 * 1024 * 1024)
