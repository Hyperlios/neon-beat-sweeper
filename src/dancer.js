// Choreography: turns the state of the game into joint angles, sixty times a second. No canvas, no DOM.
//
// Every pose is a set of channels. A hold (groove, thinking, fever…) is a function of the beat, a move (strike, flag…)
// is a short list of keys that starts and ends in whatever hold is running. When either changes, the difference between
// the old and the new motion is kept and dies away on a spring, so position and speed never jump.
// Sleeves and ears are not posed at all: they hang on springs and follow the body late.
import { TAU, clamp, lerp, smooth } from './gfx.js';
import { Spring } from './spring.js';
import { LIMITS, turn } from './rig.js';

/**
 * Channels. Screen right and down are positive; R is the bolt side (screen left), L the striped side (screen right).
 * hx hy: hips, air: jump, sq: squash, torso head: degrees, neck: head pushed down, aR aL: arm raised from hanging = 0 to overhead,
 * eR eL: elbow, + curls up, − folds in front of the body, sR sL: shoulder raised, rx lx: foot outwards, rl ll: foot off the floor,
 * rt lt: toes turned out and up, ear: + perked up, − drooping.
 */
const REST = { hx: 0, hy: 16, air: 0, sq: 0, torso: 0, head: 0, neck: 0, aR: 30, aL: 30, eR: 18, eL: 18, sR: 0, sL: 0, rx: 0, rl: 0, rt: 0, lx: 0, ll: 0, lt: 0, ear: 0 };
const KEYS = Object.keys(REST);
/** How far a held or keyed pose may take a channel. Joints have their own hard limits on top. */
const REACH = { torso: [-24, 24], head: [-28, 28], aR: [-10, 156], aL: [-10, 156], eR: [-112, 118], eL: [-112, 118], air: [0, 170], rl: [0, 420], ll: [0, 420] };

const square = (x) => Math.tanh(2.1 * x) / Math.tanh(2.1); // a sine that lingers at both ends
const hop = (u) => { const f = u - Math.floor(u); return 4 * f * (1 - f); }; // off the floor between beats, down on them
const dip = (u) => 0.5 + 0.5 * Math.cos(TAU * u); // 1 on the beat

