"""Builds the two contact sheets in assets/previews from real screenshots.

    node tests/e2e.test.mjs --shots SHOTS
    python3 tools/preview_sheets.py SHOTS

07 = the desktop stage in every pose (pose_desktop_*.png), 08 = the four acts of Candy Pop (act_candy_1-4.png).
Needs Pillow. Nothing is retouched: the shots are cropped, scaled and laid side by side.
"""
import sys
from pathlib import Path
from PIL import Image

shots, out = Path(sys.argv[1]), Path(__file__).resolve().parent.parent / 'assets' / 'previews'
POSES = ['idle', 'strike_l', 'strike_r', 'flag_wink', 'fever', 'fever_loop', 'miss', 'victory']
GAP, INK = 12, (12, 6, 28)


def sheet(files, columns, width, crop=None):
    tiles = []
    for name in files:
        image = Image.open(shots / name).convert('RGB')
        if crop:
            image = image.crop([round(v * s) for v, s in zip(crop, image.size * 2)])
        tiles.append(image.resize((width, round(image.height * width / image.width)), Image.LANCZOS))
    height, rows = tiles[0].height, -(-len(tiles) // columns)
    page = Image.new('RGB', (columns * (width + GAP) + GAP, rows * (height + GAP) + GAP), INK)
    for i, tile in enumerate(tiles):
        page.paste(tile, (GAP + i % columns * (width + GAP), GAP + i // columns * (height + GAP)))
    return page


sheet([f'pose_desktop_{p}.png' for p in POSES], 4, 600, (0, 0.1, 0.46, 1)).save(out / '07_character_rig_poses.png', optimize=True)
sheet([f'act_candy_{n}.png' for n in (1, 2, 3, 4)], 2, 1280).save(out / '08_act1_to_act4_evolution.png', optimize=True)
