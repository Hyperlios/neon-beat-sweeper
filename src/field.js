// One shared wave field: every action drops a wave in it and the whole background answers through the same grid.
export const COLS = 24, ROWS = 40, MOST = 4;
const LIFE = 1400;

export class WaveField {
  constructor() { this.w = this.h = 1; this.waves = []; this.dx = new Float32Array(COLS * ROWS); this.dy = new Float32Array(COLS * ROWS); this.live = false; this.out = [0, 0]; }
  resize(w, h) { this.w = w; this.h = h; this.speed = (2 * Math.min(w, h)) / 1000; }
  clear() { this.waves.length = 0; this.live = false; this.dx.fill(0); this.dy.fill(0); }

  /** amp in px: above 0 pushes outward, below 0 pulls in and then lets go. */
  push(x, y, amp, t) {
    if (this.waves.length >= MOST) this.waves.shift();
    this.waves.push({ x, y, amp, t });
  }

  step(t) {
    this.waves = this.waves.filter((v) => t - v.t < LIFE);
    if (!this.waves.length) { if (this.live) this.clear(); return; }
    this.live = true;
    const gx = this.w / (COLS - 1), gy = this.h / (ROWS - 1);
    for (let r = 0, k = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++, k++) {
      let sx = 0, sy = 0;
      for (const v of this.waves) {
        const dx = c * gx - v.x, dy = r * gy - v.y, d = Math.hypot(dx, dy) || 1, age = t - v.t - d / this.speed;
        if (age <= 0) continue;
        const q = age / 70, a = (v.amp * q * Math.exp(1 - q)) / (1 + d / 900);
        sx += (dx / d) * a; sy += (dy / d) * a;
      }
      this.dx[k] = sx; this.dy[k] = sy;
    }
  }

  /** Push at a point, smoothed between grid points. The returned array is reused. */
  sample(x, y) {
    const o = this.out;
    if (!this.live) { o[0] = o[1] = 0; return o; }
    const fx = Math.max(0, Math.min(COLS - 1.001, (x / this.w) * (COLS - 1))), fy = Math.max(0, Math.min(ROWS - 1.001, (y / this.h) * (ROWS - 1)));
    const c = fx | 0, r = fy | 0, u = fx - c, v = fy - r, k = r * COLS + c;
    const a = (1 - u) * (1 - v), b = u * (1 - v), p = (1 - u) * v, q = u * v;
    o[0] = this.dx[k] * a + this.dx[k + 1] * b + this.dx[k + COLS] * p + this.dx[k + COLS + 1] * q;
    o[1] = this.dy[k] * a + this.dy[k + 1] * b + this.dy[k + COLS] * p + this.dy[k + COLS + 1] * q;
    return o;
  }
}
