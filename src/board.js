// High-DPI canvas renderer for the grid. Cell faces are cached as sprites, so a frame is mostly drawImage calls.

export const NUMBER_COLORS = ['', '#5AB8FF', '#4DFF88', '#FF5470', '#C39BFF', '#FFA23A', '#2FF5E4', '#FFF06A', '#FFFFFF'];
const FONT = '"NBS Kanit", "Arial Black", sans-serif';
const TAU = Math.PI * 2;
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const outBack = (t) => 1 + 2.4 * (t - 1) ** 3 + 1.4 * (t - 1) ** 2;
/** 0.55 → 1.12 → 1: a number jumping out of its tile. */
const popOut = (t) => 0.55 + 0.45 * (1 + 4.13 * (t - 1) ** 3 + 3.13 * (t - 1) ** 2);
/** 1.6 → 0.86 → 1: the lock star slamming down. */
const slam = (t) => (t < 0.42 ? 1.6 - 0.74 * (t / 0.42) ** 1.6 : 1 - 0.14 * (1 - (t - 0.42) / 0.58) ** 2);
const POP = 280, SLAM = 300, PUSH = 160;
export const FLIGHT = 140; // ms the performer's star needs to reach the tile

export function rgba(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
}
export function star(g, x, y, r, inner, points = 5, rot = -Math.PI / 2) {
  g.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const a = rot + (i * Math.PI) / points, d = i % 2 ? r * inner : r;
    g.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d);
  }
  g.closePath();
}

export class BoardView {
  constructor(canvas) {
    this.canvas = canvas;
    this.g = canvas.getContext('2d');
    this.hover = -1;
    this.cursor = -1;
    this.press = -1;
    this.reduced = false;
    this.reset(null);
  }

  reset(game) {
    this.game = game;
    this.openAt = new Map();
    this.lockAt = new Map();
    this.mineAt = new Map();
    this.hintAt = new Map();
    this.pushes = new Map(); // closed tiles being shoved aside by an opening next to them
    this.over = { i: -1, t: 0, from: -1 };
    this.ripples = [];
    this.scan = null;
    this.hover = this.press = -1;
    if (game) { this.colors = game.track.colors; this.layout(this.width || 480); }
  }

  /** width: CSS pixels available. Snaps cells to whole device pixels to keep edges crisp. */
  layout(width) {
    if (!this.game) return;
    this.width = width;
    const dpr = Math.min(3, globalThis.devicePixelRatio || 1);
    const pad = Math.round(7 * dpr);
    const cell = Math.floor((width * dpr - pad * 2) / this.game.cols);
    this.dpr = dpr; this.pad = pad; this.cell = cell;
    this.canvas.width = cell * this.game.cols + pad * 2;
    this.canvas.height = cell * this.game.rows + pad * 2;
    this.canvas.style.width = `${this.canvas.width / dpr}px`;
    this.canvas.style.height = `${this.canvas.height / dpr}px`;
    this.buildSprites();
  }

  cellAt(clientX, clientY) {
    const box = this.canvas.getBoundingClientRect();
    const x = Math.floor((((clientX - box.left) / box.width) * this.canvas.width - this.pad) / this.cell);
    const y = Math.floor((((clientY - box.top) / box.height) * this.canvas.height - this.pad) / this.cell);
    return x >= 0 && y >= 0 && x < this.game.cols && y < this.game.rows ? y * this.game.cols + x : -1;
  }
  /** Centre of a cell in viewport pixels. */
  centre(i) {
    const box = this.canvas.getBoundingClientRect(), k = box.width / this.canvas.width;
    return { x: box.left + (this.pad + (i % this.game.cols + 0.5) * this.cell) * k, y: box.top + (this.pad + (Math.floor(i / this.game.cols) + 0.5) * this.cell) * k };
  }

  sprite(draw, extra = 0) {
    const c = document.createElement('canvas');
    c.width = c.height = this.cell + extra * 2;
    const g = c.getContext('2d');
    g.translate(extra, extra);
    draw(g, this.cell);
    c.extra = extra;
    return c;
  }

