"""Green-screen frames of the performer -> the four animation sheets in assets/anim_*.webp.

    uv run --with pillow --with numpy --with scipy python -I tools/build_anim.py RAW_DIR [--out DIR]

RAW_DIR holds idle/ strike_l/ strike_r/ fever/, each with frames named frame_012_1.00s.png (960x960, 12 fps).
Nothing is redrawn: a frame is keyed, scaled by one number shared by every frame of every clip, and packed.
The camera never moved, so the shoes stay where the actor put them; aligning frame by frame would make them skate.
"""
import argparse, json, re
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
import numpy as np
from PIL import Image
from scipy import ndimage as nd

CELL = 512                  # one frame, px
SCALE = 0.5 / 0.8441        # video px -> frame px: the same body size as the 1024 px stills drawn at half size
FOOT = (480, 831)           # video: middle of the stage, soles
ANCHOR = (256, 480)         # frame: where that point lands
QUALITY = dict(quality=86, alpha_quality=90, method=6)
CLIPS = {                   # seconds; a loop is searched for, a one-shot is sampled evenly
    'idle': dict(span=(1.0, 4.8), loop=(20, 24), cols=6),
    'strike_l': dict(span=(0.0, 3.0), take=16, cols=4),
    'strike_r': dict(span=(0.0, 1.85), take=14, cols=4),   # a puddle grows on the floor after 2.0 s
    'fever': dict(span=(0.5, 4.5), loop=(18, 22), cols=6),
}
disk = lambda r: np.hypot(*np.mgrid[-r:r + 1, -r:r + 1]) <= r + 0.3


def key(path):
    """RGB file -> float RGBA (0..1, straight alpha)."""
    c = np.asarray(Image.open(path).convert('RGB')).astype(np.float32)
    edge = np.concatenate([c[130:, :10].reshape(-1, 3), c[130:, -10:].reshape(-1, 3), c[-10:].reshape(-1, 3)])
    green = np.median(edge, 0)
    c[:118, :235] = green                                   # the generator's watermark sits on bare green
    # Backdrop = the key colour, or the key colour in shade (a shoe's shadow): one hue, any brightness.
    k = c @ green / (green @ green)
    off = np.linalg.norm(c - k[..., None] * green, axis=2)
    pure = (k > 0.4) & (k < 1.2) & (off < 26 * np.clip(k, 0.5, 1))
    solid = nd.binary_opening(pure, disk(2))
    label, n = nd.label(solid)
    size = np.bincount(label.ravel()); keep = size >= 14; keep[0] = False
    back = keep[label]
    # What the backdrop looks like behind each pixel, spread inwards from the bare parts.
    def spread(sigma):
        w = nd.gaussian_filter(back.astype(np.float32), sigma)
        return w, np.stack([nd.gaussian_filter(c[..., i] * back, sigma) for i in range(3)], 2) / np.maximum(w, 1e-6)[..., None]
    w, behind = spread(5); _, wide = spread(40)
    behind = np.where((w > 1e-3)[..., None], behind, wide)
    # Colour difference: green minus the larger of red and blue. Black, pink, cyan and yellow all score <= 0,
    # so between any of them and the backdrop it falls in proportion to how much backdrop shows through.
    diff = lambda x: x[..., 1] - np.maximum(x[..., 0], x[..., 2])
    share = np.clip(diff(c) / np.maximum(diff(behind), 12), 0, 1)
    # Only pixels that hang together with the backdrop may turn transparent. A cyan/yellow seam inside a shoe also
    # scores as green, but the ink around the shoe keeps it out of reach.
    near = nd.binary_dilation(back, disk(3))
    reach = nd.binary_propagation(back, mask=(share > 0.10) | back) | near
    alpha = np.where(back, 0, np.where(reach, 1 - share, 1))
    alpha = np.clip((alpha - 0.07) / 0.86, 0, 1)
    a = np.maximum(alpha, 1e-3)[..., None]
    rgb = np.clip((c - (1 - a) * behind) / a, 0, 255)
    rim = nd.binary_dilation(back | (reach & (share > 0.1)), disk(3))   # spill: green light and chroma bleed on the ink
    lid = np.maximum(rgb[..., 0], rgb[..., 2])
    rgb[..., 1] = np.where(rim, np.minimum(rgb[..., 1], lid), rgb[..., 1])
    # Left-overs: islands with no solid middle (motion smear, codec dust). Slime drops have one and stay.
    label, n = nd.label(alpha > 0.04)
    if n:
        ids = np.arange(1, n + 1)
        area = nd.sum(alpha, label, ids); top = nd.maximum(nd.uniform_filter(alpha, 3), label, ids)
        bad = np.r_[False, (area < 24) | (top < 0.8)]
        alpha = np.where(bad[label], 0, alpha)
    return np.dstack([rgb / 255, alpha]).astype(np.float32)


