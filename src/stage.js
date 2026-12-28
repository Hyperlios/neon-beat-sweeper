// Backdrop, equaliser, mascot and one-shot effects. Two canvases: `back` sits behind the HUD, `fx` above everything.
import { rgba, star } from './board.js';

const FONT = '"NBS Kanit", "Arial Black", sans-serif';
const TAU = Math.PI * 2;
const RAINBOW = ['#FF3E9D', '#FF7A3D', '#FFE64D', '#4DFF9A', '#35F3FF', '#6C7BFF', '#C04DFF'];
const INK = '#0B0420';
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const outCubic = (t) => 1 - (1 - t) ** 3;
const outBack = (t) => 1 + 2.7 * (t - 1) ** 3 + 1.7 * (t - 1) ** 2;

function mix(a, b, t) {
  const p = parseInt(a.slice(1), 16), q = parseInt(b.slice(1), 16);
  const c = [16, 8, 0].map((s) => Math.round(lerp((p >> s) & 255, (q >> s) & 255, t)));
  return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}
function surface(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h));
  return c;
}

// Where the feet (or the lowest point, for airborne poses) sit inside the 768 px art, and how far it floats.
const POSES = {
  groove: { foot: 735, mid: 391, lift: 0 },
  fever: { foot: 646, mid: 392, lift: 0.09 },
  miss: { foot: 667, mid: 383, lift: 0.03 },
};

export class Stage {
  constructor(back, fx, art) {
    this.back = back; this.fx = fx; this.art = art;
    this.b = back.getContext('2d', { alpha: false });
    this.f = fx.getContext('2d');
    this.reduced = false;
    this.pose = 'groove'; this.poseAt = -1e9; this.lastPose = 'groove';
    this.hop = 0; this.hopV = 0; this.glowUp = 0; this.fever = 0;
    this.shakeAt = -1e9; this.shakePower = 0;
    this.parts = []; this.rings = []; this.calls = []; this.flash = null; this.cracks = null;
    this.peaks = new Float32Array(24);
    this.motes = Array.from({ length: 26 }, (_, i) => ({ x: (i * 0.6180339) % 1, y: (i * 0.4142135) % 1, r: 5 + (i * 7) % 15, v: 0.006 + ((i * 13) % 10) / 1100, s: i % 2 ? 1 : -1, k: i % 3 }));
    this.dirty = false;
  }

  setTrack(track) {
    this.track = track; this.colors = track.colors; this.bg = track.bg;
    this.halos = {};
    if (this.w) this.paintBackdrop();
  }

  /** slot: mascot area, edge: where the calm board side starts. All CSS pixels relative to the viewport. */
  layout({ w, h, slot, wide, edge }) {
    this.w = w; this.h = h; this.slot = slot; this.wide = wide; this.edge = edge;
    this.dpr = Math.min(2, globalThis.devicePixelRatio || 1);
    for (const c of [this.back, this.fx]) {
      c.width = Math.round(w * this.dpr); c.height = Math.round(h * this.dpr);
      c.style.width = `${w}px`; c.style.height = `${h}px`;
    }
    if (this.track) this.paintBackdrop();
  }

  slab(g, grow = 0) {
    const { w, h, slot, edge } = this;
    g.beginPath();
    if (this.wide) {
      const lean = h * 0.11;
      g.moveTo(-40, -10); g.lineTo(edge + lean + grow, -10); g.lineTo(edge - lean + grow, h + 10); g.lineTo(-40, h + 10);
    } else {
      const lean = 13, top = slot.y - 4 - grow, bottom = slot.y + slot.h + 4 + grow;
      g.moveTo(-10, top + lean); g.lineTo(w + 10, top - lean); g.lineTo(w + 10, bottom - lean); g.lineTo(-10, bottom + lean);
    }
    g.closePath();
  }

