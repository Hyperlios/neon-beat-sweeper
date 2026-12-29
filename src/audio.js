// Layered WebAudio groove engine. Everything is synthesised; there are no samples.
// A 25 ms timer only *plans* notes; their start times come from AudioContext.currentTime,
// computed as start + step * duration, so the groove cannot drift.

const LOOKAHEAD = 0.14;
const TIMER_MS = 25;
export const LAYERS = ['kick', 'drums', 'pad', 'arp', 'lead'];
export const LAYER_AT = [0, 0.15, 0.35, 0.6, 0.8];

const hz = (m) => 440 * 2 ** ((m - 69) / 12);

// Melody bars: [step, midi, length in 16ths]
const SONGS = {
  candy: {
    scale: [62, 64, 66, 69, 71],
    roots: [43, 45, 42, 47, 43, 45, 38, 38],
    chords: [[59, 62, 66, 67], [57, 61, 64, 69], [57, 61, 64, 66], [57, 62, 66, 69], [59, 62, 66, 67], [57, 61, 64, 69], [57, 61, 62, 66], [57, 62, 64, 66]],
    stabs: [[0, 3], [3, 3], [6, 4], [10, 2], [12, 4]],
    bass: [[0, 0, 2], [3, 0, 2], [6, 0, 2], [8, 12, 1], [10, 0, 2], [14, 7, 2]],
    kick: [0, 4, 8, 12], clap: [4, 12], hat: 'x.xxx.xxx.xxx.xx', swing: 0.1,
    melody: [
      [[0, 83, 3], [3, 81, 3], [6, 78, 2], [8, 81, 3], [11, 83, 3], [14, 86, 2]],
      [[0, 85, 3], [3, 81, 3], [6, 76, 2], [8, 81, 4], [12, 83, 2], [14, 85, 2]],
      [[0, 81, 3], [3, 78, 3], [6, 76, 2], [8, 78, 3], [11, 81, 3], [14, 83, 2]],
      [[0, 78, 3], [3, 76, 3], [6, 74, 4], [10, 74, 2], [12, 76, 2], [14, 78, 2]],
      [[0, 83, 3], [3, 81, 3], [6, 78, 2], [8, 81, 3], [11, 83, 3], [14, 86, 2]],
      [[0, 88, 3], [3, 85, 3], [6, 81, 2], [8, 85, 3], [11, 88, 3], [14, 85, 2]],
      [[0, 86, 6], [6, 85, 2], [8, 81, 3], [11, 78, 3], [14, 81, 2]],
      [[0, 81, 4], [4, 78, 2], [6, 76, 2], [8, 78, 6], [14, 81, 2]],
    ],
    fanfare: [[62, 66, 69], [67, 71, 74], [69, 73, 76], [74, 78, 81, 86]],
  },
  cyber: {
    scale: [64, 67, 69, 71, 74],
    roots: [40, 36, 43, 38, 40, 36, 45, 47],
    chords: [[59, 64, 67, 71], [60, 64, 67, 71], [59, 62, 67, 71], [57, 62, 66, 69], [59, 64, 67, 71], [60, 64, 67, 71], [60, 64, 67, 69], [59, 62, 66, 69]],
    stabs: [[2, 2], [6, 2], [10, 2], [14, 2]],
    bass: [[0, 0, 1], [2, 0, 1], [3, 12, 1], [6, 0, 2], [8, 0, 1], [10, 10, 1], [11, 12, 1], [14, 7, 1]],
    kick: [0, 4, 8, 12], clap: [4, 12], hat: '..x...x...x...xx', swing: 0,
    melody: [
      [[0, 76, 2], [3, 76, 2], [6, 79, 2], [8, 83, 3], [11, 81, 3], [14, 79, 2]],
      [[0, 79, 2], [3, 79, 2], [6, 76, 2], [8, 79, 3], [11, 81, 3], [14, 79, 2]],
      [[0, 74, 2], [3, 74, 2], [6, 79, 2], [8, 83, 3], [11, 86, 3], [14, 83, 2]],
      [[0, 81, 3], [3, 78, 3], [6, 74, 2], [8, 78, 4], [12, 79, 2], [14, 81, 2]],
      [[0, 88, 3], [3, 86, 3], [6, 83, 2], [8, 86, 3], [11, 83, 3], [14, 79, 2]],
      [[0, 84, 3], [3, 83, 3], [6, 79, 2], [8, 76, 4], [12, 79, 2], [14, 83, 2]],
      [[0, 81, 3], [3, 84, 3], [6, 88, 2], [8, 86, 3], [11, 84, 3], [14, 81, 2]],
      [[0, 83, 4], [4, 86, 4], [8, 83, 2], [10, 86, 2], [12, 90, 4]],
    ],
    fanfare: [[64, 67, 71], [60, 67, 72], [62, 69, 74], [64, 71, 76, 83]],
  },
  starlight: {
    scale: [64, 66, 68, 71, 73],
    roots: [45, 47, 37, 40, 45, 47, 44, 37],
    chords: [[57, 61, 64, 68], [59, 63, 66, 71], [56, 61, 64, 68], [56, 59, 64, 71], [57, 61, 64, 68], [59, 63, 66, 71], [59, 63, 66, 68], [56, 61, 64, 68]],
    stabs: [[0, 4], [6, 2], [8, 4], [14, 2]],
    bass: [[2, 0, 2], [6, 0, 2], [10, 0, 2], [14, 12, 2]],
    kick: [0, 4, 8, 12], clap: [4, 12], hat: 'x.xxx.xxx.xxx.xx', swing: 0,
    melody: [
      [[0, 85, 2], [2, 83, 2], [4, 80, 2], [6, 83, 4], [10, 85, 2], [12, 88, 4]],
      [[0, 87, 2], [2, 85, 2], [4, 83, 2], [6, 78, 4], [10, 80, 2], [12, 83, 4]],
      [[0, 85, 2], [2, 83, 2], [4, 80, 2], [6, 85, 4], [10, 87, 2], [12, 88, 4]],
      [[0, 92, 3], [3, 90, 3], [6, 88, 2], [8, 83, 4], [12, 85, 2], [14, 87, 2]],
      [[0, 88, 2], [2, 87, 2], [4, 85, 2], [6, 88, 4], [10, 90, 2], [12, 92, 4]],
      [[0, 90, 2], [2, 88, 2], [4, 87, 2], [6, 83, 4], [10, 87, 2], [12, 90, 4]],
      [[0, 87, 2], [2, 83, 2], [4, 80, 2], [6, 83, 4], [10, 85, 2], [12, 87, 4]],
      [[0, 88, 4], [4, 87, 2], [6, 85, 6], [12, 83, 2], [14, 80, 2]],
    ],
    fanfare: [[69, 73, 76], [71, 75, 78], [68, 73, 76], [76, 80, 83, 88]],
  },
};