export const HOLD_POSE = {
  /** Two-step sway: hips draw a flat eight, chest answers, sleeves swing in turn, the free foot taps. Grows with the act. */
  IDLE_GROOVE(u, { act }) {
    const A = lerp(0.72, 1.34, clamp(act / 3)), party = clamp((act - 1.4) / 1.2), w = (u * Math.PI) / 2, s = Math.sin(w), swing = lerp(22, 35, clamp(act / 3)) * Math.sin(w + 0.45);
    const down = lerp(dip(u / 2), dip(u), 0.35 + party * 0.5), right = Math.max(0, s) ** 2, left = Math.max(0, -s) ** 2;
    return {
      hx: 44 * A * s, hy: 14 + 30 * A * down + 7 * A * Math.cos(2 * w), sq: 0.012 * A * down, torso: -8 * A * s, head: 9.5 * A * Math.sin(w - 0.75) + 2, neck: 7 * A * dip(u - 0.12),
      aR: 44 + party * 14 + swing, aL: 44 + party * 14 - swing, eR: 30 + 24 * A * Math.sin(w - 0.35), eL: 30 - 24 * A * Math.sin(w - 0.35), sR: 7 * A * s, sL: -7 * A * s,
      rl: 62 * A * right, rx: 16 * A * right, rt: 16 * A * right, ll: 62 * A * left, lx: 16 * A * left, lt: 16 * A * left, ear: 3 + 3 * down,
    };
  },
  /** Leans over to the board, one sleeve at the cheek, the other hand on the hip. */
  THINKING(u, { toBoard }) {
    const w = (u * Math.PI) / 4, s = Math.sin(w), q = Math.sin(w * 2);
    return { hx: -30 * toBoard + 9 * s, hy: 22 + 5 * q, torso: 9 * toBoard + 1.6 * s, head: 11 * toBoard + 5 + 3.5 * Math.sin(w - 0.6), neck: 5 + 3 * q, aR: 62 + 3 * s, eR: 106 + 5 * q, sR: 9, aL: 63 - 3 * s, eL: -94, sL: 2, rl: 0, ll: 13 * dip(u) * (s > 0 ? s : 0), lt: 10, lx: 16, ear: 15 + 4 * q };
  },
  /** Shoulders up, head in, fists together, everything a little shaky. */
  TENSION(u, { t }) {
    const shake = Math.sin(t / 27) * 0.8, slow = Math.sin(u * Math.PI);
    return { hx: shake * 1.6, hy: 44 + 4 * slow, sq: 0.02, torso: 3 + shake * 0.5, head: 5 + shake, neck: 24 + 2 * slow, aR: 41 + shake, aL: 41 - shake, eR: -96 + shake * 2, eL: -96 - shake * 2, sR: 25, sL: 25, rx: -20, lx: -20, rt: -5, lt: -5, ear: -9 };
  },
  /** Two bars: sleeves overhead in turn with high kicks, then both up with a double bounce. */
  FEVER_DANCE(u, { act }) {
    const bar = ((u % 8) + 8) % 8, wild = smooth(clamp((bar - 3.7) / 0.6)) * (1 - smooth(clamp((bar - 7.5) / 0.5))), s = Math.sin(u * Math.PI + Math.PI / 2), q = square(s), up = hop(u), A = 0.9 + act * 0.06;
    const swap = (x) => smooth(clamp((x + 0.38) / 1.2)); // one leg comes in while the other goes out
    const kickR = swap(s) * up, kickL = swap(-s) * up, wave = Math.sin(u * TAU);
    return {
      hx: 46 * A * q, hy: 14 + 46 * dip(u), air: 74 * A * up, sq: 0.03 * dip(u) - 0.02 * up, torso: -11 * A * q, head: 13 * A * Math.sin(u * Math.PI + 0.9), neck: 8 * dip(u - 0.1),
      aR: lerp(90 - 46 * q, 128 + 14 * wave, wild), aL: lerp(90 + 46 * q, 128 - 14 * wave, wild), eR: lerp(16 + 22 * q, 4 + 26 * wave, wild), eL: lerp(16 - 22 * q, 4 - 26 * wave, wild), sR: 10 - 8 * q, sL: 10 + 8 * q,
      rx: 230 * kickR, rl: 170 * kickR + 14 * up, rt: 62 * kickR, lx: 230 * kickL, ll: 170 * kickL + 14 * up, lt: 62 * kickL, ear: 6,
    };
  },
  /** Thrown back with one leg in the air, then swaying around, seeing stars. `since` in seconds. */
  MISS_RECOIL(u, { since }) {
    const down = smooth(clamp((since - 1.1) / 0.9)), w = since * 2.7, s = Math.sin(w), c = Math.cos(w * 0.5 + 0.4), first = Math.exp(-since * 2.2) * Math.sin(since * 15);
    return {
      hx: lerp(-38, 34 * s, down), hy: 26 + 10 * Math.abs(s) + 10 * down, torso: lerp(-19 + 4 * first, -5 - 9 * s, down), head: lerp(-13 - 7 * first, -4 + 14 * Math.sin(w - 0.8), down), neck: 6 * down,
      aR: lerp(121 + 16 * first, 74 + 17 * s, down), aL: lerp(126 - 16 * first, 78 - 17 * s, down), eR: lerp(16, -22 + 18 * c, down), eL: lerp(16, -22 - 18 * c, down), sR: 8, sL: 8,
      rx: 10, lx: lerp(236 + 14 * first, 20, down), ll: lerp(196 + 26 * first, 24 * Math.max(0, s), down), lt: lerp(64, 6, down), ear: -30,
    };
  },
  /** Light jumps with both sleeves up, waving in turn. */
  VICTORY_ENCORE(u) {
    const up = hop(u), w = u * Math.PI, s = Math.sin(w), q = square(s);
    return { hx: 26 * s, hy: 14 + 42 * dip(u), air: 88 * up, sq: 0.035 * dip(u) - 0.02 * up, torso: -7 * s, head: 10 * Math.sin(w - 0.6), neck: 8 * dip(u - 0.1), aR: 128 + 21 * q, aL: 128 - 21 * q, eR: 22 + 30 * q, eL: 22 - 30 * q, sR: 14, sL: 14, rx: 46 * up, lx: 46 * up, rl: 60 * up * (0.4 + 0.6 * Math.max(0, q)), ll: 60 * up * (0.4 + 0.6 * Math.max(0, -q)), rt: 26 * up, lt: 26 * up, ear: 8 };
  },
};