  // Everything that does not move is painted once per layout or track change.
  paintBackdrop() {
    const { w, h, dpr, wide, slot, edge } = this, [c1, c2, c3] = this.colors;
    const c = surface(w * dpr, h * dpr), g = c.getContext('2d');
    g.scale(dpr, dpr);
    const sky = g.createLinearGradient(0, 0, w * 0.3, h);
    sky.addColorStop(0, this.bg[0]); sky.addColorStop(1, this.bg[1]);
    g.fillStyle = sky; g.fillRect(0, 0, w, h);
    const aura = g.createRadialGradient(w, 0, 0, w, 0, Math.max(w, h) * 0.75);
    aura.addColorStop(0, rgba(c3, 0.24)); aura.addColorStop(1, rgba(c3, 0));
    g.fillStyle = aura; g.fillRect(0, 0, w, h);

    // Two offset outlines give the slab a printed, cut-paper edge.
    g.fillStyle = c2; this.slab(g, wide ? 20 : 7); g.fill();
    g.fillStyle = INK; this.slab(g, wide ? 11 : 4); g.fill();
    g.save();
    this.slab(g); g.clip();
    const top = wide ? 0 : slot.y, end = wide ? h : slot.y + slot.h;
    const body = g.createLinearGradient(0, top, 0, end);
    body.addColorStop(0, mix(c1, this.bg[0], 0.72)); body.addColorStop(0.55, mix(c1, this.bg[0], 0.42)); body.addColorStop(1, mix(c1, this.bg[0], 0.12));
    g.fillStyle = body; g.fillRect(-10, top - 30, w + 20, end - top + 60);
    // Halftone fades out from the bottom left.
    const step = wide ? 17 : 11;
    g.fillStyle = rgba(this.bg[1], 0.5);
    for (let y = end + step, row = 0; y > top - step; y -= step / 2, row++) {
      const r = step * 0.42 * clamp(1 - (end - y) / ((end - top) * 0.62));
      if (r < 0.7) break;
      g.beginPath();
      for (let x = (row % 2) * step / 2; x < (wide ? edge + h * 0.12 : w) + step; x += step) { g.moveTo(x + r, y); g.arc(x, y, r, 0, TAU); }
      g.fill();
    }
    g.restore();
    this.backdrop = c;

    // Seamless diagonal stripe tile for the moving layer.
    const size = Math.round((wide ? 96 : 60) * dpr), tile = surface(size, size), s = tile.getContext('2d');
    s.fillStyle = rgba('#FFFFFF', 0.06);
    for (const o of [-size, 0, size]) { s.beginPath(); s.moveTo(o, size); s.lineTo(o + size, 0); s.lineTo(o + size * 1.5, 0); s.lineTo(o + size * 0.5, size); s.fill(); }
    this.stripes = this.b.createPattern(tile, 'repeat'); this.stripeSize = size;
  }

  // Sticker outline plus soft neon glow, cached per pose and colour.
  halo(pose, color) {
    const key = pose + color;
    if (this.halos[key]) return this.halos[key];
    const n = 448, pad = 48, c = surface(n + pad * 2, n + pad * 2), g = c.getContext('2d');
    const flat = surface(n, n), q = flat.getContext('2d');
    q.drawImage(this.art[pose], 0, 0, n, n);
    q.globalCompositeOperation = 'source-in'; q.fillStyle = color; q.fillRect(0, 0, n, n);
    g.shadowColor = color; g.shadowBlur = 34;
    g.globalAlpha = 0.85; g.drawImage(flat, pad, pad);
    g.shadowBlur = 0; g.globalAlpha = 1;
    for (let i = 0; i < 24; i++) g.drawImage(flat, pad + Math.cos((i / 24) * TAU) * 5, pad + Math.sin((i / 24) * TAU) * 5);
    return (this.halos[key] = { c, pad: pad / n, span: (n + pad * 2) / n });
  }

