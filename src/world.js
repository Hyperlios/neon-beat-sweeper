// The world behind the stage. Each track has its own place that grows through four acts as the board clears:
// I quiet, II waking, III rushing, IV dawn. Everything is flat 2D shapes; the only moving bitmap is the
// sheet of lit windows, which is repainted only when another window switches on.
import { rgba, star } from './board.js';
import { TAU, INK, clamp, lerp, frac, smooth, outCubic, outBack, mix, surface, hash } from './gfx.js';

export const ACT_AT = [0, 0.25, 0.55, 0.82];
/** Act 0..3 for the share of safe tiles opened. FEVER always plays the finale. */
export const actAt = (progress, fever = false) => (fever ? 3 : ACT_AT.findLastIndex((at) => progress >= at - 1e-9));
/** How much of the scenery is awake: a glimmer in act I, everything by the start of act IV. */
export const wakeAt = (progress) => (progress < 0.25 ? progress * 0.32 : Math.min(1, 0.08 + ((progress - 0.25) / 0.57) * 0.92));

// Per act: sky from zenith to horizon, ground from horizon to the front, far and near silhouettes.
const LOOKS = {
  candy: {
    sky: [['#140A38', '#2B1560', '#5A2A86'], ['#3A0F66', '#C02685', '#FFC95C'], ['#1C0A66', '#7C1FD6', '#FF4FA6'], ['#E85AA8', '#FF9EBB', '#FFEBA6']],
    ground: [['#1D0D45', '#0F0628'], ['#6A1766', '#1C0838'], ['#3C0E7A', '#12052E'], ['#C2407F', '#4A1458']],
    far: ['#2A1660', '#7A1E7C', '#4A16A0', '#E0669F'], near: ['#160A3A', '#3A0F55', '#210A5C', '#8E2E78'],
  },
  cyber: {
    sky: [['#020817', '#06203F', '#0B3F63'], ['#071045', '#0C4C92', '#16B4C6'], ['#10063C', '#3B1BAE', '#0FB6EE'], ['#06407A', '#06B4D4', '#B4FFEA']],
    ground: [['#062A47', '#020A18'], ['#0A4C72', '#050D2C'], ['#1C1478', '#070526'], ['#0A7FA6', '#052048']],
    far: ['#082B4C', '#0B4A80', '#2A1C92', '#0A86B0'], near: ['#04172E', '#072A56', '#140C54', '#064E78'],
  },
  starlight: {
    sky: [['#070518', '#170D3A', '#3B1C5C'], ['#100936', '#471B80', '#C24686'], ['#26073A', '#A81D50', '#FF9340'], ['#D8395A', '#FF9A36', '#FFF0B0']],
    ground: [['#1C0F3C', '#080418'], ['#4A1A5C', '#12082C'], ['#6A1238', '#1C0628'], ['#B8443A', '#4A1030']],
    far: ['#221248', '#5A2272', '#7A1746', '#E0693C'], near: ['#100828', '#2A1048', '#3A0A34', '#8C2A40'],
  },
};

// Node lists in a unit box plus the order in which the lines join them.
const FIGURES = [
  { at: [0.1, 0.24], n: [[0, 0.9], [0.2, 0.1], [0.8, 0], [0.7, 0.75], [0.45, 0.95]], e: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 0]] }, // note
  { at: [0.36, 0.17], n: [[0, 0.2], [0.25, 0.6], [0.5, 0], [0.75, 0.6], [1, 0.2], [0.85, 1], [0.15, 1]], e: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 0]] }, // crown
  { at: [0.05, 0.6], n: [[0.6, 0], [0.15, 0.55], [0.55, 0.5], [0.3, 1], [0.9, 0.38]], e: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 0]] }, // bolt
  { at: [0.4, 0.56], n: [[0, 0.5], [0.3, 0.15], [0.7, 0.3], [1, 0], [0.95, 0.9], [0.65, 0.65], [0.25, 0.85]], e: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 0]] }, // fish
  { at: [0.62, 0.2], n: [[0, 0.4], [0.4, 0.3], [0.6, 0], [0.75, 0.35], [1, 0.5], [0.5, 1]], e: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 0]] }, // star
  { at: [0.84, 0.44], n: [[0, 0], [0.45, 0.2], [0.8, 0.05], [1, 0.6], [0.4, 0.9]], e: [[0, 1], [1, 2], [2, 3], [3, 4]] }, // kite
];
const LINKS = FIGURES.reduce((n, f) => n + f.e.length, 0);
const JELLIES = 14;

const lerpLook = (list, at) => {
  const i = Math.min(2, Math.floor(at)), k = at - i;
  return Array.isArray(list[0]) ? list[0].map((_, n) => mix(list[i][n], list[i + 1][n], k)) : mix(list[i], list[i + 1], k);
};

export class World {
  constructor() {
    this.reduced = false;
    this.act = 0; this.at = 0; // target act and the eased position between acts
    this.wake = 0; this.wakeTo = 0; this.bonus = 0;
    this.glow = 0; this.hurt = 0; this.broken = false;
    this.run = 0; this.speed = 0;
    this.waves = []; this.pops = []; this.born = [];
    this.lit = 0; this.fresh = [];
  }

  setTrack(track) { this.track = track; this.colors = track.colors; this.look = LOOKS[track.id]; if (this.v) this.build(); }

  /** view: { w, h, top, horizon, cx, cy, size, dpr } in CSS pixels; `size` is the height of the character slot. */
  layout(view) {
    this.v = { ...view, u: Math.max(60, view.horizon - view.top), ground: view.h - view.horizon };
    if (this.track) this.build();
  }

  reset() {
    this.act = this.at = this.wake = this.wakeTo = this.bonus = this.glow = this.hurt = 0;
    this.broken = false;
    this.waves.length = this.pops.length = this.born.length = 0;
    this.clearWindows();
  }

  /** climax: show the finale now, whatever the progress. What has woken stays with the progress. */
  setProgress(progress, climax) {
    this.act = actAt(progress, climax);
    this.wakeTo = Math.min(1, wakeAt(progress) + this.bonus);
  }

