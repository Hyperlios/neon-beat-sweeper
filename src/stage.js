// Stage: composes the world and the character on the back canvas, and board-spanning effects on the fx canvas.
import { rgba, star, FLIGHT } from './board.js';
import { TAU, RAINBOW, INK, clamp, lerp, outCubic, outBack, mix, surface } from './gfx.js';
import { World } from './world.js';

const FONT = '"NBS Kanit","NBS Display CN","PingFang SC","Microsoft YaHei",sans-serif';

export class Stage {
  constructor(back, fx, character) {
    this.back = back; this.fx = fx; this.character = character; this.world = new World();
    this.b = back.getContext('2d', { alpha: false });
    this.f = fx.getContext('2d');
    this.calm = false; this.fever = 0;
    this.shakeAt = -1e9; this.shakePower = 0;
    this.parts = []; this.rings = []; this.calls = []; this.flash = null; this.cracks = null;
    this.charge = null; // long-press ring under the finger
    this.title = null; this.titleAt = { x: 24, y: 24 };
    this.arcs = []; this.orbs = []; this.aura = null;
    this.dirty = false;
  }

  get reduced() { return this.calm; }
  set reduced(on) { this.calm = this.world.reduced = this.character.reduced = on; }

  setTrack(track) {
    this.colors = track.colors; this.bg = track.bg;
    this.world.setTrack(track); this.character.setTrack(track);
  }

  /** slot: character area, edge: where the calm board side starts. All CSS pixels relative to the viewport. */
  layout({ w, h, slot, wide, hero = false, edge }) {
    this.hero = hero; // phones: a big half-figure cropped by the stage
    this.w = w; this.h = h; this.slot = slot; this.wide = wide; this.edge = edge;
    this.dpr = Math.min(2, globalThis.devicePixelRatio || 1);
    for (const c of [this.back, this.fx]) {
      c.width = Math.round(w * this.dpr); c.height = Math.round(h * this.dpr);
      c.style.width = `${w}px`; c.style.height = `${h}px`;
    }
    this.dirty = true;
    this.character.layout({ ...slot, floor: this.floor(), hero });
    this.world.layout({ w, h, dpr: this.dpr, top: wide ? 0 : slot.y - 4, horizon: slot.y + slot.h * 0.77, cx: slot.x + slot.w / 2, cy: slot.y + slot.h * 0.48, size: slot.h });
  }

  // Outline of the bright stage area, added to the current path.
  slab(g, grow = 0) {
    const { w, h, slot, edge } = this;
    if (this.wide) {
      const lean = h < 520 ? 6 : h * 0.11;
      g.moveTo(-40, -10); g.lineTo(edge + lean + grow, -10); g.lineTo(edge - lean + grow, h + 10); g.lineTo(-40, h + 10);
    } else {
      const lean = 13, top = slot.y - 4 - grow, bottom = slot.y + slot.h + 4 + grow;
      g.moveTo(-10, top + lean); g.lineTo(w + 10, top - lean); g.lineTo(w + 10, bottom - lean); g.lineTo(-10, bottom + lean);
    }
    g.closePath();
  }

  // ---- triggers -------------------------------------------------------------------------------
  /** A move on the board, answered by the world. See World.react. */
  react(kind, t, from) { this.world.react(kind, t, from); }
  shake(power, t) { if (!this.reduced) { this.shakeAt = t; this.shakePower = power; } }
  shakeOffset(t) {
    const p = (t - this.shakeAt) / 420;
    if (p < 0 || p >= 1) return null;
    const k = this.shakePower * (1 - p) ** 2;
    return { x: Math.sin(p * 47) * k, y: Math.cos(p * 39) * k * 0.6 };
  }
  get heart() { const s = this.slot; return { x: s.x + s.w / 2, y: s.y + s.h * 0.48 }; }

  // `back` puts the effect behind the performer, so a cheer from the chest never hides the face.
  /** A slime star thrown by the performer; it hits the tile FLIGHT ms later. */
  arc(t, to, power = 0) {
    if (this.reduced) return;
    // Several quick moves in one frame would stack identical stars.
    this.arcs = this.arcs.slice(-3); this.arcs.push({ t, to, power, from: null, side: this.arcs.length % 2 ? -1 : 1 });
  }