  // ---- triggers -------------------------------------------------------------------------------
  setPose(pose, t) {
    if (pose === this.pose) return;
    this.lastPose = this.pose; this.pose = pose; this.poseAt = t;
  }
  excite(power = 1) {
    // Repeated excitement tops the jump up but never launches the mascot past the stage.
    if (!this.reduced) this.hopV = Math.max(this.hopV, Math.min(1.4 + power, Math.sqrt(19 * Math.max(0, 0.3 - this.hop))));
    this.glowUp = 1;
  }
  shake(power, t) { if (!this.reduced) { this.shakeAt = t; this.shakePower = power; } }
  shakeOffset(t) {
    const p = (t - this.shakeAt) / 420;
    if (p < 0 || p >= 1) return null;
    const k = this.shakePower * (1 - p) ** 2;
    return { x: Math.sin(p * 47) * k, y: Math.cos(p * 39) * k * 0.6 };
  }
  get heart() { const s = this.slot; return { x: s.x + s.w / 2, y: s.y + s.h * 0.48 }; }

  ring(t, x, y, size, color, life = 620) { this.rings.push({ t, x, y, size, color, life }); }
  burst(t, x, y, count, power, colors = [...this.colors, '#FFFFFF']) {
    if (this.reduced) count = Math.ceil(count / 4);
    for (let i = 0; i < count && this.parts.length < 320; i++) {
      const a = Math.random() * TAU, v = power * (0.35 + Math.random() * 0.65);
      this.parts.push({ t, x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - power * 0.25, g: 620, r: 4 + Math.random() * 8, spin: (Math.random() - 0.5) * 12, life: 650 + Math.random() * 450, color: colors[i % colors.length], kind: i % 3 });
    }
  }
  confetti(t) {
    const count = this.reduced ? 36 : 170;
    for (let i = 0; i < count; i++) {
      const side = i % 2;
      this.parts.push({ t: t + Math.random() * 700, x: side ? this.w + 10 : -10, y: this.h * (0.35 + Math.random() * 0.4), vx: (side ? -1 : 1) * (160 + Math.random() * 720), vy: -(360 + Math.random() * 560), g: 560, drag: 0.55, r: 6 + Math.random() * 9, spin: (Math.random() - 0.5) * 14, life: 2300 + Math.random() * 1500, color: RAINBOW[i % 7], kind: i % 4 });
    }
  }
  /** Skewed arcade lettering. `plate` puts a dark slanted tag behind it, for text over the board. */
  callout(t, text, { x, y, size, color = this.colors[1], shade = this.colors[0], life = 820, rise = 26, tilt = -0.1, key, plate } = {}) {
    if (key) this.calls = this.calls.filter((c) => c.key !== key);
    const m = this.f; m.save(); m.setTransform(1, 0, 0, 1, 0, 0); m.font = `italic 900 ${size}px ${FONT}`;
    const tw = m.measureText(text).width; m.restore();
    const pad = size * 0.4, c = surface((tw + pad * 2) * this.dpr, size * 1.8 * this.dpr), g = c.getContext('2d');
    g.scale(this.dpr, this.dpr);
    g.font = `italic 900 ${size}px ${FONT}`; g.textBaseline = 'middle'; g.lineJoin = 'round';
    const cy = size * 0.92, o = size * 0.075;
    if (plate) {
      const cw = tw + pad * 2, slant = size * 0.3;
      g.fillStyle = INK; g.beginPath(); g.moveTo(slant, 0); g.lineTo(cw, 0); g.lineTo(cw - slant, size * 1.8); g.lineTo(0, size * 1.8); g.fill();
    }
    g.strokeStyle = INK; g.lineWidth = size * 0.3; g.strokeText(text, pad, cy); g.strokeText(text, pad + o, cy + o);
    g.fillStyle = shade; g.fillText(text, pad + o, cy + o);
    const ink = g.createLinearGradient(0, cy - size * 0.4, 0, cy + size * 0.4);
    ink.addColorStop(0, '#FFFFFF'); ink.addColorStop(0.42, '#FFFFFF'); ink.addColorStop(0.5, color); ink.addColorStop(1, color);
    g.fillStyle = ink; g.fillText(text, pad, cy);
    const w = c.width / this.dpr, half = w / 2 + 6;
    this.calls.push({ t, c, w, h: c.height / this.dpr, x: clamp(x, half, Math.max(half, this.w - half)), y, life, rise, tilt, key });
    if (this.calls.length > 8) this.calls.shift();
  }
  shatter(t, x, y) {
    this.flash = { t, color: '#FF2E7E', life: 380 };
    this.burst(t, x, y, 46, 620, ['#FF2E7E', '#FF6FB1', '#35F3FF', '#FFFFFF']);
    if (this.reduced) return;
    this.cracks = { t, x, y, arms: Array.from({ length: 11 }, (_, i) => {
      let a = (i / 11) * TAU + Math.random() * 0.4, px = 0, py = 0;
      return Array.from({ length: 5 }, () => { a += (Math.random() - 0.5) * 0.9; const d = 26 + Math.random() * 44; px += Math.cos(a) * d; py += Math.sin(a) * d; return [px, py]; });
    }) };
  }
  clearEffects() { this.parts.length = this.rings.length = this.calls.length = 0; this.flash = this.cracks = null; }

