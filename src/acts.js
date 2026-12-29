// The opening is a gift. Only subsequent safe cells move the arrangement.
export const ACT_AT = [0.25, 0.5, 0.75];
export const BAR = 4;
export const DWELL = 3, RUSH = 2;
export const actFor = (game) => game.first ? 1 + ACT_AT.filter(at => game.advance >= at).length : 0;

export class Conductor {
  constructor() { this.reset(); }
  reset() { this.act = 0; this.plan = null; this.since = 0; }

  // The first sweep starts the audio clock on the downbeat. Further changes have
  // half a beat of headroom for Web Audio's 140 ms scheduler, even at 136 BPM.
  update(game, beat) {
    if (game.state !== 'playing') { this.plan = null; return null; }
    if (!this.act) { this.act = 1; return { land: 1, beat: 0 }; }
    if (this.plan) {
      if (beat < this.plan.beat) return null;
      this.act = this.plan.act; this.since = this.plan.beat; this.plan = null;
      return { land: this.act, beat: this.since };
    }
    const want = actFor(game);
    if (want <= this.act) return null;
    const wait = want > this.act + 1 ? RUSH : DWELL;
    const next = Math.max(Math.ceil((beat + 0.5) / BAR), this.since / BAR + wait) * BAR;
    // Decide in the last bar so that an unusually large opening can shorten the dwell.
    if (next - beat > BAR + 0.5) return null;
    this.plan = { act: this.act + 1, beat: next };
    return { plan: this.plan };
  }
}

// Movement gets quieter after 1.2 s of thought. Resume on a single shared
// downbeat, even when several taps arrive before the next beat.
export class Breath {
  constructor() { this.reset(); }
  reset() { this.last = 0; this.resting = false; this.wake = 0; this.hush = 0; }
  move(beat) {
    this.last = beat;
    if (this.resting && !this.wake) this.wake = Math.ceil(beat + 0.05);
    return this.wake;
  }
  step(beat, secondsPerBeat, dt) {
    if (this.wake && beat >= this.wake) { this.resting = false; this.wake = 0; }
    if (!this.wake && (beat - this.last) * secondsPerBeat >= 1.2) this.resting = true;
    const target = this.resting ? 1 : 0;
    this.hush += (target - this.hush) * (1 - Math.exp(-dt / (target ? 0.55 : 0.075)));
    return this.hush;
  }
}