  buildSprites() {
    const [c1, c2, c3] = this.colors, s = this.cell, gap = Math.max(1, Math.round(s * 0.045)), r = s * 0.17;
    const face = (g, alt) => {
      const w = s - gap * 2, lip = Math.max(2, Math.round(s * 0.09));
      g.fillStyle = '#0A0420';
      g.beginPath(); g.roundRect(gap, gap, w, w, r); g.fill();
      const body = g.createLinearGradient(0, gap, 0, s - gap);
      body.addColorStop(0, alt ? '#5140A6' : '#483899');
      body.addColorStop(0.5, alt ? '#38297F' : '#322475');
      body.addColorStop(1, alt ? '#2A1D66' : '#251A5C');
      g.fillStyle = body;
      g.beginPath(); g.roundRect(gap, gap, w, w - lip, r); g.fill();
      g.save(); g.clip();
      g.fillStyle = 'rgba(255,255,255,.11)';
      g.beginPath(); g.moveTo(0, 0); g.lineTo(s * 0.62, 0); g.lineTo(s * 0.34, s); g.lineTo(0, s); g.fill();
      g.restore();
      g.strokeStyle = 'rgba(255,255,255,.3)'; g.lineWidth = Math.max(1, s * 0.03); g.lineCap = 'round';
      g.beginPath(); g.moveTo(gap + r, gap + g.lineWidth); g.lineTo(s - gap - r, gap + g.lineWidth); g.stroke();
    };
    this.faces = [this.sprite((g) => face(g, false)), this.sprite((g) => face(g, true))];
    const lip = Math.max(2, Math.round(s * 0.09)), inset = gap + s * 0.055;
    this.glow = this.sprite((g) => {
      g.strokeStyle = rgba(c3, 0.95); g.lineWidth = Math.max(1, s * 0.035);
      g.shadowColor = c3; g.shadowBlur = s * 0.12;
      g.beginPath(); g.roundRect(inset, inset, s - inset * 2, s - inset * 2 - lip, r * 0.75); g.stroke();
    });
    const outline = (color, blur) => this.sprite((g) => {
      g.strokeStyle = color; g.lineWidth = Math.max(2, s * 0.075);
      g.shadowColor = color; g.shadowBlur = blur;
      g.beginPath(); g.roundRect(gap, gap, s - gap * 2, s - gap * 2, r); g.stroke();
    }, Math.ceil(s * 0.3));
    this.hoverRing = outline(c2, s * 0.22);
    this.hintRing = outline('#FFFFFF', s * 0.2);
    this.well = this.sprite((g) => {
      g.fillStyle = '#0D0726';
      g.beginPath(); g.roundRect(gap, gap, s - gap * 2, s - gap * 2, r * 0.7); g.fill();
      g.strokeStyle = 'rgba(150,130,255,.13)'; g.lineWidth = 1;
      g.beginPath(); g.roundRect(gap + 0.5, gap + 0.5, s - gap * 2 - 1, s - gap * 2 - 1, r * 0.7); g.stroke();
    });
    this.numbers = NUMBER_COLORS.map((color, n) => (n ? this.sprite((g) => {
      g.font = `italic 900 ${Math.round(s * 0.66)}px ${FONT}`;
      g.textAlign = 'center'; g.textBaseline = 'alphabetic';
      const m = g.measureText(String(n));
      const y = s / 2 + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2;
      const x = s / 2 + (m.actualBoundingBoxLeft - m.actualBoundingBoxRight) / 2;
      g.fillStyle = color;
      g.shadowColor = rgba(color, 0.55); g.shadowBlur = s * 0.12;
      g.fillText(String(n), x, y);
      g.shadowBlur = 0; g.fillText(String(n), x, y);
    }) : null));
    this.lockSprite = this.sprite((g) => this.drawLock(g, s, c2, c1), Math.ceil(s * 0.2));
    this.mineSprite = this.sprite((g) => this.drawMine(g, s, '#FF2E7E', '#35F3FF'), Math.ceil(s * 0.2));
    this.wrongSprite = this.sprite((g) => {
      g.strokeStyle = '#FF2E63'; g.lineWidth = s * 0.11; g.lineCap = 'round';
      g.beginPath(); g.moveTo(s * 0.26, s * 0.26); g.lineTo(s * 0.74, s * 0.74); g.moveTo(s * 0.74, s * 0.26); g.lineTo(s * 0.26, s * 0.74); g.stroke();
    });
  }