  // ---- frame ----------------------------------------------------------------------------------
  /** beat: running beat count, energy 0..1: how much music is playing. */
  draw(t, dt, { beat, spectrum, fever, energy }) {
    this.fever += ((fever ? 1 : 0) - this.fever) * Math.min(1, dt * 6);
    const phase = beat % 1, pulse = Math.exp(-phase * 4.2);
    this.drawBack(t, beat, pulse, spectrum, energy, dt);
    this.drawMascot(t, beat, phase, pulse, dt);
    this.drawFx(t);
  }

  drawBack(t, beat, pulse, spectrum, energy, dt) {
    const g = this.b, { w, h, dpr, slot, wide } = this, [c1, c2, c3] = this.colors, slow = this.reduced ? 0.15 : 1;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.drawImage(this.backdrop, 0, 0);
    g.save();
    g.scale(dpr, dpr); this.slab(g); g.clip();
    const cx = slot.x + slot.w / 2, floor = this.floor(), mid = slot.y + slot.h * 0.52;
    if (this.fever > 0.01) {
      const spin = this.reduced ? 0.2 : t * 0.00022, reach = Math.hypot(w, h);
      g.globalAlpha = this.fever * 0.9;
      for (let i = 0; i < 14; i++) {
        const a = spin + (i / 14) * TAU;
        g.fillStyle = RAINBOW[i % 7];
        g.beginPath(); g.moveTo(cx, mid); g.lineTo(cx + Math.cos(a) * reach, mid + Math.sin(a) * reach); g.lineTo(cx + Math.cos(a + TAU / 28) * reach, mid + Math.sin(a + TAU / 28) * reach); g.fill();
      }
      const core = g.createRadialGradient(cx, mid, 0, cx, mid, slot.h * 0.72);
      core.addColorStop(0, 'rgba(255,255,255,.85)'); core.addColorStop(0.35, rgba(c2, 0.4)); core.addColorStop(1, rgba(c1, 0));
      g.fillStyle = core; g.fillRect(cx - w, mid - h, w * 2, h * 2);
      g.globalAlpha = 1;
    }
    // Drifting stripes.
    g.save(); g.setTransform(1, 0, 0, 1, (t * 0.018 * slow * dpr) % this.stripeSize, 0);
    g.fillStyle = this.stripes; g.fillRect(-this.stripeSize, 0, (w * dpr) + this.stripeSize * 2, h * dpr); g.restore();

    // Beat ring on the back wall.
    const phase = beat % 1, ringR = slot.h * (0.34 + outCubic(phase) * 0.3);
    g.lineWidth = lerp(slot.h * 0.045, 1, phase); g.strokeStyle = rgba(c2, 0.55 * (1 - phase) * (0.35 + energy * 0.65));
    g.beginPath(); g.arc(cx, mid, ringR, 0, TAU); g.stroke();

    this.drawBars(g, spectrum, floor, dt);
    g.restore();

    // Slow geometric motes over the whole scene; the board side stays faint.
    g.save(); g.scale(dpr, dpr);
    const split = wide ? this.edge : w;
    for (const m of this.motes) {
      const y = (((m.y - t * 0.001 * m.v * slow) % 1) + 1) % 1 * (h + 60) - 30, x = m.x * w;
      const near = wide ? x < split - 20 : y < slot.y + slot.h;
      g.globalAlpha = near ? 0.5 + pulse * 0.3 : 0.16 + pulse * 0.08;
      g.strokeStyle = [c2, c3, '#FFFFFF'][m.k]; g.lineWidth = 2;
      star(g, x, y, m.r * (1 + pulse * 0.12), 0.45, m.k === 1 ? 4 : 5, m.s * t * 0.0003 * slow + m.x * 6); g.stroke();
    }
    g.globalAlpha = 1;
    this.drawDisc(g, cx, floor, pulse, beat);
    g.restore();
  }