  /** Every move answers in the world. kind: open | chain | lock | scan | miss | win, from tile (x, y). */
  react(kind, t, { x, y, power = 0 }) {
    const [c1, c2, c3] = this.colors, { w, horizon, u } = this.v;
    if (kind === 'miss') { this.broken = true; this.waves.push({ t, x, y, color: '#FF2E7E', power: 1 }); return; }
    if (kind === 'lock') this.bonus = Math.min(0.12, this.bonus + 0.008);
    const big = kind === 'chain' || kind === 'scan' || kind === 'win';
    this.glow = Math.max(this.glow, big ? 1 : 0.55);
    this.waves.push({ t, x, y, color: kind === 'lock' ? c2 : big ? '#FFFFFF' : c3, power: big ? 1 : 0.6 });
    if (big) this.waves.push({ t: t + 130, x, y, color: c1, power: 0.8 });
    if (this.waves.length > 8) this.waves.splice(0, this.waves.length - 8);
    const count = this.reduced ? 1 : big ? 5 + Math.round(power * 5) : 2;
    for (let i = 0; i < count; i++) {
      const n = Math.random();
      this.pops.push({ t: t + i * 55, x: w * (big ? (i + n) / count : this.v.cx / w + (n - 0.5) * 0.8 * Math.min(1, this.v.cx / w * 2)), rise: u * (0.2 + Math.random() * 0.45), r: Math.max(9, u * (0.028 + Math.random() * 0.03)) * (big ? 1.25 : 1), color: [c2, c3, c1, '#FFFFFF'][i % 4], spin: Math.random() - 0.5 });
    }
    if (this.pops.length > 40) this.pops.splice(0, this.pops.length - 40);
  }

  // ---- scenery that is laid out once ----------------------------------------------------------
  build() {
    const { w, h, u, horizon, dpr } = this.v, [c1, c2, c3] = this.colors;
    // Halftone corner printed over the sky.
    const step = clamp(u * 0.034, 9, 18), dots = surface(w * dpr, h * dpr), g = dots.getContext('2d');
    g.scale(dpr, dpr); g.fillStyle = '#FFFFFF'; g.beginPath();
    for (let row = 0, y = 0; y < horizon * 0.8; y += step / 2, row++) for (let x = (row % 2) * step / 2; x < w; x += step) {
      const r = step * 0.34 * clamp(1 - (x / w * 0.9 + y / horizon) * 1.05);
      if (r > 0.6) { g.moveTo(x + r, y); g.arc(x, y, r, 0, TAU); }
    }
    g.fill(); this.dots = dots;
    // Diagonal bands of dots that drift through the sky. The sheet repeats every `lap` pixels.
    const lap = Math.ceil(clamp(w * 0.55, 260, 620) / step) * step, wave = surface((w + lap) * dpr, horizon * dpr), q = wave.getContext('2d');
    q.scale(dpr, dpr); q.fillStyle = '#FFFFFF'; q.beginPath();
    for (let row = 0, y = 0; y < horizon; y += step / 2, row++) for (let x = (row % 2) * step / 2; x < w + lap; x += step) {
      const r = step * 0.36 * clamp(Math.sin((x + y * 0.62) / lap * TAU) * 1.3 - 0.3) * clamp((1 - y / horizon) * 2.4);
      if (r > 0.5) { q.moveTo(x + r, y); q.arc(x, y, r, 0, TAU); }
    }
    q.fill(); this.drift = { sheet: wave, lap };

    // City blocks. Windows switch on floor by floor, in a different order for every building.
    this.blocks = [[], []]; this.windows = [];
    if (this.track.id === 'candy') {
      for (const near of [0, 1]) {
        const base = Math.max(near ? 34 : 26, u * (near ? 0.13 : 0.1));
        for (let x = -base * 0.4, i = 0; x < w + base; i++) {
          const s = hash(i + near * 61), bw = base * (0.7 + hash(i * 3 + near * 17) * 0.75);
          const bh = u * (near ? 0.16 + s * 0.3 : 0.3 + s * 0.36), y = horizon - bh;
          this.blocks[near].push({ x, y, w: bw, h: bh, roof: Math.floor(hash(i * 7 + near) * 5), sign: near && s > 0.45 ? [c1, c2, c3][i % 3] : null });
          const px = Math.max(4, base * 0.11), gap = px * 0.75, cols = Math.floor((bw - gap) / (px + gap)), rows = Math.floor((bh - gap * 2) / (px * 1.25 + gap));
          const inset = (bw - cols * (px + gap) + gap) / 2, start = hash(i * 11 + near * 5) * 0.55;
          for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
            const n = hash(i * 97 + r * 13 + c * 5 + near * 1009);
            if (n < 0.18) continue; // some rooms stay dark
            this.windows.push({ near, x: x + inset + c * (px + gap), y: horizon - gap - (r + 1) * (px * 1.25 + gap), w: px, h: px * 1.25, at: start + (r / rows) * 0.4 + n * 0.05, color: [c2, c2, '#FFF6D0', c3, c1][Math.floor(n * 50) % 5] });
          }
          x += bw + (near ? base * 0.12 : 1);
        }
      }
      this.windows.sort((a, b) => a.at - b.at);
    }
    this.sheets = [0, 1].map(() => surface(this.track.id === 'candy' ? w * dpr : 1, this.track.id === 'candy' ? (u + 4) * dpr : 1));
    this.lit = 0; this.fresh = [];