  /** Energy beads from opened tiles to the FEVER bar. land(i, total) runs as each one arrives. False: nothing will fly. */
  feed(t, from, to, land) {
    if (this.reduced || !from.length) return false;
    from.forEach((p, i) => this.orbs.push({ t: t + 60 + i * 34, life: 360, from: p, to, land: () => land(i, from.length), color: this.colors[i % 3], bend: (i % 2 ? 1 : -1) * (30 + i * 9) }));
    return true;
  }

  /** A soft neon rim around the whole screen. */
  rim(t, power) { this.aura = { t, power: this.reduced ? power * 0.4 : power }; }

  drawRim(g, t) {
    const p = (t - this.aura.t) / 620, { w, h, colors: [c1, c2] } = this;
    if (p >= 1) { this.aura = null; return; }
    const deep = clamp(Math.min(w, h) * 0.13, 34, 110);
    g.globalAlpha = Math.sin(Math.min(1, p * 5) * Math.PI / 2) * (1 - p) ** 1.5 * this.aura.power;
    for (const [x0, y0, x1, y1, color] of [[0, 0, deep, 0, c1], [w, 0, w - deep, 0, c2], [0, 0, 0, deep, c1], [0, h, 0, h - deep, c2]]) {
      const fill = g.createLinearGradient(x0, y0, x1, y1);
      fill.addColorStop(0, rgba(color, 0.75)); fill.addColorStop(0.4, rgba(color, 0.24)); fill.addColorStop(1, rgba(color, 0));
      g.fillStyle = fill;
      if (x0 !== x1) g.fillRect(Math.min(x0, x1), 0, deep, h); else g.fillRect(0, Math.min(y0, y1), w, deep);
    }
    g.globalAlpha = 1;
  }

