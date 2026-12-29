// The slime-hood girl: four filmed clips and four drawings.
//
// Idle, both strikes and FEVER are frame-by-frame animations on sprite sheets (tools/build_anim.py). A wink, a miss and
// the victory are single drawings. The sheets stream in after the game has started; until one is there, the drawing of
// the same pose stands in for it. All of them share one scale and one planted foot, so a change of pose never jumps.
//
// Neither is moved as one flat card. Each frame is cut into STRIPS horizontal bands, and every band is bent, widened
// and shifted on its own around the planted foot. For a drawing the springs do all the acting; a clip brings its own
// motion, so there they only add the glance after the pointer and a short jolt on impact.
import { CharacterStage } from './character_stage.js';
import { rgba, star } from './board.js';
import { TAU, RAINBOW, INK, clamp, lerp, smooth, outCubic, mix, surface } from './gfx.js';
import { Spring } from './spring.js';
import { Pet } from './pet.js';

const STRIPS = 20, TALL = 0.79, ART = 'assets/art/slime_b/';
// Shares of the square sheet. x, y: the planted point. lean: where the weight goes. drips: sleeves and hem.
const POSES = {
  idle: { file: 'idle_a', x: 0.5, y: 0.89, lean: -0.32, drips: [[0.34, 0.49], [0.72, 0.52], [0.36, 0.64]] },
  strike_l: { x: 0.44, y: 0.8915, lean: 0.75, tip: [0.71, 0.41], drips: [[0.66, 0.57], [0.3, 0.6], [0.8, 0.47]] },
  strike_r: { x: 0.565, y: 0.896, lean: -0.6, tip: [0.29, 0.51], drips: [[0.45, 0.6], [0.7, 0.55], [0.79, 0.43]] },
  flag_wink: { x: 0.479, y: 0.8905, lean: 0.25, tip: [0.375, 0.37], drips: [[0.29, 0.54], [0.7, 0.6], [0.62, 0.62]] },
  fever: { x: 0.5, y: 0.856, lean: 0, drips: [[0.26, 0.52], [0.69, 0.48], [0.34, 0.62]] },
  miss: { x: 0.46, y: 0.8915, lean: -0.5, tip: [0.38, 0.175], drips: [[0.18, 0.6], [0.24, 0.67], [0.64, 0.64]] },
  victory: { x: 0.465, y: 0.8955, lean: 0.1, drips: [[0.29, 0.54], [0.56, 0.62], [0.68, 0.36]] },
};
// Sheets of CELL px frames, `cols` to a row. x, y: the planted point in a cell; a cell covers as much of her as a whole drawing does.
// Loops run at `fps` for a 128 BPM track and follow the tempo a little; the others play once in `ms`. punch: as below.
const CELL = 512;
export const CLIPS = {
  idle: { frames: 24, cols: 6, fps: 12, x: 0.464, y: 0.9375 },
  strike_l: { frames: 16, cols: 4, ms: 840, x: 0.4415, y: 0.9375, punch: [0.08, -0.05, 0, 0, 0.02] },
  strike_r: { frames: 14, cols: 4, ms: 820, x: 0.565, y: 0.9375, punch: [-0.06, 0.08, 0, 0, -0.02] },
  fever: { frames: 22, cols: 6, fps: 12, x: 0.499, y: 0.9375, punch: [-0.08, 0.1, 0, 0, 0] },
};
// What a pose does in its first frame: width, height, step to the side, step up (shares of her size) and turn. A loose spring brings it back.
const PUNCH = {
  strike_l: [0.18, -0.12, 0.07, 0, 0.05], strike_r: [-0.12, 0.18, 0.02, 0.03, -0.05], flag_wink: [0.13, -0.1, 0.03, 0, 0.045],
  fever: [-0.12, 0.18, 0, 0.03, 0], miss: [0.18, -0.12, -0.05, 0, 0], victory: [-0.12, 0.18, 0, 0.02, 0.03],
};
const TRAIL = { strike_l: [-1, 0.06], strike_r: [-0.72, 0.6], fever: [0, 1] }; // where the two afterimages stay behind
const GHOST = 180; // ms
const HOLDS = { IDLE_GROOVE: 'idle', FEVER_DANCE: 'fever', MISS_RECOIL: 'miss', VICTORY_ENCORE: 'victory' };
const WINK = 320; // ms a wink is held
const LEFT = CLIPS.strike_l.ms, RIGHT = CLIPS.strike_r.ms, SHOW = 1700; // ms: a strike plays to its end; a big combo dances on until SHOW
const HOT = 1200; // ms after the last action until the glow and the pet calm down in FEVER
const GHOSTS = ['#35F3FF', '#FF4FC3'];
const BREATH = 2.6; // seconds
const GOO = ['#FF4FC3', '#35F3FF', '#B15CFF', '#FFE84A'];
const hump = (x) => Math.exp(-x * x);