  // Star key with an eighth note punched out of it.
  drawLock(g, s, fill) {
    const x = s / 2, y = s * 0.5;
    g.lineJoin = 'round';
    star(g, x, y, s * 0.43, 0.56);
    g.shadowColor = fill; g.shadowBlur = s * 0.26;
    g.strokeStyle = '#14072F'; g.lineWidth = s * 0.17; g.stroke();
    g.fillStyle = fill; g.fill();
    g.shadowBlur = 0;
    g.strokeStyle = '#FFFFFF'; g.lineWidth = s * 0.05; g.stroke();
    g.fillStyle = '#14072F';
    g.save(); g.translate(x - s * 0.065, y + s * 0.105); g.rotate(-0.35);
    g.beginPath(); g.ellipse(0, 0, s * 0.09, s * 0.068, 0, 0, TAU); g.fill(); g.restore();
    g.fillRect(x - s * 0.005, y - s * 0.18, s * 0.045, s * 0.28);
    g.beginPath(); g.moveTo(x, y - s * 0.18); g.quadraticCurveTo(x + s * 0.17, y - s * 0.13, x + s * 0.12, y + s * 0.03);
    g.quadraticCurveTo(x + s * 0.1, y - s * 0.06, x, y - s * 0.07); g.fill();
  }

  // Spiked star core with split colour channels.
  drawMine(g, s, a, b) {
    const x = s / 2, y = s / 2;
    const shape = (dx, color) => { star(g, x + dx, y, s * 0.42, 0.5, 8, 0); g.fillStyle = color; g.fill(); };
    g.shadowColor = a; g.shadowBlur = s * 0.25; shape(0, a); g.shadowBlur = 0;
    g.globalCompositeOperation = 'lighter';
    shape(-s * 0.05, rgba(b, 0.55));
    g.globalCompositeOperation = 'source-over';
    star(g, x, y, s * 0.36, 0.52, 8, 0); g.fillStyle = '#1A0633'; g.fill();
    g.strokeStyle = a; g.lineWidth = s * 0.05; g.stroke();
    g.fillStyle = '#FFFFFF'; g.beginPath();
    g.moveTo(x + s * 0.06, y - s * 0.2); g.lineTo(x - s * 0.12, y + s * 0.04); g.lineTo(x - s * 0.005, y + s * 0.04);
    g.lineTo(x - s * 0.06, y + s * 0.2); g.lineTo(x + s * 0.12, y - s * 0.04); g.lineTo(x + s * 0.005, y - s * 0.04); g.fill();
  }

  /** Turns an engine event into animation. */
  play(event, t) {
    const cols = this.game.cols;
    if (event.cells && event.type === 'open') {
      for (const { i, d } of event.cells) { this.openAt.set(i, t + Math.min(d * 18, 420)); this.pushes.delete(i); }
      this.shove(event.cells.map(({ i, d }) => ({ i, at: t + Math.min(d * 18, 420) })), event.cells.length >= 6 ? 3 : 2.4);
      // The performer's star sets the wave off when it lands; a scan has no star.
      this.ripples.push({ i: event.origin, t: event.scan || this.reduced ? t : t + FLIGHT, reach: Math.max(1.6, ...event.cells.map((c) => c.d + 1.4)), big: event.cells.length >= 6 });
    } else if (event.type === 'lock' || event.type === 'scan') this.lockAt.set(event.i, t + (event.type === 'scan' ? 420 : 0));
    else if (event.type === 'hint') for (const i of event.cells) this.hintAt.set(i, t);
    else if (event.type === 'miss') {
      const ox = event.i % cols, oy = Math.floor(event.i / cols);
      for (const i of event.cells) this.mineAt.set(i, t + (i === event.i ? 0 : 160 + Math.hypot(i % cols - ox, Math.floor(i / cols) - oy) * 42));
      this.ripples.push({ i: event.i, t, reach: cols, big: true, miss: true });
    }
    if (event.scan || event.type === 'scan') this.scan = { t };
    if (event.win) {
      const last = event.origin, ox = last % cols, oy = Math.floor(last / cols);
      for (let i = 0; i < this.game.size; i++) if (this.game.mine[i])
        this.lockAt.set(i, t + 240 + Math.hypot(i % cols - ox, Math.floor(i / cols) - oy) * 45);
    }
  }