def cell(rgba):
    """Places a keyed frame in its CELL x CELL box (premultiplied area/Lanczos resampling)."""
    a = rgba[..., 3:]; pre = np.concatenate([rgba[..., :3] * a, a], 2)
    box = [FOOT[0] - ANCHOR[0] / SCALE, FOOT[1] - ANCHOR[1] / SCALE]; side = CELL / SCALE
    pad = 40; pre = np.pad(pre, ((pad, pad), (pad, pad), (0, 0)))
    box = (box[0] + pad, box[1] + pad, box[0] + pad + side, box[1] + pad + side)
    out = np.stack([np.asarray(Image.fromarray(pre[..., i]).resize((CELL, CELL), Image.LANCZOS, box=box)) for i in range(4)], 2)
    a = np.clip(out[..., 3:], 0, 1); a[a < 0.012] = 0
    rgb = np.clip(np.where(a > 0, out[..., :3] / np.maximum(a, 1e-3), 0), 0, 1)
    return np.round(np.concatenate([rgb, a], 2) * 255).astype(np.uint8)


def loop(frames, first, last, short, long):
    """The stretch whose end runs into its start most smoothly: position and motion both have to match."""
    small = [np.asarray(Image.fromarray(f).resize((128, 128), Image.BOX)).astype(np.float32) for f in frames]
    small = [np.dstack([s[..., :3] * s[..., 3:] / 255, s[..., 3]]) for s in small]
    d = lambda i, j: float(np.abs(small[i] - small[j]).mean())
    step = [d(i, i + 1) for i in range(first, last)]
    best = min((d(i, i + n) * 2 + d(i + 1, i + n + 1) + d(i - 1, i + n - 1), i, n)
               for n in range(short, long + 1) for i in range(first, last - n + 1) if i + n + 1 < len(small))
    _, i, n = best
    return i, n, dict(seam=round(d(i + n - 1, i), 3), usual_step=round(float(np.median(step)), 3), largest_step=round(max(step), 3), same_pose=round(d(i, i + n), 3))


def save(path, sheet):
    Image.fromarray(sheet).save(path, 'WEBP', **QUALITY)


def main():
    p = argparse.ArgumentParser(); p.add_argument('raw', type=Path); p.add_argument('--out', type=Path, default=Path(__file__).resolve().parent.parent / 'assets')
    o = p.parse_args(); report, saving = {}, []
    with ProcessPoolExecutor() as pool:
        for name, clip in CLIPS.items():
            files = sorted((o.raw / name).glob('frame_*.png')); at = [float(re.search(r'_([\d.]+)s$', f.stem)[1]) for f in files]
            inside = [i for i, t in enumerate(at) if clip['span'][0] - 1e-6 <= t <= clip['span'][1] + 1e-6]
            frames = [cell(f) for f in pool.map(key, files, chunksize=4)]
            info = {}
            if 'loop' in clip:
                i, n, info = loop(frames, inside[0], inside[-1], *clip['loop']); pick = list(range(i, i + n))
            else:
                pick = [inside[round(v)] for v in np.linspace(0, len(inside) - 1, clip['take'])]
            rows = -(-len(pick) // clip['cols']); sheet = np.zeros((rows * CELL, clip['cols'] * CELL, 4), np.uint8)
            for k, i in enumerate(pick):
                y, x = k // clip['cols'] * CELL, k % clip['cols'] * CELL; sheet[y:y + CELL, x:x + CELL] = frames[i]
            path = o.out / f'anim_{name}.webp'; saving.append((name, path, pool.submit(save, path, sheet)))
            report[name] = dict(frames=len(pick), cols=clip['cols'], sheet=f'{sheet.shape[1]}x{sheet.shape[0]}', seconds=[at[pick[0]], at[pick[-1]]], picked=pick, **info)
        for name, path, job in saving:
            job.result(); report[name]['bytes'] = path.stat().st_size
    print(json.dumps(report, indent=1)); print('total', sum(r['bytes'] for r in report.values()))


if __name__ == '__main__':
    main()
