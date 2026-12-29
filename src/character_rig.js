// The slime-hood girl as a true skeleton: twenty parts on sixteen joints, drawn from one atlas.
//
// Three layers: rig.js knows bones and pictures, dancer.js knows how she moves, this file puts her on the stage with
// her outline, goo, sleeve trails, sweat, dizzy stars and the pet. The game only ever calls the CharacterStage methods.
import { CharacterStage } from './character_stage.js';
import { Dancer } from './dancer.js';
import { INK, RAINBOW, TAU, clamp, lerp, mix, outCubic, smooth, surface } from './gfx.js';
import { Pet } from './pet.js';
import { MIDDLE, Rig, SOLE } from './rig.js';
import { rgba, star } from './board.js';

const ART = new URL('../assets/art/', import.meta.url).href;
const GOO = ['#FF4FC3', '#35F3FF', '#B15CFF', '#FFE84A'];
const PAD = { left: 900, right: 900, up: 1960, down: 120 }; // rig units around the spot between her shoes: room for sleeves overhead in a jump
const TRAIL = 130; // ms a sleeve leaves neon behind
const MOOD = { FEVER_DANCE: 'fever', MISS_RECOIL: 'miss', VICTORY_ENCORE: 'victory' };

const fetchArt = async (path) => { const image = new Image(); image.src = ART + path; await image.decode(); return image; };

export class RigCharacter extends CharacterStage {
  static async load() {
    const [data, atlas, pet] = await Promise.all([fetch(`${ART}rig/rig_manifest.json`).then((r) => { if (!r.ok) throw new Error(`rig manifest ${r.status}`); return r.json(); }), fetchArt('rig/rig_atlas.webp'), fetchArt('slime_b/pet.webp')]);
    return new this(new Rig(data, atlas), pet);
  }

  constructor(rig, pet) {
    super();
    this.rig = rig; this.dancer = new Dancer(rig); this.pet = new Pet(pet);
    this.goo = []; this.waves = []; this.front = []; this.trails = { arm_right: [], arm_left: [] };
    this.recoil = 0; this.beatNo = -1; this.spin = 0; this.heat = 0; this.blow = 'arm_left'; this.wide = true;
    this.aura = this.ring(); this.pad = surface(2, 2); this.halo = surface(2, 2);
  }

  layout(box) {
    super.layout(box);
    const size = (this.size = Math.min(box.hero ? (box.floor - box.y - 4) * 1.06 : box.h * 1.02, box.w * (box.hero ? 0.95 : 1.12)));
    this.k = size * 0.00063; // CSS pixels per rig unit: she stands 0.9 × size tall
    this.cx = box.x + box.w * 0.5; this.dancer.toBoard = box.hero ? 0.35 : 1;
    this.res = Math.min(2, globalThis.devicePixelRatio || 1, 1100 / size);
    const px = this.k * this.res;
    this.pad = surface((PAD.left + PAD.right) * px, (PAD.up + PAD.down) * px); this.halo = surface(this.pad.width / 2, this.pad.height / 2);
    const side = Math.min(size * 0.7, box.w / 2 - size * 0.19), tight = side < size * 0.5, pet = size * (tight ? 0.25 : 0.31);
    const drift = size * (tight ? 0.05 : 0.11);
    this.pet.layout({
      size: pet, x: Math.min(this.cx + side, box.x + box.w - pet * 0.5 - drift), y: box.floor - size * (tight ? (box.h < 300 ? 0.4 : 0.85) : 0.66), rx: drift, ry: size * 0.07,
      body: { x: this.cx, y: box.floor - size * 0.25, rx: Math.min(size * 0.56, this.cx - pet * 0.56), ry: size * 0.19 },
    });
  }
  /** Rig units to CSS pixels. */
  at(p) { return { x: this.cx + (p.x - MIDDLE) * this.k, y: this.box.floor + (p.y - SOLE) * this.k }; }
  palm(arm) { return this.at(this.dancer.onPart(arm, 880)); }

  look(x, y) {
    this.dancer.aim = x === undefined ? null : { x: clamp((x - this.cx) / (this.size * 0.9), -1, 1), y: clamp((y - (this.box.floor - this.size * 0.6)) / (this.size * 0.7), -1, 1) };
  }
  reset(t) {
    super.reset(t);
    this.dancer.action = null; this.goo.length = this.waves.length = this.front.length = this.trails.arm_right.length = this.trails.arm_left.length = 0; this.pet.reset(); this.heat = 0;
  }
  get reaching() { return this.front.length > 0 || this.pet.dashing; }
  hand() { return this.dancer.world ? this.palm(this.blow) : super.hand(); }
  get lift() { return clamp(this.dancer.out.air / 150); }
  /** For tests and for the debug handle: what the skeleton is doing right now. */
  get joints() { return this.dancer.joints; }
  get pupilOffset() { return this.dancer.pupilOffset; }

