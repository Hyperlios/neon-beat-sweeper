// The background: one batch of flat shapes that grows from dots to lines to faces to a rush, plus one main shape per track.
// Nothing is swapped between acts. Each act only moves the targets; critically damped springs carry the same shapes there.
import { TAU, INK, clamp, lerp, frac, smooth, mix, hash } from './gfx.js';

export const DEEP = '#120826';
const PINK = '#FF2A9D', CYAN = '#00F0FF', LEMON = '#FFEE00', ORANGE = '#FF7A3D', VIOLET = '#7B3DFF', PLUM = '#3A1466', GOLD = '#FFD13B';
export const DUO = { candy: PINK, cyber: CYAN, starlight: GOLD };
const SETTLE = 6;            // beats until a new act has settled
const X = 0, Y = 1, LEN = 2, WID = 3, ROT = 4, ALPHA = 5, BEND = 6, PARTS = 7;
const TILT = -0.62;          // STARLIGHT runs from lower left to upper right at this angle

/** Exact critically damped step for x with velocity v: never overshoots by itself and does not depend on the frame rate. */
function ease(xs, vs, k, target, w, dt, e) {
  const y = xs[k] - target, t = (vs[k] + w * y) * dt;
  xs[k] = target + (y + t) * e; vs[k] = (vs[k] - w * t) * e;
}

export class World {
  constructor() {
    this.track = null; this.act = 0; this.quality = 0; this.duo = false; this.flip = false; this.scroll = 0; this.spin = 0;
    this.s = new Float64Array(6); this.sv = new Float64Array(6); // s[1..4]: how far each act has grown, s[5]: how strongly shapes stream
    this.energy = new Float32Array(5); this.advance = 0; this.beat = 0; this.motion = 0; this.since = 0; this.chains = 0;
    this.count = 0;
  }

  setTrack(track) { this.track = track; this.reset(); }

  /** geometry: { w, h, board: { x, y, s }, narrow, top, floor } in CSS px. */
  resize(g) {
    this.g = g;
    g.cx = g.board.x + g.board.s / 2; g.cy = g.board.y + g.board.s / 2;
    g.up = Math.max(40, g.board.y - g.top);
    g.unit = g.narrow ? g.board.s * 0.98 : Math.max(g.board.s, Math.min(g.w, g.h * 1.6) * 0.42);
    const n = g.narrow ? 56 : 96;
    if (n !== this.count) {
      this.count = n; this.p = new Float32Array(n * PARTS); this.v = new Float32Array(n * PARTS); this.aim = new Float32Array(n * PARTS * 5);
    }
    this.dots = null;
    if (this.track) { this.plot(); this.settle(); }
  }

  reset() {
    this.act = 0; this.s.fill(0); this.sv.fill(0); this.chains = 0; this.since = this.beat = this.motion = this.spin = this.scroll = 0; this.duo = this.flip = false; this.advance = this.outro = 0;
    if (this.g && this.track) { this.plot(); this.settle(); }
  }

  /** Put every shape straight on its target: after a resize, a new game or in a test. */
  settle() {
    this.p.set(this.aim.subarray(this.act * this.count * PARTS, (this.act + 1) * this.count * PARTS)); this.v.fill(0);
    for (let k = 1; k <= 4; k++) { this.s[k] = this.act >= k ? 1 : 0; this.sv[k] = 0; }
    this.s[5] = this.act === 4 ? 1 : 0; this.sv[5] = 0;
  }

  setAct(act, beat = this.beat) { if (act !== this.act) { this.act = act; this.since = beat; } }

  /** Where each shape belongs in each act. */
  plot() {
    const put = (act, i, x, y, len, wid, rot, alpha, bend = 0) => { this.aim.set([x, y, len, wid, rot, alpha, bend], (act * this.count + i) * PARTS); };
    for (let i = 0; i < this.count; i++) this[`plot_${this.track.id}`](put, i, this.g, this.count);
  }

  plot_candy(put, i, g, n) {
    const ring = i % 3, j = (i / 3) | 0, per = Math.ceil(n / 3 / 2), side = j % 2, u = ((j >> 1) + 0.5 + ring * 0.25) / per - 0.5;
    const th = (g.narrow ? -Math.PI / 2 : 0) + side * Math.PI + u * (g.narrow ? 2.3 : 1.95), U = g.unit;
    const at = (r) => [g.cx + Math.cos(th) * r * U, g.cy + Math.sin(th) * r * U], tan = th + Math.PI / 2;
    const r = [0.68, 0.84, 1.0][ring], arc = ((g.narrow ? 2.3 : 1.95) / per) * r * U;
    put(0, i, ...at(r), 0, 5, tan, i % 4 ? 0 : 0.5);
    put(1, i, ...at(r), 0, 7 + 3 * (i % 4 === 0), tan, i % 2 ? 0.45 : 0.95);
    put(2, i, ...at(r), arc * 0.62, 6, tan, 0.95, (arc * 0.62) ** 2 / (4 * r * U));
    put(3, i, ...at(r + 0.05), 26 + 10 * ring, 15, tan + 0.75, 1);
    put(4, i, ...at(r + 0.05), 58 + 30 * hash(i), 6, tan + Math.PI / 2, 1);
  }

