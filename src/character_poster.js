// Placeholder performer: three still drawings moved as a whole on the beat. It stands in until the new
// character is chosen, and shows how small a CharacterStage subclass can be.
import { CharacterStage } from './character_stage.js';
import { TAU, RAINBOW, clamp, surface } from './gfx.js';

// Where the feet (or the lowest point, for airborne poses) sit inside the 768 px art, and how far it floats.
const POSES = {
  groove: { foot: 735, mid: 391, lift: 0 },
  fever: { foot: 646, mid: 392, lift: 0.09 },
  miss: { foot: 667, mid: 383, lift: 0.03 },
};
const POSE_OF = { IDLE_GROOVE: 'groove', FEVER_DANCE: 'fever', MISS_RECOIL: 'miss', VICTORY_ENCORE: 'fever' };
const MOVES = { // hop strength, sideways lean
  STRIKE_LEFT: [0.12, -1], STRIKE_RIGHT: [0.12, 1], COMBO_SMASH: [0.4, 0], FLAG_WINK: [0, 0], FEVER_SCAN_ULT: [1, 0],
};

const loadImage = (name) => new Promise((ok, fail) => {
  const img = new Image();
  img.onload = () => ok(img); img.onerror = () => fail(new Error(`missing art: ${name}`));
  img.src = new URL(`../assets/art/mascot_${name}.png`, import.meta.url).href;
});

export class PosterCharacter extends CharacterStage {
  static async load() {
    const names = Object.keys(POSES), images = await Promise.all(names.map(loadImage));
    return new this(Object.fromEntries(names.map((n, i) => [n, images[i]])));
  }

  constructor(art) {
    super();
    this.art = art; this.halos = {};
    this.pose = this.lastPose = 'groove'; this.poseAt = -1e9;
    this.hop = this.hopV = this.glow = this.lean = 0;
  }

  setTrack(track) { super.setTrack(track); this.halos = {}; }

  get lift() { return Math.min(1, this.hop * 2); }

  enter(state, previous, t) {
    const pose = POSE_OF[state];
    if (state !== 'IDLE_GROOVE' && state !== 'MISS_RECOIL') this.excite(1);
    if (pose === this.pose) return;
    this.lastPose = this.pose; this.pose = pose; this.poseAt = t;
  }

  move(state, t, { power = 0 }) {
    const [hop, lean] = MOVES[state];
    if (hop) this.excite(Math.max(hop, power)); else this.glow = 1;
    if (lean) this.lean = lean;
  }

  excite(power) {
    // Repeated excitement tops the jump up but never launches the performer past the stage.
    if (!this.reduced) this.hopV = Math.max(this.hopV, Math.min(1.4 + power, Math.sqrt(19 * Math.max(0, 0.3 - this.hop))));
    this.glow = 1;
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

  draw(g, { t, dt, beat, phase, pulse, fever }) {
    const { box, art } = this, calm = this.reduced ? 0.35 : 1;
    // Extra jump on top of the groove, integrated as a simple ballistic hop.
    if (this.hopV || this.hop > 0) {
      this.hop += this.hopV * dt; this.hopV -= 9.5 * dt;
      if (this.hop <= 0) this.hop = this.hopV = 0;
    }
    this.glow = Math.max(0, this.glow - dt * 1.8);
    this.lean *= Math.exp(-dt * 7);
    const since = (t - this.poseAt) / 1000, change = clamp(since / 0.26);
    const pose = POSES[this.pose], size = Math.min(box.h, box.w * 1.08);
    let y = 0, sx = 1, sy = 1, rot = 0;
    if (this.pose === 'miss') {
      // Knock-back that settles with one overshoot, then a slow daze.
      const k = Math.exp(-since * 3.4);
      rot = (-0.3 * k * Math.cos(since * 11) + Math.sin(since * 2.1) * 0.03) * calm;
      y = -0.05 * k * Math.abs(Math.cos(since * 7)) * calm;
      sy = 1 - 0.14 * k * Math.cos(since * 14) * calm; sx = 2 - sy;
    } else {
      // Contact lands exactly on the beat: squash, stretch on the way up, hang, fall.
      const air = Math.sin(Math.PI * phase), hit = Math.exp(-phase * 9), dance = this.pose === 'fever';
      y = -(dance ? 0.085 : 0.05) * air * calm;
      sy = 1 + (0.045 * Math.sin(TAU * Math.min(1, phase * 1.15)) - 0.105 * hit) * calm;
      sx = 1 + (1 - sy) * 0.85;
      rot = (Math.sin(Math.PI * beat) * (dance ? 0.07 : 0.045) + this.lean * 0.09) * calm;
    }
    const pop = 1 + 0.22 * Math.sin(Math.PI * change) * calm;
    g.save();
    g.translate(box.x + box.w / 2, box.floor + (y - pose.lift - this.hop * 0.42) * size);
    g.rotate(rot); g.scale(sx * pop, sy * pop);
    const ox = (-pose.mid / 768) * size, oy = (-pose.foot / 768) * size;
    const tint = this.pose === 'miss' ? '#FF2E7E' : fever > 0.5 ? RAINBOW[Math.floor(beat) % 7] : this.colors[2];
    const halo = this.halo(this.pose, tint);
    g.globalAlpha = clamp(0.62 + pulse * 0.38 + this.glow);
    g.drawImage(halo.c, ox - halo.pad * size, oy - halo.pad * size, halo.span * size, halo.span * size);
    g.globalAlpha = 1;
    if (change < 1) { // cross-dissolve hides the swap between two drawings
      const old = POSES[this.lastPose];
      g.globalAlpha = 1 - change;
      g.drawImage(art[this.lastPose], (-old.mid / 768) * size, (-old.foot / 768) * size, size, size);
      g.globalAlpha = Math.min(1, change * 1.6);
    }
    g.drawImage(art[this.pose], ox, oy, size, size);
    g.restore();
  }
}
