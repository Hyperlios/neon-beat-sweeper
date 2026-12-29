// The contract between the game and whoever performs on the stage.
//
// The game never touches a character's drawing, rig or files. It reports what happened with `trigger(state)`
// and hands over a 2D context once per frame. To replace the performer, write a subclass and change the one
// import in main.js. A Live2D, VRM or other WebGL character renders to its own canvas and copies that canvas
// inside `draw`, so nothing else in the game needs to know.
//
// Motion belongs to the player. A performer acts when a state is reported and then settles back into its idle.
// `beat`, `phase` and `pulse` are for light and small particles, not for moving the body.

/** `hold` states stay until another hold state replaces them. The others are short moves on top of the current hold. */
export const STATES = Object.freeze({
  IDLE_GROOVE: 'hold', // at rest: a quiet loop in one place
  STRIKE_LEFT: 'move', // a small reveal; the 1st, 3rd, 5th… safe reveal of a run
  STRIKE_RIGHT: 'move', // the same for every second one
  COMBO_SMASH: 'move', // five or more tiles in one go, detail: { power 0..1, side 0 | 1, to }
  FLAG_WINK: 'move', // a mine was locked, detail.to: { x, y } of its tile
  FEVER_DANCE: 'hold', // the FEVER meter is full: one leap, then a dance that goes on until FEVER ends
  FEVER_SCAN_ULT: 'move', // FEVER SCAN was fired, detail.area: { x, y, w, h } of the board
  MISS_RECOIL: 'hold', // a mine went off: one recoil, then still
  VICTORY_ENCORE: 'hold', // the board is clear: one cheer, then calm
});

export class CharacterStage {
  /** Fetch every asset here; the game starts once this resolves. */
  static async load() { return new this(); }

  constructor() {
    this.hold = 'IDLE_GROOVE'; // current hold state
    this.last = 'IDLE_GROOVE'; // last state reported, hold or move
    this.reduced = false; // the player asked for less motion
    this.paused = false; // a dialog is open and the game stands still
    this.box = { x: 0, y: 0, w: 1, h: 1, floor: 1 };
  }

  /** Colours of the running track, for rim light and similar. */
  setTrack(track) { this.colors = track.colors; }

  /** Free area in CSS pixels. `floor` is the y of the platform the feet stand on. */
  layout(box) { this.box = box; }

  /** Report one of STATES. t: performance.now() time, detail: see STATES, all in CSS pixels. */
  trigger(state, t, detail = {}) {
    const kind = STATES[state];
    if (!kind) throw new Error(`unknown character state: ${state}`);
    this.last = state;
    if (kind === 'hold') {
      if (state === this.hold) return;
      this.enter(state, this.hold, t, detail);
      this.hold = state;
    } else this.move(state, t, detail);
  }

  /** Back to the start of a run, without playing a transition out loud. */
  reset(t) { this.trigger('IDLE_GROOVE', t); }

  /** Where the player is pointing, in CSS pixels, for characters that can look around. No arguments: nowhere. */
  look(/* x, y */) {}

  /** True while `drawFront` has something to show. */
  get reaching() { return false; }

  /** Where the blow of the latest move leaves the character, in CSS pixels. The slime star starts here. */
  hand() { return { x: this.box.x + this.box.w * 0.6, y: this.box.y + this.box.h * 0.45 }; }

  /** How far off the platform the character is, 0..1. It shrinks the contact shadow. */
  get lift() { return 0; }

  // ---- to implement --------------------------------------------------------------------------
  enter(/* state, previous, t, detail */) {}
  move(/* state, t, detail */) {}
  /** g is scaled to CSS pixels. frame: { t, dt, beat, phase, pulse, fever 0..1, energy 0..1, act 0..3 } */
  draw(/* g, frame */) {}
  /** The same for effects that cross the board. This canvas lies on top of it. */
  drawFront(/* g, frame */) {}
}