  plot_cyber(put, i, g, n) {
    // Shapes live beside the board on a wide screen, above and below it on a phone.
    const a = hash(i + 3), b = hash(i * 7 + 11), side = i % 2, room = Math.max(60, g.board.x - 16);
    const x = g.narrow ? a * g.w : side ? g.w - a * room : a * room, y = g.narrow ? (side ? g.top + b * g.up : g.board.y + g.board.s + b * Math.max(30, g.floor - g.board.y - g.board.s)) : b * g.h;
    put(0, i, x, y, 4, 5, Math.PI / 2, i % 4 ? 0 : 0.45);
    put(1, i, x, y, 9, 6, Math.PI / 2, i % 2 ? 0.4 : 0.9);
    const rows = 4, row = i % rows, col = (i / rows) | 0, per = Math.ceil(n / rows), gap = (g.w + 40) / per;
    const rowY = g.narrow ? [g.board.y - g.up * 0.72, g.board.y - g.up * 0.4, g.floor - 70, g.floor - 30][row] : g.h * [0.2, 0.4, 0.62, 0.82][row];
    put(2, i, -20 + (col + 0.5) * gap, rowY, gap * 0.6, 6, 0, 0.95);
    // Fibre bundles: strands gather in the wings.
    const strand = (i >> 1) % 8, lift = ((i >> 4) + 0.5) / Math.ceil(n / 16);
    const fx = g.narrow ? (side ? g.w - 10 - strand * 9 : 10 + strand * 9) : side ? g.w - room * 0.18 - strand * 13 : room * 0.18 + strand * 13;
    put(3, i, fx, g.top + lift * (g.floor - g.top), ((g.floor - g.top) / Math.ceil(n / 16)) * 0.72, 5, Math.PI / 2, 1);
    put(4, i, x, y, 90 + 80 * hash(i + 40), 5, Math.PI / 2, 0.95);
  }

  plot_starlight(put, i, g, n) {
    const a = hash(i * 3 + 5), b = hash(i * 5 + 2), side = i % 2, room = Math.max(60, g.board.x - 14);
    const x = g.narrow ? a * g.w : side ? g.w - a * room : a * room, y = g.narrow ? (side ? g.top + b * g.up : g.board.y + g.board.s + b * Math.max(30, g.floor - g.board.y - g.board.s)) : b * g.h;
    const size = 5 + 9 * hash(i + 9) ** 3;
    put(0, i, x, y, size, size, TILT, i % 4 ? 0 : 0.5);
    put(1, i, x, y, size * 1.2, size * 1.2, TILT, i % 2 ? 0.5 : 1);
    // Three long diagonals.
    const lane = i % 3, along = (((i / 3) | 0) + 0.5) / Math.ceil(n / 3) - 0.5, L = Math.hypot(g.w, g.h), off = (lane - 1) * g.unit * 0.72;
    const dx = Math.cos(TILT), dy = Math.sin(TILT);
    put(2, i, g.cx + dx * along * L - dy * off, g.cy + dy * along * L + dx * off, 26, 5, TILT, 0.95);
    // Beads on the orbit.
    const th = (i / n) * TAU, A = g.unit * (g.narrow ? 0.62 : 0.98), B = g.unit * (g.narrow ? 0.34 : 0.5), ex = Math.cos(th) * A, ey = Math.sin(th) * B;
    put(3, i, g.cx + ex * dx - ey * dy, (g.narrow ? g.board.y - 10 : g.cy) + ex * dy + ey * dx, i % 8 ? 9 : 22, i % 8 ? 6 : 20, TILT, 1);
    put(4, i, x, y, 60 + 70 * hash(i + 21), 6, TILT, 1);
  }

  step(dt, { beat, energy, hush = 0, advance = 0, spb = 0.5 }) {
    const delta = Math.max(0, beat - this.beat);
    this.beat = beat;
    this.advance += (advance - this.advance) * (1 - Math.exp(-dt * 3));
    this.hush = hush;
    for (let k = 0; k < 5; k++) this.energy[k] = energy[k] * (1 - 0.8 * hush);
    const w = 5.8 / (SETTLE * spb), calm = 1 - 0.65 * hush;
    const e = Math.exp(-w * dt), elapsed = this.calm ? 0.12 * delta : delta;
    this.motion += elapsed * calm;
    this.scroll += elapsed * calm * (0.1 + 0.22 * clamp(this.s[5]));
    this.spin += elapsed * (0.1 + 0.08 * clamp(this.s[4])) * (1 - 0.5 * hush);
    for (let k = 1; k <= 4; k++) ease(this.s, this.sv, k, this.act >= k ? 1 : 0, w, dt, e);
    ease(this.s, this.sv, 5, this.act === 4 ? 1 : 0, w, dt, e);
    const base = this.act * this.count * PARTS, since = (beat - (this.since ?? 0));
    for (let i = 0; i < this.count; i++) {
      // The outer shapes answer up to two beats later, so growth reads as a ripple and not as a switch.
      if (since >= 0 && since < (i % 3) * 0.8) continue;
      for (let k = i * PARTS, end = k + PARTS; k < end; k++) ease(this.p, this.v, k, this.aim[base + k], w, dt, e);
    }
  }

  /** A colour in the normal picture, or one of the two poster inks in FEVER. */
  c(colour, ink = true) {
    if (!this.duo) return colour;
    return this.flip ? (ink ? LEMON : INK) : ink ? INK : DUO[this.track.id];
  }

  draw(ctx, field) {
    const { g } = this;
    ctx.fillStyle = this.c(DEEP, false); ctx.fillRect(0, 0, g.w, g.h);
    if (this.duo) { this.screenPrint(ctx); return; }
    this.halftone(ctx, '#713ABB', 0.23 + 0.12 * this.s[1]);
    this[`back_${this.track.id}`](ctx);
    this[`hero_${this.track.id}`](ctx);
    this[`front_${this.track.id}`](ctx);
    if (this.s[4] > 0.01) this.runway(ctx);
    this.shapes(ctx, field);
    // Withdraw over two beats. The growing scene keeps its phase throughout
    // the print, so the full palette comes back at the player's current act.
    if (this.outro > this.beat && !this.calm) {
      const paper = DUO[this.track.id];
      ctx.save(); ctx.globalAlpha = smooth((this.outro - this.beat) / 2);
      ctx.fillStyle = paper; ctx.fillRect(0, 0, g.w, g.h);
      this.screenPrint(ctx, INK, paper); ctx.restore();
    }
  }

