// Full-screen stage behind the floating board: the world, the echoes of the opened area and the answers to each action.
// Nothing here ever draws over the board during a run; the front canvas is for the long-press ring and the finale.
import { TAU, INK, clamp, lerp, smooth, outCubic, hash } from './gfx.js';
import { World } from './world.js';
import { BAR } from './acts.js';
import { WaveField } from './field.js';

const RINGS = 4, RING_BEATS = 14, QUIET = 12;
const PINK = '#FF2A9D', CYAN = '#00F0FF', LEMON = '#FFEE00';
const RING_TONES = { candy: [PINK, LEMON, CYAN], cyber: [CYAN, PINK, '#7B3DFF'], starlight: ['#FFD13B', '#FFFFFF', PINK] };

export class Stage {
  constructor(back, front) {
    this.back = back; this.front = front; this.b = back.getContext('2d', { alpha: false }); this.f = front.getContext('2d');
    this.world = new World(); this.field = new WaveField();
    this.reduced = false; this.quality = 0; this.times = new Float32Array(120); this.gaps = new Float32Array(120); this.n = 0;
    this.beat = 0; this.reset();
  }

  setTrack(track) { this.track = track; this.world.setTrack(track); this.reset(); }

  reset() {
    this.rings = []; this.marks = []; this.lastBar = -1; this.flash = 0; this.dim = 0; this.dimTo = 0; this.finale = null; this.charge = null; this.cracked = null;
    this.field.clear(); this.world.reset(); this.f.clearRect(0, 0, this.front.width, this.front.height); this.dirty = false;
  }

  /** g: { w, h, board: { x, y, s }, cell, pad, narrow, top, floor } in CSS px. */
  layout(g) {
    this.g = g; this.dpr = g.narrow ? 1 : Math.min(1.5, globalThis.devicePixelRatio || 1); this.fdpr = Math.min(2, globalThis.devicePixelRatio || 1);
    this.#size();
    this.front.width = Math.round(g.w * this.fdpr); this.front.height = Math.round(g.h * this.fdpr);
    this.field.resize(g.w, g.h); this.world.resize(g);
  }

