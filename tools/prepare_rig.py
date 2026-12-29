"""Bake the 20-part GPT-B rig into one web atlas.

Usage: python3 tools/prepare_rig.py <slime_b_rig_parts dir>

Every part is resampled once to its own node scale (DENSITY atlas pixels per rig
unit), so all of them end up equally sharp and the browser draws them with one
uniform scale. Joint data (parent, anchor, pivot, scale, z, angle) is copied
untouched: it stays in the source pixels that assemble.py uses.
"""
import json
import sys
from pathlib import Path

from PIL import Image

DENSITY = 1.4
WIDTH = 2048
GUTTER = 8
OUT = Path(__file__).resolve().parent.parent / 'assets/art/rig'

src = Path(sys.argv[1])
rig = json.loads((src / 'rig_manifest.json').read_text())

parts = {}
for name, node in rig['nodes'].items():
    image = Image.open(src / node['file']).convert('RGBA')
    size = [max(1, round(side * scale * DENSITY)) for side, scale in zip(image.size, node['scale'])]
    parts[name] = (image.size, image.resize(size, Image.LANCZOS))

# Shelf packing, tallest first.
x = y = GUTTER
shelf = 0
rects = {}
for name, (_, image) in sorted(parts.items(), key=lambda item: -item[1][1].height):
    w, h = image.size
    if x + w + GUTTER > WIDTH:
        x, y, shelf = GUTTER, y + shelf + GUTTER, 0
    rects[name] = [x, y, w, h]
    x += w + GUTTER
    shelf = max(shelf, h)
height = -(-(y + shelf + GUTTER) // 4) * 4

atlas = Image.new('RGBA', (WIDTH, height))
for name, (_, image) in parts.items():
    atlas.paste(image, rects[name][:2])
OUT.mkdir(parents=True, exist_ok=True)
atlas.save(OUT / 'rig_atlas.webp', quality=92, alpha_quality=100, method=6)

keep = ('parent', 'scale', 'z', 'angle')
manifest = {
    'version': 3,
    'atlas': 'rig_atlas.webp',
    'atlas_size': [WIDTH, height],
    'density': DENSITY,
    'canvas': rig['canvas'],
    'coordinates': 'origin top left, y down, clockwise degrees; anchor and pivot in source part pixels',
    'gaze_limits_px': rig['gaze_limits_px'],
    'eyes': rig['eyes'],
    'poses': rig['poses'],
    'nodes': {
        name: {**{key: node[key] for key in keep}, 'anchor': [node['anchorX'], node['anchorY']],
               'pivot': [node['pivotX'], node['pivotY']], 'size': list(parts[name][0]), 'atlas': rects[name]}
        for name, node in rig['nodes'].items()
    },
}
(OUT / 'rig_manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=1) + '\n')
print(len(parts), 'parts', (WIDTH, height), (OUT / 'rig_atlas.webp').stat().st_size // 1024, 'KB')
