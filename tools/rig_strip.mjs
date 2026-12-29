// Films the running game and saves eight live poses of the rig as assets/previews/07_rig_bone_animation_strip.png.
// Nothing is posed by hand: each cell is a frame of the stage as the player sees it, taken at the peak of the motion.
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { serve, launch } from '../tests/browser.mjs';

const root = decodeURIComponent(new URL('..', import.meta.url).pathname);
// label, state, the span to film in ms after the cue, and what makes a frame the peak
const POSES = [
  ['GROOVE_A', 'IDLE_GROOVE', 1200, 2600, (j) => j.arm_right - j.arm_left - j.torso * 3],
  ['GROOVE_B', 'IDLE_GROOVE', 1200, 2600, (j) => j.arm_left - j.arm_right + j.torso * 3],
  ['THINKING', 'THINKING', 1500, 1700, () => 0],
  ['TENSION', 'TENSION', 1200, 1400, () => 0],
  ['STRIKE_SWING', 'STRIKE_LEFT', 120, 260, (j) => Math.abs(j.arm_right) * 2 + Math.abs(j.leg_left)],
  ['FLAG_WINK', 'FLAG_WINK', 240, 480, (j) => Math.abs(j.arm_right) + Math.abs(j.arm_left)],
  ['FEVER_DANCE', 'FEVER_DANCE', 1200, 2400, (j) => Math.abs(j.arm_right) + Math.abs(j.arm_left) + Math.abs(j.leg_right - j.leg_left)],
  ['MISS_STUMBLE', 'MISS_RECOIL', 260, 900, (j) => Math.abs(j.torso) + Math.abs(j.head_base)],
];

const server = await serve(root), chrome = await launch(), dir = await mkdtemp(join(tmpdir(), 'nbs-strip-'));
const page = await chrome.page({ width: 1280, height: 800, scale: 2 });
await page.goto(`${server.url}?qa&seed=1`);
await page.run(() => { // from here on only this script names the state
  const c = __nbs.character, ask = c.trigger; let cued = false;
  c.trigger = function (...a) { return cued ? ask.apply(c, a) : undefined; };
  globalThis.__cue = (s, d) => { cued = true; try { c.trigger(s, performance.now(), d); } finally { cued = false; } };
});
const files = [];
for (const [label, state, from, to, peak] of POSES) {
  await page.run((s) => { __cue('IDLE_GROOVE', {}); return s; }, state);
  await new Promise((r) => setTimeout(r, 900));
  const shot = await page.run((s, a, b, score) => new Promise((done) => {
    const c = __nbs.character, back = document.getElementById('back'), rate = back.width / innerWidth, value = (0, eval)(score);
    const board = document.getElementById('board').getBoundingClientRect(), keep = document.createElement('canvas'), g = keep.getContext('2d');
    const mid = c.at({ x: 882, y: 0 }).x, foot = c.box.floor, tall = c.size * 1.24, wide = tall * 0.75;
    keep.width = 600; keep.height = 800;
    let best = -Infinity, at = 0; const t0 = performance.now();
    __cue(s, { to: { x: board.x + board.width * 0.3, y: board.y + board.height * 0.35 }, side: 0 });
    const film = () => {
      const age = performance.now() - t0, now = value(c.joints);
      if (age >= a && now > best) { best = now; at = age; g.drawImage(back, (mid - wide / 2) * rate, (foot + tall * 0.06 - tall) * rate, wide * rate, tall * rate, 0, 0, 600, 800); }
      if (age < b) requestAnimationFrame(film); else done({ at: Math.round(at), joints: { ...c.joints }, url: keep.toDataURL('image/png') });
    };
    requestAnimationFrame(film);
  }), state, from, to, String(peak));
  const file = join(dir, `${label}.png`); files.push(label, file);
  await writeFile(file, Buffer.from(shot.url.split(',')[1], 'base64'));
  console.log(label, `${shot.at} ms`);
}
await chrome.close();
execFileSync('python3', ['-c', `
import sys
from PIL import Image, ImageDraw, ImageFont
out, font, cells = sys.argv[1], sys.argv[2], sys.argv[3:]
W, H, BAR, GAP = 600, 800, 56, 12
page = Image.new('RGB', (4 * (W + GAP) + GAP, 2 * (H + BAR + GAP) + GAP), (12, 6, 28))
pen = ImageDraw.Draw(page); face = ImageFont.truetype(font, 34)
for i in range(0, len(cells), 2):
    x, y = GAP + i // 2 % 4 * (W + GAP), GAP + i // 8 * (H + BAR + GAP)
    page.paste(Image.open(cells[i + 1]).convert('RGB'), (x, y + BAR))
    pen.text((x + 8, y + BAR / 2), cells[i], (255, 230, 77), face, anchor='lm')
page.save(out, optimize=True)
`, join(root, 'assets/previews/07_rig_bone_animation_strip.png'), '/System/Library/Fonts/Supplemental/Arial Bold.ttf', ...files]);
await rm(dir, { recursive: true });
if (page.problems.length) { console.error(page.problems); process.exit(1); }
console.log('assets/previews/07_rig_bone_animation_strip.png');
process.exit(0);
