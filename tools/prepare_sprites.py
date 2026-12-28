#!/usr/bin/env python3
"""Shrink the approved GPT-B sprites for the game.

    python3 tools/prepare_sprites.py <folder with slime_b_*.png>

Every pose keeps the same scale and frame, so the poses line up. The resize is
done on premultiplied colour, so no dark or light fringe appears at the edges.
Prints the anchors (feet and body, in sheet pixels) used by src/character_slime.js.
"""
import hashlib, json, sys
from pathlib import Path
from PIL import Image

OUT = Path(__file__).resolve().parent.parent / 'assets/art/slime_b'
POSES = ['idle_a', 'idle_b', 'strike_l', 'strike_r', 'flag_wink', 'fever', 'miss', 'victory', 'pet']


def shrink(image, size):
    return image.convert('RGBa').resize((size, size), Image.LANCZOS).convert('RGBA')


def anchors(image):
    alpha = image.getchannel('A').point(lambda v: 255 if v > 60 else 0)
    left, top, right, bottom = alpha.getbbox()
    rows = alpha.crop((0, bottom - 26, image.width, bottom)).getbbox()
    body = alpha.crop((0, top, image.width, (top + bottom) // 2)).getbbox()
    return {'box': [left, top, right, bottom], 'feet': [rows[0], rows[2]], 'upper': [body[0], body[2]]}


def main(source):
    OUT.mkdir(parents=True, exist_ok=True)
    report = {}
    for name in POSES:
        path = Path(source) / f'slime_b_{name}.png'
        image = shrink(Image.open(path).convert('RGBA'), 384 if name == 'pet' else 1024)
        target = OUT / f'{name}.webp'
        image.save(target, 'WEBP', quality=90, alpha_quality=100, method=6)
        data = target.read_bytes()
        report[name] = {**anchors(image), 'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest()}
        report[name]['source_sha256'] = hashlib.sha256(path.read_bytes()).hexdigest()
        print(name, {k: v for k, v in report[name].items() if 'sha' not in k})
    print('total', sum(r['bytes'] for r in report.values()))
    return report


if __name__ == '__main__':
    report = main(sys.argv[1])
    if len(sys.argv) > 2:
        Path(sys.argv[2]).write_text(json.dumps(report, indent=1))