const LEVEL = { kick: 0.95, drums: 0.62, pad: 0.5, arp: 0.42, lead: 0.4 };

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.track = null;
    this.volume = 1;
    this.muted = false;
    this.stale = false; // set when the system took the output away; the next gesture then wakes it, whatever `state` says
    this.sessionOpen = false;
    this.playing = false;
    this.step = 0;
    this.startAt = 0;
    this.active = 0;
    this.fever = false;
    this.pluckIndex = 0;
    this.bins = new Float32Array(24);
    this.idleFrom = now();
  }

  get awake() { return this.ctx?.state === 'running' && !this.stale; }

  /** Must be called straight from a user gesture, with nothing awaited before it. Safe to call on every one. */
  unlock() {
    this.openSession();
    if (this.awake) return true;
    if (!this.ctx) {
      const Ctx = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!Ctx) return false;
      try { this.build(new Ctx({ latencyHint: 'interactive' })); } catch { return false; }
    }
    this.wake();
    return true;
  }

  /**
   * iOS files WebAudio under "ambient", which the ring/silent switch mutes. Two things move the page to "playback":
   * the Audio Session API (iOS 16.4 and later), and a media element that plays from a gesture (older iOS, WeChat).
   * iOS accepts touchend and click for that but not touchstart, so each gesture tries again until one is accepted.
   */
  openSession() {
    const session = globalThis.navigator?.audioSession;
    if (session && session.type !== 'playback') try { session.type = 'playback'; } catch { /* read-only in some webviews */ }
    if (this.sessionOpen || !globalThis.Audio) return;
    if (!this.silence) {
      const el = this.silence = new Audio(SILENT_WAV);
      el.setAttribute('playsinline', ''); el.setAttribute('webkit-playsinline', ''); el.setAttribute('x-webkit-airplay', 'deny');
      el.preload = 'auto';
      // Without the session API the category lasts only as long as the element plays, so there it keeps looping.
      el.loop = !session && /iP(hone|ad|od)|Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1;
    }
    try { this.silence.play()?.then?.(() => { this.sessionOpen = true; }, () => {}); } catch { /* the next gesture tries again */ }
  }

  /** Must run inside the gesture itself: resume, plus one silent frame, which is what starts WebKit's render thread. */
  wake() {
    this.stale = false;
    this.ctx.resume?.()?.catch?.(() => {});
    const s = this.ctx.createBufferSource();
    s.buffer = this.ctx.createBuffer(1, 1, this.ctx.sampleRate);
    s.connect(this.ctx.destination); s.start(0);
    this.restore();
  }
  /** A phone call, Siri or an app switch can leave the output gain halfway through a ramp: put it back. */
  restore() {
    const p = this.out?.gain;
    if (!p) return;
    p.cancelScheduledValues(0);
    p.setValueAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime);
  }

  build(ctx) {
    this.ctx = ctx;
    ctx.onstatechange = () => { if (ctx.state === 'running') this.restore(); else this.stale = true; };
    const g = (v, to) => { const n = ctx.createGain(); n.gain.value = v; if (to) n.connect(to); return n; };
    this.out = g(this.muted ? 0 : this.volume, ctx.destination);
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.72;
    this.freq = new Uint8Array(this.analyser.frequencyBinCount);
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -9; limiter.knee.value = 6; limiter.ratio.value = 12;
    limiter.attack.value = 0.002; limiter.release.value = 0.14;
    limiter.connect(this.out);
    limiter.connect(this.analyser); // tapped before volume, so the visuals keep moving while muted
    this.master = g(0.86, limiter);
    // The music passes through a delay line and a low-pass, both only used for the record-stop on a miss.
    this.brakeFilter = ctx.createBiquadFilter();
    this.brakeFilter.type = 'lowpass'; this.brakeFilter.frequency.value = 20000; this.brakeFilter.Q.value = 0.4;
    this.brake = ctx.createDelay(1.2);
    this.brake.delayTime.value = 0;
    this.music = g(1);
    this.music.connect(this.brake); this.brake.connect(this.brakeFilter);
    this.musicOut = g(1, this.master);
    this.brakeFilter.connect(this.musicOut);
    this.sfx = g(0.85, this.master);

    const len = Math.floor(ctx.sampleRate * 1.7);
    const ir = ctx.createBuffer(2, len, ctx.sampleRate);
    let r = 7;
    const rnd = () => { r = (r * 16807) % 2147483647; return r / 1073741823.5 - 1; };
    for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < len; i++) d[i] = rnd() * (1 - i / len) ** 2.8; }
    const verb = ctx.createConvolver(); verb.buffer = ir;
    this.reverb = g(0.5); this.reverb.connect(verb); verb.connect(g(0.32, this.brakeFilter)); // the tails close with the filter too
    this.echo = g(0.34);
    this.echoTime = ctx.createDelay(1);
    const damp = ctx.createBiquadFilter(); damp.type = 'lowpass'; damp.frequency.value = 4200;
    const back = g(0.36);
    this.echo.connect(this.echoTime); this.echoTime.connect(damp); damp.connect(back); back.connect(this.echoTime);
    damp.connect(this.brakeFilter);

    this.duck = g(1, this.music); // side-chain bus for pads, arps and lead
    this.bus = {};
    for (const name of LAYERS) this.bus[name] = g(0, name === 'kick' || name === 'drums' ? this.music : this.duck);

    const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const nd = noise.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = rnd();
    this.noise = noise;
    const curve = new Float32Array(513);
    for (let i = 0; i < 513; i++) curve[i] = Math.tanh((i / 256 - 1) * 2.4) / Math.tanh(2.4);
    this.curve = curve;
  }

  setTrack(track) {
    this.track = track;
    this.song = SONGS[track.id];
    this.beat = 60 / track.bpm;
    this.idleFrom = now();
    this.pluckIndex = 0;
    if (this.ctx) this.echoTime.delayTime.value = this.beat * 0.75;
  }

  setVolume(volume, muted) {
    this.volume = volume;
    this.muted = muted;
    if (this.ctx) this.out.gain.setTargetAtTime(muted ? 0 : volume, this.ctx.currentTime, 0.02);
  }

  start(at) {
    if (!this.ctx) return;
    this.stop();
    const t = at ?? this.ctx.currentTime + 0.05;
    const p = [this.brake.delayTime, this.brakeFilter.frequency, this.musicOut.gain];
    for (const x of p) x.cancelScheduledValues(0);
    this.brake.delayTime.setValueAtTime(0, t);
    this.brakeFilter.frequency.setValueAtTime(20000, t);
    this.musicOut.gain.setValueAtTime(1, t);
    this.duck.gain.cancelScheduledValues(0);
    this.duck.gain.setValueAtTime(1, t);
    this.echoTime.delayTime.value = this.beat * 0.75;
    this.startAt = t;
    this.step = 0;
    this.pluckIndex = 0;
    this.playing = true;
    this.active = 0;
    this.fever = false;
    for (const name of LAYERS) { this.bus[name].gain.cancelScheduledValues(0); this.bus[name].gain.setValueAtTime(0, t); }
    this.setProgress(0, false);
    if (typeof this.ctx.startRendering !== 'function') this.timer = setInterval(() => this.pump(this.ctx.currentTime + LOOKAHEAD), TIMER_MS);
    this.pump(t + LOOKAHEAD);
  }

  stop() { clearInterval(this.timer); this.timer = 0; this.playing = false; }

  /** Opens arrangement layers as the board clears. */
  setProgress(progress, fever) {
    this.fever = fever;
    const count = fever ? 5 : LAYER_AT.filter((at) => progress >= at).length;
    this.active = count;
    if (!this.ctx || !this.playing) return;
    LAYERS.forEach((name, k) => {
      const on = k < count;
      this.bus[name].gain.setTargetAtTime(on ? LEVEL[name] : 0, this.ctx.currentTime, k === 0 ? 0.01 : on ? 0.35 : 0.5);
    });
  }

  pump(until) {
    if (!this.playing) return;
    const s = this.beat / 4;
    // A throttled tab resumes on the grid rather than firing every missed note at once.
    const behind = Math.floor((this.ctx.currentTime - this.startAt) / s);
    if (behind > this.step + 2) this.step = behind;
    while (this.startAt + this.step * s < until) {
      const swing = this.step % 2 ? this.song.swing * s : 0;
      this.schedule(this.step, Math.max(this.startAt + this.step * s + swing, this.ctx.currentTime), s);
      this.step++;
    }
  }

  schedule(step, t, s) {
    const song = this.song, bar = Math.floor(step / 16), k = step % 16, b = bar % 8, form = bar % 16;
    const chord = song.chords[b], root = song.roots[b], fill = b === 7;
    const hard = this.track.id === 'starlight';

    if (song.kick.includes(k) || (fill && k === 14)) { this.kick(t, hard, k === 14 ? 0.6 : 1); this.pumpDuck(t, k === 14 ? 0.6 : 0.24); }
    for (const [at, up, len] of song.bass) if (at === k) this.bass(t, root + up, len * s * 0.92, this.track.id);

    if (this.active > 1) {
      const hat = song.hat[k] === 'x';
      if (hat) this.hat(t, k % 4 === 2 ? 0.34 : 0.15, k % 4 === 2 ? 0.11 : 0.035, k % 2 ? 0.3 : -0.25);
      if (song.clap.includes(k)) this.clap(t, 0.62);
      if (fill && k >= 12) this.snare(t, 0.2 + (k - 12) * 0.09);
      if (form === 0 && k === 0 && bar) this.hat(t, 0.4, 1.1, 0);
    }
    if (this.active > 2) {
      const hold = b % 4 === 3 && form < 8;
      if (hold && k === 0) this.pad(t, chord, s * 15, 0.8);
      else if (!hold) for (const [at, len] of song.stabs) if (at === k) this.pad(t, chord, len * s * 0.95, 1);
    }
    if (this.active > 3) {
      for (const [at, note, len] of song.melody[b]) if (at === k) this.lead(t, note, len * s, this.bus.arp, 0.34);
      if (k % 2 === 0 || hard) {
        const up = [0, 1, 2, 3, 2, 1, 2, 3][(hard ? k : k / 2) % 8];
        this.pluck(t, chord[up] + 12, 0.1, 0.12, this.bus.arp, up % 2 ? 0.45 : -0.45);
      }
    }
    if (this.active > 4) {
      const n = song.melody[b].find(([at]) => at === k);
      if (n) this.bell(t, n[1] + 12, 0.11, this.bus.lead);
      if (this.fever || k % 2) this.pluck(t, chord[(k * 3 + b) % 4] + 24, 0.07, 0.07, this.bus.lead, Math.sin(k) * 0.7);
      if (k === 0) this.pad(t, chord.slice(1).map((n2) => n2 + 12), s * 14, 0.28, this.bus.lead);
    }
  }

  // ---- voices ----
  env(t, peak, attack, decay, to) {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    g.connect(to);
    return g;
  }
  osc(type, freq, t, dur, to, detune = 0) {
    const o = this.ctx.createOscillator();
    o.type = type; o.frequency.setValueAtTime(freq, t); o.detune.value = detune;
    o.connect(to); o.start(t); o.stop(t + dur);
    return o;
  }
  filter(type, f, q, to) {
    const n = this.ctx.createBiquadFilter();
    n.type = type; n.frequency.value = f; n.Q.value = q; n.connect(to);
    return n;
  }
  pan(v, to) {
    if (!this.ctx.createStereoPanner) return to;
    const p = this.ctx.createStereoPanner(); p.pan.value = v; p.connect(to);
    return p;
  }
  burst(t, dur, to) {
    const n = this.ctx.createBufferSource();
    n.buffer = this.noise; n.loop = true;
    n.connect(to); n.start(t, (t * 7.13) % 0.8); n.stop(t + dur);
  }
  pumpDuck(t, floor) {
    const p = this.duck.gain;
    p.setValueAtTime(floor, t);
    p.linearRampToValueAtTime(1, t + this.beat * 0.62);
  }
  kick(t, hard, v) {
    let to = this.env(t, 0.95 * v, 0.002, hard ? 0.24 : 0.3, this.bus.kick);
    if (hard) { const w = this.ctx.createWaveShaper(); w.curve = this.curve; w.connect(to); to = w; }
    const o = this.osc('sine', hard ? 230 : 185, t, 0.36, to);
    o.frequency.exponentialRampToValueAtTime(hard ? 52 : 47, t + 0.085);
    this.burst(t, 0.012, this.env(t, 0.22 * v, 0.001, 0.01, this.bus.kick));
  }
  bass(t, midi, dur, id) {
    const f = this.filter('lowpass', 420, id === 'cyber' ? 7 : 3, this.env(t, 0.5, 0.006, dur + 0.05, this.bus.kick));
    f.frequency.setValueAtTime(id === 'cyber' ? 1500 : 760, t);
    f.frequency.exponentialRampToValueAtTime(190, t + dur);
    this.osc(id === 'candy' ? 'square' : 'sawtooth', hz(midi), t, dur + 0.08, f);
    this.osc('sine', hz(midi < 40 ? midi : midi - 12), t, dur + 0.08, this.env(t, 0.42, 0.006, dur + 0.05, this.bus.kick));
  }
  hat(t, v, dur, pan) { this.burst(t, dur + 0.02, this.filter('highpass', 8200, 0.7, this.env(t, v, 0.001, dur, this.pan(pan, this.bus.drums)))); }
  clap(t, v) {
    const f = this.filter('bandpass', 1700, 0.9, this.bus.drums);
    for (const d of [0, 0.011, 0.022]) this.burst(t + d, 0.2, this.env(t + d, v, 0.001, d === 0.022 ? 0.15 : 0.012, f));
    f.connect(this.reverb);
  }
  snare(t, v) {
    this.burst(t, 0.14, this.filter('highpass', 1900, 0.6, this.env(t, v, 0.001, 0.1, this.bus.drums)));
    this.osc('triangle', 210, t, 0.1, this.env(t, v * 0.7, 0.001, 0.07, this.bus.drums));
  }
  pad(t, chord, dur, v, bus = this.bus.pad) {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.15 * v, t + 0.012);
    g.gain.setValueAtTime(0.15 * v, t + dur * 0.8);
    g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.06);
    g.connect(bus); g.connect(this.reverb);
    const f = this.filter('lowpass', 900, 1.1, g);
    f.frequency.setValueAtTime(900, t);
    f.frequency.linearRampToValueAtTime(3600, t + Math.min(dur, 0.3));
    const left = this.pan(-0.6, f), right = this.pan(0.6, f);
    for (const m of chord) { this.osc('sawtooth', hz(m), t, dur + 0.08, left, -11); this.osc('sawtooth', hz(m), t, dur + 0.08, right, 11); }
  }
  lead(t, midi, dur, bus, v) {
    const g = this.env(t, v, 0.006, dur * 0.95 + 0.08, bus);
    g.connect(this.echo); g.connect(this.reverb);
    const f = this.filter('lowpass', 5200, 1.4, g);
    this.osc('square', hz(midi), t, dur + 0.14, f, 0);
    this.osc('sawtooth', hz(midi), t, dur + 0.14, f, 9);
  }
  pluck(t, midi, v, decay, bus, pan) { this.osc('triangle', hz(midi), t, decay + 0.03, this.env(t, v * 1.6, 0.002, decay, this.pan(pan, bus))); }
  bell(t, midi, v, bus) {
    const g = this.env(t, v, 0.002, 0.35, bus);
    g.connect(this.echo);
    this.osc('sine', hz(midi), t, 0.4, g);
    this.osc('sine', hz(midi) * 2.01, t, 0.2, this.env(t, v * 0.4, 0.001, 0.15, bus));
  }

  // ---- interaction sounds ----
  /** Pentatonic note pool of the current key, reordered so each chord starts on one of its own tones. */
  notePool() {
    const bar = this.playing ? Math.max(0, Math.floor((this.ctx.currentTime - this.startAt) / (this.beat * 4))) : 0;
    const chord = this.song.chords[bar % 8].map((n) => n % 12);
    const pool = [];
    for (const oct of [0, 12, 24]) for (const n of this.song.scale) pool.push(n + oct);
    const from = pool.findIndex((n) => chord.includes(n % 12));
    return pool.slice(from);
  }
  chime(t, midi, v) {
    const g = this.env(t, v, 0.002, 0.42, this.sfx);
    g.connect(this.echo);
    this.osc('triangle', hz(midi), t, 0.46, g);
    this.osc('sine', hz(midi) * 2, t, 0.3, this.env(t, v * 0.45, 0.001, 0.22, this.sfx));
    this.osc('sine', hz(midi) * 5.4, t, 0.05, this.env(t, v * 0.12, 0.001, 0.035, this.sfx));
  }
  sweep(count = 1, onBeat = false) {
    if (!this.ctx) return;
    const pool = this.notePool(), t = this.ctx.currentTime + 0.004;
    if (count >= 6) {
      const notes = Math.min(pool.length, 14, 5 + Math.floor(count / 4));
      for (let i = 0; i < notes; i++) this.chime(t + i * 0.036, pool[i], 0.2 - i * 0.006);
      this.pluckIndex = 0;
      return;
    }
    const up = [0, 1, 2, 3, 4, 5, 6, 7, 6, 5, 4, 3, 2, 1][this.pluckIndex++ % 14];
    this.chime(t, pool[up + 2], onBeat ? 0.3 : 0.24);
    if (onBeat) this.chime(t + 0.03, pool[up + 4], 0.13);
  }
  /** Two clear rising notes: "yes, the sound is on". */
  chirp() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + 0.03;
    for (const [i, f] of [1046.5, 1568].entries()) {
      this.osc('triangle', f, t + i * 0.09, 0.3, this.env(t + i * 0.09, 0.5, 0.002, 0.22, this.sfx));
      this.osc('sine', f * 2, t + i * 0.09, 0.2, this.env(t + i * 0.09, 0.16, 0.002, 0.12, this.sfx));
    }
  }
  lock(on = true) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + 0.003;
    this.osc('triangle', on ? 1720 : 980, t, 0.05, this.env(t, 0.4, 0.001, 0.035, this.sfx));
    this.osc('square', on ? 860 : 520, t, 0.03, this.env(t, 0.13, 0.001, 0.02, this.sfx));
    this.burst(t, 0.06, this.filter('bandpass', on ? 3100 : 1500, 1.4, this.env(t, 0.4, 0.001, 0.045, this.sfx)));
  }
  riser() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, pool = this.notePool();
    const f = this.filter('bandpass', 700, 2.2, this.env(t, 0.34, 0.34, 0.5, this.sfx));
    f.frequency.setValueAtTime(700, t); f.frequency.exponentialRampToValueAtTime(9000, t + 0.4);
    this.burst(t, 0.9, f);
    [0, 2, 4, 5, 7, 9].forEach((n, i) => this.chime(t + 0.05 + i * 0.05, pool[Math.min(n + 2, pool.length - 1)], 0.2));
  }
  /** Into the next act: a filtered sweep that climbs through one bar and lands on the bar line as a crash. */
  transition() {
    if (!this.ctx || !this.playing) return 0;
    const now = this.ctx.currentTime, bar = this.beat * 4;
    let land = this.startAt + Math.ceil((now - this.startAt) / bar) * bar;
    if (land - now < this.beat * 1.5) land += bar; // too close to breathe in: take the bar after
    const t = Math.max(now, land - bar), dur = land - t;
    const up = this.ctx.createGain(); up.connect(this.sfx);
    up.gain.setValueAtTime(0.0001, t); up.gain.exponentialRampToValueAtTime(0.2, land - 0.03); up.gain.linearRampToValueAtTime(0.0001, land + 0.02);
    const f = this.filter('bandpass', 380, 1.6, up);
    f.frequency.setValueAtTime(380, t); f.frequency.exponentialRampToValueAtTime(7600, land);
    this.burst(t, dur + 0.03, f);
    const crash = this.env(land, 0.22, 0.004, 1.3, this.sfx); crash.connect(this.reverb);
    this.burst(land, 1.35, this.filter('highpass', 4200, 0.6, crash));
    const pool = this.notePool();
    [0, 2, 4, 7].forEach((n, i) => this.chime(land + i * 0.03, pool[Math.min(n + 2, pool.length - 1)], 0.13));
    return land;
  }
  laser() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const g = this.env(t, 0.2, 0.01, 0.55, this.sfx); g.connect(this.echo);
    const f = this.filter('lowpass', 6000, 5, g);
    const o = this.osc('sawtooth', 2400, t, 0.6, f); o.frequency.exponentialRampToValueAtTime(220, t + 0.5);
    const pool = this.notePool();
    [7, 5, 7, 9].forEach((n, i) => this.chime(t + 0.42 + i * 0.05, pool[Math.min(n, pool.length - 1)], 0.2));
  }
  /** Record stop: delay grows quadratically, so pitch falls smoothly to zero while the filter closes. */
  miss() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, T = 0.85;
    this.stop();
    const curve = Float32Array.from({ length: 65 }, (_, i) => ((i / 64) ** 2 * T) / 2);
    this.brake.delayTime.cancelScheduledValues(t);
    this.brake.delayTime.setValueCurveAtTime(curve, t, T);
    this.brakeFilter.frequency.cancelScheduledValues(t);
    this.brakeFilter.frequency.setValueAtTime(12000, t);
    this.brakeFilter.frequency.exponentialRampToValueAtTime(140, t + T);
    this.musicOut.gain.cancelScheduledValues(t);
    this.musicOut.gain.setValueAtTime(1, t + T * 0.6);
    this.musicOut.gain.linearRampToValueAtTime(0, t + T);
    const o = this.osc('sine', 130, t, 0.6, this.env(t, 0.6, 0.002, 0.5, this.sfx));
    o.frequency.exponentialRampToValueAtTime(34, t + 0.4);
    this.burst(t, 0.3, this.filter('lowpass', 2600, 0.8, this.env(t, 0.28, 0.001, 0.22, this.sfx)));
  }
  win() {
    if (!this.ctx) return;
    this.stop();
    const c = this.ctx, t = c.currentTime + 0.03, s = this.beat / 4;
    this.musicOut.gain.cancelScheduledValues(c.currentTime);
    this.duck.gain.cancelScheduledValues(c.currentTime);
    this.duck.gain.setValueAtTime(1, c.currentTime);
    for (const name of LAYERS) { this.bus[name].gain.cancelScheduledValues(c.currentTime); this.bus[name].gain.setTargetAtTime(LEVEL[name], c.currentTime, 0.01); }
    const hits = [[0, 3], [3, 3], [6, 2], [8, 14]];
    this.song.fanfare.forEach((chord, i) => {
      const [at, len] = hits[i], when = t + at * s, last = i === 3;
      this.pad(when, chord, len * s, 1.25);
      this.pad(when, chord.map((n) => n - 12), len * s, 0.7);
      this.lead(when, chord[chord.length - 1] + (last ? 0 : 12), len * s, this.bus.arp, 0.4);
      this.kick(when, false, 1);
      this.bass(when, chord[0] - 24, len * s, this.track.id);
      this.clap(when, 0.4);
    });
    const end = t + 8 * s;
    this.hat(end, 0.4, 1.3, 0);
    const pool = this.song.scale;
    for (let i = 0; i < 12; i++) this.chime(end + 0.08 + i * s * 0.5, pool[i % 5] + 12 * Math.floor(i / 5), 0.17 - i * 0.007);
  }

  // ---- visual sync ----
  get running() { return !!this.ctx && this.playing && this.ctx.state === 'running'; }
  /** Beats since the groove started, compensated for output latency so visuals match what is heard. */
  getBeat() {
    const beat = this.beat || 0.5;
    if (this.running) return Math.max(0, (this.ctx.currentTime - (this.ctx.outputLatency || this.ctx.baseLatency || 0) - this.startAt) / beat);
    return (now() - this.idleFrom) / 1000 / beat;
  }
  getBeatPhase() { return this.getBeat() % 1; }

  /** 24 log-spaced bands, 0..1. Falls back to a beat-shaped synthetic spectrum when nothing is sounding. */
  getSpectrum() {
    const live = this.ctx && this.ctx.state === 'running' && (this.playing || this.freshSound());
    const beat = this.getBeat(), phase = beat % 1;
    if (live) this.analyser.getByteFrequencyData(this.freq);
    const top = this.ctx ? this.ctx.sampleRate / 2 : 24000;
    for (let i = 0; i < 24; i++) {
      let v;
      if (live) {
        const lo = 40 * (14000 / 40) ** (i / 24), hi = 40 * (14000 / 40) ** ((i + 1) / 24);
        const a = Math.floor((lo / top) * this.freq.length), z = Math.max(a + 1, Math.ceil((hi / top) * this.freq.length));
        let m = 0;
        for (let k = a; k < z && k < this.freq.length; k++) m = Math.max(m, this.freq[k]);
        v = Math.max(0, m / 255 - 0.18) * 1.25 * (0.82 + i * 0.014);
      } else {
        const hit = Math.exp(-phase * 4.2), off = Math.exp(-((phase + 0.5) % 1) * 5);
        v = 0.12 + 0.42 * hit * Math.exp(-i / 6) + 0.2 * off * Math.exp(-(((i - 16) / 5) ** 2)) + 0.14 * (0.5 + 0.5 * Math.sin(beat * 1.7 + i * 1.3));
      }
      v = Math.min(1, v);
      this.bins[i] = v > this.bins[i] ? v : this.bins[i] + (v - this.bins[i]) * 0.22;
    }
    return this.bins;
  }
  freshSound() { this.analyser.getByteFrequencyData(this.freq); return this.freq.some((v) => v > 90); }

  /** The page went to the background. */
  pause() {
    this.silence?.pause();
    this.sessionOpen = false;
    if (this.ctx?.state === 'running') this.ctx.suspend().catch(() => {});
  }
  /** The page is back. Desktop browsers resume here; iOS may refuse, or claim to run and stay silent, so the next touch wakes it too. */
  resume() {
    if (!this.ctx) return;
    this.stale = true;
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
  }
}

/** A quarter second of silence: 8 kHz, 8 bit, mono. */
const SILENT_WAV = (() => {
  const n = 2000, le = (v, size) => String.fromCharCode(...Array.from({ length: size }, (_, i) => (v >> (8 * i)) & 255));
  const wav = 'RIFF' + le(36 + n, 4) + 'WAVEfmt ' + le(16, 4) + le(1, 2) + le(1, 2) + le(8000, 4) + le(8000, 4) + le(1, 2) + le(8, 2) + 'data' + le(n, 4) + '\x80'.repeat(n);
  return 'data:audio/wav;base64,' + btoa(wav);
})();

function now() { return globalThis.performance ? performance.now() : Date.now(); }