  enter(state, previous, t) {
    this.dancer.enter(state, t);
    if (state === 'MISS_RECOIL') { this.recoil = t; this.splash(t, 14, 1); }
    if (state === 'FEVER_DANCE') this.splash(t, 24, 1.2);
    if (state === 'VICTORY_ENCORE') this.splash(t, 20, 1.1);
  }
  move(state, t, { power = 0.3, to, area } = {}) {
    if (this.hold === 'MISS_RECOIL' || this.hold === 'VICTORY_ENCORE') return; // the run is over
    this.dancer.play(state, t, { power }); this.heat = 1;
    if (state === 'STRIKE_LEFT' || state === 'STRIKE_RIGHT') {
      this.blow = state === 'STRIKE_LEFT' ? 'arm_right' : 'arm_left';
      this.waves.push({ kind: 'kick', leg: state === 'STRIKE_LEFT' ? 'leg_left' : 'leg_right', t: t + 130, life: 420 }); this.splash(t + 110, 5, 0.6);
    } else if (state === 'COMBO_SMASH') {
      this.blow = 'arm_left'; this.waves.push({ kind: 'ripple', t: t + 120, life: 620 }); this.splash(t + 100, 10 + power * 20, 0.8 + power * 0.5);
      if (to && !this.reduced) this.pet.sprint(t, to, this.size * 0.95);
    } else if (state === 'FLAG_WINK') {
      this.blow = 'arm_left'; if (to) this.front.push({ kind: 'dart', t: t + 110, life: 420, to });
    } else {
      this.blow = 'arm_left'; this.splash(t, 24, 1.2); this.waves.push({ kind: 'ripple', t: t + 160, life: 700 });
      if (area) this.front.push({ kind: 'laser', t: t + 190, life: 560, area });
    }
  }

  tick({ t, dt, beat, fever, act }) {
    const { dancer } = this, mood = MOOD[this.hold] || 'idle';
    this.act = act; dancer.reduced = this.reduced;
    this.heat += ((mood === 'idle' ? 0.35 : 1) - this.heat) * Math.min(1, dt * 1.6);
    dancer.side = { x: clamp((this.pet.x - this.cx) / (this.size * 0.7), -1, 1), y: -0.3 };
    dancer.step({ t, dt, beat, act });
    this.pet.step({ t, dt, mood, reduced: this.reduced });
    this.spin += dt * (this.reduced ? 0.12 : 0.55) * (0.4 + fever);
    const now = Math.floor(dancer.phase);
    if (now !== this.beatNo) { this.beatNo = now; this.ooze(t, act, mood); }
    for (const arm of ['arm_right', 'arm_left']) { // neon only where a sleeve is really fast
      const trail = this.trails[arm], p = this.palm(arm), before = trail.at(-1), v = before ? Math.hypot(p.x - before.x, p.y - before.y) / this.size / Math.max(dt, 1e-3) : 0;
      trail.push({ ...p, t, v }); while (trail[0].t < t - TRAIL) trail.shift();
    }
  }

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
      const p = this.at(this.dancer.onPart(...[['ear_left', 60], ['arm_right', 800], ['arm_left', 800]][Math.floor(Math.random() * 3)]));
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