const fetchArt = async (url) => {
  const image = new Image(); image.src = url;
  await image.decode();
  return image;
};
/** Decoded away from the main thread where the browser can, so nothing stutters while the game is already running. */
const fetchSheet = async (url) => {
  try { return await createImageBitmap(await (await fetch(url)).blob()); } catch { return fetchArt(url); }
};

export class SlimeCharacter extends CharacterStage {
  static async load() {
    const names = [...Object.keys(POSES), 'pet'], images = await Promise.all(names.map((name) => fetchArt(`${ART}${POSES[name]?.file || name}.webp`)));
    const her = new this(Object.fromEntries(names.map((name, i) => [name, images[i]])));
    her.stream();
    return her;
  }
  /** Fetches the clips behind the running game, the one on screen first. A clip that fails leaves its drawing in place. */
  async stream() {
    const get = async (name) => { try { this.adopt(name, await fetchSheet(`assets/anim_${name}.webp`)); } catch (error) { console.warn(`clip ${name} is missing`, error); } };
    await get('idle');
    await Promise.all(['strike_l', 'strike_r', 'fever'].map(get));
  }
  adopt(name, sheet) {
    if (this.pose === name) { this.old = this.view(name, 0); this.poseAt = performance.now(); this.fade = 200; }
    this.sheets[name] = sheet; this.art[name] = null; this.halos.delete(`${name}0`); this.clock = 0;
    for (let i = 0; i < CLIPS[name].frames; i++) this.queue.push([name, i]);
  }

  constructor(art) {
    super();
    this.art = art; this.sheets = {}; this.pet = new Pet(art.pet);
    this.halos = new Map(); this.queue = []; // outlines by picture, and those still to be baked, one per frame
    this.clock = 0; this.frame = 0; this.bpm = 128; this.hopAt = -1e9;
    this.pose = 'idle'; this.old = null; this.poseAt = -1e9; this.fade = 50; this.step = null; this.leap = 1;
    this.body = new Spring(18, 0.55); // lean
    this.ears = new Spring(12, 0.42); // follows the lean late: 2 × 0.42 / 12 = 70 ms
    this.jelly = new Spring(38, 0.3); // squash
    this.flop = new Spring(14, 0.3); // the ears' own bounce
    this.eyeX = new Spring(5, 0.95); this.eyeY = new Spring(5, 0.95);
    this.punch = new Spring(26, 0.32); this.blow = PUNCH.strike_l; this.hitAt = -1e9; // the burst into an action: 1 = first frame, swings past 0 and settles
    this.squash = this.shift = this.air = this.tilt = 0;
    this.wobble = 0; this.up = 0; this.beatNo = -1;
    this.acted = -1e9; this.heat = 0; this.spin = 0; // last action, how fresh it is, angle of the ring
    this.goo = []; this.waves = []; this.front = []; this.aim = null; this.recoil = 0;
    for (const name of Object.keys(POSES)) if (!CLIPS[name] || name === 'idle') this.halo(this.view(name, 0));
    this.aura = this.ring();
    this.pad = surface(2, 2);
  }

  setTrack(track) { super.setTrack(track); this.bpm = track.bpm; }
  layout(box) {
    super.layout(box);
    const size = (this.size = box.hero ? Math.min(box.h * 1.6, box.w * 1.3) : Math.min(box.h * 1.07, box.w * 1.16));
    this.leap = box.hero ? 0.35 : 1;
    this.cx = box.x + box.w * 0.5;
    this.res = Math.min(2, globalThis.devicePixelRatio || 1, 1100 / size);
    this.pad = surface(size * 1.5 * this.res, size * 1.34 * this.res);
    const side = Math.min(size * 0.66, box.w / 2 - size * 0.19), tight = side < size * 0.5, pet = size * (tight ? 0.27 : 0.33);
    this.pet.layout({
      size: pet, x: this.cx + side, y: box.floor - size * (box.hero ? 0.55 : tight ? (box.h < 300 ? 0.5 : 0.85) : 0.62), rx: size * (tight ? 0.05 : 0.11), ry: size * 0.07,
      body: { x: this.cx, y: box.floor - size * 0.25, rx: Math.min(size * 0.52, this.cx - pet * 0.56), ry: size * 0.19 },
    });
  }

  look(x, y) {
    this.aim = x === undefined ? null : { x: clamp((x - this.cx) / (this.size * 1.1), -1, 1), y: clamp((y - (this.box.floor - this.size * 0.55)) / (this.size * 0.9), -1, 1), t: performance.now() };
  }
  reset(t) {
    super.reset(t);
    this.step = null; this.goo.length = this.waves.length = this.front.length = 0; this.pet.reset(); this.wobble = 0; this.acted = -1e9; this.punch.set(0); this.hitAt = -1e9;
  }
  get lift() { return clamp(this.up * 5); }
  /** True while something has to be drawn over the board. */
  get reaching() { return this.front.length > 0 || this.pet.dashing; }