  floor() { return this.slot.y + this.slot.h * 0.9; }

  drawBars(g, spectrum, floor, dt) {
    const { slot, w, h, wide } = this, [, c2, c3] = this.colors;
    const left = wide ? 14 : 8, right = wide ? this.edge - h * 0.06 : w - 8, n = 24;
    const slotW = (right - left) / n, bw = slotW * 0.7, seg = wide ? 11 : 6, gap = wide ? 3 : 2;
    const max = slot.h * 0.78, base = wide ? floor + slot.h * 0.02 : floor;
    for (let i = 0; i < n; i++) {
      const v = clamp(spectrum[i]), cells = Math.max(1, Math.round((v * max) / (seg + gap)));
      this.peaks[i] = Math.max(cells, this.peaks[i] - dt * 9);
      const x = left + i * slotW + (slotW - bw) / 2;
      g.fillStyle = this.fever > 0.5 ? RAINBOW[Math.floor((i / n) * 7)] : i % 2 ? c2 : c3;
      g.globalAlpha = 0.86;
      g.beginPath();
      for (let k = 0; k < cells; k++) g.rect(x, base - (k + 1) * (seg + gap), bw, seg);
      g.fill();
      g.globalAlpha = 1; g.fillStyle = '#FFFFFF';
      g.fillRect(x, base - (Math.ceil(this.peaks[i]) + 1) * (seg + gap) + seg * 0.5, bw, seg * 0.42);
      g.fillStyle = rgba(INK, 0.28); g.fillRect(x, base, bw, seg * 0.6 + v * seg * 2);
    }
  }

  // Star-shaped light platform seen at a low angle.
  drawDisc(g, cx, y, pulse, beat) {
    const r = Math.min(this.slot.h * 0.43, this.slot.w * 0.46) * (1 + pulse * 0.035), [c1, c2, c3] = this.colors;
    g.save(); g.translate(cx, y); g.scale(1, 0.27);
    const wash = g.createRadialGradient(0, 0, r * 0.2, 0, 0, r * 1.5);
    wash.addColorStop(0, rgba(c2, 0.55 + pulse * 0.35)); wash.addColorStop(1, rgba(c2, 0));
    g.fillStyle = wash; g.fillRect(-r * 1.6, -r * 1.6, r * 3.2, r * 3.2);
    g.fillStyle = INK; g.beginPath(); g.ellipse(0, r * 0.2, r * 1.04, r * 1.04, 0, 0, TAU); g.fill();
    g.fillStyle = mix(this.bg[1], '#FFFFFF', 0.08); g.beginPath(); g.arc(0, 0, r, 0, TAU); g.fill();
    g.lineWidth = r * 0.06; g.strokeStyle = c3; g.beginPath(); g.arc(0, 0, r * 0.95, 0, TAU); g.stroke();
    const turn = this.reduced ? -Math.PI / 2 : -Math.PI / 2 + beat * 0.12;
    g.fillStyle = mix(c2, '#FFFFFF', pulse * 0.6); star(g, 0, 0, r * 0.84, 0.52, 5, turn); g.fill();
    g.fillStyle = c1; star(g, 0, 0, r * 0.56, 0.52, 5, turn); g.fill();
    g.fillStyle = rgba(INK, 0.5); g.beginPath(); g.arc(0, 0, r * (0.44 - Math.min(0.2, this.hop * 0.4)), 0, TAU); g.fill();
    g.restore();
  }