  // These corner screens are cached at layout size. In FEVER the same dots
  // print at 100% coverage, with no highlights or translucent gradients.
  halftone(ctx, colour, opacity) {
    if (!this.dots) {
      const { w, h, narrow } = this.g, path = this.dots = new Path2D();
      const step = narrow ? 11 : 15;
      for (const xSign of [-1, 1]) for (const ySign of [-1, 1]) {
        for (let row = 0; row < 18; row++) for (let col = 0; col < 16; col++) {
          const x = (col + (row % 2) * .5) * step, y = row * step * .82;
          const r = step * .41 * (1 - Math.hypot(x, y) / (step * (narrow ? 9 : 16)));
          if (r < .65) continue;
          const px = xSign > 0 ? x : w - x, py = ySign > 0 ? y + this.g.top : h - y;
          path.moveTo(px + r, py); path.arc(px, py, r, 0, TAU);
        }
      }
    }
    const alpha = ctx.globalAlpha;
    ctx.globalAlpha = opacity * alpha; ctx.fillStyle = colour; ctx.fill(this.dots); ctx.globalAlpha = alpha;
  }

  screenPrint(ctx, ink = this.c(INK), paper = this.c(INK, false)) {
    const { g, track, energy } = this, { w, h, cx, cy, narrow } = g;
    const hero = this.hero(), R = Math.hypot(w, h);
    const radius = hero.r * (1.08 + (track.id === 'starlight' ? 0 : .012 * energy[0]));
    const arc = (r, a, b, width, colour) => {
      ctx.beginPath(); ctx.arc(hero.x, hero.y, r, a, b);
      ctx.lineWidth = width; ctx.strokeStyle = colour; ctx.stroke();
    };
    ctx.lineJoin = 'miter';
    if (track.id === 'candy') {
      // Alternating wedges, solid grooves and two narrow vinyl reflections.
      ctx.fillStyle = ink; ctx.beginPath();
      for (let k = 0; k < 12; k++) {
        const a = k * TAU / 12 + this.spin * .18;
        ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
        ctx.lineTo(cx + Math.cos(a + .17) * R, cy + Math.sin(a + .17) * R); ctx.closePath();
      }
      ctx.fill(); this.halftone(ctx, ink, 1);
      ctx.beginPath(); ctx.arc(hero.x, hero.y, radius, 0, TAU); ctx.fill();
      for (const [size, width] of [[1.02,.018],[.92,.055],[.85,.012],[.75,.085],[.61,.012],[.55,.04]])
        arc(radius * size, 0, TAU, radius * width, paper);
      for (const side of [0, Math.PI]) {
        const a = this.spin + side;
        arc(radius * .84, a, a + .2, radius * .17, paper);
        arc(radius * .84, a + .26, a + .29, radius * .17, paper);
      }
    } else if (track.id === 'cyber') {
      this.halftone(ctx, ink, 1);
      const base = narrow ? hero.y : cy + radius * .12;
      ctx.save(); ctx.translate(hero.x, base); ctx.scale(1.18, 1);
      for (const [r, col] of [[1.24,ink],[1.22,paper],[1.16,ink],[1.11,paper],[1,ink],[.91,paper],[.84,ink]]) {
        ctx.beginPath(); ctx.arc(0, 0, radius * r, Math.PI, TAU); ctx.closePath(); ctx.fillStyle = col; ctx.fill();
      }
      ctx.restore();
      for (let i = -2; i <= 2; i++) {
        const x = hero.x + i * radius * .49;
        ctx.lineWidth = radius * .13; ctx.strokeStyle = ink; ctx.beginPath();
        for (let y = base - 2; y <= h + 20; y += 16) ctx.lineTo(x + Math.sin(y * .018 - this.motion + i) * 19, y);
        ctx.stroke();
      }
      for (let k = 0; k < 5; k++) this.wave(ctx, g.floor - 103 + k * 24, 14, 65, this.motion * .64 + k * .5, k % 2 ? paper : ink);
    } else {
      for (let j = -6; j <= 6; j++) this.strip(ctx, -R, R, g.unit * j * .19, (j % 2 ? .055 : .017) * g.unit, ink);
      this.halftone(ctx, ink, 1);
      for (const [s, col] of [[1.55,ink],[1.43,paper],[1.32,ink],[1.12,paper],[1.05,ink]]) {
        ctx.fillStyle = col; ctx.beginPath();
        for (let i = 0; i < 36; i++) {
          const a = i * TAU / 36 + TILT / 4, r = radius * s * (i % 2 ? .68 : 1 + hash(i) * .2);
          ctx.lineTo(hero.x + Math.cos(a) * r, hero.y + Math.sin(a) * r);
        }
        ctx.closePath(); ctx.fill();
      }
      this.star(ctx, hero.x, hero.y, radius * 1.13, .22); ctx.fillStyle = paper; ctx.fill();
    }
  }