  /** The clip that is running, or undefined while she is a single drawing. */
  get clip() { return this.sheets[this.pose] && CLIPS[this.pose]; }
  /** One picture of a pose: which square of which image, and where its planted point is. */
  view(pose, frame) {
    const image = this.sheets[pose], c = CLIPS[pose];
    if (!image) return { key: `${pose}0`, image: this.art[pose], sx: 0, sy: 0, n: this.art[pose].width, x: POSES[pose].x, y: POSES[pose].y, v0: 0.08, v1: 0.94 };
    return { key: `${pose}${frame}`, image, sx: (frame % c.cols) * CELL, sy: Math.floor(frame / c.cols) * CELL, n: CELL, x: c.x, y: c.y, v0: 0, v1: 1 };
  }

  /** Where a blow leaves her: glove, shoe or fingertip of the current drawing. */
  hand() { return this.at(POSES[this.pose].tip || [0.6, 0.42]); }

  // ---- states ---------------------------------------------------------------------------------
  enter(state, previous, t) {
    this.step = null; this.acted = t;
    if (state === 'MISS_RECOIL') { this.recoil = t; this.wobble = 1.7; this.ears.kick(-9); this.splash(t, 14, 1); }
    if (state === 'FEVER_DANCE') { this.hopAt = t; this.wobble = 1; this.splash(t, 24, 1.2); }
    if (state === 'VICTORY_ENCORE') { this.wobble = 0.8; this.splash(t, 20, 1.1); }
  }
  move(state, t, { power = 0, side = 0, to, area } = {}) {
    this.acted = t;
    const play = (...steps) => { this.step = { t, steps, end: steps[steps.length - 1][1] }; if (steps[0][0] === this.pose) this.hit(this.pose, t); };
    if (state === 'STRIKE_LEFT') play(['strike_l', LEFT]);
    else if (state === 'STRIKE_RIGHT') play(['strike_r', RIGHT]);
    else if (state === 'COMBO_SMASH') {
      const hit = side ? ['strike_r', RIGHT] : ['strike_l', LEFT];
      if (power > 0.35) play(hit, ['fever', SHOW]); else play(hit);
      this.wobble = Math.max(this.wobble, 0.6 + power); this.splash(t, 10 + power * 20, 0.8 + power * 0.5);
      if (to && !this.reduced) this.pet.sprint(t, to, this.size * 0.95);
    } else if (state === 'FLAG_WINK') {
      play(['flag_wink', WINK]);
      if (to) this.front.push({ kind: 'dart', t: t + 60, life: 420, to });
    } else if (state === 'FEVER_SCAN_ULT') {
      play(['strike_l', LEFT], ['fever', SHOW]);
      if (area) this.front.push({ kind: 'laser', t: t + 190, life: 560, area });
      this.splash(t + 190, 22, 1.2);
    }
  }
  /** The pose that belongs on stage right now. */
  want(t) {
    if (this.step) {
      const at = t - this.step.t, now = this.step.steps.find(([, until]) => at < until);
      if (now) return now[0];
      this.step = null;
    }
    return HOLDS[this.hold];
  }
  swap(pose, t, calm) {
    this.old = this.view(this.pose, this.frame); this.pose = pose; this.poseAt = t; this.clock = this.frame = 0;
    const strike = pose.startsWith('strike');
    this.fade = pose === 'idle' ? 90 : 50;
    if (PUNCH[pose]) this.hit(pose, t); else this.jelly.kick(3 * calm); // back to rest: a short blend and a light landing
    if (strike || pose === 'fever') this.wobble = Math.max(this.wobble, 0.45);
    if (strike && this.hold !== 'MISS_RECOIL') this.waves.push({ kind: pose, t, life: pose === 'strike_l' ? 330 : 420 });
    if (strike && this.act > 0.6) this.waves.push({ kind: 'ripple', t, life: 900 });
  }

  /** The burst: pushed out of shape at once, then the spring swings it back. */
  hit(pose, t) {
    this.blow = this.clip?.punch || PUNCH[pose]; this.hitAt = t; this.punch.set(this.reduced ? 0.2 : 1); this.jelly.kick(this.reduced ? 0.4 : 1.6);
  }