  draw(t, phase, { fever, onBeat }) {
    const { g, game, cell: s, pad } = this;
    if (!game) return;
    const W = this.canvas.width, H = this.canvas.height, [c1, c2, c3] = this.colors;
    const pulse = Math.exp(-phase * 4), soft = this.reduced ? 0.3 : 1, dpr = this.dpr, over = this.over;
    if (over.i !== this.hover) this.over = Object.assign(over, { from: over.i, i: this.hover, t });
    g.clearRect(0, 0, W, H);
    g.fillStyle = '#070316';
    g.beginPath(); g.roundRect(0, 0, W, H, pad * 1.6); g.fill();
    // Frame: track gradient, or a flowing rainbow in FEVER.
    let frame;
    if (fever) {
      frame = g.createConicGradient(this.reduced ? 0 : (t / 900) % TAU, W / 2, H / 2);
      for (let k = 0; k <= 6; k++) frame.addColorStop(k / 6, `hsl(${(k * 60 + 320) % 360} 100% 62%)`);
    } else {
      frame = g.createLinearGradient(0, 0, W, H);
      frame.addColorStop(0, c1); frame.addColorStop(0.5, c2); frame.addColorStop(1, c3);
    }
    g.strokeStyle = frame; g.lineWidth = Math.max(2, pad * (fever ? 0.6 : 0.36));
    g.globalAlpha = fever ? 1 : 0.7 + 0.3 * pulse * soft;
    g.beginPath(); g.roundRect(pad * 0.4, pad * 0.4, W - pad * 0.8, H - pad * 0.8, pad * 1.3); g.stroke();
    g.globalAlpha = 1;

    const ended = game.state === 'lost' || game.state === 'won';
    for (let i = 0; i < game.size; i++) {
      const cx = i % game.cols, cy = Math.floor(i / game.cols);
      let x = pad + cx * s, y = pad + cy * s;
      const opened = game.open[i], at = this.openAt.get(i) ?? 0, age = t - at;
      const showOpen = opened && age >= 0;
      if (showOpen) {
        g.drawImage(this.well, x, y);
        const k = this.reduced ? 1 : clamp(age / POP), jump = k < 1 ? popOut(k) : 1;
        if (k < 1) {
          g.globalAlpha = (1 - k) * 0.6; g.fillStyle = c3;
          const q = s * (0.5 - 0.44 * Math.min(jump, 1.1)); g.beginPath(); g.roundRect(x + q, y + q, s - q * 2, s - q * 2, s * 0.12); g.fill();
          g.globalAlpha = 1;
        }
        const n = game.number[i];
        if (n) this.put(this.numbers[n], x, y, jump);
        if (i === this.cursor || (i === this.hover && n && !ended)) this.put(this.hoverRing, x, y, 1, i === this.cursor ? 0.9 : 0.28);
        continue;
      }
      const shove = this.pushes.get(i);
      if (shove) {
        const k = (t - shove.t) / PUSH;
        if (k >= 1) this.pushes.delete(i);
        else if (k > 0) { const far = Math.sin(k * TAU) * (1 - k) * shove.far * dpr; x += shove.x * far; y += shove.y * far; }
      }
      const down = i === this.press && !game.flag[i] ? 0.92 : this.lift(i, t);
      this.put(this.faces[(cx + cy) % 2], x, y, down);
      const wave = 0.5 + 0.5 * Math.sin((cx + cy) * 0.55 - phase * TAU);
      g.globalAlpha = 0.2 + soft * (0.24 * pulse + 0.12 * wave) + (fever ? 0.16 : 0);
      this.put(this.glow, x, y, down, g.globalAlpha);
      if (i === over.i && !this.reduced && !ended && t - over.t < 340) this.gloss(x, y, (t - over.t) / 340);
      const hint = t - (this.hintAt.get(i) ?? -1e9);
      if (hint < 320) this.put(this.hintRing, x, y, 1, 1 - hint / 320);

      const mineAge = t - (this.mineAt.get(i) ?? 1e15);
      const wrong = game.state === 'lost' && game.flag[i] && !game.mine[i];
      if (game.flag[i]) {
        const a = t - (this.lockAt.get(i) ?? -1e9);
        if (a >= 0) {
          const k = this.reduced ? 1 : clamp(a / SLAM);
          this.put(this.lockSprite, x, y, k < 1 ? slam(k) : 1 + (this.reduced ? 0 : 0.045 * pulse), wrong ? 0.45 : clamp(k * 3));
          if (a < 380 && !this.reduced) this.sparkle(x + s / 2, y + s / 2, a / 380, c2);
        }
        if (wrong && mineAge >= 0) g.drawImage(this.wrongSprite, x, y);
      } else if (mineAge >= 0) {
        const k = this.reduced ? 1 : clamp(mineAge / 220);
        if (i === game.hit) { g.fillStyle = '#FF2E63'; const q = s * 0.045; g.beginPath(); g.roundRect(x + q, y + q, s - q * 2, s - q * 2, s * 0.17); g.fill(); }
        const jitter = this.reduced ? 0 : (Math.sin(t / 47 + i) > 0.86 ? s * 0.05 : 0);
        this.put(this.mineSprite, x + jitter, y, 0.4 + 0.6 * outBack(k) + (this.reduced ? 0 : 0.05 * pulse), k);
      }
      if ((i === this.hover && !ended) || i === this.cursor) this.put(this.hoverRing, x, y, down, 1);
    }
    // Two star rings leave a fresh lock at the moment it hits the tile.
    if (!this.reduced) for (const [i, at] of this.lockAt) {
      const a = t - at - SLAM * 0.42;
      if (a < 0 || a > 460 || !game.flag[i]) continue;
      const x = pad + (i % game.cols + 0.5) * s, y = pad + (Math.floor(i / game.cols) + 0.5) * s;
      for (let n = 0; n < 2; n++) {
        const k = (a - n * 80) / 380;
        if (k <= 0 || k >= 1) continue;
        g.globalAlpha = (1 - k) ** 1.4; g.strokeStyle = n ? c3 : c2; g.lineWidth = Math.max(1.5, s * 0.07 * (1 - k)); g.lineJoin = 'round';
        star(g, x, y, s * (0.42 + (1 - (1 - k) ** 2) * (n ? 0.5 : 0.75)), 0.55); g.stroke();
      }
      g.globalAlpha = 1;
    }

    this.drawRipples(t);
    if (this.scan) this.drawScan(t, W, H);
    // A thin tick on the frame shows the beat window without touching the numbers.
    if (onBeat && !ended) { g.fillStyle = '#FFFFFF'; g.globalAlpha = 0.85; g.fillRect(W / 2 - s * 0.5, 0, s, Math.max(2, pad * 0.3)); g.globalAlpha = 1; }
  }