  // ---- The batch ----------------------------------------------------------------------------------------------
  shapes(ctx, field) {
    const { p, g, energy, motion: beat, track } = this, id = track.id, flow = clamp(this.s[5]), lines = clamp(this.s[2] - this.s[3]), skip = this.quality ? 2 : 1;
    const inks = id === 'candy' ? [PINK, LEMON, CYAN] : id === 'cyber' ? [CYAN, VIOLET, PINK] : [GOLD, '#FFFFFF', PINK];
    const kick = energy[0] * 6, reach = Math.hypot(g.w, g.h);
    ctx.lineCap = id === 'starlight' ? 'butt' : 'round';
    for (let c = 0; c < 3; c++) {
      ctx.strokeStyle = ctx.fillStyle = inks[c];
      for (let i = c; i < this.count; i += 3 * skip) {
        const k = i * PARTS, seed = hash(i + 1);
        let x = p[k + X], y = p[k + Y], len = p[k + LEN], wid = p[k + WID], rot = p[k + ROT], a = p[k + ALPHA];
        // The stream: outward, down past a rising camera, or up along the diagonal.
        const f = frac(seed + this.scroll * (id === 'candy' ? 1 : 0.8)), fade = Math.min(1, 6 * f, 6 * (1 - f));
        if (id === 'candy') {
          const dx = x - g.cx, dy = y - g.cy, d = Math.hypot(dx, dy) || 1, r = lerp(d + kick + 5 * Math.sin(beat * Math.PI / 2 + i % 3), g.unit * (0.5 + 0.8 * f), flow);
          x = g.cx + (dx / d) * r; y = g.cy + (dy / d) * r; a *= lerp(1, fade, flow);
          wid *= 1 + 0.35 * energy[i % 3 ? 3 : 0];
        } else if (id === 'cyber') {
          const w = clamp(1 - this.s[2] + flow);
          y = lerp(y + Math.sin(x * 0.011 + beat * 0.8 + (i % 4)) * (16 + 12 * energy[2]) * lines, frac(y / g.h + this.scroll * (0.25 + flow)) * (g.h + 160) - 80, w);
          x += Math.sin(y * 0.012 + beat * 0.7) * 11 * clamp(this.s[3]) * (1 - flow);
          rot += Math.cos(x * 0.011 + beat * 0.8 + (i % 4)) * 0.3 * lines;
          wid *= 1 + 0.4 * energy[i % 2 ? 3 : 2];
        } else {
          const cos = Math.cos(TILT), sin = Math.sin(TILT), off = -(x - g.cx) * sin + (y - g.cy) * cos, run = (f - 0.5) * reach;
          x = lerp(x, g.cx + cos * run - sin * off, flow); y = lerp(y, g.cy + sin * run + cos * off, flow); a *= lerp(1, fade, flow);
          const twinkle = 1 + 0.5 * energy[3 + (i % 2)]; len *= twinkle; wid *= twinkle;
        }
        if (field) { const o = field.sample(x, y); x += o[0]; y += o[1]; }
        if (a < 0.02 || x < -200 || y < -200 || x > g.w + 200 || y > g.h + 200) continue;
        ctx.globalAlpha = clamp(a);
        const ux = Math.cos(rot), uy = Math.sin(rot);
        if (id === 'starlight') {
          // A four-point star that stretches into a slash.
          const l = len, s = Math.max(1.5, wid), n = 0.22;
          ctx.beginPath(); ctx.moveTo(x + ux * l, y + uy * l);
          ctx.lineTo(x + (ux - uy) * s * n, y + (uy + ux) * s * n); ctx.lineTo(x - uy * s, y + ux * s); ctx.lineTo(x + (-ux - uy) * s * n, y + (-uy + ux) * s * n);
          ctx.lineTo(x - ux * l, y - uy * l); ctx.lineTo(x + (-ux + uy) * s * n, y + (-uy - ux) * s * n); ctx.lineTo(x + uy * s, y - ux * s); ctx.lineTo(x + (ux + uy) * s * n, y + (uy - ux) * s * n);
          ctx.closePath(); ctx.fill();
        } else {
          const h = Math.max(0.01, len / 2), b = p[k + BEND];
          ctx.lineWidth = Math.max(1, wid);
          ctx.beginPath(); ctx.moveTo(x - ux * h, y - uy * h);
          if (b > 0.3) ctx.quadraticCurveTo(x + uy * b, y - ux * b, x + ux * h, y + uy * h); else ctx.lineTo(x + ux * h, y + uy * h);
          ctx.stroke();
        }
      }
    }
    ctx.globalAlpha = 1; ctx.lineCap = 'butt';
  }

  // ---- 01 CANDY POP: everything springs out of the centre; the main shape is a giant record -------------------
  hero() { const { g } = this; return g.narrow ? { x: g.cx, y: g.board.y + 6, r: clamp(g.up * 0.94, 104, g.w * 0.47) } : { x: g.cx, y: g.cy, r: g.unit * (this.track.id === 'candy' ? 0.712 : 0.62) }; }

  back_candy(ctx) {
    const { s, g } = this, h = this.hero(), [, , , s3, s4] = s;
    if (s3 < 0.01) return;
    ctx.globalAlpha = smooth(s3 * 2);
    const step = h.r * (g.narrow ? 0.3 : 0.2), noon = [ORANGE, PLUM, PINK, '#4A1580', '#2A1257'], dawn = [LEMON, ORANGE, PINK, '#B01C8C', '#5A1880'], pad = this.energy[2] * 8;
    for (let j = 4; j >= 0; j--) {
      const grow = smooth(s3 * 1.8 - j * 0.2);
      if (grow <= 0) continue;
      ctx.fillStyle = mix(noon[j], dawn[j], clamp(s4)); ctx.beginPath();
      ctx.arc(h.x, h.y, h.r * (1.1 + 0.12 * s4) + step * (j + 0.35 * (j > 0)) * grow + pad * j * 0.4, 0, TAU); ctx.fill();
    }
    // Rays between the bands and the edge of the screen.
    const R = Math.hypot(g.w, g.h) * clamp(s3), n = 16;
    ctx.globalAlpha = 0.2 + 0.1 * this.energy[1]; ctx.fillStyle = mix(VIOLET, LEMON, clamp(s4)); ctx.beginPath();
    for (let k = 0; k < n; k++) {
      const a = (k / n) * TAU + this.spin * 0.35;
      ctx.moveTo(h.x, h.y); ctx.lineTo(h.x + Math.cos(a) * R, h.y + Math.sin(a) * R); ctx.lineTo(h.x + Math.cos(a + 0.15) * R, h.y + Math.sin(a + 0.15) * R); ctx.closePath();
    }
    ctx.fill(); ctx.globalAlpha = 1;
  }