  // ---- soft body ------------------------------------------------------------------------------
  /** Where a height on the drawing ends up. h: 0 at the planted foot, 1 at the tip of the ears. */
  bend(h) {
    const s = this.size, top = clamp((h - 0.6) / 0.4, 0, 1.1), head = smooth(clamp((h - 0.3) / 0.45)), k = clamp(h, 0, 1.1), w = this.wobble * this.soft;
    const x = this.body.x * 0.075 * k ** 1.5 + this.eyeX.x * 0.034 * head + (this.ears.x - this.body.x) * 0.17 * top ** 1.4
      + w * 0.014 * k * Math.sin(h * 9 - this.time * 27) + this.sway * 0.007 * Math.sin(h * 4 - this.time * 1.9) * top ** 1.4; // only the hood and ears drift
    const y = h * TALL * (1 - this.squash * (1 - 0.25 * k)) + (this.breath * 0.007 - this.eyeY.x * 0.014) * head - (this.flop.x - this.squash) * 0.16 * top ** 1.4;
    const wide = (1 + this.jelly.x * 0.7 + this.punch.x * this.blow[0]) * (1 + this.breath * 0.016 * hump((h - 0.56) / 0.17)) * (1 + w * 0.022 * Math.sin(h * 12 + this.time * 21)) * (1 - Math.abs(this.eyeX.x) * 0.03 * head);
    return { x: x * s, y: -y * s, wide };
  }
  /** A point of the current drawing in CSS pixels, after bending. */
  at([u, v]) {
    const p = POSES[this.pose], b = this.bend((p.y - v) / TALL), x = b.x + (u - p.x) * this.size * b.wide, c = Math.cos(this.tilt), s = Math.sin(this.tilt);
    return { x: this.cx + this.shift + x * c - b.y * s, y: this.box.floor - this.up * this.size + x * s + b.y * c };
  }
  /** Paints one picture (see `view`), or its outline, band by band into the pad. */
  mesh(g, p, halo) {
    const { image, sx, sy, n, grow } = halo ? { image: halo.c, sx: 0, sy: 0, n: halo.c.width, grow: halo.grow } : { ...p, grow: 0 }, s = this.size, r = this.res, c = Math.cos(this.tilt) * r, d = Math.sin(this.tilt) * r;
    const ox = this.pad.width / 2, oy = this.pad.height - s * 0.17 * r, unit = (1 + grow * 2) / n; // share of the sheet per image pixel
    const v0 = p.v0 - grow, v1 = p.v1 + grow, first = Math.floor((v0 + grow) / unit), rows = Math.floor((v1 - v0) / unit), tall = rows / STRIPS;
    let from = this.bend((p.y - v0) / TALL);
    for (let i = 0; i < STRIPS; i++) {
      const y0 = Math.round(first + i * tall), y1 = Math.min(n, Math.round(first + (i + 1) * tall)), to = this.bend((p.y - (y1 * unit - grow)) / TALL);
      const ax = ((from.wide + to.wide) / 2) * unit * s, sh = (to.x - from.x) / (y1 - y0), ay = (to.y - from.y) / (y1 - y0);
      const ex = from.x - (p.x + grow) * s * ((from.wide + to.wide) / 2), ey = from.y;
      g.setTransform(c * ax, d * ax, c * sh - d * ay, d * sh + c * ay, ox + c * ex - d * ey, oy + d * ex + c * ey);
      const h = Math.min(n - y0, y1 - y0 + 1); // one spare row hides the seam
      g.drawImage(image, sx, sy + y0, n, h, 0, 0, n, h);
      from = to;
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
  }
  blit(g, alpha, dx = 0, dy = 0) {
    const { pad, res, size } = this, w = pad.width / res, h = pad.height / res;
    g.globalAlpha = alpha;
    g.drawImage(pad, this.cx + this.shift + dx - w / 2, this.box.floor + dy - this.up * size - h + size * 0.17, w, h);
    g.globalAlpha = 1;
  }
  clean() { const g = this.pad.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'source-over'; g.clearRect(0, 0, this.pad.width, this.pad.height); return g; }

  // ---- cached pictures ------------------------------------------------------------------------
  halo(view) {
    let made = this.halos.get(view.key);
    if (!made) this.halos.set(view.key, made = this.outline(view));
    return made;
  }
  /** White sticker edge with a soft glow; the rim light colours it every frame. */
  outline({ image, sx, sy, n: side }) {
    const n = 320, k = n / 440, pad = 26, full = n + pad * 2, c = surface(full, full), g = c.getContext('2d'), flat = surface(n, n), q = flat.getContext('2d');
    q.drawImage(image, sx, sy, side, side, 0, 0, n, n); q.globalCompositeOperation = 'source-in'; q.fillStyle = '#FFFFFF'; q.fillRect(0, 0, n, n);
    g.shadowColor = '#FFFFFF'; g.shadowBlur = 26 * k; g.globalAlpha = 0.8; g.drawImage(flat, pad, pad);
    g.shadowBlur = 0; g.globalAlpha = 1;
    for (let i = 0; i < 20; i++) g.drawImage(flat, pad + Math.cos((i / 20) * TAU) * 3.6 * k, pad + Math.sin((i / 20) * TAU) * 3.6 * k);
    return { c, grow: pad / n };
  }
  /** The picture of this moment in one neon colour with its lines still showing, for the afterimages. */
  tint(view, color) {
    const g = this.clean();
    this.mesh(g, view); g.globalCompositeOperation = 'source-atop'; g.globalAlpha = 0.78; g.fillStyle = color; g.fillRect(0, 0, this.pad.width, this.pad.height);
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
  }
  /** Rainbow ring that turns behind her in FEVER. */
  ring() {
    const n = 420, m = n / 2, c = surface(n, n), g = c.getContext('2d');
    for (let i = 0; i < 126; i++) {
      const k = (i / 126) * 7, a = (i / 126) * TAU;
      g.fillStyle = mix(RAINBOW[Math.floor(k) % 7], RAINBOW[(Math.floor(k) + 1) % 7], k % 1);
      g.beginPath(); g.moveTo(m, m); g.arc(m, m, m, a, a + TAU / 126 + 0.02); g.fill();
    }
    g.globalCompositeOperation = 'destination-in';
    const fade = g.createRadialGradient(m, m, m * 0.35, m, m, m);
    for (const [at, alpha] of [[0, 0], [0.45, 0.55], [0.62, 1], [0.7, 0.4], [1, 0]]) fade.addColorStop(at, `rgba(0,0,0,${alpha})`);
    g.fillStyle = fade; g.fillRect(0, 0, n, n);
    return c;
  }

  // ---- slime ----------------------------------------------------------------------------------
  splash(t, count, power) {
    if (this.reduced) count = Math.ceil(count / 5);
    const s = this.size;
    for (let i = 0; i < count && this.goo.length < 110; i++) {
      const a = -Math.PI * (0.08 + Math.random() * 0.84), v = s * power * (0.7 + Math.random() * 1.1);
      this.goo.push({ kind: 'drop', t, x: this.cx + (Math.random() - 0.5) * s * 0.4, y: this.box.floor - s * (0.3 + Math.random() * 0.3), vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: s * (0.008 + Math.random() * 0.016), life: 1300, back: true, color: GOO[i % 4] });
    }
  }
  ooze(t, act, mood) {
    const s = this.size, quiet = this.reduced || this.heat < 0.5, many = quiet ? (this.beatNo % 4 ? 0 : 1) : 1 + Math.round(act * 0.7);
    for (let i = 0; i < many && this.goo.length < 90; i++) {
      const p = this.at(POSES[this.pose].drips[Math.floor(Math.random() * 3)]);
      this.goo.push({ kind: 'drop', t: t + i * 60, ...p, vx: (Math.random() - 0.5) * s * 0.06, vy: 0, r: s * (0.009 + Math.random() * 0.007), life: 1500, color: GOO[(this.beatNo + i) % 3] });
      this.goo.push({ kind: 'bubble', back: true, t: t + i * 110, x: this.cx + (Math.random() - 0.5) * s * 0.75, y: this.box.floor + s * 0.02, vx: 0, vy: -s * (0.12 + Math.random() * 0.12) * (mood === 'fever' ? 2 : 1), r: s * (0.009 + Math.random() * 0.016), life: 2100, color: GOO[i % 3], sway: Math.random() * TAU });
    }
    if (!this.reduced && (mood === 'victory' || act > 2.4) && !(quiet && this.beatNo % 2)) for (let i = 0; i < 3; i++) {
      this.goo.push({ kind: 'glint', t: t + i * 90, x: this.cx + (Math.random() - 0.5) * s * 1.15, y: this.box.floor - s * (0.75 + Math.random() * 0.25), vx: (Math.random() - 0.5) * s * 0.05, vy: s * 0.17, r: s * (0.014 + Math.random() * 0.018), life: 2000, back: true, color: RAINBOW[Math.floor(Math.random() * 7)] });
    }
  }
  /** Bursts, glints and bubbles fly out from behind the body, so nothing lands on the face. */
  drawGoo(g, t, back) {
    const s = this.size, floor = this.box.floor + s * 0.03, pull = s * 2.6;
    this.goo = this.goo.filter((p) => t - p.t < p.life);
    for (const p of this.goo) {
      if (!p.back === back) continue;
      const k = (t - p.t) / 1000, q = (t - p.t) / p.life;
      if (k < 0) continue;
      if (p.kind === 'bubble') {
        const x = p.x + Math.sin(k * 3 + p.sway) * s * 0.018, y = p.y + p.vy * k, r = p.r * Math.min(1, k * 5);
        g.globalAlpha = clamp((1 - q) * 3) * 0.9; g.fillStyle = rgba(p.color, 0.28); g.strokeStyle = mix(p.color, '#FFFFFF', 0.3); g.lineWidth = Math.max(1, s * 0.003);
        g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); g.stroke();
        g.fillStyle = '#FFFFFF'; g.beginPath(); g.arc(x - r * 0.35, y - r * 0.35, r * 0.24, 0, TAU); g.fill();
      } else if (p.kind === 'glint') {
        g.globalAlpha = Math.sin(Math.PI * q); g.fillStyle = p.color;
        star(g, p.x + p.vx * k, p.y + p.vy * k, p.r * (0.7 + 0.3 * Math.sin(k * 9)), 0.3, 4, k); g.fill();
      } else {
        const x = p.x + p.vx * k, y = p.y + p.vy * k + pull * k * k * 0.5, vy = p.vy + pull * k;
        if (vy > 0 && y > floor) { // lands on the platform and flattens
          p.hit ??= t;
          const f = (t - p.hit) / 320;
          if (f >= 1) { p.life = 0; continue; }
          g.globalAlpha = 1 - f; g.fillStyle = p.color; g.beginPath(); g.ellipse(x, floor, p.r * (1.2 + f * 2), p.r * 0.45, 0, 0, TAU); g.fill();
          continue;
        }
        const r = p.r * Math.min(1, k * 7), long = 1.5 + Math.min(1.4, Math.abs(vy) / s * 0.6);
        g.save(); g.translate(x, y); g.rotate(Math.atan2(vy, p.vx) - Math.PI / 2);
        g.globalAlpha = 1; g.beginPath(); g.moveTo(0, -r * long); g.quadraticCurveTo(r * 1.15, -r * 0.1, r * 0.8, r * 0.55); g.arc(0, r * 0.4, r * 0.86, 0.15, Math.PI - 0.15); g.quadraticCurveTo(-r * 1.15, -r * 0.1, 0, -r * long);
        g.lineWidth = Math.max(1.5, r * 0.4); g.strokeStyle = INK; g.stroke(); g.fillStyle = p.color; g.fill();
        g.fillStyle = '#FFFFFF'; g.beginPath(); g.arc(-r * 0.3, r * 0.15, r * 0.24, 0, TAU); g.fill(); g.restore();
      }
    }
    g.globalAlpha = 1;
  }

