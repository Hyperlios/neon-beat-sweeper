#!/usr/bin/env python3
"""Deterministic white-background -> RGBA cutout for the mascot poses.

1. flood fill from the four corners through near-white *and* pale-yellow glow pixels
2. add enclosed background pockets (between hair strands, arms, legs), keeping eye whites
3. walk at most 3 px inward from the background while pixels keep getting darker; each of
   those anti-aliased pixels is un-mixed from white: colour := outline colour, alpha := coverage
4. light-stick glow is un-mixed into pure yellow + alpha so it stays luminous on dark stages
5. premultiplied Lanczos downscale, then a 256-entry RGBA palette (k-means) for small files

Usage: python3 tools/cutout.py            (needs Pillow + numpy)
"""
from collections import deque
from multiprocessing import Pool
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
SIZE = 768
COLORS = 256
FACE = ((440, 222, 562, 276), (478, 270, 532, 312))  # eyes, mouth: bright pixels here are never background


def components(mask):
    h, w = mask.shape
    seen = np.zeros_like(mask)
    for y0, x0 in zip(*np.where(mask)):
        if seen[y0, x0]:
            continue
        seen[y0, x0] = True
        queue, pixels = deque([(y0, x0)]), []
        while queue:
            y, x = queue.popleft()
            pixels.append((y, x))
            for yy, xx in ((y + 1, x), (y - 1, x), (y, x + 1), (y, x - 1)):
                if 0 <= yy < h and 0 <= xx < w and mask[yy, xx] and not seen[yy, xx]:
                    seen[yy, xx] = True
                    queue.append((yy, xx))
        yield np.array(pixels)


def dilate(mask, size=3):
    return np.asarray(Image.fromarray(mask.astype(np.uint8) * 255).filter(ImageFilter.MaxFilter(size))) > 0


def background(rgb):
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    white = (r >= 234) & (g >= 230) & (b >= 224)
    glow = (r >= 244) & (g >= 236) & (b >= 120) & (r - b > 6) & (r - g < 14)
    out = np.zeros(white.shape, bool)
    for px in components(white | glow):
        ys, xs = px[:, 0], px[:, 1]
        if ys.min() == 0 or xs.min() == 0:
            out[ys, xs] = True
    for px in components(white & ~out):
        if len(px) < 5:
            continue
        ys, xs = px[:, 0], px[:, 1]
        mean = rgb[ys, xs].mean(0)
        cy, cx = ys.mean(), xs.mean()
        in_face = any(x0 < cx < x1 and y0 < cy < y1 for x0, y0, x1, y1 in FACE)
        if mean.min() >= 243 and mean.max() - mean.min() <= 7.5 and not in_face:
            out[ys, xs] = True
    return out


def cutout(rgb):
    h, w, _ = rgb.shape
    luma = 0.299 * rgb[..., 0] + 0.587 * rgb[..., 1] + 0.114 * rgb[..., 2]
    bg = background(rgb)
    alpha = np.where(bg, 0.0, 1.0)
    color = rgb.astype(float).copy()

    # anti-aliased rim
    prev, solid = bg.copy(), ~bg
    ring_luma = np.where(bg, 255.0, np.nan)
    for _ in range(3):
        ring = dilate(prev) & solid & ~prev
        accepted = np.zeros_like(bg)
        for y, x in zip(*np.where(ring)):
            ys, xs = slice(max(0, y - 1), y + 2), slice(max(0, x - 1), x + 2)
            near = ring_luma[ys, xs]
            if np.nanmax(near) <= luma[y, x] + 2:  # no longer getting darker: inside the outline
                continue
            y0, x0 = max(0, y - 2), max(0, x - 2)
            win = np.where(bg[y0:y + 3, x0:x + 3], 999, luma[y0:y + 3, x0:x + 3])
            iy, ix = np.unravel_index(np.argmin(win), win.shape)
            outline = rgb[y0 + iy, x0 + ix].astype(float)
            d = 255.0 - outline
            a = float(np.clip(((255.0 - rgb[y, x]) @ d) / max(d @ d, 1.0), 0, 1))
            if a < 0.97:
                alpha[y, x] = 0.0 if a < 0.05 else a
                color[y, x] = outline
            accepted[y, x] = True
        ring_luma = np.where(accepted, luma, ring_luma)
        prev = prev | accepted

    # light-stick glow
    r, g, b = (rgb[..., i].astype(float) for i in range(3))
    core = (r > 225) & (g > 205) & (b < 150) & (r - g < 45)
    core = dilate(dilate(core, 3) & core, 25)
    glow = np.clip((np.minimum(r, g) - b - 5) / 175.0, 0, 1) * (bg & core)
    glow = np.asarray(Image.fromarray((glow * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.0))) / 255.0
    use = bg & (glow > 0.012)
    alpha[use] = glow[use]
    color[use] = (255, 230, 72)
    color[alpha == 0] = 0
    return np.dstack([color, alpha * 255.0])