/**
 * Moves: [seconds, channels, ease into this key]. Channels that are not named follow the running hold.
 * io: slow in and out, out: bursts and brakes. The blow itself lands at about 0.15 s, when the star reaches the tile.
 */
const io = smooth, out = (p) => smooth(p ** 0.82), // bursts: quick, but over several frames
  WIND = 46, // degrees an arm may turn during the short wind-up, so one that is overhead stays high
  LEAN = (d) => (d.toBoard > 0.8 ? 1 : 0.55);
const MOVES = {
  /** Screen-right sleeve straight at the board, bolt leg kicks out behind. */
  STRIKE_RIGHT: { eyes: 'open', mouth: 'cheer', keys: (d) => [
    [0.06, { torso: -9, head: -6, hx: -30, hy: 44, aL: 6, eL: -58, aR: 62, sq: 0.03 }, io],
    [0.16, { torso: 17 * LEAN(d), head: 7, hx: 48, hy: 22, air: 16, aL: 94, eL: 4, sL: 20, aR: 88, eR: 34, sR: -6, rx: 226, rl: 168, rt: 60, sq: -0.03, lt: -4, ear: 6 }, out],
    [0.4, { torso: 14 * LEAN(d), head: 10, hx: 44, hy: 30, air: 0, aL: 86, eL: 0, sL: 16, aR: 80, eR: 30, sR: -4, rx: 190, rl: 128, rt: 50, sq: 0 }, io],
    [0.66, { torso: -5, head: -3, hx: 8, hy: 40, aL: 36, eL: 30, aR: 38, eR: 24, sq: 0.02 }, io], [0.88, null, io]] },
  /** Overarm throw with the screen-left sleeve, striped leg kicks. */
  STRIKE_LEFT: { eyes: 'open', mouth: 'cheer', keys: (d) => [
    [0.06, { torso: 10, head: 6, hx: 26, hy: 46, aR: 8, eR: -50, aL: 58, sq: 0.03 }, io],
    [0.16, { torso: -13, head: 9, hx: -46, hy: 22, air: 16, aR: 95, eR: 48 * LEAN(d), sR: 22, aL: 84, eL: 30, sL: -6, lx: 226, ll: 168, lt: 60, sq: -0.03, ear: 6 }, out],
    [0.4, { torso: -10, head: 7, hx: -42, hy: 30, air: 0, aR: 90, eR: 36 * LEAN(d), sR: 16, aL: 76, eL: 28, sL: -4, lx: 190, ll: 128, lt: 50, sq: 0 }, io],
    [0.66, { torso: 5, head: 3, hx: -8, hy: 40, aR: 36, eR: 30, aL: 38, eL: 24, sq: 0.02 }, io], [0.88, null, io]] },
  /** Wink with the V sign beside the face, the other sleeve points the mine out. */
  FLAG_WINK: { eyes: 'wink', mouth: 'cheer', keys: (d) => [
    [0.08, { torso: -5, head: 6, hx: -12, hy: 46, aR: 40, eR: 60, aL: 10, eL: -40, sq: 0.03 }, io],
    [0.2, { torso: 8, head: -17, hx: -26, hy: 12, air: 20, aR: 122, eR: 58, sR: 14, aL: 99 - 24 * (1 - LEAN(d)), eL: -4, sL: 12, lx: 20, ll: 54, lt: 26, sq: -0.025, ear: 12 }, out],
    [0.56, { torso: 6, head: -14, hx: -24, hy: 20, air: 0, aR: 115, eR: 64, sR: 11, aL: 92 - 24 * (1 - LEAN(d)), eL: 2, sL: 9, lx: 20, ll: 38, lt: 20, sq: 0, ear: 10 }, io],
    [0.9, null, io]] },
  /** Five tiles or more: crouch, jump with both sleeves up, soft landing. */
  COMBO_SMASH: { eyes: 'happy', mouth: 'cheer', keys: ({ power = 0.5 }) => [
    [0.08, { hy: 74, sq: 0.05, torso: 0, head: 4, neck: 14, aR: 14, aL: 14, eR: -20, eL: -20, rx: 6, lx: 6, rl: 0, ll: 0 }, io],
    [0.26, { hy: 0, air: 92 + 66 * power, sq: -0.035, torso: -3, head: -5, aR: 148, aL: 148, eR: 8, eL: 8, sR: 22, sL: 22, rx: 74, lx: 74, rl: 66, ll: 34, rt: 32, lt: 32, ear: -4 }, out],
    [0.36, { hy: 4, air: 88 + 62 * power, sq: -0.02, torso: 3, head: 4, aR: 138, aL: 138, eR: 22, eL: 22, sR: 18, sL: 18, rx: 64, lx: 64, rl: 34, ll: 66, rt: 26, lt: 26 }, io],
    [0.55, { hy: 70, air: 0, sq: 0.045, torso: 0, head: 0, neck: 14, aR: 96, aL: 96, eR: 20, eL: 20, rx: 10, lx: 10, rl: 0, ll: 0 }, (p) => p * p],
    [0.72, { hy: 8, air: 0, sq: -0.012, aR: 64, aL: 64 }, io], [0.95, null, io]] },
  /** FEVER SCAN: winds up, then sweeps both sleeves across to the board. */
  FEVER_SCAN_ULT: { eyes: 'star', mouth: 'cheer', keys: () => [
    [0.14, { torso: -16, head: -8, hx: -34, hy: 52, aR: 96, eR: 20, aL: 12, eL: -70, sq: 0.03, air: 0 }, io],
    [0.27, { torso: 18, head: 6, hx: 40, hy: 18, air: 24, aL: 101, eL: 2, sL: 20, aR: 138, eR: 48, sR: 18, rx: 190, rl: 120, rt: 52, ll: 0, sq: -0.03 }, out],
    [0.6, { torso: 14, head: 9, hx: 38, hy: 28, air: 0, aL: 94, eL: 0, sL: 16, aR: 130, eR: 44, sR: 14, rx: 150, rl: 86, rt: 42, ll: 0, sq: 0 }, io], [0.95, null, io]] },
};
/** Faces of the holds and how quickly each hold takes over (rate of the blend spring: 4 / rate seconds). */
const FACE = { IDLE_GROOVE: ['open', 'fang'], THINKING: ['open', 'cat'], TENSION: ['open', 'cat'], FEVER_DANCE: ['star', 'cheer'], MISS_RECOIL: ['dizzy', 'dizzy'], VICTORY_ENCORE: ['happy', 'cheer'] };
const BLEND = { IDLE_GROOVE: 9, THINKING: 9, TENSION: 13, FEVER_DANCE: 13, MISS_RECOIL: 24, VICTORY_ENCORE: 13 };
const LID = 55; // ms for the lids to close or open when the expression changes