  // ---- strikes --------------------------------------------------------------------------------
  drawWaves(g, t, back) {
    const s = this.size;
    this.waves = this.waves.filter((w) => t - w.t < w.life);
    for (const w of this.waves) {
      const p = (t - w.t) / w.life, k = outCubic(p);
      if ((w.kind === 'ripple') !== back) continue;
      if (w.kind === 'ripple') { // a ring of jelly that washes out into the scenery
        for (const [color, late] of [['#FF4FC3', 0], ['#35F3FF', 0.09]]) {
          const q = clamp(p - late), r = s * (0.25 + outCubic(q) * 0.75);
          g.globalAlpha = (1 - p) * 0.7; g.strokeStyle = color; g.lineWidth = s * 0.03 * (1 - p) + 1; g.beginPath();
          for (let i = 0; i <= 64; i++) { const a = (i / 64) * TAU, o = r * (1 + 0.035 * Math.sin(a * 7 + p * 14)); g.lineTo(this.cx + Math.cos(a) * o, this.box.floor - s * 0.4 + Math.sin(a) * o * 0.8); }
          g.closePath(); g.stroke();
        }
      } else if (w.kind === 'strike_l') { // pink and cyan crescent behind the fist
        const x = this.cx + s * 0.02, y = this.box.floor - s * 0.42, end = lerp(1.9, -1.15, k), from = Math.min(2.1, end + 1.9 * (1 - p * 0.6));
        for (const [color, r, fat] of [[INK, 0.475, 0.1], ['#FF4FC3', 0.48, 0.075], ['#35F3FF', 0.5, 0.036], ['#FFFFFF', 0.515, 0.012]]) {
          g.globalAlpha = clamp((1 - p) * 2.2); g.fillStyle = color; g.beginPath();
          for (let i = 0; i <= 20; i++) { const a = lerp(from, end, i / 20); g.lineTo(x + Math.cos(a) * r * s, y + Math.sin(a) * r * s * 0.82); }
          for (let i = 20; i >= 0; i--) { const a = lerp(from, end, i / 20), o = r - fat * Math.sin((i / 20) ** 1.6 * Math.PI) * (1 - p * 0.5); g.lineTo(x + Math.cos(a) * o * s, y + Math.sin(a) * o * s * 0.82); }
          g.fill();
        }
      } else { // star rings off the sole
        const o = this.pose === 'strike_r' ? this.at(POSES.strike_r.tip) : { x: this.cx - s * 0.27, y: this.box.floor - s * 0.38 };
        for (const [color, late, big] of [['#FFE84A', 0, 0.3], ['#35F3FF', 0.12, 0.35], ['#FFFFFF', 0.22, 0.24]]) {
          const q = clamp((p - late) / (1 - late));
          if (!q) continue;
          g.globalAlpha = 1 - q; g.strokeStyle = color; g.lineWidth = s * 0.024 * (1 - q) + 1; star(g, o.x, o.y, s * big * outCubic(q), 0.62, 8, q * 0.6); g.stroke();
        }
      }
    }
    g.globalAlpha = 1;
  }
  drawDizzy(g, t, front) {
    const s = this.size, c = this.at(POSES.miss.tip), turn = (t - this.recoil) / 1000 * (this.reduced ? 1.2 : 4.2), into = clamp((t - this.recoil - 120) / 260);
    for (let i = 0; i < 3; i++) {
      const a = turn + (i / 3) * TAU, near = Math.sin(a);
      if (near > 0 !== front) continue;
      const r = s * 0.052 * (0.85 + near * 0.25) * into;
      g.lineWidth = s * 0.018; g.strokeStyle = INK; g.lineJoin = 'round'; star(g, c.x + Math.cos(a) * s * 0.29, c.y + near * s * 0.065, r, 0.5, 5, a); g.stroke();
      g.fillStyle = ['#FFE84A', '#35F3FF', '#FF4FC3'][i]; g.fill();
    }
  }