  put(img, x, y, scale = 1, alpha = 1) {
    if (alpha <= 0) return;
    const { g, cell: s } = this, w = img.width * scale;
    g.globalAlpha = alpha;
    g.drawImage(img, x + (s - w) / 2, y + (s - w) / 2, w, w);
    g.globalAlpha = 1;
  }

  /** Scale of a closed tile: it rises to 1.04 under the mouse and settles again when the mouse leaves. */
  lift(i, t) {
    const { over } = this, k = clamp((t - over.t) / 180);
    if (this.reduced || this.game.state === 'lost' || this.game.state === 'won') return 1;
    return i === over.i ? 1 + 0.04 * outBack(k) : i === over.from ? 1.04 - 0.04 * outBack(k) : 1;
  }

  /** A diagonal light sweeping once over the tile under the mouse. */
  gloss(x, y, k) {
    const { g, cell: s } = this, q = s * 0.07, at = x + s * (-0.7 + k * 2.1), w = s * 0.26;
    g.save();
    g.beginPath(); g.roundRect(x + q, y + q, s - q * 2, s - q * 2, s * 0.16); g.clip();
    g.globalAlpha = 0.42 * Math.sin(k * Math.PI); g.fillStyle = '#FFFFFF';
    g.beginPath(); g.moveTo(at, y + s); g.lineTo(at + s * 0.4, y); g.lineTo(at + s * 0.4 + w, y); g.lineTo(at + w, y + s); g.fill();
    g.restore();
  }