  hero_candy(ctx) {
    const { s } = this, h = this.hero(), [, s1, s2, s3, s4] = s;
    const R = h.r * (0.94 + 0.06 * s1 + 0.07 * s2 + 0.05 * s3) * (1 + 0.018 * this.energy[0]), fill = clamp(s2 * 1.1), full = clamp(s3), sun = clamp(s4);
    ctx.save(); ctx.translate(h.x, h.y);
    // Disc, then the grooves from outside in. Each is flat colour between hard edges.
    if (fill > 0.01) { ctx.globalAlpha = fill; ctx.fillStyle = '#1C0B3D'; ctx.beginPath(); ctx.arc(0, 0, R, 0, TAU); ctx.fill(); ctx.globalAlpha = 1; }
    const groove = [PINK, '#1C0B3D', LEMON, '#1C0B3D', PINK, '#2A1257'], dawn = ['#FF4A6E', ORANGE, '#FF9A3D', '#FFB52E', '#FFD028', LEMON];
    if (full > 0.01) groove.forEach((c, j) => {
      const on = smooth(full * 1.8 - j * 0.14); if (on <= 0) return;
      ctx.fillStyle = mix(mix('#1C0B3D', c, on), dawn[j], sun);
      ctx.beginPath(); ctx.arc(0, 0, R * (0.97 - j * 0.085), 0, TAU); ctx.fill();
    });
    // The record's sheen: two wedges that show it turning.
    if (fill > 0.01 && sun < 0.99) {
      ctx.globalAlpha = 0.16 * fill * (1 - sun); ctx.fillStyle = '#FFFFFF';
      for (const o of [0, Math.PI]) { ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, R * 0.97, this.spin * 1.6 + o, this.spin * 1.6 + o + 0.42); ctx.closePath(); ctx.fill(); }
      ctx.globalAlpha = 1;
    }
    // Lit windows: a small town round the rim, one lamp after another.
    const town = clamp(s2 * 1.2) * (1 - sun);
    if (town > 0.01) {
      const n = 48, lit = n * clamp(0.35 + this.advance);
      for (let row = 0; row < 2; row++) for (let k = 0; k < n; k++) {
        const on = ((k * 29 + row * 11) % n) < lit * town, a = (k / n) * TAU + this.spin * 0.4, r = R * (0.905 - row * 0.085);
        if (!on) continue;
        ctx.fillStyle = [LEMON, PINK, CYAN, LEMON][(k * 7 + row) % 4];
        ctx.save(); ctx.rotate(a); ctx.translate(r, 0); const hgt = R * 0.05 * (0.7 + 0.3 * this.energy[(k % 4) + 1]); ctx.fillRect(-hgt / 2, -R * 0.016, hgt, R * 0.032); ctx.restore();
      }
    }
    // Sun: slits open across the lower half of the disc.
    if (sun > 0.01) {
      ctx.save(); ctx.beginPath(); ctx.arc(0, 0, R * 0.97, 0, TAU); ctx.clip(); ctx.fillStyle = '#B01C8C';
      for (let j = 0; j < 6; j++) { const y = R * (0.02 + j * 0.165), t = R * (0.018 + j * 0.013) * sun; ctx.fillRect(-R, y - t, 2 * R, t * 2); }
      if (this.g.narrow) for (let j = 0; j < 4; j++) { const y = -R * (0.14 + j * 0.17), t = R * (0.026 - j * 0.005) * sun; ctx.fillRect(-R, y - t, 2 * R, t * 2); }
      ctx.restore();
    }
    // Outline: always there, thin at the start and heavy later.
    ctx.globalAlpha = lerp(0.45, 1, clamp(s1)); ctx.strokeStyle = mix(PINK, INK, clamp(s3 * 1.2)); ctx.lineWidth = lerp(3, 7, clamp(s3));
    ctx.beginPath(); ctx.arc(0, 0, R, 0, TAU); ctx.stroke();
    if (s3 < 0.98) {
      ctx.globalAlpha *= 1 - clamp(s3); ctx.lineWidth = 2; ctx.strokeStyle = LEMON;
      for (const r of [0.86, 0.72]) { ctx.beginPath(); ctx.arc(0, 0, R * r, this.spin + r * 9, this.spin + r * 9 + TAU * (0.3 + 0.5 * clamp(s1))); ctx.stroke(); }
    }
    ctx.restore(); ctx.globalAlpha = 1;
  }

  front_candy(ctx) {
    // Equaliser skyline along the floor.
    const { s, g } = this, up = clamp(s[2]); if (up < 0.01) return;
    const n = g.narrow ? 13 : 32, w = g.w / n, tall = g.narrow ? Math.max(24, (g.floor - g.board.y - g.board.s) * 0.62) : g.h * 0.2;
    for (let k = 0; k < n; k++) {
      const edge = Math.abs((k + 0.5) / n - 0.5) * 2, h = tall * up * (0.25 + 0.5 * hash(k + 60) + 0.42 * this.energy[k % 5]) * (g.narrow ? 0.7 + 0.3 * edge : 0.45 + 0.7 * edge), x = k * w;
      ctx.fillStyle = mix(k % 2 ? '#2A1257' : PLUM, k % 2 ? '#6A1A86' : '#A01E8E', clamp(s[3])); ctx.fillRect(x, g.floor - h, w + 0.5, h + g.h - g.floor);
      ctx.fillStyle = k % 3 ? PINK : LEMON; ctx.fillRect(x + 3, g.floor - h, w - 6, 4);
      if (!g.narrow) for (let q = 0; q < 3; q++) if (hash(k * 5 + q) > 0.45) ctx.fillRect(x + w * 0.3, g.floor - h + 16 + q * 18, w * 0.38, 7);
    }
  }

  // ---- 02 CYBER PULSE: the camera rises, scenery sinks; the main shape is a flat jellyfish over a sonar ring ------
  wave(ctx, y, amp, len, phase, fill) {
    const { g } = this; ctx.fillStyle = fill; ctx.beginPath(); ctx.moveTo(0, g.h);
    for (let x = 0; x <= g.w + 24; x += 24) ctx.lineTo(x, y + Math.sin(x / len + phase) * amp);
    ctx.lineTo(g.w + 24, g.h); ctx.closePath(); ctx.fill();
  }

  back_cyber(ctx) {
    const { s, g, motion: beat } = this, s3 = clamp(s[3]), s4 = clamp(s[4]), pad = this.energy[2] * 14;
    if (s3 < 0.01) return;
    if (s4 > 0.01) { // the surface comes down to meet the camera: light bands from the top edge
      [['#4A1FA0', 0.34], [VIOLET, 0.22], [PINK, 0.12], ['#FF8AC4', 0.05]].forEach(([c, h], j) => {
        const y = g.h * h * smooth(s4 * 1.5 - j * 0.12); ctx.fillStyle = c; ctx.beginPath(); ctx.moveTo(0, 0);
        for (let x = 0; x <= g.w + 24; x += 24) ctx.lineTo(x, y + Math.sin(x / 90 + beat * 0.5 + j) * 9 * s4);
        ctx.lineTo(g.w + 24, 0); ctx.closePath(); ctx.fill();
      });
    }
    ['#2B1470', '#4322A8', '#1D0E4F'].forEach((c, j) => this.wave(ctx, lerp(g.h + 40, g.h * (0.36 + j * 0.19), smooth(s3 * 1.6 - j * 0.25)) - pad * (j + 1) * 0.4, 20, 120 + j * 40, beat * (0.35 + j * 0.12) + j * 2, c));
  }

  hero_cyber(ctx) {
    const { s, g, motion: beat, energy } = this, h = this.hero(), [, s1, s2, s3, s4] = s;
    const breathe = 0.5 + 0.5 * Math.sin(beat * Math.PI / 2), rx = h.r * (g.narrow ? 1.06 : 1.2) * (1 + 0.03 * breathe), ry = h.r * (g.narrow ? 0.96 : 1.02) * (1 + 0.045 * (1 - breathe)), fill = clamp(s2), full = clamp(s3);
    const base = g.narrow ? h.y + 8 : g.cy + g.unit * 0.1;
    // Sonar: half rings keep leaving the dome.
    ctx.lineWidth = 3;
    for (let k = 0; k < 4; k++) {
      const f = frac(beat / 8 + k / 4), a = (1 - f) * lerp(0.35, 0.9, clamp(s1)) * (1 - 0.6 * full) * (1 - 0.5 * this.hush);
      ctx.globalAlpha = a; ctx.strokeStyle = k % 2 ? VIOLET : CYAN; ctx.beginPath(); ctx.ellipse(h.x, base, rx * (0.8 + f * 0.85), ry * (0.8 + f * 0.85), 0, Math.PI, TAU); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    // Five ribbons.
    const bottom = lerp(g.h * (g.narrow ? 0.9 : 0.72), g.h + 60, clamp(s2)), lay = [-0.92, 0.92, -0.72, 0.72, 0], tone = [CYAN, PINK, VIOLET, CYAN, PINK];
    const grown = clamp(s2 * 0.9 + s3 * 0.4);
    if (grown > 0.02) lay.forEach((u, j) => {
      const x0 = h.x + u * rx * 0.94, wide = (g.narrow ? 13 : 24) * (0.5 + 0.5 * full), end = lerp(base, bottom, grown), left = [], right = [];
      const stepY = this.quality ? 34 : 22;
      for (let y = base - 4; y <= end; y += stepY) {
        const q = (y - base) / Math.max(1, g.h - base), sway = Math.sin(y * 0.0135 - beat * 1.05 + j * 1.3) * (10 + 26 * q) * (0.75 + 0.5 * energy[2]), w = wide * (1 - 0.45 * q) * (0.8 + 0.2 * Math.sin(y * 0.03 + beat));
        left.push([x0 + sway - w, y]); right.push([x0 + sway + w, y]);
      }
      if (left.length < 2) return;
      const shape = (a, b) => { ctx.beginPath(); a.forEach(([x, y], i) => ctx[i ? 'lineTo' : 'moveTo'](x, y)); for (let i = b.length - 1; i >= 0; i--) ctx.lineTo(b[i][0], b[i][1]); ctx.closePath(); };
      shape(left, right); ctx.fillStyle = mix('#241060', tone[j], full); ctx.fill();
      if (full > 0.05) { ctx.globalAlpha = full; shape(left.map(([x, y], i) => [x + (right[i][0] - x) * 0.58, y]), right); ctx.fillStyle = mix(tone[j], INK, 0.42); ctx.fill(); ctx.globalAlpha = 1; }
      ctx.strokeStyle = mix(tone[j], INK, full); ctx.lineWidth = lerp(2.5, 4, full); shape(left, right); ctx.stroke();
    });
    // The dome: half an ellipse with a scalloped hem.
    const n = 7, dome = (k) => {
      ctx.beginPath(); ctx.ellipse(h.x, base, rx * k, ry * k, 0, Math.PI, TAU);
      for (let i = 0; i < n; i++) { const w = (2 * rx * k) / n, x = h.x + rx * k - i * w; ctx.quadraticCurveTo(x - w / 2, base + w * (0.42 + 0.14 * energy[0]), x - w, base); }
      ctx.closePath();
    };
    if (fill > 0.01) {
      ctx.globalAlpha = fill; dome(1); ctx.fillStyle = mix('#241060', CYAN, full); ctx.fill();
      dome(0.93); ctx.fillStyle = mix('#2E1680', '#2BB8F0', full); ctx.fill();
      dome(0.84); ctx.fillStyle = mix('#3A1C9A', '#5B3DF0', full); ctx.fill();
      ctx.globalAlpha = 1;
    }
    if (full > 0.05) { // pink spots on the rim, a flat highlight
      ctx.globalAlpha = full; ctx.fillStyle = PINK;
      for (let k = 0; k < 11; k++) { const a = Math.PI + ((k + 0.5) / 11) * Math.PI; ctx.beginPath(); ctx.arc(h.x + Math.cos(a) * rx * 0.89, base + Math.sin(a) * ry * 0.89, (g.narrow ? 4 : 8) * (1 + 0.35 * energy[3]), 0, TAU); ctx.fill(); }
      ctx.globalAlpha = 1;
    }
    dome(1); ctx.globalAlpha = lerp(0.5, 1, clamp(s1)); ctx.strokeStyle = mix(CYAN, INK, full); ctx.lineWidth = lerp(3, 7, full); ctx.stroke(); ctx.globalAlpha = 1;
  }

  front_cyber(ctx) {
    const { s, g, motion: beat, energy } = this, s2 = clamp(s[2]), s4 = clamp(s[4]);
    if (s2 > 0.01 && s4 < 0.99) { // small jellies in the wings switch on one by one
      const n = g.narrow ? 4 : 8, spots = g.narrow ? [[0.1, 0.3], [0.9, 0.36], [0.17, 0.78], [0.84, 0.72]] : [[0.05, 0.3], [0.94, 0.24], [0.12, 0.62], [0.88, 0.55], [0.055, 0.84], [0.95, 0.8], [0.17, 0.12], [0.83, 0.88]];
      for (let k = 0; k < n; k++) {
        const on = smooth((0.3 + this.advance * 1.2) * n - k) * s2 * (1 - s4), y0 = g.narrow ? (k < 2 ? g.top + g.up * spots[k][1] * 2 : g.board.y + g.board.s + (g.floor - g.board.y - g.board.s) * (spots[k][1] - 0.4)) : g.h * spots[k][1];
        if (on < 0.02) continue;
        const x = g.w * spots[k][0], y = y0 + Math.sin(beat * 0.6 + k * 2) * 9, r = (g.narrow ? 13 : 24) * (0.8 + 0.3 * hash(k)) * (1 + 0.1 * energy[k % 5]);
        ctx.globalAlpha = on; ctx.fillStyle = k % 2 ? PINK : CYAN; ctx.beginPath(); ctx.arc(x, y, r, Math.PI, TAU); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = ctx.fillStyle; ctx.lineWidth = r * 0.17; ctx.lineCap = 'round';
        for (let q = -1; q <= 1; q++) { ctx.beginPath(); ctx.moveTo(x + q * r * 0.6, y + 4); ctx.quadraticCurveTo(x + q * r * 0.6 + Math.sin(beat * 1.4 + k + q) * 8, y + r * 0.8, x + q * r * 0.55, y + r * 1.5); ctx.stroke(); }
        ctx.lineCap = 'butt';
      }
      ctx.globalAlpha = 1;
    }
    // Hard-edged electric sea, swept in by the last act.
    if (s4 > 0.01) {
      const up = s4, room = g.floor - g.board.y - g.board.s, y = lerp(g.h + 50, g.narrow ? g.floor - room * 0.55 : g.h * 0.76, smooth(up * 1.3));
      this.wave(ctx, y - energy[0] * 8, 15, 74, beat * 1.2, '#008FD6'); this.wave(ctx, y + 22, 13, 96, -beat * 1.5, CYAN); this.wave(ctx, y + 52, 11, 66, beat * 1.9, '#0A4BB8'); this.wave(ctx, y + 84, 10, 88, -beat, '#12206E');
    }
  }

  // ---- 03 STARLIGHT OVERDRIVE: everything runs from lower left to upper right; the main shape is one star -----------
  strip(ctx, from, to, off, w, fill) { // a parallelogram along the diagonal
    const { g } = this, c = Math.cos(TILT), s = Math.sin(TILT), pt = (a, o) => [g.cx + c * a - s * o, g.cy + s * a + c * o];
    ctx.fillStyle = fill; ctx.beginPath(); ctx.moveTo(...pt(from, off)); ctx.lineTo(...pt(to, off)); ctx.lineTo(...pt(to - w * 0.5, off + w)); ctx.lineTo(...pt(from, off + w)); ctx.closePath(); ctx.fill();
  }

  back_starlight(ctx) {
    const { s, g } = this, s3 = clamp(s[3]), s4 = clamp(s[4]);
    if (s3 < 0.01) return;
    const L = Math.hypot(g.w, g.h) * 0.62, U = g.unit;
    if (s4 > 0.01) { ctx.globalAlpha = s4; this.strip(ctx, -L, L, -U * 1.5, U * 0.72, '#4A1580'); this.strip(ctx, -L, L, U * 0.78, U * 0.8, '#7A1B6E'); ctx.globalAlpha = 1; }
    [[-0.86, 0.15, '#5B2BD0'], [-0.69, 0.045, PINK], [0.6, 0.13, '#8E1F6A'], [0.75, 0.05, GOLD], [-1.15, 0.12, PLUM], [0.95, 0.14, '#3B1C9C']].forEach(([o, w, c], j) => {
      this.strip(ctx, -L, lerp(-L, L, smooth(s3 * 1.7 - j * 0.13)), o * U, w * U, c);
    });
  }

  star(ctx, x, y, r, waist = 0.16, squash = 1) {
    ctx.beginPath();
    for (let k = 0; k < 8; k++) { const a = (k / 8) * TAU, d = k % 2 ? r * waist : k % 4 ? r * squash : r; ctx[k ? 'lineTo' : 'moveTo'](x + Math.cos(a) * d, y + Math.sin(a) * d); }
    ctx.closePath();
  }

  hero_starlight(ctx) {
    const { s, g, energy } = this, h = this.hero(), [, s1, s2, s3, s4] = s, full = clamp(s3), burst = clamp(s4);
    const y = g.narrow ? g.board.y - h.r * 0.12 : h.y, R = h.r * (g.narrow ? 0.98 : 1.32) * (0.96 + 0.04 * s1);
    // The comic burst opens behind the star.
    if (burst > 0.01) {
      const spikes = 18, blast = (k) => {
        ctx.beginPath();
        for (let i = 0; i < spikes * 2; i++) { const a = (i / (spikes * 2)) * TAU + TILT / 4, d = R * k * burst * (i % 2 ? 0.8 : 1.02 + 0.16 * hash(i)); ctx[i ? 'lineTo' : 'moveTo'](h.x + Math.cos(a) * d, y + Math.sin(a) * d); }
        ctx.closePath();
      };
      ctx.lineJoin = 'miter';
      blast(1.06); ctx.fillStyle = PINK; ctx.fill(); ctx.strokeStyle = INK; ctx.lineWidth = 6; ctx.stroke();
      blast(0.95); ctx.fillStyle = GOLD; ctx.fill(); blast(0.82); ctx.fillStyle = '#FF7A2E'; ctx.fill();
    }
    // The constellation: lines light up with the run.
    const web = clamp(s2) * (1 - 0.7 * s3) + 0.35 * clamp(s1) * (1 - clamp(s2));
    if (web > 0.02) {
      const nodes = g.narrow ? [[0.06, 0.2], [0.2, 0.09], [0.33, 0.18], [0.5, 0.1], [0.68, 0.17], [0.82, 0.08], [0.95, 0.2]].map(([a, b]) => [a * g.w, g.top + b * 4 * g.up])
        : [[0.03, 0.86], [0.1, 0.66], [0.19, 0.76], [0.06, 0.44], [0.17, 0.3], [0.09, 0.12], [0.83, 0.88], [0.93, 0.7], [0.82, 0.52], [0.96, 0.4], [0.85, 0.22], [0.95, 0.09]].map(([a, b]) => [a * g.w, b * g.h]);
      const lit = Math.max(1, this.chains + Math.floor(this.advance * nodes.length)); ctx.lineWidth = 2.5;
      nodes.forEach(([x, yy], k) => {
        const next = nodes[k + 1], on = k < lit;
        if (next && (g.narrow || k !== 5)) { ctx.globalAlpha = web * (on ? 0.95 : 0.25); ctx.strokeStyle = on ? GOLD : '#8E5BFF'; ctx.beginPath(); ctx.moveTo(x, yy); ctx.lineTo(...next); ctx.stroke(); }
        ctx.globalAlpha = web * (on ? 1 : 0.4); ctx.fillStyle = on ? '#FFFFFF' : '#8E5BFF'; this.star(ctx, x, yy, (g.narrow ? 7 : 13) * (on ? 1 : 0.7)); ctx.fill();
      });
      ctx.globalAlpha = 1;
    }
    // The golden orbit.
    const ring = clamp(s3) * (1 - 0.45 * clamp(s4));
    if (ring > 0.01) {
      const A = g.unit * (g.narrow ? 0.62 : 0.98), B = g.unit * (g.narrow ? 0.34 : 0.5), oy = g.narrow ? g.board.y - 10 : g.cy;
      for (const [w, c] of [[17, INK], [9, GOLD]]) { ctx.globalAlpha = ring; ctx.strokeStyle = c; ctx.lineWidth = w; ctx.beginPath(); ctx.ellipse(g.cx, oy, A, B, TILT, -2.2, -2.2 + TAU * clamp(s3)); ctx.stroke(); }
      const a = this.advance * TAU, ex = Math.cos(a) * A, ey = Math.sin(a) * B, c = Math.cos(TILT), sn = Math.sin(TILT);
      ctx.globalAlpha = 1; ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = INK; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(g.cx + ex * c - ey * sn, oy + ex * sn + ey * c, g.narrow ? 7 : 14, 0, TAU); ctx.fill(); ctx.stroke();
    }
    // The star itself.
    this.star(ctx, h.x, y, R, 0.2, 0.86);
    const fill = clamp(s2 * 0.5 + s3 * 0.6);
    if (fill > 0.01) { ctx.globalAlpha = fill; ctx.fillStyle = mix('#5B2BD0', GOLD, full); ctx.fill(); ctx.globalAlpha = 1; }
    ctx.lineJoin = 'miter'; ctx.globalAlpha = lerp(0.55, 1, clamp(s1)); ctx.strokeStyle = mix(GOLD, INK, full); ctx.lineWidth = lerp(3, 7, full); ctx.stroke(); ctx.globalAlpha = 1;
  }

  front_starlight(ctx) {
    // Flat jagged ridge on the floor. It stands still: this track keeps only two moving layers round the big board.
    const { s, g } = this, up = clamp(s[2]); if (up < 0.01) return;
    const n = g.narrow ? 9 : 22, tall = g.narrow ? Math.max(20, (g.floor - g.board.y - g.board.s) * 0.55) : g.h * 0.15;
    [['#2A1257', 1, 0], [mix(PLUM, '#A01E6E', clamp(s[3])), 0.62, 7]].forEach(([c, k, o]) => {
      ctx.fillStyle = c; ctx.beginPath(); ctx.moveTo(0, g.h); ctx.lineTo(0, g.floor);
      for (let i = 0; i <= n; i++) { const x = (i / n) * g.w, h = tall * k * up * (0.4 + 0.8 * hash(i + 80 + o)); ctx.lineTo(x, g.floor - h); ctx.lineTo(x + (g.w / n) * 0.3, g.floor - h * 0.35); }
      ctx.lineTo(g.w, g.h); ctx.closePath(); ctx.fill();
    });
  }

  // ---- The runway: lanes that meet behind the middle of the board --------------------------------------------------
  runway(ctx) {
    const { g, motion: beat, track } = this, on = clamp(this.s[4]), vx = g.cx, vy = g.narrow ? g.board.y + g.board.s * 0.7 : g.cy, y1 = g.h + 4, deep = y1 - vy;
    const from = g.board.y + g.board.s, wide = (g.narrow ? 0.62 : 0.4) * g.w * on, lanes = 6;
    const tones = track.id === 'candy' ? ['#6A1A86', '#FF5A8A'] : track.id === 'cyber' ? ['#1B1470', '#4322A8'] : ['#33156E', '#6B2FD6'];
    const at = (u, y) => vx + u * wide * ((y - vy) / deep) * 1.6;
    for (let k = 0; k < lanes; k++) {
      const a = (k / lanes) * 2 - 1, b = ((k + 1) / lanes) * 2 - 1;
      ctx.fillStyle = tones[k % 2]; ctx.globalAlpha = on;
      ctx.beginPath(); ctx.moveTo(at(a, from - 20), from - 20); ctx.lineTo(at(b, from - 20), from - 20); ctx.lineTo(at(b, y1), y1); ctx.lineTo(at(a, y1), y1); ctx.closePath(); ctx.fill();
    }
    // Bars run towards the player, one a beat. Track 3 keeps them still.
    ctx.fillStyle = LEMON;
    const move = track.id === 'starlight' ? 0.4 : frac(beat);
    for (let k = 0; k < 5; k++) {
      const z = (k + move) / 5, y = from - 10 + (y1 - from + 10) * z * z, t = 1.5 + 6 * z;
      ctx.globalAlpha = on * 0.85 * Math.min(1, z * 3); ctx.beginPath(); ctx.moveTo(at(-1, y), y); ctx.lineTo(at(1, y), y); ctx.lineTo(at(1, y + t), y + t); ctx.lineTo(at(-1, y + t), y + t); ctx.closePath(); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
}