def resize(rgba, size):
    a = rgba[..., 3:] / 255.0
    planes = np.dstack([rgba[..., :3] * a, rgba[..., 3:]])
    planes = [np.asarray(Image.fromarray(planes[..., i].astype(np.float32)).resize((size, size), Image.LANCZOS)) for i in range(4)]
    out = np.dstack(planes)
    al = np.clip(out[..., 3], 0, 255)
    out[..., :3] = np.clip(out[..., :3] / np.maximum(al[..., None] / 255.0, 1e-4), 0, 255)
    out[..., 3] = al
    out[al < 2.5] = 0
    return np.round(out)


def quantize(rgba, k):
    """Alpha-weighted k-means on the visible pixels; fully transparent stays exactly transparent."""
    vis = rgba[..., 3] > 0
    px = rgba[vis]
    f = np.column_stack([px[:, :3] * (0.35 + 0.65 * px[:, 3:] / 255), px[:, 3] * 1.4]).astype(np.float32)
    seed = Image.fromarray(px[:, :3].astype(np.uint8)[None]).quantize(k - 1 - 48, Image.Quantize.MEDIANCUT)
    idx = np.asarray(seed)[0]
    cent = [f[idx == i].mean(0) for i in np.unique(idx)]
    semi = f[px[:, 3] < 250]
    cent += list(semi[np.linspace(0, len(semi) - 1, k - 1 - len(cent)).astype(int)][np.argsort(np.arange(k - 1 - len(cent)))])
    cent = np.array(cent, np.float32)
    for _ in range(14):
        lab = np.concatenate([((c[:, None] - cent[None]) ** 2).sum(2).argmin(1) for c in np.array_split(f, 60)])
        for i in range(len(cent)):
            m = lab == i
            if m.any():
                cent[i] = f[m].mean(0)
    pal = np.zeros((len(cent), 4))
    for i in range(len(cent)):
        m = lab == i
        if m.any():
            w = px[m][:, 3] / 255.0 + 1e-3
            pal[i, :3] = (px[m][:, :3] * w[:, None]).sum(0) / w.sum()
            pal[i, 3] = 255 if np.median(px[m][:, 3]) >= 253 else px[m][:, 3].mean()
    out = np.zeros_like(rgba)
    out[vis] = np.round(pal[lab])
    return out


def process(name):
    raw = Image.open(ROOT / f"assets/raw/mascot_{name}_raw.jpg").convert("RGB")
    rgba = quantize(resize(cutout(np.asarray(raw).astype(int)), SIZE), COLORS).astype(np.uint8)
    path = ROOT / f"assets/art/mascot_{name}.png"
    Image.fromarray(rgba).save(path, optimize=True)
    return f"{path.relative_to(ROOT)} {path.stat().st_size}"


def main():
    (ROOT / "assets/art").mkdir(parents=True, exist_ok=True)
    with Pool(3) as pool:
        for line in pool.imap(process, ("groove", "fever", "miss")):
            print(line)


if __name__ == "__main__":
    main()