  // ---- frame ----------------------------------------------------------------------------------
  /** Advances poses and springs. Kept apart from drawing, so it can be tested without a canvas. */
  tick({ t, dt, beat, act = 0 }) {
    const calm = (this.soft = this.reduced ? 0.35 : 1), mood = HOLDS[this.hold], hot = t - this.acted < HOT;
    this.time = t / 1000; this.act = act;
    const pose = this.want(t);
    if (pose !== this.pose) this.swap(pose, t, calm);
    const clip = this.clip;
    if (clip?.fps) { // a loop: a little faster on a faster track, in slow motion behind a dialog
      this.clock += dt * clip.fps * (this.bpm / 128) * (this.paused ? 0.3 : 1) * (this.reduced ? 0.5 : 1);
      this.frame = Math.floor(this.clock) % clip.frames;
    } else this.frame = clip ? clamp(Math.floor(((t - this.hitAt) / clip.ms) * clip.frames), 0, clip.frames - 1) : 0;
    this.heat += ((hot ? 1 : 0) - this.heat) * Math.min(1, dt * 5); this.spin += dt * (this.reduced ? 0 : 0.35 + this.heat * 1.15);
    const no = Math.floor(beat);
    if (no !== this.beatNo) { // the beat may drip slime, never move her
      this.beatNo = no;
      if (mood !== 'miss') this.ooze(t, act, mood);
    }
    const since = (t - this.poseAt) / 1000, aim = this.aim && t - this.aim.t < 2600 && mood !== 'miss' ? this.aim : { x: 0, y: 0 };
    this.eyeX.step(aim.x * calm, dt); this.eyeY.step(aim.y * calm, dt);
    let lean = clip ? 0 : POSES[this.pose].lean * calm;
    if (this.pose === 'victory') lean += Math.sin(since * 9) * 0.6 * Math.exp(-since * 2.4) * calm; // one cheer, then calm
    if (this.pose === 'miss') lean += Math.sin(since * 7) * 0.4 * Math.exp(-since * 2.4) * calm;
    this.body.step(lean, dt); this.ears.step(this.body.x + this.eyeX.x * 0.3, dt);
    this.jelly.step(0, dt); this.jelly.x = clamp(this.jelly.x, -0.12, 0.17);
    this.punch.step(0, dt); if (Math.abs(this.punch.x) < 0.002 && Math.abs(this.punch.v) < 0.05) this.punch.set(0);
    this.squash = this.jelly.x - this.punch.x * this.blow[1]; this.shift = this.punch.x * this.blow[2] * this.size; this.flop.step(this.squash, dt);
    this.wobble = Math.max(0, this.wobble - dt * (mood === 'miss' ? 1.5 : 2.2));
    if (clip) this.wobble = Math.min(this.wobble, 0.3);
    this.sway = clip ? 0 : calm; this.breath = Math.sin((this.time * TAU) / BREATH) * this.sway;
    // Only the start of FEVER and the first cheer leave the floor, once each. Everything else keeps its foot on the same point.
    const arc = (from) => Math.sin(Math.PI * clamp((t - from) / 420)), jump = (this.pose === 'fever' ? 0.075 * arc(this.hopAt) : this.pose === 'victory' ? 0.05 * arc(this.poseAt) : 0) * (this.reduced ? 0.4 : 1) * this.leap;
    this.air += (jump - this.air) * Math.min(1, dt * 26);
    if (!jump && this.air < 0.004) this.air = 0;
    this.up = this.air + Math.max(0, this.punch.x) * this.blow[3] * this.leap;
    const gone = (t - this.recoil) / 1000;
    this.tilt = mood === 'miss' ? -0.24 * Math.exp(-gone * 3.6) * Math.cos(gone * 9) * calm : this.punch.x * this.blow[4];
    this.pet.step({ t, dt, mood: mood === 'fever' && !hot ? 'idle' : mood, reduced: this.reduced });
  }

