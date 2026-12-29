"""Builds the four-act contact sheet in assets/previews from real screenshots.

    node tests/e2e.test.mjs --shots SHOTS
    python3 tools/preview_sheets.py SHOTS

08 = the four acts of Candy Pop (act_candy_1-4.png). 07, the rig's poses, comes from tools/rig_strip.mjs.
Needs Pillow. Nothing is retouched: the shots are scaled and laid side by side.
"""
import sys
from pathlib import Path
from PIL import Image

shots, out = Path(sys.argv[1]), Path(__file__).resolve().parent.parent / 'assets' / 'previews'
COLUMNS, WIDTH, GAP, INK = 2, 1280, 12, (12, 6, 28)

tiles = []
for act in (1, 2, 3, 4):
    image = Image.open(shots / f'act_candy_{act}.png').convert('RGB')
    tiles.append(image.resize((WIDTH, round(image.height * WIDTH / image.width)), Image.LANCZOS))
height, rows = tiles[0].height, -(-len(tiles) // COLUMNS)
page = Image.new('RGB', (COLUMNS * (WIDTH + GAP) + GAP, rows * (height + GAP) + GAP), INK)
for i, tile in enumerate(tiles):
    page.paste(tile, (GAP + i % COLUMNS * (WIDTH + GAP), GAP + i // COLUMNS * (height + GAP)))
page.save(out / '08_act1_to_act4_evolution.png', optimize=True)