  drawWaves(g, t, back) {
    const s = this.size;
    this.waves = this.waves.filter((w) => t - w.t < w.life);
    for (const w of this.waves) {
      const p = (t - w.t) / w.life;
      if (p < 0) continue;
      if ((w.kind === 'ripple') !== back) continue;
      if (w.kind === 'ripple') { // a ring of jelly that washes out into the scenery
        for (const [color, late] of [['#FF4FC3', 0], ['#35F3FF', 0.09]]) {
          const q = clamp(p - late), r = s * (0.25 + outCubic(q) * 0.75);
          g.globalAlpha = (1 - p) * 0.7; g.strokeStyle = color; g.lineWidth = s * 0.03 * (1 - p) + 1; g.beginPath();
          for (let i = 0; i <= 64; i++) { const a = (i / 64) * TAU, o = r * (1 + 0.035 * Math.sin(a * 7 + p * 14)); g.lineTo(this.cx + Math.cos(a) * o, this.box.floor - s * 0.4 + Math.sin(a) * o * 0.8); }
          g.closePath(); g.stroke();
        }
      } else { // star rings off the sole
        const o = this.at(this.dancer.onPart(w.leg, 1180));
        for (const [color, late, big] of [['#FFE84A', 0, 0.19], ['#35F3FF', 0.12, 0.23], ['#FFFFFF', 0.22, 0.16]]) {
          const q = clamp((p - late) / (1 - late));
          if (!q) continue;
          g.globalAlpha = 1 - q; g.strokeStyle = color; g.lineWidth = s * 0.024 * (1 - q) + 1; star(g, o.x, o.y, s * big * outCubic(q), 0.62, 8, q * 0.6); g.stroke();
        }
      }
    }
    g.globalAlpha = 1;
  }
  drawDizzy(g, t, front) {
    const s = this.size, c = this.at(this.dancer.onHead(575, 60)), turn = (t - this.recoil) / 1000 * (this.reduced ? 1.2 : 4.2), into = clamp((t - this.recoil - 120) / 260);
    for (let i = 0; i < 3; i++) {
      const a = turn + (i / 3) * TAU, near = Math.sin(a);
      if (near > 0 !== front) continue;
      const r = s * 0.052 * (0.85 + near * 0.25) * into;
      g.lineWidth = s * 0.018; g.strokeStyle = INK; g.lineJoin = 'round'; star(g, c.x + Math.cos(a) * s * 0.27, c.y + near * s * 0.05, r, 0.5, 5, a); g.stroke();
      g.fillStyle = ['#FFE84A', '#35F3FF', '#FF4FC3'][i]; g.fill();
    }
  }
  rim(g, beat, pulse) {
    const w = this.halo.width, h = this.halo.height, a = this.act, [c1, c2, c3] = this.colors;
    const ink = g.createLinearGradient(0, h * 0.1, w, h * 0.9);
    if (this.hold === 'MISS_RECOIL') { ink.addColorStop(0, '#FF2E7E'); ink.addColorStop(1, '#FF6FB1'); }
    else if (a > 2.2) for (let i = 0; i <= 6; i++) ink.addColorStop(i / 6, mix(RAINBOW[(i + Math.floor(beat / 2)) % 7], RAINBOW[(i + Math.floor(beat / 2) + 1) % 7], (beat / 2) % 1));
    else { // soft violet in Act I, then pink against cyan, then the track's hot colour on the beat
      const k = smooth(clamp(a)), hot = smooth(clamp(a - 1)) * pulse;
      ink.addColorStop(0.2, mix(mix('#A78BFF', '#FF4FC3', k), c3 || c1, hot)); ink.addColorStop(0.8, mix(mix('#8F7BFF', '#35F3FF', k), c2, hot * 0.5));
    }
    g.globalCompositeOperation = 'source-in'; g.fillStyle = ink; g.fillRect(0, 0, w, h); g.globalCompositeOperation = 'source-over';
  }

  /** Ribbons drawn out of the last sleeve positions. */
  drawTrails(g, t) {
    if (this.reduced) return;
    g.lineCap = g.lineJoin = 'round';
    for (const [arm, colors] of [['arm_right', ['#35F3FF', '#FFFFFF']], ['arm_left', ['#FF4FC3', '#FFE84A']]]) {
      const trail = this.trails[arm];
      for (const [color, wide] of [[colors[0], 0.085], [colors[1], 0.022]]) for (let i = 1; i < trail.length; i++) {
        const a = trail[i - 1], b = trail[i], p = 1 - (t - b.t) / TRAIL, hot = clamp((b.v - 1.7) / 1.6);
        if (!hot || p <= 0) continue;
        g.globalAlpha = hot * p * 0.8; g.strokeStyle = color; g.lineWidth = this.size * wide * p + 0.5; g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke();
      }
    }
    g.globalAlpha = 1; g.lineCap = 'butt';
  }