  rim(g, beat, pulse) {
    const w = this.pad.width, h = this.pad.height, a = this.act, [c1, c2, c3] = this.colors;
    const ink = g.createLinearGradient(0, h * 0.1, w, h * 0.9);
    if (HOLDS[this.hold] === 'miss') { ink.addColorStop(0, '#FF2E7E'); ink.addColorStop(1, '#FF6FB1'); }
    else if (a > 2.2) for (let i = 0; i <= 6; i++) ink.addColorStop(i / 6, mix(RAINBOW[(i + Math.floor(beat / 2)) % 7], RAINBOW[(i + Math.floor(beat / 2) + 1) % 7], (beat / 2) % 1));
    else { // soft violet in Act I, then pink against cyan, then the track's hot colour on the beat
      const k = smooth(clamp(a)), hot = smooth(clamp(a - 1)) * pulse;
      ink.addColorStop(0.2, mix(mix('#A78BFF', '#FF4FC3', k), c3 || c1, hot)); ink.addColorStop(0.8, mix(mix('#8F7BFF', '#35F3FF', k), c2, hot * 0.5));
    }
    g.globalCompositeOperation = 'source-in'; g.fillStyle = ink; g.fillRect(0, 0, w, h); g.globalCompositeOperation = 'source-over';
  }

