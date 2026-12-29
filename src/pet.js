// The sunglasses note that floats beside the performer. It has its own path and its own moods: a slow float beside
// her, circles while FEVER is being played, a sprint for a combo.
import { INK, clamp, lerp, outCubic, surface } from './gfx.js';
import { Spring } from './spring.js';

const TRAIL = 16;

export class Pet {
  constructor(art) {
    this.art = art;
    this.x = this.y = 0; this.rot = 0; this.behind = false;
    this.path = 0; this.orbit = 0; this.turn = 0; this.shock = 0; // phase of the float, share of the orbit, orbit angle
    this.squash = new Spring(30, 0.28);
    this.dash = null; this.upset = 0; this.trail = []; this.tints = {};
  }

  /** x, y: where it floats. rx, ry: how far. body: what it circles in FEVER. size: sprite edge. */
  layout(home) { this.home = home; this.trail.length = 0; }
  reset() { this.dash = null; this.leaving = false; this.upset = this.shock = 0; this.trail.length = 0; }

  /** A short sprint towards a point on the board and back. */
  sprint(t, to, far) {
    const dx = to.x - this.x, dy = to.y - this.y, d = Math.hypot(dx, dy) || 1, k = Math.min(far, d * 0.8) / d;
    this.dash = { t, life: 620, x: dx * k, y: dy * k };
    this.squash.kick(4);
  }
  get dashing() { return Boolean(this.dash); }

  step({ t, dt, mood, reduced }) {
    const h = this.home, calm = reduced ? 0.3 : 1;
    this.squash.step(0, dt);
    this.path += dt * 1.35 * (reduced ? 0.5 : 1); // up and down in 4.7 s
    this.turn += dt * (reduced ? 0.8 : 4.6);
    // It leaves the circle on the far side of her, so the way home never crosses her face.
    this.leaving = mood !== 'fever' && this.orbit > 0.1 && (this.leaving || this.behind || this.orbit < 0.5);
    const hot = mood === 'fever' || (this.orbit > 0.1 && !this.leaving);
    this.orbit += (hot - this.orbit) * Math.min(1, dt * 4.5);
    if (mood === 'miss' && this.upset < 0.02) this.shock = 1;
    this.shock = Math.max(0, this.shock - dt * 1.4);
    this.upset += ((mood === 'miss' ? 1 : 0) - this.upset) * Math.min(1, dt * 14);
    const ax = h.x + Math.sin(this.path / 2) * h.rx, ay = h.y + Math.sin(this.path) * h.ry;
    const bx = h.body.x + Math.cos(this.turn) * h.body.rx, by = h.body.y + Math.sin(this.turn) * h.body.ry;
    let x = lerp(ax, bx, this.orbit), y = lerp(ay, by, this.orbit);
    this.behind = this.leaving ? this.behind : this.orbit > 0.5 && Math.sin(this.turn) < 0;
    let rot = Math.cos(this.path / 2) * 0.06 * calm + Math.cos(this.turn) * 0.22 * this.orbit * calm;
    if (this.dash) {
      const p = (t - this.dash.t) / this.dash.life;
      if (p >= 1) this.dash = null;
      else if (p > 0) {
        const k = p < 0.4 ? outCubic(p / 0.4) : 1 - ((p - 0.4) / 0.6) ** 2 * (3 - (2 * (p - 0.4)) / 0.6);
        x += this.dash.x * k; y += this.dash.y * k; rot += (p < 0.4 ? 0.5 : -0.3) * Math.sin(Math.PI * p) * Math.sign(this.dash.x || 1);
      }
    }
    if (this.upset > 0.02) {
      const s = t / 1000, j = this.shock * h.size * 0.05 * calm;
      x += Math.sin(s * 71) * j; y += Math.cos(s * 83) * j * 0.6; rot += this.upset * -0.55 + this.shock * Math.sin(s * 47) * 0.12 * calm;
    }
    this.x = x; this.y = y; this.rot = rot;
    this.trail.unshift({ x, y, rot, t });
    if (this.trail.length > TRAIL) this.trail.pop();
  }

  tint(color) {
    if (this.tints[color]) return this.tints[color];
    const n = 128, c = surface(n, n), g = c.getContext('2d');
    g.drawImage(this.art, 0, 0, n, n); g.globalCompositeOperation = 'source-in'; g.fillStyle = color; g.fillRect(0, 0, n, n);
    return (this.tints[color] = c);
  }
  stamp(g, image, { x, y, rot }, size, alpha = 1) {
    g.save(); g.translate(x, y); g.rotate(rot); g.globalAlpha = alpha; g.drawImage(image, -size / 2, -size / 2, size, size); g.restore();
  }

  draw(g, { colors, act, pulse }) {
    const { size } = this.home, c3 = colors[2], s = this.squash.x;
    // Two-colour ribbon while it sprints or circles.
    const ribbon = this.dash ? 1 : this.orbit, now = this.trail[0]?.t || 0;
    if (ribbon > 0.1) {
      g.lineCap = 'round';
      for (const [color, off, wide] of [[INK, 0, 0.26], ['#FF4FC3', -0.06, 0.13], ['#35F3FF', 0.06, 0.13]]) {
        g.strokeStyle = color;
        for (let i = 1; i < this.trail.length; i++) {
          const a = this.trail[i - 1], b = this.trail[i], k = 1 - (now - b.t) / 230;
          if (k <= 0) break;
          g.globalAlpha = k * ribbon * (color === INK ? 0.4 : 0.95); g.lineWidth = size * wide * k;
          g.beginPath(); g.moveTo(a.x, a.y + off * size); g.lineTo(b.x, b.y + off * size); g.stroke();
        }
      }
      g.globalAlpha = 1; g.lineCap = 'butt';
    }
    // From Act III on it leaves note-shaped echoes.
    const echo = clamp(act - 1.3);
    if (echo > 0) for (const [i, color] of [[14, '#35F3FF'], [9, '#FF4FC3'], [5, c3]]) {
      const at = this.trail[i];
      if (at) this.stamp(g, this.tint(color), { ...at, x: at.x - (this.trail[0].x - at.x) * 1.6, y: at.y - (this.trail[0].y - at.y) * 1.6 }, size * (1 - i * 0.02), 0.34 * echo);
    }
    const glow = this.tint(act < 1 ? '#C9B6FF' : '#8DF6FF'), lit = size * (1.1 + pulse * 0.06 + this.orbit * 0.06);
    this.stamp(g, glow, this, lit, 0.32 + pulse * 0.3 + this.orbit * 0.2);
    g.save(); g.translate(this.x, this.y); g.rotate(this.rot); g.scale(1 + s * 0.8, 1 - s);
    g.drawImage(this.art, -size / 2, -size / 2, size, size); g.restore();
  }
}
