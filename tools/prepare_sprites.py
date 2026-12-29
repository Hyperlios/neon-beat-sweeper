#!/usr/bin/env python3
"""Shrink the approved GPT-B pet for the game. The performer herself is baked by prepare_rig.py.

    python3 tools/prepare_sprites.py <folder with slime_b_pet.png>

The resize is done on premultiplied colour, so no dark or light fringe appears at the edges.
"""
import hashlib, sys
from pathlib import Path
from PIL import Image

OUT = Path(__file__).resolve().parent.parent / 'assets/art/slime_b/pet.webp'

if len(sys.argv) != 2:
    sys.exit(__doc__)
image = Image.open(Path(sys.argv[1]) / 'slime_b_pet.png').convert('RGBA')
image.convert('RGBa').resize((384, 384), Image.LANCZOS).convert('RGBA').save(OUT, 'WEBP', quality=90, alpha_quality=100, method=6)
print(OUT.name, OUT.stat().st_size, hashlib.sha256(OUT.read_bytes()).hexdigest())