  /** The bead that rolls down her temple while a tricky number is open. */
  drawSweat(g, t) {
    const s = this.size, { since, sighAt } = this.dancer, tense = this.hold === 'TENSION';
    const age = tense ? t - since : t - sighAt, p = tense ? (age % 1500) / 1500 : age / 420;
    if (age < 0 || p >= 1 || (!tense && age > 420)) return;
    const o = this.at(this.dancer.onHead(890, 500)), big = s * 0.038 * (tense ? outCubic(clamp(age / 260)) : 1), y = o.y + s * (tense ? 0.085 * p * p : -0.12 * p), x = o.x + s * (tense ? 0.012 * p : 0.12 * p);
    g.globalAlpha = tense ? clamp((1 - p) * 5) * clamp(p * 9 + (age < 1500 ? 1 : 0)) : 1 - p;
    g.beginPath(); g.moveTo(x, y - big * 1.25); g.bezierCurveTo(x + big * 0.25, y - big * 0.6, x + big * 0.72, y - big * 0.2, x + big * 0.72, y + big * 0.3); g.arc(x, y + big * 0.3, big * 0.72, 0, Math.PI); g.bezierCurveTo(x - big * 0.72, y - big * 0.2, x - big * 0.25, y - big * 0.6, x, y - big * 1.25); g.closePath();
    g.lineJoin = 'round'; g.lineWidth = s * 0.012; g.strokeStyle = INK; g.stroke(); g.fillStyle = '#7FEBFF'; g.fill();
    g.fillStyle = '#FFFFFF'; g.beginPath(); g.ellipse(x - big * 0.26, y + big * 0.28, big * 0.15, big * 0.27, 0.3, 0, TAU); g.fill(); g.globalAlpha = 1;
  }

  /** The whole skeleton on its own sheet, then a sticker edge cut from its silhouette. */
  drawBody(g, { beat, pulse }) {
    const { pad, halo, dancer, k, res } = this, q = pad.getContext('2d'), px = k * res, o = dancer.out, wide = 1 + o.sq * 0.8, tall = 1 - o.sq;
    q.setTransform(1, 0, 0, 1, 0, 0); q.clearRect(0, 0, pad.width, pad.height);
    q.setTransform(px * wide, 0, 0, px * tall, PAD.left * px - MIDDLE * px * wide, PAD.up * px - SOLE * px * tall);
    this.rig.draw(q, dancer.world, dancer.bends, dancer.face);

    const h = halo.getContext('2d'), w = halo.width, l = halo.height, edge = Math.max(1, this.size * 0.0075 * res / 2);
    h.setTransform(1, 0, 0, 1, 0, 0); h.clearRect(0, 0, w, l);
    for (let i = 0; i < 8; i++) h.drawImage(pad, Math.cos(i * TAU / 8) * edge, Math.sin(i * TAU / 8) * edge, w, l);
    this.rim(h, beat, pulse);
    const x = this.cx - PAD.left * k, y = this.box.floor - PAD.up * k, W = pad.width / res, H = pad.height / res;
    g.globalAlpha = 0.16 + pulse * 0.14 * this.heat; const far = this.size * 0.012; for (const [dx, dy] of [[-far, 0], [far, 0], [0, -far], [0, far]]) g.drawImage(halo, x + dx, y + dy, W, H); // glow
    g.globalAlpha = clamp(0.62 + this.act * 0.08 + pulse * 0.2); g.drawImage(halo, x, y, W, H);
    g.globalAlpha = 1; g.drawImage(pad, x, y, W, H);
  }

  draw(g, frame) {
    this.tick(frame);
    const { t, pulse, fever } = frame, s = this.size, look = { colors: this.colors, act: this.act, pulse }, miss = this.hold === 'MISS_RECOIL', near = this.pet.dashing; // a dashing pet is drawn over the board instead
    if (fever > 0.02) {
      const r = s * (1.18 + pulse * 0.1 * this.heat);
      g.save(); g.translate(this.cx, this.box.floor - s * 0.42); g.rotate(this.spin);
      g.globalAlpha = fever * (0.5 + pulse * 0.25 * this.heat); g.drawImage(this.aura, -r / 2, -r / 2, r, r); g.restore();
    }
    this.drawWaves(g, t, true); this.drawGoo(g, t, true);
    if (this.pet.behind && !near) this.pet.draw(g, look);
    if (miss) this.drawDizzy(g, t, false);
    this.drawTrails(g, t);
    this.drawBody(g, frame);
    if (miss) this.drawDizzy(g, t, true);
    this.drawSweat(g, t); this.drawWaves(g, t, false); this.drawGoo(g, t, false);
    if (!this.pet.behind && !near) this.pet.draw(g, look);
  }

  drawFront(g, { t, pulse }) {
    this.front = this.front.filter((f) => t - f.t < f.life);
    for (const f of this.front) {
      const p = (t - f.t) / f.life;
      if (p < 0) continue;
      if (f.kind === 'dart') {
        f.from ??= this.palm('arm_left');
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