  drawArcs(g, t) {
    const TAIL = 110;
    this.arcs = this.arcs.filter((a) => t - a.t < FLIGHT + TAIL);
    for (const a of this.arcs) {
      // Taken now, not when it was thrown: by this frame the performer is in the striking pose.
      if (!a.from) { const h = this.character.hand(); a.from = { x: h.x, y: h.y }; }
      const { from, to } = a, span = Math.hypot(to.x - from.x, to.y - from.y);
      const mid = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 - (this.wide ? 0.24 : -0.02) * span }, side = this.wide ? 0 : a.side * span * 0.22;
      const at = (k) => ({ x: (1 - k) ** 2 * from.x + 2 * k * (1 - k) * (mid.x + side) + k * k * to.x, y: (1 - k) ** 2 * from.y + 2 * k * (1 - k) * mid.y + k * k * to.y });
      const head = clamp((t - a.t) / FLIGHT), tail = clamp((t - a.t - TAIL) / FLIGHT), size = (this.wide ? 13 : 9) * (1 + a.power * 0.5);
      if (head > tail) for (const [color, fat, alpha] of [['#FF4FC3', 1.5, 0.35], ['#35F3FF', 0.95, 0.85], ['#FFFFFF', 0.4, 1]]) {
        const left = [], right = [], steps = 14;
        for (let i = 0; i <= steps; i++) {
          const k = tail + (head - tail) * i / steps, p = at(k), q = at(Math.min(1, k + 0.02)), o = at(Math.max(0, k - 0.02));
          const len = Math.hypot(q.x - o.x, q.y - o.y) || 1, r = size * fat * 0.62 * (i / steps) ** 0.8;
          const nx = -(q.y - o.y) / len * r, ny = (q.x - o.x) / len * r;
          left.push([p.x + nx, p.y + ny]); right.unshift([p.x - nx, p.y - ny]);
        }
        g.globalAlpha = alpha; g.fillStyle = color; g.beginPath();
        for (const [x, y] of [...left, ...right]) g.lineTo(x, y);
        g.fill();
      }
      g.globalAlpha = 1;
      if (head < 1) {
        const p = at(head);
        g.save(); g.translate(p.x, p.y); g.rotate(head * 5); g.lineJoin = 'round';
        star(g, 0, 0, size * 1.5, 0.52); g.strokeStyle = INK; g.lineWidth = 5; g.stroke(); g.fillStyle = '#FFF36B'; g.fill();
        star(g, 0, 0, size * 0.75, 0.52); g.fillStyle = '#FFFFFF'; g.fill(); g.restore();
      } else if (!a.hit) {
        a.hit = true;
        this.ring(t, to.x, to.y, 30 + a.power * 26, '#35F3FF', 300); this.burst(t, to.x, to.y, 7, 190, ['#FF4FC3', '#35F3FF', '#FFF36B', '#FFFFFF']);
      }
    }
  }

  drawOrbs(g, t) {
    const landed = [];
    this.orbs = this.orbs.filter((o) => t - o.t < o.life || !landed.push(o));
    for (const o of this.orbs) {
      const k = clamp((t - o.t) / o.life);
      if (t < o.t) continue;
      const { from, to } = o, len = Math.hypot(to.x - from.x, to.y - from.y) || 1;
      const at = (q) => { const e = q * q * (1.7 - 0.7 * q), b = Math.sin(e * Math.PI) * o.bend; return { x: lerp(from.x, to.x, e) - (to.y - from.y) / len * b, y: lerp(from.y, to.y, e) + (to.x - from.x) / len * b }; };
      const r = (this.wide ? 7 : 5) * Math.min(1, 0.4 + k * 5);
      for (let i = 4; i > 0; i--) { const p = at(Math.max(0, k - i * 0.035)); g.globalAlpha = 0.42 - i * 0.08; g.fillStyle = o.color; g.beginPath(); g.arc(p.x, p.y, r * (1.25 - i * 0.18), 0, TAU); g.fill(); }
      const p = at(k);
      g.globalAlpha = 1; g.fillStyle = INK; g.beginPath(); g.arc(p.x, p.y, r + 2, 0, TAU); g.fill();
      g.fillStyle = o.color; g.beginPath(); g.arc(p.x, p.y, r, 0, TAU); g.fill();
      g.fillStyle = '#FFFFFF'; g.beginPath(); g.arc(p.x - r * 0.2, p.y - r * 0.25, r * 0.5, 0, TAU); g.fill();
    }
    g.globalAlpha = 1;
    for (const o of landed) { this.burst(t, o.to.x, o.to.y, 3, 130, [o.color, '#FFFFFF']); o.land(); }
  }

  ring(t, x, y, size, color, life = 620, back = false) { this.rings.push({ t, x, y, size, color, life, back }); }
  burst(t, x, y, count, power, colors = [...this.colors, '#FFFFFF'], back = false) {
    if (this.reduced) count = Math.ceil(count / 4);
    for (let i = 0; i < count && this.parts.length < 320; i++) {
      const a = Math.random() * TAU, v = power * (0.35 + Math.random() * 0.65);
      this.parts.push({ t, x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - power * 0.25, g: 620, r: 4 + Math.random() * 8, spin: (Math.random() - 0.5) * 12, life: 650 + Math.random() * 450, color: colors[i % colors.length], kind: i % 3, back });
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
  /** Act tag: slides through the top corner of the stage in 1.8 s and never covers the board. */
  actTitle(t, act, name, no) {
    const wide = this.wide, size = wide ? 22 : 13, sub = no;
    const m = this.f; m.save(); m.setTransform(1, 0, 0, 1, 0, 0);
    m.font = `italic 900 ${size}px ${FONT}`; const a = m.measureText(sub).width, b = m.measureText(name).width; m.restore();
    const pad = size * 0.8, hgt = size * 1.9, cut = size * 0.55, wa = a + pad * 1.7, cw = wa + b + pad * 2.2;
    const c = surface(cw * this.dpr, hgt * this.dpr), g = c.getContext('2d'); g.scale(this.dpr, this.dpr);
    g.fillStyle = INK; g.beginPath(); g.moveTo(cut, 0); g.lineTo(cw, 0); g.lineTo(cw - cut, hgt); g.lineTo(0, hgt); g.fill();
    g.fillStyle = this.colors[1]; g.beginPath(); g.moveTo(cut, 0); g.lineTo(wa + cut, 0); g.lineTo(wa, hgt); g.lineTo(0, hgt); g.fill();
    g.font = `italic 900 ${size}px ${FONT}`; g.textBaseline = 'middle';
    g.fillStyle = INK; g.fillText(sub, pad, hgt * 0.54); g.fillStyle = '#FFFFFF'; g.fillText(name, wa + pad, hgt * 0.54);
    this.title = { t, c, w: cw, h: hgt, act, name, life: 1800 };
  }
  drawTitle(g, t) {
    const a = this.title, p = (t - a.t) / a.life;
    if (p >= 1) { this.title = null; return; }
    const { x, y } = this.titleAt, into = outCubic(clamp(p / 0.2)), out = clamp((p - 0.82) / 0.18) ** 2, far = a.w + x + 20;
    g.globalAlpha = this.reduced ? Math.min(1, p * 8, (1 - p) * 8) : 1;
    g.drawImage(a.c, this.reduced ? x : x - far * (1 - into) - far * out, y, a.w, a.h);
    g.globalAlpha = 1;
  }

  /** Shows a neon ring filling up at (x, y) for `life` ms. Pass nothing to cancel it. */
  setCharge(charge = null) { this.charge = charge; }
  drawCharge(g, t) {
    const c = this.charge, p = clamp((t - c.t) / c.life), done = clamp((t - c.t - c.life) / 260);
    if (done >= 1) { this.charge = null; return; }
    const r = 38 + done * 22, start = -Math.PI / 2; // wider than a fingertip, so it stays visible around it
    g.globalAlpha = (1 - done) * clamp((t - c.t) / 60); g.lineCap = 'round';
    g.lineWidth = 12; g.strokeStyle = rgba(INK, 0.78); g.beginPath(); g.arc(c.x, c.y, r, 0, TAU); g.stroke();
    g.lineWidth = 6; g.strokeStyle = this.colors[1]; g.beginPath(); g.arc(c.x, c.y, r, start, start + p * TAU); g.stroke();
    g.fillStyle = '#FFFFFF'; g.beginPath(); g.arc(c.x + Math.cos(start + p * TAU) * r, c.y + Math.sin(start + p * TAU) * r, 5, 0, TAU); g.fill();
    if (p >= 1) { g.fillStyle = this.colors[1]; star(g, c.x, c.y - r - 16, 12 + done * 6, 0.5); g.fill(); }
    g.globalAlpha = 1; g.lineCap = 'butt';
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
  clearEffects() { this.parts.length = this.rings.length = this.calls.length = 0; this.arcs.length = this.orbs.length = 0; this.flash = this.cracks = this.charge = this.title = this.aura = null; }

  // ---- frame ----------------------------------------------------------------------------------
  /** beat: running beat count, energy 0..1: how much music is playing. */
  draw(t, dt, { beat, spectrum, fever, energy }) {
    this.fever += ((fever ? 1 : 0) - this.fever) * Math.min(1, dt * 6);
    const phase = beat % 1, pulse = Math.exp(-phase * 4.2) * (0.3 + energy * 0.7), g = this.b, { w, h, dpr, slot, wide } = this;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.world.draw(g, { t, dt, beat, pulse, spectrum, playing: energy > 0 });

    // The board side is the same world with the lights down, so numbers always win.
    const [, c2] = this.colors, unlit = () => { g.beginPath(); g.rect(-20, -20, w + 40, h + 40); this.slab(g); };
    g.fillStyle = rgba(mix(INK, this.bg[1], 0.4), 0.7); unlit(); g.fill('evenodd');
    for (const [grow, color] of [[wide ? 9 : 4, INK], [wide ? 5 : 2.5, c2]]) {
      g.strokeStyle = color; g.lineWidth = grow; g.beginPath(); this.slab(g, wide ? 4 : 1); g.stroke();
    }
    g.save();
    if (this.hero) { g.beginPath(); this.slab(g); g.clip(); }
    else this.drawDisc(g, slot.x + slot.w / 2, this.floor(), pulse, beat);
    const frame = { t, dt, beat, phase, pulse, fever: this.fever, energy, act: this.world.at };
    this.rings = this.rings.filter((r) => t - r.t < r.life); this.parts = this.parts.filter((p) => t - p.t < p.life);
    this.drawRings(g, t, true); this.drawParts(g, t, true);
    this.character.draw(g, frame);
    if (this.hero) { // she fades out behind the FEVER bar instead of being cut by it
      const end = slot.y + slot.h, shade = g.createLinearGradient(0, end - 46, 0, end - 14);
      shade.addColorStop(0, rgba(INK, 0)); shade.addColorStop(1, rgba(INK, 0.92));
      g.fillStyle = shade; g.fillRect(slot.x - 60, end - 46, slot.w + 120, 140);
    }
    g.restore();
    this.drawFx(t, frame);
  }

  floor() { return this.slot.y + this.slot.h * (this.hero ? 1.32 : 0.9); }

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
    // Act III: the platform sends out one ring per half beat.
    const loud = this.reduced ? 0 : clamp(this.world.at - 1.2);
    if (loud) for (const late of [0, 0.5]) {
      const p = (beat + late) % 1;
      g.globalAlpha = (1 - p) * loud; g.strokeStyle = late ? c1 : c3; g.lineWidth = r * 0.09 * (1 - p) + 2; g.beginPath(); g.arc(0, 0, r * (1 + p * 0.75), 0, TAU); g.stroke();
    }
    g.globalAlpha = 1;
    g.fillStyle = rgba(INK, 0.5); g.beginPath(); g.arc(0, 0, r * (0.44 - this.character.lift * 0.2), 0, TAU); g.fill();
    g.restore();
  }

  drawRings(g, t, back) {
    for (const r of this.rings) {
      if (r.back !== back) continue;
      const p = clamp((t - r.t) / r.life), k = outCubic(p);
      g.globalAlpha = 1 - p; g.strokeStyle = r.color; g.lineWidth = lerp(r.size * 0.12, 1, k);
      star(g, r.x, r.y, r.size * k, 0.55, 5, -Math.PI / 2 + p * 0.5); g.stroke();
    }
    g.globalAlpha = 1;
  }
  drawParts(g, t, back) {
    for (const p of this.parts) {
      const s = (t - p.t) / 1000;
      if (s < 0 || Boolean(p.back) !== back) continue;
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
    g.globalAlpha = 1;
  }

  drawFx(t, frame) {
    const g = this.f, { w, h, dpr } = this;
    const front = (e) => !e.back;
    const busy = this.parts.some(front) || this.rings.some(front) || this.calls.length || this.flash || this.cracks || this.title || this.charge || this.arcs.length || this.orbs.length || this.aura || this.character.reaching;
    if (!busy && !this.dirty) return;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, this.fx.width, this.fx.height);
    this.dirty = Boolean(busy);
    if (!busy) return;
    g.scale(dpr, dpr);

    if (this.aura) this.drawRim(g, t);
    this.drawRings(g, t, false);
    if (this.cracks) this.drawCracks(g, t);
    if (this.character.reaching && !this.hero) this.character.drawFront(g, frame);
    if (this.arcs.length) this.drawArcs(g, t);
    if (this.orbs.length) this.drawOrbs(g, t);

    this.drawParts(g, t, false);
    if (this.flash) {
      const p = (t - this.flash.t) / this.flash.life;
      if (p >= 1) this.flash = null;
      else { g.globalAlpha = (1 - p) ** 2 * (this.reduced ? 0.18 : 0.42); g.fillStyle = this.flash.color; g.fillRect(0, 0, w, h); }
    }
    if (this.title) this.drawTitle(g, t);
    if (this.charge) this.drawCharge(g, t);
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