export class Dancer {
  constructor(rig) {
    this.rig = rig; this.reduced = false; this.toBoard = 1; this.random = Math.random;
    const rest = rig.world();
    this.feet = Object.fromEntries(['leg_right', 'leg_left'].map((name) => [name, rig.point(name, rest[name], [0, 0], 790)]));
    this.lag = { arm_right: new Spring(13, 0.34), arm_left: new Spring(13, 0.34) };
    this.ears = { ear_left: [new Spring(15, 0.2), new Spring(10.5, 0.2)], ear_right: [new Spring(16.5, 0.2), new Spring(12, 0.2)] };
    this.gazeX = new Spring(15, 0.95); this.gazeY = new Spring(15, 0.95); this.viewX = new Spring(6.5, 0.9); this.viewY = new Spring(6.5, 0.9);
    this.aim = null; this.side = { x: 1, y: -0.2 }; // where the player points and where the pet is, both seen from the face, −1..1
    this.phase = 0; this.rate = 2; this.lastBeat = null;
    this.reset(0);
  }
  reset(t) {
    this.hold = 'IDLE_GROOVE'; this.since = t; this.action = null; this.off = {}; this.offV = {}; this.blend = 9; this.now = null; this.out = { ...REST }; this.vel = {};
    for (const key of KEYS) this.off[key] = this.offV[key] = this.vel[key] = 0;
    this.eyes = 'open'; this.mouth = 'fang'; this.lid = 1; this.pop = 1; this.swap = null; this.blinkAt = t + 1500; this.sighAt = -1e9; this.head = null; this.fresh = true;
  }