  draw(g, frame) {
    this.tick(frame);
    const { t, beat, pulse, fever } = frame, now = this.view(this.pose, this.frame), s = this.size, change = clamp((t - this.poseAt) / this.fade), soft = this.fade > 50, look = { colors: this.colors, act: this.act, pulse };
    if (fever > 0.02) {
      const r = s * (0.98 + pulse * 0.08 * this.heat);
      g.save(); g.translate(this.cx, this.box.floor - s * 0.42); g.rotate(this.spin);
      g.globalAlpha = fever * (0.5 + pulse * 0.25 * this.heat); g.drawImage(this.aura, -r / 2 * 1.2, -r / 2 * 1.2, r * 1.2, r * 1.2); g.restore();
    }
    this.drawWaves(g, t, true); this.drawGoo(g, t, true);
    const near = this.pet.dashing; // then it is drawn over the board instead
    if (this.pet.behind && !near) this.pet.draw(g, look);
    if (this.pose === 'miss') this.drawDizzy(g, t, false);

    let q;
    const trail = TRAIL[this.pose], late = (t - this.hitAt) / GHOST;
    if (trail && late < 1 && !this.reduced) for (let i = 1; i >= 0; i--) { // cyan close behind her, pink further back
      const far = (0.08 + 0.09 * i) * (1 - 0.45 * outCubic(late)) * s, split = trail[0] ? 0 : (i ? 0.06 : -0.06) * s;
      this.tint(now, GHOSTS[i]); this.blit(g, (i ? 0.5 : 0.62) * (1 - late * late), trail[0] * far + split, trail[1] * far);
    }
    q = this.clean();
    this.mesh(q, now, this.halo(now)); this.rim(q, beat, pulse);
    this.blit(g, clamp(0.55 + this.act * 0.1 + pulse * (0.12 + 0.23 * this.heat)) * (soft ? change : 1));
    if (change < 1 && this.old) { q = this.clean(); this.mesh(q, this.old); this.blit(g, soft ? 1 - smooth(clamp(change * 2 - 1)) : clamp(1 - change * 1.6)); }
    // The new drawing is solid before the old one lets go, so she is never see-through.
    q = this.clean(); this.mesh(q, now); this.blit(g, soft ? smooth(clamp(change * 2)) : clamp(0.7 + change));

    if (this.pose === 'miss') this.drawDizzy(g, t, true);
    this.drawWaves(g, t, false); this.drawGoo(g, t, false);
    if (!this.pet.behind && !near) this.pet.draw(g, look);
    if (this.queue.length) this.halo(this.view(...this.queue.shift()));
  }

  /** The part that crosses the board: star shot, scan beam and the pet's sprint. */
  drawFront(g, { t, pulse }) {
    this.front = this.front.filter((f) => t - f.t < f.life);
    for (const f of this.front) {
      const p = (t - f.t) / f.life;
      if (p < 0) continue;
      if (f.kind === 'dart') {
        f.from ??= this.at(POSES.flag_wink.tip);
        const { from, to } = f, at = (k) => ({ x: lerp(from.x, to.x, k), y: lerp(from.y, to.y, k) - Math.sin(Math.PI * k) * this.size * 0.16 }), k = clamp(p / 0.8) ** 1.4;
        g.lineCap = 'round';
        for (let i = 7; i > 0; i--) { const a = at(Math.max(0, k - i * 0.035)), b = at(Math.max(0, k - (i - 1) * 0.035)); g.globalAlpha = (1 - i / 8) * clamp((1 - p) * 4); g.strokeStyle = i % 2 ? '#FF4FC3' : '#35F3FF'; g.lineWidth = 9 - i; g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke(); }
        const h = at(k); g.globalAlpha = clamp((1 - p) * 5); g.lineCap = 'butt'; star(g, h.x, h.y, 11 * (1 + Math.max(0, p - 0.8) * 3), 0.42, 4, p * 7);
        g.lineWidth = 5; g.strokeStyle = INK; g.stroke(); g.fillStyle = '#FFE84A'; g.fill();
      } else { // slanted neon bar from the stage side to the far edge
        const { x, y, w, h } = f.area, slant = h * 0.35, k = p * p * (3 - 2 * p), at = lerp(x - slant, x + w + slant, k);
        g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip();
        for (const [color, off, wide, alpha] of [['#FF4FC3', -26, 46, 0.3], ['#B15CFF', -14, 26, 0.45], ['#35F3FF', 0, 14, 0.9], ['#FFFFFF', 4, 5, 1]]) {
          g.globalAlpha = alpha * clamp((1 - p) * 6) * (this.reduced ? 0.5 : 1); g.fillStyle = color;
          g.beginPath(); g.moveTo(at + off + slant / 2, y); g.lineTo(at + off + wide + slant / 2, y); g.lineTo(at + off + wide - slant / 2, y + h); g.lineTo(at + off - slant / 2, y + h); g.fill();
        }
        g.restore();
      }
    }
    g.globalAlpha = 1;
    if (this.pet.dashing) this.pet.draw(g, { colors: this.colors, act: this.act, pulse });
  }
}