  drawMascot(t, beat, phase, pulse, dt) {
    const g = this.b, { slot, dpr } = this, calm = this.reduced ? 0.35 : 1;
    // Extra jump on top of the groove, integrated as a simple ballistic hop.
    if (this.hopV || this.hop > 0) {
      this.hop += this.hopV * dt; this.hopV -= 9.5 * dt;
      if (this.hop <= 0) { this.hop = 0; this.hopV = 0; }
    }
    this.glowUp = Math.max(0, this.glowUp - dt * 1.8);
    const since = (t - this.poseAt) / 1000, change = clamp(since / 0.26);
    const pose = POSES[this.pose], size = Math.min(slot.h * 1.0, slot.w * 1.08);
    let y = 0, sx = 1, sy = 1, rot = 0;
    if (this.pose === 'miss') {
      // Knock-back that settles with one overshoot, then a slow daze.
      const k = Math.exp(-since * 3.4);
      rot = (-0.3 * k * Math.cos(since * 11) + Math.sin(since * 2.1) * 0.03) * calm;
      y = -0.05 * k * Math.abs(Math.cos(since * 7)) * calm;
      sy = 1 - 0.14 * k * Math.cos(since * 14) * calm; sx = 2 - sy;
    } else {
      // Contact lands exactly on the beat: squash, stretch on the way up, hang, fall.
      const air = Math.sin(Math.PI * phase), hit = Math.exp(-phase * 9);
      y = -(this.pose === 'fever' ? 0.085 : 0.05) * air * calm;
      sy = 1 + (0.045 * Math.sin(TAU * Math.min(1, phase * 1.15)) - 0.105 * hit) * calm;
      sx = 1 + (1 - sy) * 0.85;
      rot = Math.sin(Math.PI * beat) * (this.pose === 'fever' ? 0.07 : 0.045) * calm;
    }
    const pop = 1 + 0.22 * Math.sin(Math.PI * change) * calm;
    g.save();
    g.scale(dpr, dpr);
    g.translate(slot.x + slot.w / 2, this.floor() + (y - pose.lift - this.hop * 0.42) * size);
    g.rotate(rot); g.scale(sx * pop, sy * pop);
    const ox = (-pose.mid / 768) * size, oy = (-pose.foot / 768) * size;
    const tint = this.pose === 'miss' ? '#FF2E7E' : this.fever > 0.5 ? RAINBOW[Math.floor(beat) % 7] : this.colors[2];
    const halo = this.halo(this.pose, tint);
    g.globalAlpha = clamp(0.62 + pulse * 0.38 + this.glowUp);
    g.drawImage(halo.c, ox - halo.pad * size, oy - halo.pad * size, halo.span * size, halo.span * size);
    g.globalAlpha = 1;
    if (change < 1) { // cross-dissolve hides the swap between two drawings
      const old = POSES[this.lastPose];
      g.globalAlpha = 1 - change;
      g.drawImage(this.art[this.lastPose], (-old.mid / 768) * size, (-old.foot / 768) * size, size, size);
      g.globalAlpha = Math.min(1, change * 1.6);
    }
    g.drawImage(this.art[this.pose], ox, oy, size, size);
    g.restore();
  }

  drawFx(t) {
    const g = this.f, { w, h, dpr } = this;
    const busy = this.parts.length || this.rings.length || this.calls.length || this.flash || this.cracks;
    if (!busy && !this.dirty) return;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, this.fx.width, this.fx.height);
    this.dirty = Boolean(busy);
    if (!busy) return;
    g.scale(dpr, dpr);