  /** Switch to another hold. The running move, if any, plays on and ends in it. */
  enter(hold, t) {
    if (this.hold === 'TENSION' && hold === 'IDLE_GROOVE') this.sighAt = this.action ? Math.max(t, this.action.t + 620) : t;
    this.hold = hold; this.since = t; this.recut = Math.max(this.recut || 0, this.action && hold !== 'MISS_RECOIL' ? 18 : BLEND[hold]);
    if (hold === 'MISS_RECOIL' || hold === 'VICTORY_ENCORE') this.action = null;
  }
  /** Start a move. Called again before the last one is over, it skips most of the wind-up. */
  play(name, t, detail = {}) {
    const again = this.action && t - this.action.t < 600;
    const keys = MOVES[name].keys({ toBoard: this.toBoard, ...detail }), wind = keys[0][1];
    for (const arm of ['aR', 'aL']) wind[arm] = clamp(wind[arm], this.out[arm] - WIND, this.out[arm] + WIND);
    this.action = { name, t: t - (again ? 35 : 0), keys }; this.recut = 34; this.sighAt = -1e9;
  }
  get moving() { return this.action?.name || null; }

  /** Own beat: runs on by itself and is pulled towards the music, so that a restarted track never makes the body jump. */
  count(beat, dt) {
    const step = this.lastBeat === null ? 0 : (beat - this.lastBeat) / dt;
    this.lastBeat = beat;
    if (step > 0.5 && step < 5) this.rate += (step - this.rate) * Math.min(1, dt * 4); else this.rate += (2 - this.rate) * Math.min(1, dt * 2);
    const miss = beat - this.phase, near = step > 0.5 && step < 5 ? miss - Math.round(miss) : 0;
    this.phase += dt * this.rate + near * Math.min(1, dt * 2.5);
  }

  target(t, act) {
    const base = { ...REST, ...HOLD_POSE[this.hold](this.phase, { act, t, toBoard: this.toBoard, since: (t - this.since) / 1000 }) };
    if (this.reduced) for (const key of KEYS) base[key] = REST[key] + (base[key] - REST[key]) * (this.hold === 'IDLE_GROOVE' || key === 'air' ? 0.25 : this.hold === 'THINKING' || this.hold === 'TENSION' ? 1 : 0.4);
    const sigh = (t - this.sighAt) / 1000;
    if (sigh > 0 && sigh < 0.9) { const k = Math.sin(Math.PI * Math.min(1, sigh / 0.9)) ** 2; base.sR -= 16 * k; base.sL -= 16 * k; base.hy += 34 * k; base.head += 7 * k; base.neck += 10 * k; base.aR = lerp(base.aR, 22, k); base.aL = lerp(base.aL, 22, k); }
    const { action } = this;
    if (!action) return base;
    const at = (t - action.t) / 1000, { keys } = action;
    let i = keys.findIndex(([end]) => at < end);
    if (i < 0) { this.action = null; return base; }
    const [end, to, ease] = keys[i], [start, from] = i ? keys[i - 1] : [0, null], p = ease(clamp((at - start) / (end - start))), size = this.reduced ? 0.4 : 1;
    for (const key of KEYS) {
      const b = base[key], one = from?.[key] ?? b, two = to?.[key] ?? b;
      base[key] = b + (lerp(one, two, p) - b) * size;
    }
    return base;
  }