    // Hills for the two worlds without a city.
    const n = Math.ceil(w / (u * 0.09)) + 2;
    this.ridges = [0, 1].map((near) => Array.from({ length: n }, (_, i) => {
      const x = i * u * 0.09, k = i * (near ? 0.62 : 0.41) + near * 9;
      const soft = 0.5 + 0.5 * Math.sin(k) * Math.cos(k * 0.37 + 1), jag = i % 2 ? hash(i + near * 31) : 0.15;
      return [x, horizon - u * (near ? 0.04 : 0.09) - u * (this.track.id === 'cyber' ? soft * 0.13 : (soft * 0.4 + jag * 0.6) * (near ? 0.15 : 0.24))];
    }));
  }

  clearWindows() {
    for (const c of this.sheets || []) c.getContext('2d').clearRect(0, 0, c.width, c.height);
    this.lit = 0; this.fresh = [];
  }

  // ---- frame ----------------------------------------------------------------------------------
  update(t, dt, playing) {
    const back = this.act < this.at;
    this.at += clamp(this.act - this.at, -dt * 1.6, dt * (back ? 1 : 0.75));
    this.wake = this.wakeTo < this.wake ? this.wakeTo : Math.min(this.wakeTo, this.wake + dt * 0.5);
    this.glow = Math.max(0, this.glow - dt * 1.5);
    this.hurt += ((this.broken ? 1 : 0) - this.hurt) * Math.min(1, dt * 5);
    // The scenery picks up speed with the acts and stops dead after a miss.
    const to = this.broken ? 0 : (0.25 + smooth(this.at - 1) * 1.25) * (this.reduced ? 0.2 : 1) * (playing ? 1 : 0.4);
    this.speed += (to - this.speed) * Math.min(1, dt * 2.5);
    this.run += this.speed * dt;
    this.waves = this.waves.filter((v) => t - v.t < 1150);
    this.pops = this.pops.filter((p) => t - p.t < 1050);
  }

  /** Strength 0..1 of the light waves passing over a point right now. */
  waveAt(x, y) {
    let k = 0;
    for (const v of this.waves) if (v.r > 0) k = Math.max(k, v.power * Math.exp(-(((Math.hypot(x - v.x, y - v.y) - v.r) / (this.v.size * 0.22)) ** 2)) * v.fade);
    return k;
  }

  /** g is scaled to CSS pixels. */
  draw(g, { t, dt, beat, pulse, spectrum, playing }) {
    this.update(t, dt, playing);
    const { w, h, horizon, top } = this.v, at = this.at, [c1, c2, c3] = this.colors;
    const reach = Math.hypot(w, h);
    for (const v of this.waves) { const p = clamp((t - v.t) / 1150); v.r = p > 0 ? reach * (0.02 + outCubic(p) * 0.98) : 0; v.fade = 1 - p * p; }

    const sky = lerpLook(this.look.sky, at), ground = lerpLook(this.look.ground, at);
    const air = g.createLinearGradient(0, Math.min(0, top), 0, horizon);
    air.addColorStop(0, sky[0]); air.addColorStop(0.55, sky[1]); air.addColorStop(1, sky[2]);
    g.fillStyle = air; g.fillRect(0, 0, w, horizon + 1);
    const soil = g.createLinearGradient(0, horizon, 0, h);
    soil.addColorStop(0, ground[0]); soil.addColorStop(0.7, ground[1]); soil.addColorStop(1, ground[1]);
    g.fillStyle = soil; g.fillRect(0, horizon, w, h - horizon);
    g.globalAlpha = 0.1; g.drawImage(this.dots, 0, 0, w, h);
    g.globalAlpha = 0.07 + (this.reduced ? 0 : 0.07 * pulse);
    g.drawImage(this.drift.sheet, this.reduced ? 0 : -(t * 0.016 % this.drift.lap), 0, w + this.drift.lap, horizon);
    g.globalAlpha = 1;

    const f = { t, beat, pulse, spectrum, far: lerpLook(this.look.far, at), near: lerpLook(this.look.near, at),
      // Presence of each act's own layer. Layers overlap while the acts cross-fade.
      two: smooth(at), three: smooth(at - 1), four: smooth(at - 2), quiet: 1 - smooth(at - 0.6) };
    this[this.track.id](g, f);

    // Light waves run from the tile across the whole scene to the stage.
    for (const v of this.waves) if (v.r > 0) {
      const thick = this.v.size * 0.055 * v.power * v.fade;
      g.globalAlpha = 0.5 * v.power * v.fade; g.strokeStyle = v.color; g.lineWidth = Math.max(1, thick);
      g.beginPath(); g.arc(v.x, v.y, v.r, 0, TAU); g.stroke();
      g.globalAlpha *= 0.7; g.lineWidth = Math.max(1, thick * 0.3);
      g.beginPath(); g.arc(v.x, v.y, Math.max(0, v.r - thick * 1.8), 0, TAU); g.stroke();
    }
    g.globalAlpha = 1;
    this.drawPops(g, t);
    if (this.hurt > 0.01) { g.globalAlpha = this.hurt * 0.5; g.fillStyle = mix(INK, c1, 0.12); g.fillRect(0, 0, w, h); g.globalAlpha = 1; }
  }

  // ---- track 1: a night out in a candy-coloured Shibuya ----------------------------------------
  candy(g, f) {
    const { w, u, horizon, cx, cy, size } = this.v, [c1, c2, c3] = this.colors;
    this.stars(g, f.t, 26, 0.85 * (1 - f.three * 0.7));
    if (f.four > 0.01) { this.rays(g, cx, horizon, 18, this.run * 0.16, ['#FFF7C2', '#FF8CC0', '#8FF0FF'], f.four * 0.5); this.aurora(g, f, ['#FFF3B0', '#7DF3FF', '#FF7DC4'], f.four * 0.55); }
    this.clouds(g, f.two * (1 - f.four * 0.45), f.three > 0.5 ? c3 : c2);
    if (f.three > 0.01) this.meteors(g, 9, [c2, c3, '#FFFFFF', c1], f.three * (1 - f.four * 0.6));
    if (f.four > 0.01) this.fireworks(g, f, [c2, '#FFFFFF', c3, c1]);

    // New windows are added to the sheets and flare for a moment.
    const count = Math.round(this.wake * this.windows.length), { dpr } = this.v, sheet = this.sheets.map((c) => c.getContext('2d'));
    if (count < this.lit) this.clearWindows();
    for (; this.lit < count; this.lit++) {
      const n = this.windows[this.lit], q = sheet[n.near];
      q.fillStyle = n.color; q.fillRect(n.x * dpr, (n.y - horizon + u) * dpr, n.w * dpr, n.h * dpr);
      if (this.fresh.length < 90) this.fresh.push({ n, t: f.t });
    }
    this.fresh = this.fresh.filter((e) => f.t - e.t < 520);
    for (const near of [0, 1]) {
      const fill = near ? f.near : f.far;
      g.fillStyle = fill; g.beginPath();
      for (const b of this.blocks[near]) {
        g.rect(b.x, b.y, b.w, b.h + 1);
        if (b.roof === 1) { g.moveTo(b.x, b.y + 1); g.lineTo(b.x + b.w, b.y - b.w * 0.35); g.lineTo(b.x + b.w, b.y + 1); }
        else if (b.roof === 2) g.rect(b.x + b.w * 0.2, b.y - b.w * 0.22, b.w * 0.6, b.w * 0.24);
        else if (b.roof === 3) g.rect(b.x + b.w * 0.46, b.y - b.w * 0.6, Math.max(1.5, b.w * 0.07), b.w * 0.62);
        else if (b.roof === 4) { g.moveTo(b.x + b.w * 0.9, b.y + 1); g.arc(b.x + b.w * 0.5, b.y + 1, b.w * 0.4, 0, Math.PI, true); }
      }
      g.fill();
      g.globalAlpha = (near ? 0.8 : 0.52) + (this.reduced ? 0.1 : (near ? 0.2 : 0.26) * f.pulse); // the windows breathe with the kick drum
      g.drawImage(this.sheets[near], 0, horizon - u, this.sheets[near].width / dpr, this.sheets[near].height / dpr);
      g.globalAlpha = 1;
      // A passing light wave rolls along the rooftops as a line of neon.
      for (const b of this.blocks[near]) {
        const k = Math.max(this.waveAt(b.x + b.w / 2, b.y), f.three * 0.45 * Math.max(0, Math.sin(b.x * 0.012 - f.beat * Math.PI * 0.5)) ** 6);
        if (b.sign && f.two > 0.02) { // vertical shop signs
          const s = Math.max(3, b.w * 0.13);
          g.globalAlpha = f.two * (0.7 + f.pulse * 0.3); g.fillStyle = b.sign; g.fillRect(b.x + b.w - s * 0.4, b.y + b.h * 0.12, s, b.h * 0.42);
          g.fillStyle = fill; for (let i = 1; i < 5; i++) g.fillRect(b.x + b.w - s * 0.1, b.y + b.h * (0.12 + i * 0.084) - s * 0.15, s * 0.4, s * 0.3);
        }
        if (k > 0.04) { g.globalAlpha = Math.min(1, k); g.fillStyle = near ? c2 : c3; g.fillRect(b.x, b.y - 2, b.w, Math.max(2, u * 0.008)); g.globalAlpha = Math.min(0.3, k * 0.3); g.fillRect(b.x, b.y, b.w, b.h); }
      }
      g.globalAlpha = 1;
    }
    // The record stands in front of the skyline and sinks behind it again when dawn breaks.
    const disc = f.three * (1 - f.four);
    if (disc > 0.01) this.vinyl(g, cx, cy - size * 0.05, size * 0.43 * (1 + f.pulse * 0.02), disc, f.beat);
    g.fillStyle = '#FFFFFF';
    for (const { n, t } of this.fresh) { const k = 1 - (f.t - t) / 520, o = n.w * 0.45 * k; g.globalAlpha = k; g.fillRect(n.x - o, n.y - o, n.w + o * 2, n.h + o * 2); }
    g.globalAlpha = 1;
    this.lanes(g, f, c3, c1);
    this.soundLine(g, f, c3);
  }

  // ---- track 2: a deep sea wired with light -----------------------------------------------------
  cyber(g, f) {
    const { w, u, horizon, cx, size } = this.v, [c1, c2, c3] = this.colors;
    if (f.four > 0.01) { this.rays(g, cx, horizon, 16, this.run * 0.12, ['#DFFFF6', '#19E8FF', '#8C6BFF'], f.four * 0.42); this.aurora(g, f, ['#E6FFF8', '#1DF2FF', '#7C5CFF', '#38FFC0'], f.four * 0.6); }
    // Sonar: half rings leave the horizon once every two bars.
    g.lineWidth = Math.max(1.5, u * 0.005);
    for (let i = 0; i < 4; i++) {
      const p = frac(f.beat / 8 * (this.reduced ? 0.5 : 1) + i / 4);
      g.globalAlpha = (1 - p) * (0.62 - f.three * 0.35); g.strokeStyle = i % 2 ? c1 : c2;
      g.beginPath(); g.arc(cx, horizon, p * Math.max(w * 0.6, u * 1.2), Math.PI, TAU); g.stroke();
    }
    // Slow curtains of cyan and violet.
    if (f.two > 0.01) for (let i = 0; i < 6; i++) {
      const x0 = w * (0.06 + i * 0.18), wide = u * 0.1 * (1 + hash(i) * 0.7);
      g.globalAlpha = f.two * (0.17 + this.waveAt(x0, horizon - u * 0.5) * 0.35); g.fillStyle = [c1, c2, c3][i % 3];
      g.beginPath();
      const sway = (y) => Math.sin(y / u * 4 + this.run * 1.8 + i * 1.7) * u * 0.05;
      for (let k = 0; k <= 10; k++) { const y = horizon - (k / 10) * (u + 20); g.lineTo(x0 + sway(y), y); }
      for (let k = 10; k >= 0; k--) { const y = horizon - (k / 10) * (u + 20); g.lineTo(x0 + wide + sway(y + u * 0.08), y); }
      g.fill();
    }
    g.lineWidth = 1.5; g.strokeStyle = '#BFF6FF';
    for (let i = 0; i < 16; i++) {
      const p = frac(hash(i * 5) + this.run * (0.06 + hash(i) * 0.07)), r = u * (0.006 + hash(i * 3) * 0.016) + 1;
      g.globalAlpha = 0.55 * Math.sin(p * Math.PI);
      g.beginPath(); g.arc(w * hash(i * 9 + 2) + Math.sin(p * 9 + i) * u * 0.02, horizon - p * u, r, 0, TAU); g.stroke();
    }
    g.globalAlpha = 1;
    if (f.three > 0.01) { this.scan(g, f, c1); if (f.four > 0.01) this.fireworks(g, f, [c1, '#FFFFFF', c2]); }
    this.ridge(g, f.far, 0, f, c2);
    this.jellies(g, f);
    this.ridge(g, f.near, 1, f, c1);
    this.lanes(g, f, c1, c2, true);
    if (f.four > 0.01) this.swell(g, f, [c1, '#E6FFF8', c2]);
    this.soundLine(g, f, c1);
  }

  jellies(g, f) {
    const { w, u, horizon } = this.v, [c1, c2, c3] = this.colors, count = Math.round(this.wake * JELLIES);
    for (let i = 0; i < count; i++) {
      this.born[i] ??= f.t;
      const k = clamp((f.t - this.born[i]) / 1800), rise = outCubic(k), bob = Math.sin(f.beat * 0.8 + i * 2) * (this.reduced ? 0.2 : 1);
      // The golden ratio spreads them over the width; the first ones surface around the performer.
      const x = w * frac(0.09 + i * 0.6180339), y0 = horizon - u * (0.24 + hash(i * 4 + 1) * 0.58), y = lerp(horizon + u * 0.1, y0, rise) + bob * u * 0.015;
      const kick = this.waveAt(x, y), s = Math.max(9, u * (0.034 + hash(i + 40) * 0.032)) * (1 + kick * 0.3), squeeze = 1 + Math.sin(f.beat * Math.PI + i) * 0.08 * (this.reduced ? 0.3 : 1);
      const color = [c1, c2, c3, '#7DFFE0'][i % 4];
      g.save(); g.translate(x, y - kick * u * 0.05); g.rotate(Math.sin(f.beat * 0.5 + i) * 0.12);
      g.strokeStyle = color; g.lineWidth = Math.max(1.5, s * 0.13); g.lineCap = 'round'; const light = this.reduced ? 1 : 0.8 + 0.2 * f.pulse; g.globalAlpha = 0.8 * rise * light;
      for (let n = -2; n <= 2; n++) {
        g.beginPath();
        for (let q = 0; q <= 6; q++) g.lineTo(n * s * 0.36 + Math.sin(q * 0.9 - f.beat * 1.6 + n) * s * 0.13 * q / 3, s * 0.1 + q * s * (n % 2 ? 0.27 : 0.36));
        g.stroke();
      }
      g.globalAlpha = rise * light; g.scale(squeeze, 2 - squeeze); g.fillStyle = color;
      g.beginPath(); g.arc(0, 0, s, Math.PI, 0); for (let n = 0; n < 4; n++) g.arc(s * 0.75 - n * s * 0.5, 0, s * 0.25, 0, Math.PI); g.fill();
      g.fillStyle = 'rgba(255,255,255,.75)'; g.beginPath(); g.ellipse(-s * 0.4, -s * 0.5, s * 0.2, s * 0.12, -0.7, 0, TAU); g.fill();
      g.globalAlpha = rise * (0.25 + f.pulse * 0.25 + kick * 0.5); g.fillStyle = '#FFFFFF'; g.beginPath(); g.arc(0, -s * 0.05, s * 0.55, Math.PI, 0); g.fill();
      g.restore();
    }
    this.jelliesUp = count;
  }

  // ---- track 3: from a midnight chart to a supernova --------------------------------------------
  starlight(g, f) {
    const { w, u, horizon, cx, cy, size } = this.v, [c1, c2, c3] = this.colors;
    if (f.four > 0.01) this.rays(g, cx, cy, 20, this.run * 0.14, ['#FFF7D0', '#FFC93B', '#FF6A4A'], f.four * 0.6);
    this.stars(g, f.t, 34, 1 - f.four * 0.6);
    // Engraved star chart, turning very slowly.
    const chart = 0.55 * (1 - f.three * 0.75), r0 = Math.max(u * 0.5, size * 0.46);
    if (chart * (1 - f.four) > 0.01) {
      g.save(); g.translate(cx, cy); g.rotate(this.run * 0.05); g.globalAlpha = chart * (1 - f.four); g.strokeStyle = '#D9C8FF'; g.lineWidth = 1.2;
      g.beginPath();
      for (const k of [0.45, 0.72, 1, 1.04]) { g.moveTo(r0 * k, 0); g.arc(0, 0, r0 * k, 0, TAU); }
      for (let i = 0; i < 60; i++) { const a = (i / 60) * TAU, k = i % 5 ? 1.08 : 1.15; g.moveTo(Math.cos(a) * r0 * 1.04, Math.sin(a) * r0 * 1.04); g.lineTo(Math.cos(a) * r0 * k, Math.sin(a) * r0 * k); }
      for (let i = 0; i < 12; i++) { const a = (i / 12) * TAU; g.moveTo(Math.cos(a) * r0 * 0.45, Math.sin(a) * r0 * 0.45); g.lineTo(Math.cos(a) * r0, Math.sin(a) * r0); }
      g.stroke(); g.restore();
    }
    // The lone star of act I stays on as the brightest one.
    g.globalAlpha = 1 - f.three * 0.7; g.fillStyle = '#FFF3C4';
    star(g, cx - size * 0.36, cy - size * 0.4, Math.max(8, u * 0.035) * (1 + f.pulse * 0.25), 0.22, 4); g.fill(); g.globalAlpha = 1;
    if (f.two > 0.01) this.dust(g, f, [c1, '#FFFFFF', c3]);
    if (f.three > 0.01) { this.meteors(g, 10, [c1, c2, '#FFFFFF', '#FF8A3D'], f.three * (1 - f.four * 0.5)); this.orbits(g, f, cx, cy, size); }
    this.constellations(g, f);
    if (f.four > 0.01) {
      g.save(); g.translate(cx, cy);
      [[0.62, '#FF6A4A', 1], [0.5, '#FFC93B', -1], [0.38, '#FFF7D0', 1]].forEach(([k, color, way], i) => {
        g.globalAlpha = f.four * 0.8; g.fillStyle = color;
        star(g, 0, 0, size * k * (1 + f.pulse * 0.06) * (0.4 + 0.6 * f.four), 0.72, 12 + i * 4, this.run * 0.3 * way); g.fill();
      });
      g.restore(); g.globalAlpha = 1;
      this.fireworks(g, f, [c1, '#FFFFFF', c2, c3]);
    }
    this.ridge(g, f.far, 0, f, c3);
    this.ridge(g, f.near, 1, f, c1);
    this.lanes(g, f, c1, c2);
    this.soundLine(g, f, c1);
  }

  constellations(g, f) {
    const { w, u, top } = this.v, count = Math.round(this.wake * LINKS), s = Math.max(30, Math.min(u * 0.2, w * 0.13)), fade = 1 - f.four * 0.35;
    let n = 0;
    for (const fig of FIGURES) {
      const p = fig.n.map(([x, y]) => [w * fig.at[0] + x * s, top + u * fig.at[1] + y * s * 0.8]);
      const used = new Set();
      for (const [a, b] of fig.e) {
        if (n >= count) { n++; continue; }
        this.born[n] ??= f.t;
        const k = outCubic(clamp((f.t - this.born[n]) / 480)), hot = 1 - clamp((f.t - this.born[n]) / 900);
        const [x1, y1] = p[a], [x2, y2] = p[b], glow = Math.max(hot, this.waveAt(x1, y1));
        g.globalAlpha = fade * (this.reduced ? 0.7 : 0.5 + 0.3 * f.pulse) + fade * glow * 0.2; g.strokeStyle = glow > 0.3 ? '#FFFFFF' : this.colors[n % 2 ? 0 : 2]; g.lineWidth = 1.6 + glow * 2.4;
        g.beginPath(); g.moveTo(x1, y1); g.lineTo(lerp(x1, x2, k), lerp(y1, y2, k)); g.stroke();
        used.add(a); if (k > 0.9) used.add(b);
        n++;
      }
      g.globalAlpha = fade * (this.reduced ? 1 : 0.75 + 0.25 * f.pulse); g.fillStyle = '#FFF8DC';
      for (const i of used) { star(g, p[i][0], p[i][1], Math.max(4.5, s * 0.075) * (1 + f.pulse * 0.2 + this.waveAt(...p[i]) * 0.6), 0.36, 4); g.fill(); }
    }
    g.globalAlpha = 1;
    this.linksUp = Math.min(count, LINKS);
  }

  dust(g, f, colors) {
    const { w, u, top } = this.v;
    g.save(); g.translate(w / 2, top + u * 0.42); g.rotate(-0.16);
    g.fillStyle = '#FFFFFF';
    for (const [y, th, a] of [[0, 0.24, 0.05], [0.02, 0.13, 0.07]]) { g.globalAlpha = f.two * a; g.fillRect(-w, u * (y - th / 2), w * 2, u * th); }
    for (let i = 0; i < 70; i++) {
      const x = (frac(hash(i) + this.run * 0.018) - 0.5) * w * 1.2, y = (hash(i * 7) + hash(i * 3) - 1) * u * 0.16;
      g.globalAlpha = f.two * (0.35 + 0.5 * Math.abs(Math.sin(f.beat * 0.4 + i))); g.fillStyle = colors[i % 3];
      const r = 1 + hash(i * 5) * 2.4; g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    g.restore(); g.globalAlpha = 1;
  }

  orbits(g, f, cx, cy, size) {
    const [c1, c2] = this.colors;
    g.save(); g.translate(cx, cy); g.rotate(-0.24);
    for (let i = 0; i < 5; i++) {
      const rx = size * (0.4 + i * 0.13), ry = rx * 0.4, way = i % 2 ? -1 : 1, a = this.run * (1.3 - i * 0.16) * way;
      g.globalAlpha = f.three * 0.85; g.strokeStyle = i % 3 === 1 ? c2 : c1; g.lineWidth = Math.max(1.4, size * (i % 2 ? 0.004 : 0.011));
      g.beginPath(); g.ellipse(0, 0, rx, ry, 0, 0, TAU); g.stroke();
      g.strokeStyle = '#FFFFFF'; g.lineWidth *= 1.6; g.beginPath(); g.ellipse(0, 0, rx, ry, 0, a, a + 0.7); g.stroke();
      for (let k = 0; k < 2 + (i % 2); k++) {
        const b = a + (k / (2 + (i % 2))) * TAU, r = size * (0.018 + hash(i * 3 + k) * 0.014);
        g.fillStyle = k ? c2 : '#FFF3C4'; g.beginPath(); g.arc(Math.cos(b) * rx, Math.sin(b) * ry, r, 0, TAU); g.fill();
      }
    }
    g.restore(); g.globalAlpha = 1;
  }

  // ---- shared shapes --------------------------------------------------------------------------
  stars(g, t, n, alpha) {
    const { w, u, top } = this.v; g.fillStyle = '#FFFFFF';
    for (let i = 0; i < n; i++) {
      g.globalAlpha = alpha * (0.35 + 0.55 * (0.5 + 0.5 * Math.sin(t * 0.0014 + i * 2.1)));
      star(g, w * hash(i * 2 + 1), top + u * 0.72 * hash(i * 2 + 2) - (i % 3 ? 0 : top * hash(i)), 2.4 + hash(i * 9) * Math.max(3, u * 0.008), 0.32, 4); g.fill();
    }
    g.globalAlpha = 1;
  }

  rays(g, x, y, n, turn, colors, alpha) {
    const reach = Math.hypot(this.v.w, this.v.h), half = TAU / n / 4;
    g.globalAlpha = alpha;
    colors.forEach((color, c) => {
      g.fillStyle = color; g.beginPath();
      for (let i = c; i < n; i += colors.length) { const a = turn + (i / n) * TAU; g.moveTo(x, y); g.lineTo(x + Math.cos(a - half) * reach, y + Math.sin(a - half) * reach); g.lineTo(x + Math.cos(a + half) * reach, y + Math.sin(a + half) * reach); }
      g.fill();
    });
    g.globalAlpha = 1;
  }

  aurora(g, f, colors, alpha) {
    const { w, u, top } = this.v, step = Math.max(12, w / 48);
    colors.forEach((color, i) => {
      const y0 = top + u * (0.08 + i * 0.13), wave = (x, o) => (Math.sin(x / w * 7 + this.run * (0.9 + i * 0.2) + i * 2 + o) + 0.5 * Math.sin(x / w * 15 - this.run * 1.2 + i)) * u * 0.045;
      g.globalAlpha = alpha * (0.75 + f.pulse * 0.25); g.fillStyle = color; g.beginPath();
      for (let x = -step; x <= w + step; x += step) g.lineTo(x, y0 + wave(x, 0));
      for (let x = w + step; x >= -step; x -= step) g.lineTo(x, y0 + u * 0.085 * (1 + 0.5 * Math.sin(x / w * 5 + i + this.run)) + wave(x, 0.35));
      g.fill();
    });
    g.globalAlpha = 1;
  }

  clouds(g, alpha, color) {
    if (alpha < 0.01) return;
    const { w, u, top } = this.v;
    for (let b = 0; b < 2; b++) {
      const s = u * (0.085 - b * 0.02), span = s * 1.5, y0 = top + u * (b ? 0.17 : 0.36), shift = frac(this.run * (b ? 0.16 : 0.24)) * span * 4;
      g.fillStyle = b ? '#FFFFFF' : color; g.globalAlpha = alpha * (b ? 0.2 : 0.34); g.beginPath();
      for (let x = -span * 5, i = 0; x < w + span * 5; x += span, i++) {
        if (i % 4 === 3) continue; // bands of three puffs with a gap
        const px = x + shift, py = y0 - (px - w / 2) * 0.1, r = s * [0.7, 1, 0.6][i % 4];
        g.moveTo(px + r, py); g.arc(px, py, r, 0, TAU);
      }
      g.fill();
      g.fillStyle = '#FFFFFF'; g.globalAlpha = alpha * 0.45; g.beginPath();
      const d = Math.max(7, s * 0.24);
      for (let x = -span; x < w + span; x += d) for (let k = 0; k < 2; k++) {
        const px = x + (k * d) / 2 + (shift % d), py = y0 - (px - w / 2) * 0.1 + s * 0.95 + k * d * 0.6, r = d * (0.24 - k * 0.08);
        g.moveTo(px + r, py); g.arc(px, py, r, 0, TAU);
      }
      g.fill();
    }
    g.globalAlpha = 1;
  }

  meteors(g, n, colors, alpha) {
    const { w, u, top } = this.v;
    for (let i = 0; i < n; i++) {
      const p = frac(hash(i * 3) + this.run * (0.22 + hash(i) * 0.2)), len = u * (0.22 + hash(i * 5) * 0.2), r = Math.max(2.5, u * (0.007 + hash(i * 7) * 0.008));
      const x = w * (hash(i * 11) * 1.4) - p * u * 1.1 + u * 0.3, y = top - len * 0.5 + p * (u * 1.05);
      g.globalAlpha = alpha * smooth(p * 5) * smooth((1 - p) * 4); g.fillStyle = colors[i % colors.length];
      g.beginPath(); g.moveTo(x - r * 0.7, y - r * 0.7); g.lineTo(x + len * 0.72, y - len * 0.7); g.lineTo(x + r * 0.7, y + r * 0.7); g.fill();
      if (i % 2) { star(g, x, y, r * 2.2, 0.5, 5, p * 9); g.fill(); } else { g.beginPath(); g.arc(x, y, r * 1.5, 0, TAU); g.fill(); }
    }
    g.globalAlpha = 1;
  }

  vinyl(g, x, y, r, alpha, beat) {
    const [c1, c2, c3] = this.colors, k = r * (0.3 + 0.7 * outBack(clamp(alpha)));
    g.save(); g.translate(x, y); g.globalAlpha = Math.min(1, alpha * 1.4);
    g.fillStyle = INK; g.beginPath(); g.arc(0, 0, k, 0, TAU); g.fill();
    g.lineWidth = k * 0.012; g.strokeStyle = 'rgba(255,255,255,.2)'; g.beginPath();
    for (let i = 0; i < 6; i++) { const q = k * (0.45 + i * 0.075); g.moveTo(q, 0); g.arc(0, 0, q, 0, TAU); } g.stroke();
    g.fillStyle = 'rgba(255,255,255,.14)'; // fixed shine on the grooves
    for (const a of [-0.9, -0.9 + Math.PI]) { g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, k * 0.92, a, a + 0.42); g.fill(); }
    g.rotate(this.run * 1.1);
    g.lineWidth = k * 0.045;
    for (let i = 0; i < 24; i++) { g.strokeStyle = [c1, c2, c3][i % 3]; g.beginPath(); g.arc(0, 0, k * 0.955, (i / 24) * TAU, (i / 24) * TAU + 0.17); g.stroke(); }
    g.fillStyle = c2; g.beginPath(); g.arc(0, 0, k * 0.36, 0, TAU); g.fill();
    g.fillStyle = c1; star(g, 0, 0, k * 0.34, 0.55, 8, 0); g.fill();
    g.restore(); g.globalAlpha = 1;
  }

  // Flat bursts on every second beat. Position and size follow from the beat number alone.
  fireworks(g, f, colors) {
    const { w, u, top } = this.v, now = f.beat / 2;
    for (let i = 0; i < 3; i++) {
      const id = Math.floor(now) - i, p = (now - id) / 2.2;
      if (id < 0 || p >= 1) continue;
      for (let q = 0; q < 2; q++) {
        const n = id * 2 + q, x = w * (0.06 + frac(hash(n) * 0.9 + q * 0.5) * 0.88), y = top + u * (0.1 + hash(n + 9) * 0.38), r = u * (0.1 + hash(n + 5) * 0.09) * outCubic(p);
        g.globalAlpha = f.four * (1 - p ** 3); g.strokeStyle = colors[n % colors.length]; g.fillStyle = g.strokeStyle; g.lineWidth = Math.max(1.5, u * 0.009 * (1 - p)); g.lineCap = 'round';
        g.beginPath(); for (let k = 0; k < 12; k++) { const a = (k / 12) * TAU + n, inner = r * smooth(p); g.moveTo(x + Math.cos(a) * inner, y + Math.sin(a) * inner); g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r); } g.stroke();
        star(g, x, y, u * 0.035 * (1 - p), 0.45, 5, p * 3); g.fill();
      }
    }
    g.globalAlpha = 1;
  }

  scan(g, f, color) {
    const { w, u, top } = this.v, x = frac(f.beat / 8) * w * 1.3 - w * 0.15, lean = u * 0.2;
    g.fillStyle = color;
    for (const [o, th, a] of [[0, 3, 0.9], [-u * 0.05, u * 0.045, 0.25], [-u * 0.13, u * 0.07, 0.1]]) {
      g.globalAlpha = f.three * a * (1 - f.four * 0.5); g.beginPath(); g.moveTo(x + o + lean, top - 20); g.lineTo(x + o + lean + th, top - 20); g.lineTo(x + o + th, top + u); g.lineTo(x + o, top + u); g.fill();
    }
    g.globalAlpha = 1;
  }

  ridge(g, fill, near, f, rim) {
    const { w, horizon } = this.v, p = this.ridges[near], smoothLine = this.track.id === 'cyber';
    const path = () => { g.beginPath(); p.forEach(([x, y], i) => { if (!i) g.moveTo(-5, y); else if (smoothLine) { const [a, b] = p[i - 1]; g.quadraticCurveTo(a, b, (a + x) / 2, (b + y) / 2); } else g.lineTo(x, y); }); };
    path(); g.lineTo(w + 40, horizon + 1); g.lineTo(-5, horizon + 1); g.fillStyle = fill; g.fill();
    path(); g.strokeStyle = rim; g.globalAlpha = 0.25 + f.two * 0.35 + this.glow * 0.4; g.lineWidth = 1.5 + this.glow * 2; g.stroke(); g.globalAlpha = 1;
  }

  // The ground: a few quiet lines at first, a runway at full speed from act III on.
  lanes(g, f, line, side, fibre = false) {
    const { w, h, horizon, ground, cx } = this.v, k = 0.1 + f.two * 0.14 + f.three * 0.5 - f.four * 0.12;
    g.strokeStyle = side; g.lineWidth = 1.6; g.globalAlpha = k; g.beginPath();
    for (let i = -12; i <= 12; i++) { g.moveTo(cx + i * w * 0.035, horizon); g.lineTo(cx + i * w * 0.26, h); }
    g.stroke();
    g.strokeStyle = line;
    for (let i = 0; i < 9; i++) {
      const z = frac(i / 9 + this.run * 0.42), y = horizon + ground * z ** 2.4;
      g.globalAlpha = k * smooth(z * 5); g.lineWidth = 1 + z * 3; g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke();
    }
    if (fibre && f.three > 0.01) { // pulses racing along the fibres
      g.lineCap = 'round';
      for (let i = -12; i <= 12; i += 2) {
        const z = frac(hash(i + 20) + this.run * 0.6) ** 2, e = Math.min(1, z + 0.1 + z * 0.1), at = (q) => [cx + i * w * lerp(0.035, 0.26, q), horizon + ground * q];
        g.globalAlpha = f.three * 0.9; g.strokeStyle = i % 4 ? line : '#FFFFFF'; g.lineWidth = 2 + z * 5; g.beginPath(); g.moveTo(...at(z)); g.lineTo(...at(e)); g.stroke();
      }
      g.lineCap = 'butt';
    }
    g.globalAlpha = 1;
  }

  // Resonating sea surface of the cyber finale.
  swell(g, f, colors) {
    const { w, horizon, u } = this.v, step = Math.max(10, w / 60);
    colors.forEach((color, i) => {
      g.globalAlpha = f.four * (0.5 - i * 0.08); g.fillStyle = color; g.beginPath(); g.moveTo(-step, horizon + u * 0.03);
      for (let x = -step; x <= w + step; x += step) g.lineTo(x, horizon - u * (0.015 + i * 0.014) - Math.sin(x / u * (5 - i) + this.run * (3 + i) * (i % 2 ? -1 : 1)) * u * 0.022 * (1 + f.pulse));
      g.lineTo(w + step, horizon + u * 0.03); g.fill();
    });
    g.globalAlpha = 1;
  }

  // The running spectrum, drawn as a thin wave along the horizon.
  soundLine(g, f, color) {
    const { w, horizon, u } = this.v, n = 48;
    g.beginPath();
    for (let i = 0; i <= n; i++) { const v = clamp(f.spectrum[Math.abs(24 - i) % 24] || 0); g.lineTo((i / n) * w, horizon - v * u * 0.13 * (i % 2 ? 1 : -0.5)); }
    g.lineJoin = 'round'; g.strokeStyle = color; g.globalAlpha = 0.3; g.lineWidth = 7; g.stroke(); g.globalAlpha = 0.95; g.lineWidth = 2; g.stroke(); g.globalAlpha = 1;
  }

  drawPops(g, t) {
    const { horizon, u } = this.v, id = this.track.id;
    for (const p of this.pops) {
      const k = (t - p.t) / 1050; if (k < 0) continue;
      const y = horizon - p.rise * outBack(clamp(k * 1.5)), s = p.r * outBack(clamp(k * 3)) * (1 - smooth((k - 0.7) / 0.3));
      if (s < 0.5) continue;
      g.globalAlpha = 0.8; g.strokeStyle = p.color; g.lineWidth = Math.max(1.5, s * 0.14); g.beginPath(); g.arc(p.x, y, s * (1.3 + k * 0.7), 0, TAU); g.stroke();
      g.globalAlpha = 1; g.fillStyle = p.color;
      if (id === 'cyber') { g.beginPath(); g.arc(p.x, y, s * 0.6, 0, TAU); g.fill(); g.fillStyle = 'rgba(255,255,255,.8)'; g.beginPath(); g.arc(p.x - s * 0.2, y - s * 0.22, s * 0.16, 0, TAU); g.fill(); }
      else { star(g, p.x, y, s, id === 'starlight' ? 0.3 : 0.52, id === 'starlight' ? 4 : 5, -Math.PI / 2 + p.spin * 2 + k * 2); g.fill(); }
    }
    g.globalAlpha = 1;
  }
}