    this.rings = this.rings.filter((r) => t - r.t < r.life);
    for (const r of this.rings) {
      const p = clamp((t - r.t) / r.life), k = outCubic(p);
      g.globalAlpha = 1 - p; g.strokeStyle = r.color; g.lineWidth = lerp(r.size * 0.12, 1, k);
      star(g, r.x, r.y, r.size * k, 0.55, 5, -Math.PI / 2 + p * 0.5); g.stroke();
    }
    if (this.cracks) this.drawCracks(g, t);

    this.parts = this.parts.filter((p) => t - p.t < p.life);
    for (const p of this.parts) {
      const s = (t - p.t) / 1000;
      if (s < 0) continue;
      const slow = p.drag ? (1 - Math.exp(-s / p.drag)) * p.drag : s;
      g.globalAlpha = clamp((1 - (t - p.t) / p.life) * 2.4);
      g.save();
      g.translate(p.x + p.vx * slow, p.y + p.vy * slow + (p.drag ? 150 * s * s * 0.6 : p.g * s * s * 0.5));
      g.rotate(p.spin * s); g.fillStyle = p.color;
      if (p.drag) g.scale(1, Math.cos(s * 6 + p.spin));
      if (p.kind === 0) { star(g, 0, 0, p.r * 1.25, 0.5); g.fill(); }
      else if (p.kind === 1) { g.beginPath(); g.moveTo(0, -p.r); g.lineTo(p.r * 0.9, p.r * 0.7); g.lineTo(-p.r * 0.9, p.r * 0.7); g.fill(); }
      else if (p.kind === 2) g.fillRect(-p.r * 0.7, -p.r * 0.35, p.r * 1.4, p.r * 0.7);
      else { g.strokeStyle = p.color; g.lineWidth = 2.5; g.beginPath(); g.arc(0, 0, p.r * 0.7, 0, TAU); g.stroke(); }
      g.restore();
    }
    if (this.flash) {
      const p = (t - this.flash.t) / this.flash.life;
      if (p >= 1) this.flash = null;
      else { g.globalAlpha = (1 - p) ** 2 * (this.reduced ? 0.18 : 0.42); g.fillStyle = this.flash.color; g.fillRect(0, 0, w, h); }
    }
    this.calls = this.calls.filter((c) => t - c.t < c.life);
    for (const c of this.calls) {
      const p = (t - c.t) / c.life, pop = this.reduced ? 1 : outBack(clamp(p / 0.2));
      // Leaves by snapping flat, not by fading: half-transparent outlines look muddy over the stage.
      const out = this.reduced ? 1 : clamp((1 - p) / 0.14);
      g.globalAlpha = this.reduced ? clamp((1 - p) * 8) : 1;
      g.save(); g.translate(c.x, c.y - c.rise * outCubic(p)); g.rotate(c.tilt); g.scale(0.4 + pop * 0.6, (0.4 + pop * 0.6) * out);
      g.drawImage(c.c, -c.w / 2, -c.h / 2, c.w, c.h); g.restore();
    }
    g.globalAlpha = 1;
  }

  drawCracks(g, t) {
    const c = this.cracks, p = (t - c.t) / 620;
    if (p >= 1) { this.cracks = null; return; }
    const reach = outCubic(clamp(p * 3.5)) * 5;
    g.globalAlpha = (1 - p) ** 1.3;
    for (const [color, width, off] of [['#35F3FF', 3, 4], ['#FF2E7E', 5, -3], ['#FFFFFF', 2, 0]]) {
      g.strokeStyle = color; g.lineWidth = width * (1 - p * 0.6); g.beginPath();
      for (const arm of c.arms) {
        g.moveTo(c.x + off, c.y);
        arm.forEach(([x, y], i) => { const k = clamp(reach - i); if (k > 0) { const [px, py] = arm[i - 1] || [0, 0]; g.lineTo(c.x + off + lerp(px, x, k), c.y + lerp(py, y, k)); } });
      }
      g.stroke();
    }
    g.globalAlpha = 1;
  }
}