  step({ t, dt, beat, act }) {
    dt = Math.max(dt, 1e-3);
    this.count(beat, dt);
    // ---- body: what is wanted now plus what is left of the motion before
    const want = this.target(t, act), { off, offV } = this;
    if (this.recut && !this.fresh) { for (const key of KEYS) { off[key] = this.out[key] - want[key]; offV[key] = clamp(this.vel[key], -1400, 1400); } this.blend = this.recut; }
    this.recut = 0;
    const r = this.blend, fade = Math.exp(-r * dt);
    for (const key of KEYS) {
      const push = (offV[key] + r * off[key]) * dt, old = this.out[key];
      off[key] = (off[key] + push) * fade; offV[key] = (offV[key] - r * push) * fade;
      const [low, high] = REACH[key] || [-1e3, 1e3];
      this.out[key] = clamp(want[key] + off[key], low, high);
      this.vel[key] = this.fresh ? 0 : (this.out[key] - old) / dt;
    }
    this.gaze(t, dt); this.express(t, dt);
    this.solve(dt);
    this.fresh = false;
  }

  /** Eyes run ahead, the head and the depth of the face follow. */
  gaze(t, dt) {
    let to = this.aim;
    const idle = this.hold === 'THINKING' && !this.action && (t - this.since) % 5200 > 4200;
    if (idle) to = this.side; // a quick look at the pet
    else if (!to) to = this.hold === 'IDLE_GROOVE' || this.hold === 'THINKING' ? { x: 0.45 * this.toBoard + 0.35 * Math.sin(t / 2100), y: 0.25 + 0.2 * Math.sin(t / 1700) } : { x: 0.3 * this.toBoard, y: 0.2 };
    this.gazeX.step(clamp(to.x, -1, 1) * 22, dt); this.gazeY.step(clamp(to.y, -1, 1) * 11, dt);
    const far = this.reduced ? 0.3 : 1;
    this.viewX.step(clamp(to.x, -1, 1) * far, dt); this.viewY.step(clamp(to.y, -1, 1) * far, dt);
  }
  get pupilOffset() { return { x: clamp(this.gazeX.x, -22, 22), y: clamp(this.gazeY.x, -11, 11) }; }

  express(t, dt) {
    const face = this.action ? [MOVES[this.action.name].eyes, MOVES[this.action.name].mouth] : t - this.sighAt > 0 && t - this.sighAt < 760 ? ['happy', 'cat'] : FACE[this.hold];
    // Lids close over the old eyes and open on the new ones; the mouth pops at the same moment.
    if (!this.swap && (face[0] !== this.eyes || face[1] !== this.mouth)) this.swap = { t, done: false };
    if (this.swap) {
      const p = (t - this.swap.t) / LID;
      if (p >= 1 && !this.swap.done) { this.swap.done = true; this.swap.eyes = face[0] !== this.eyes; [this.eyes, this.mouth] = face; }
      const shut = clamp(this.swap.done ? 2 - p : p);
      this.lid = 1 - 0.9 * smooth(shut); this.pop = 1 - 0.55 * smooth(shut);
      if (p >= 2) { this.swap = null; this.lid = this.pop = 1; }
    }
    if (t > this.blinkAt + 100) this.blinkAt = t + 2400 + this.random() * 2200;
    this.blinking = this.eyes === 'open' && !this.swap && t >= this.blinkAt;
  }