  #size() {
    const { g } = this; this.k = this.dpr * [1, 1, 0.75, 0.6][this.quality];
    this.back.width = Math.round(g.w * this.k); this.back.height = Math.round(g.h * this.k);
  }

  /** Watch the cost of the picture. The board has to stay smooth, so the background gives way first. */
  #budget(cost, gap) {
    this.cost = cost;
    this.times[this.n] = cost; this.gaps[this.n] = gap; this.n++;
    if (this.n < 120) return;
    this.n = 0;
    const p95 = Float32Array.from(this.times).sort()[113], late = this.gaps.filter((x) => x > 20 && x < 200).length;
    this.p95 = p95;
    if ((p95 > (this.g.narrow ? 4 : 6) || late > 30) && this.quality < 3) { this.quality++; this.world.quality = this.quality; this.#size(); }
  }

  /** Screen position of a cell given as column and row, both may be fractions. */
  at(c, r) { const { board, cell, pad } = this.g; return [board.x + pad + c * cell, board.y + pad + r * cell]; }

  // ---- Answers to actions ----------------------------------------------------------------------------------------
  first(t, x, y, cells) {
    const deep = Math.max(...cells.map((c) => c.d)) + 1;
    this.field.push(x, y, 10, t);
    for (let d = 0; d < Math.min(4, deep); d++) this.#mark({ kind: 'petals', t: t + d * 60, life: 620, x, y, n: 10 + d * 2, d });
  }
  open(t, x, y, n) {
    if (n > 1) this.world.chains++;
    this.field.push(x, y, n > 1 ? Math.min(12, 3 + Math.sqrt(n) * 1.6) : 3, t);
    // A single ripple even for a large flood. Never mirror unopened neighbours.
    this.#mark({ kind: 'points', t, life: 650, x, y, n: n > 1 ? 24 : 14, size: n > 1 ? 7 : 4 });
  }
  flag(t, x, y, on) { if (on) { this.field.push(x, y, -6, t); this.#mark({ kind: 'fold', t, life: 420, x, y }); } else this.field.push(x, y, 3, t); }
  band(t, from, to, half) {
    this.field.push(to.x, to.y, 6, t + half);
    const a = Math.atan2(to.y - from.y, to.x - from.x);
    this.#mark({ kind: 'band', t, life: 900, x: to.x, y: to.y, a, w: 30 }); this.#mark({ kind: 'band', t: t + half, life: 900, x: to.x, y: to.y, a, w: 13 });
  }
  fever(t, x, y) { this.field.push(x, y, 12, t); this.flash = this.reduced ? 0 : 2; }
  miss(t, x, y) { this.field.push(x, y, -10, t); this.rings.length = 0; this.marks.length = 0; this.dimTo = 0.62; this.cracked = { t, x, y }; }
  #mark(m) { if (this.reduced) return; if (this.marks.length >= 12) this.marks.shift(); this.marks.push(m); }
  setCharge(c) { this.charge = c; }

  /** The mines sound in the second bar. The third prints the four contours. */
  bow(from, gap, mines, cuts) {
    this.finale = { from, gap, mines, cuts }; this.rings.length = 0; this.marks.length = 0;
    this.lastBar = -1; this.flash = 0;
  }

  // ---- Frame -----------------------------------------------------------------------------------------------------
  draw(now, dt, view) {
    const start = performance.now(), { g, b } = this;
    this.beat = view.beat;
    if (!view.playing || view.fever) this.world.outro = 0;
    else if (this.world.duo) this.world.outro = view.beat + 2;
    this.world.duo = view.fever; this.world.flip = view.fever && this.flash > 0;
    if (this.flash > 0) this.flash--;
    this.dim += (this.dimTo - this.dim) * (1 - Math.exp(-dt * 7));
    this.field.step(now);
    this.world.calm = this.reduced;
    this.world.step(dt, view);
    b.setTransform(this.k, 0, 0, this.k, 0, 0);
    const age = this.finale ? view.beat - this.finale.from : Infinity;
    if (age < 8) {
      b.fillStyle = INK; b.fillRect(0, 0, g.w, g.h);
    } else this.world.draw(b, this.reduced ? null : this.field);
    this.#echo(b, view);
    this.#answers(b, now);
    if (this.dim > 0.005) { b.globalAlpha = this.dim; b.fillStyle = INK; b.fillRect(0, 0, g.w, g.h); b.globalAlpha = 1; }
    if (this.cracked) this.#crack(b, now);
    // The quiet band: 12 px of flat ink all round the board, whatever happens behind it.
    b.fillStyle = INK; b.beginPath(); b.roundRect(g.board.x - QUIET, g.board.y - QUIET, g.board.s + QUIET * 2, g.board.s + QUIET * 2, 20); b.fill();
    this.#frontLayer(now);
    this.#budget(performance.now() - start, dt * 1000);
  }

  /** ECHO CUT: on the first beat of each bar the outline of the opened area is printed and pushed out past the screen. */
  #echo(ctx, { beat, shape, playing, hush = 0 }) {
    const { g, finale, world } = this;
    const age = finale ? beat - finale.from : 0;
    const bar = finale ? Math.floor(age - 8) : Math.floor(beat / BAR);
    if (bar !== this.lastBar) {
      if (finale && bar >= 0 && bar < 4) {
        const cut = finale.cuts[Math.round(bar * (finale.cuts.length - 1) / 3)];
        this.rings.push({ shape: cut, born: finale.from + 8 + bar, life: 4, hue: bar });
      } else if (!finale && playing && shape) {
        const life = world.act === 1 ? BAR : world.act === 2 ? BAR * 3 : RING_BEATS;
        this.rings.push({ shape, born: bar * BAR, life, hue: bar });
      }
      if (this.rings.length > RINGS) this.rings.shift();
      this.lastBar = bar;
    }
    if (!this.rings.length) return;
    this.rings = this.rings.filter((r) => beat - r.born < r.life && beat >= r.born - 0.5);
    const tones = RING_TONES[this.track.id], far = Math.hypot(g.w, g.h) * 1.25, duo = world.duo;
    for (const r of this.rings) {
      const q = clamp((beat - r.born) / r.life), [x0, y0] = this.at(r.shape.x, r.shape.y);
      // It starts exactly behind the opened cells, then runs outward at a steady rate to the eye.
      const end = Math.max(g.cell * 1.5, far / Math.min(r.shape.w, r.shape.h)), k = g.cell * (end / g.cell) ** (q ** 0.85), s = smooth(q * 1.6);
      ctx.save(); ctx.translate(lerp(x0, g.cx, s), lerp(y0, g.cy, s)); ctx.scale(k, k); ctx.lineJoin = 'miter'; ctx.miterLimit = 3;
      const soft = (1 - 0.58 * hush) * (this.reduced ? 0.5 : 1);
      const w = (g.narrow ? 13 : 22) * (1 - 0.38 * q) * soft * (finale ? 1.85 : 1);
      ctx.globalAlpha = duo ? 1 : Math.min(1, (1 - q) * 5) * (0.5 + 0.5 * soft);
      ctx.strokeStyle = world.c(INK, false); ctx.lineWidth = (w + (g.narrow ? 5 : 8)) / k; ctx.stroke(r.shape.path);
      ctx.strokeStyle = world.c(tones[r.hue % 3]); ctx.lineWidth = w / k; ctx.stroke(r.shape.path);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  #answers(ctx, now) {
    if (!this.marks.length) return;
    if (this.reduced) { this.marks.length = 0; return; }
    const { g } = this, bx = g.board.x, by = g.board.y, bs = g.board.s;
    this.marks = this.marks.filter((m) => now - m.t < m.life);
    for (const m of this.marks) {
      const q = (now - m.t) / m.life; if (q < 0) continue;
      if (m.kind === 'points') {
        const r = (now - m.t) * this.field.speed, size = m.size * (1 - q);
        ctx.fillStyle = this.world.c(CYAN); ctx.beginPath();
        for (let i = 0; i < m.n; i++) {
          const a = i * TAU / m.n, x = m.x + Math.cos(a) * r, y = m.y + Math.sin(a) * r;
          if (x > bx && x < bx + bs && y > by && y < by + bs) continue;
          ctx.moveTo(x + size, y); ctx.arc(x, y, size, 0, TAU);
        }
        ctx.fill();
      } else if (m.kind === 'petals') { // flat petals come out from under the board, one layer after another
        const e = outCubic(q), r = bs * (0.4 + 0.42 * e + m.d * 0.07), len = bs * 0.13 * (1 - q * 0.6), wid = bs * 0.045 * (1 - q);
        ctx.fillStyle = this.world.c([PINK, LEMON, CYAN, PINK][m.d]);
        for (let k = 0; k < m.n; k++) {
          const a = (k / m.n) * TAU + m.d * 0.3, x = lerp(m.x, g.cx, 0.6) + Math.cos(a) * r, y = lerp(m.y, g.cy, 0.6) + Math.sin(a) * r;
          ctx.beginPath(); ctx.ellipse(x, y, len, Math.max(0.5, wid), a, 0, TAU); ctx.fill();
        }
      } else if (m.kind === 'fold') { // two yellow chevrons close in on the board, level with the flag
        const e = outCubic(clamp(q * 1.7)), off = QUIET + 10 + 46 * (1 - e), out = clamp((1 - q) * 4), s = g.narrow ? 11 : 17;
        ctx.strokeStyle = this.world.c(LEMON); ctx.lineWidth = s * 0.5 * out; ctx.lineJoin = 'miter';
        for (const d of [-1, 1]) for (const extra of [0, s * 1.1]) {
          ctx.beginPath();
          if (g.narrow) { const y = (d < 0 ? by : by + bs) + d * (off + extra); ctx.moveTo(m.x - s, y + d * s * 0.8); ctx.lineTo(m.x, y); ctx.lineTo(m.x + s, y + d * s * 0.8); }
          else { const x = (d < 0 ? bx : bx + bs) + d * (off + extra); ctx.moveTo(x + d * s * 0.8, m.y - s); ctx.lineTo(x, m.y); ctx.lineTo(x + d * s * 0.8, m.y + s); }
          ctx.stroke();
        }
      } else if (m.kind === 'band') { // a pink ribbon thrown on in the direction the player is moving
        const L = Math.hypot(g.w, g.h), a = L * outCubic(clamp(q * 1.5)), z = L * outCubic(clamp(q * 1.5 - 0.5)), c = Math.cos(m.a), s = Math.sin(m.a), w = m.w * (1 - q * 0.4), sag = 70;
        ctx.fillStyle = this.world.c(PINK); ctx.beginPath();
        for (let k = 0; k <= 12; k++) { const d = lerp(z, a, k / 12), o = Math.sin(d / 190) * sag * 0.4 - w / 2; ctx[k ? 'lineTo' : 'moveTo'](m.x + c * d - s * o, m.y + s * d + c * o); }
        for (let k = 12; k >= 0; k--) { const d = lerp(z, a, k / 12), o = Math.sin(d / 190) * sag * 0.4 + w / 2; ctx.lineTo(m.x + c * d - s * o, m.y + s * d + c * o); }
        ctx.closePath(); ctx.fill();
      }
    }
  }

  /** After a mine: one dark band has gone out and left a broken ring standing round the board. */
  #crack(ctx, now) {
    const { g, cracked: { t } } = this, q = outCubic(clamp((now - t) / 700)), r = g.board.s * (0.5 + 0.28 * q);
    ctx.strokeStyle = PINK; ctx.lineWidth = g.narrow ? 7 : 12;
    for (let k = 0; k < 9; k++) {
      const a = (k / 9) * TAU + 0.2, o = 10 * hash(k + 3) * q;
      ctx.beginPath(); ctx.arc(g.cx + Math.cos(a) * o, g.cy + Math.sin(a) * o, r, a, a + 0.3 + 0.22 * hash(k)); ctx.stroke();
    }
  }

  // ---- Front canvas ----------------------------------------------------------------------------------------------
  #frontLayer(now) {
    const { f, g, finale, charge } = this;
    if (this.dirty) { f.setTransform(1, 0, 0, 1, 0, 0); f.clearRect(0, 0, this.front.width, this.front.height); this.dirty = false; }
    if (this.reduced && !charge || !finale && !charge) return;
    this.dirty = true; f.setTransform(this.fdpr, 0, 0, this.fdpr, 0, 0);
    if (charge) {
      const q = clamp((now - charge.t) / charge.life);
      if (q > 0.25) { f.lineWidth = 7; f.strokeStyle = INK; f.beginPath(); f.arc(charge.x, charge.y, 34, 0, TAU); f.stroke(); f.lineWidth = 4; f.strokeStyle = LEMON; f.beginPath(); f.arc(charge.x, charge.y, 34, -Math.PI / 2, -Math.PI / 2 + TAU * q); f.stroke(); }
    }
    if (!finale) return;
    const tones = [PINK, LEMON, CYAN], size = g.cell * 0.72;
    finale.mines.forEach((m, k) => { // each remaining mine turns into a note star, one after another
      const age = this.beat - finale.from - BAR - k * finale.gap; if (age < 0 || age > 7) return;
      const pop = age < 0.35 ? outCubic(age / 0.35) * 1.25 : lerp(1.25, 1, clamp((age - 0.35) * 3)), fly = smooth((age - 1.2) / 5), out = clamp((7 - age) * 1.2);
      const a = hash(k + 1) * TAU, x = m.x + Math.cos(a) * fly * g.w * 0.45, y = m.y + Math.sin(a) * fly * g.h * 0.45 - fly * 60;
      const star = (r) => { f.beginPath(); for (let i = 0; i < 10; i++) { const b = (i / 10) * TAU - Math.PI / 2 + age * 0.35, d = i % 2 ? r * 0.48 : r; f[i ? 'lineTo' : 'moveTo'](x + Math.cos(b) * d, y + Math.sin(b) * d); } f.closePath(); };
      const r = size * pop * out; if (r < 0.5) return;
      star(r); f.lineJoin = 'miter'; f.lineWidth = r * 0.3; f.strokeStyle = INK; f.stroke(); f.fillStyle = tones[k % 3]; f.fill();
      f.fillStyle = INK; f.beginPath(); f.ellipse(x - r * .1, y + r * .18, r * .19, r * .14, -.4, 0, TAU); f.fill();
      f.fillRect(x, y - r * .37, r * .09, r * .56); f.fillRect(x, y - r * .37, r * .31, r * .13);
    });
  }
}