  /** Closed tiles up to two steps from the given ones get a small shove away from them. */
  shove(cells, far) {
    if (this.reduced) return;
    const { cols, rows, open } = this.game, found = new Map();
    for (const { i, at } of cells) {
      const cx = i % cols, cy = Math.floor(i / cols);
      for (let y = Math.max(0, cy - 2); y <= Math.min(rows - 1, cy + 2); y++) for (let x = Math.max(0, cx - 2); x <= Math.min(cols - 1, cx + 2); x++) {
        const to = y * cols + x, dx = x - cx, dy = y - cy, d = Math.hypot(dx, dy);
        if (!d || d > 2.3 || open[to]) continue;
        const p = found.get(to) || { x: 0, y: 0, t: Infinity, d: 9 };
        p.x += dx / d ** 3; p.y += dy / d ** 3; p.t = Math.min(p.t, at + d * 8); p.d = Math.min(p.d, d);
        found.set(to, p);
      }
    }
    for (const [i, p] of found) {
      const len = Math.hypot(p.x, p.y) || 1;
      this.pushes.set(i, { t: p.t, x: p.x / len, y: p.y / len, far: far * (p.d < 1.6 ? 1 : 0.7) });
    }
  }

  sparkle(x, y, k, color) {
    const { g, cell: s } = this, len = s * (0.4 + k * 0.95), w = s * 0.075 * (1 - k);
    g.fillStyle = '#FFFFFF'; g.globalAlpha = 1 - k; g.shadowColor = color; g.shadowBlur = s * 0.2;
    for (const [dx, dy] of [[len, w], [w, len]]) { g.beginPath(); g.moveTo(x - dx, y); g.lineTo(x, y - dy); g.lineTo(x + dx, y); g.lineTo(x, y + dy); g.fill(); }
    g.globalAlpha = 1; g.shadowBlur = 0;
  }

  drawRipples(t) {
    const { g, cell: s, pad } = this, cols = this.game.cols;
    this.ripples = this.ripples.filter((r) => t - r.t < 700);
    if (this.reduced || !this.ripples.length) return;
    g.save();
    g.beginPath(); g.rect(pad, pad, this.canvas.width - pad * 2, this.canvas.height - pad * 2); g.clip();
    g.globalCompositeOperation = 'lighter';
    for (const r of this.ripples) {
      if (t < r.t) continue;
      const k = (t - r.t) / 700, e = 1 - (1 - k) ** 2.2;
      const x = pad + (r.i % cols + 0.5) * s, y = pad + (Math.floor(r.i / cols) + 0.5) * s;
      const rings = r.big ? 3 : 1;
      for (let n = 0; n < rings; n++) {
        g.strokeStyle = r.miss ? ['#FF2E63', '#FFFFFF', '#FF3E9D'][n] : [this.colors[2], this.colors[0], this.colors[1]][n];
        g.globalAlpha = (1 - k) ** 1.6 * (0.75 - n * 0.18);
        g.lineWidth = s * (0.16 - n * 0.04) * (1 - k * 0.6);
        g.beginPath(); g.arc(x, y, Math.max(1, e * r.reach * s - n * s * 0.35), 0, TAU); g.stroke();
      }
    }
    g.restore();
  }

  drawScan(t, W, H) {
    const k = (t - this.scan.t) / 620;
    if (k >= 1) { this.scan = null; return; }
    const { g, cell: s, pad } = this, span = W + H * 0.5, x = -H * 0.5 + (span + s * 4) * k - s * 2;
    g.save();
    g.beginPath(); g.roundRect(pad * 0.6, pad * 0.6, W - pad * 1.2, H - pad * 1.2, pad); g.clip();
    g.globalCompositeOperation = 'lighter';
    const beam = (at, w, color, a) => {
      g.globalAlpha = a; g.fillStyle = color;
      g.beginPath(); g.moveTo(at + H * 0.5, 0); g.lineTo(at + H * 0.5 + w, 0); g.lineTo(at + w, H); g.lineTo(at, H); g.fill();
    };
    beam(x - s * 2.6, s * 2.6, this.colors[0], 0.2);
    beam(x - s * 1.2, s * 1.2, this.colors[2], 0.32);
    beam(x - s * 0.1, s * 0.34, '#FFFFFF', 0.95);
    beam(x + s * 0.34, s * 0.5, this.colors[1], 0.5);
    g.restore();
  }
}