  solve(dt) {
    const o = this.out, { rig } = this, vx = this.viewX.x, vy = this.viewY.x, base = (name) => rig.nodes[name].angle;
    const angles = { torso: o.torso, head_base: clamp(o.head + vx * 2.5, -29, 29) }, bends = {};
    const near = [vx * 13, vy * 9]; // the features lie in front of the face, hood and ears behind it
    const shift = {
      torso: [o.hx, o.hy - o.air], head_base: [vx * 7, o.neck + vy * 5], hood_back: [-vx * 9, o.neck - vy * 6], arm_right: [0, -o.sR], arm_left: [0, -o.sL],
      ear_left: [-vx * 5, -vy * 4], ear_right: [-vx * 5, -vy * 4], eyes: near, mouth: [vx * 10, vy * 7],
    };
    for (const name of rig.names) if (name.startsWith('eyes_') || name.startsWith('pupil')) shift[name] = shift.eyes; else if (name.startsWith('mouth_')) shift[name] = shift.mouth;
    angles.hood_back = angles.head_base * 0.82;

    // Forearms and sleeves swing after the upper arm.
    for (const [name, raise, elbow, sign] of [['arm_right', o.aR, o.eR, 1], ['arm_left', o.aL, o.eL, -1]]) {
      const local = clamp(raise * sign, ...LIMITS[name]), lag = this.lag[name], world = local + o.torso;
      if (this.fresh) lag.set(world);
      lag.step(world, dt);
      angles[name] = local - base(name); bends[name] = [clamp(elbow * sign + clamp((lag.x - world) * 0.7, -34, 34), -120, 120)];
    }

    let world = rig.world(angles, shift, ['torso', 'head_base', 'leg_right', 'leg_left']);
    // Feet stay where they are put and the legs bend to reach them.
    for (const [name, x, lift, tip, sign] of [['leg_right', o.rx, o.rl, o.rt, -1], ['leg_left', o.lx, o.ll, o.lt, 1]]) {
      const foot = this.feet[name], { local, bend } = rig.reach(name, world[name], foot.x + x * sign, foot.y - Math.max(0, lift) - o.air, base(name) - tip * sign, world.torso.a);
      angles[name] = local - base(name); bends[name] = bend;
    }

    // Ears: springs in the room, not on the head. Turning, starting and stopping of the head throws them about.
    const head = world.head_base, was = this.head, speed = was ? { x: (head.x - was.x) / dt, y: (head.y - was.y) / dt } : { x: 0, y: 0 };
    const jolt = was && !this.fresh ? { x: clamp((speed.x - was.vx) / dt, -9000, 9000), y: clamp((speed.y - was.vy) / dt, -9000, 9000) } : { x: 0, y: 0 };
    this.head = { x: head.x, y: head.y, vx: speed.x, vy: speed.y };
    const loose = this.reduced ? 0.3 : 1;
    for (const [name, droop, up, along] of [['ear_left', -1, 0.95, 0.35], ['ear_right', 1, 0.45, 0.8]]) {
      // The floppy ear answers mostly to going up and down, the upright one to going sideways.
      const [root, tip] = this.ears[name], rest = head.a + base(name) - o.ear * droop;
      if (this.fresh) { root.set(rest); tip.set(rest); }
      const throwOff = (-jolt.x * along * 0.13 - jolt.y * droop * up * 0.1) * loose;
      root.kick(clamp(throwOff, -900, 900) * dt * 6); tip.kick(clamp(throwOff, -900, 900) * dt * 4);
      root.step(rest, dt); tip.step(root.x, dt);
      const swing = root.x - rest, local = clamp(base(name) - o.ear * droop + 40 * Math.tanh((swing * loose) / 40), ...LIMITS[name]);
      angles[name] = local - base(name); bends[name] = [44 * Math.tanh(((tip.x - root.x) * 1.15 * loose) / 44)];
    }
    this.angles = angles; this.bends = bends; this.shift = shift; this.world = rig.world(angles, shift);
  }

  /** Joint angles as drawn, local to the parent, in degrees. */
  get joints() { return Object.fromEntries(Object.keys(LIMITS).map((name) => [name, (this.angles[name] || 0) + this.rig.nodes[name].angle])); }
  get face() { const p = this.pupilOffset; return { eyes: this.blinking ? 'blink' : this.eyes, mouth: this.mouth, gaze: [p.x, p.y], lid: this.lid, pop: this.pop }; }
  /** A point of the head picture, for sweat, stars and the like. */
  onHead(x, y) { const n = this.rig.nodes.head_base, w = this.world.head_base, [dx, dy] = turn((x - n.pivot[0]) * n.scale[0], (y - n.pivot[1]) * n.scale[1], w.a); return { x: w.x + dx, y: w.y + dy }; }
  onPart(name, along, across = 0) { return this.rig.point(name, this.world[name], this.bends[name], along, across); }
}
