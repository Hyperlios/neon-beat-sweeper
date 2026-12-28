/** Damped spring. rate: how fast it answers in rad/s, damp: 1 stops dead, below that it overshoots. */
export class Spring {
  constructor(rate, damp) { this.rate = rate; this.damp = damp; this.x = this.v = 0; }
  kick(v) { this.v += v; }
  set(x) { this.x = x; this.v = 0; }
  step(target, dt) {
    // Fixed small steps, so a slow frame cannot blow the spring up.
    for (let left = Math.min(dt, 0.1); left > 1e-6; left -= 1 / 240) {
      const h = Math.min(left, 1 / 240);
      this.v += ((target - this.x) * this.rate * this.rate - 2 * this.damp * this.rate * this.v) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
}
