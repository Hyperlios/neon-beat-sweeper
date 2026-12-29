// Renders the real synth offline in Chrome and measures it: level, clipping, layer build-up, timing, brake, fanfare.
//   node tests/audio.test.mjs [folder with index.html] [--wav folder]
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { serve, launch } from './browser.mjs';

const args = process.argv.slice(2), at = args.indexOf('--wav');
const wavs = at < 0 ? null : resolve(args.splice(at, 2)[1]);
const root = resolve(args[0] || decodeURIComponent(new URL('..', import.meta.url).pathname));
if (wavs) await mkdir(wavs, { recursive: true });

const measure = async (id, wantWav) => {
  const { AudioEngine } = await import('/src/audio.js'), { TRACKS } = await import('/src/engine.js');
  const track = TRACKS.find((t) => t.id === id), beat = 60 / track.bpm, bar = beat * 4, RATE = 44100;
  const rig = (seconds) => { const ctx = new OfflineAudioContext(2, Math.ceil(seconds * RATE), RATE), a = new AudioEngine(); a.volume = 1; a.setTrack(track); a.build(ctx); return { ctx, a }; };
  const at = (ctx, t, fn) => ctx.suspend(t).then(() => { fn(); ctx.resume(); });
  const db = (v) => Math.round(200 * Math.log10(Math.max(v, 1e-6))) / 10;
  const level = (buf, from, to) => { let peak = 0, sum = 0, n = 0, over = 0, bad = 0; for (let c = 0; c < 2; c++) { const d = buf.getChannelData(c); for (let i = Math.floor(from * RATE); i < Math.min(d.length, to * RATE); i++) { const v = Math.abs(d[i]); if (!(v < 9)) bad++; if (v > peak) peak = v; if (v >= 1) over++; sum += v * v; n++; } } return { peak: db(peak), rms: db(Math.sqrt(sum / n)), over, bad }; };
  const band = async (buf, from, to, type, freq) => { const c = new OfflineAudioContext(1, Math.floor((to - from) * RATE), RATE), s = c.createBufferSource(); s.buffer = buf; let x = s; for (let i = 0; i < 2; i++) { const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; x.connect(f); x = f; } x.connect(c.destination); s.start(0, from); const d = (await c.startRendering()).getChannelData(0); let e = 0; for (const v of d) e += v * v; return db(Math.sqrt(e / d.length)); };

  // 1. Two bars for each of the five layers, then two bars in FEVER with busy playing on top.
  const total = bar * 14, { ctx, a } = rig(total);
  a.start(0);
  const steps = [0, 0.16, 0.36, 0.61, 0.81];
  const jobs = steps.map((p, i) => i && at(ctx, bar * 2 * i, () => { a.setProgress(p, false); a.pump(bar * 2 * (i + 1) - 0.01); }));
  a.pump(bar * 2 - 0.01);
  jobs.push(at(ctx, bar * 10, () => { a.setProgress(0.85, true); a.riser(); a.pump(total); }));
  for (let i = 1; i < 14; i++) jobs.push(at(ctx, bar * 11 + i * beat * 0.75, () => { if (i % 4 === 0) a.sweep(24, true); else if (i % 4 === 2) a.lock(true); else a.sweep(1, i % 3 === 0); if (i === 9) a.laser(); }));
  const [mix] = await Promise.all([ctx.startRendering(), ...jobs]);
  const parts = [];
  for (let i = 0; i < 7; i++) parts.push({ ...level(mix, bar * 2 * i + bar, bar * 2 * (i + 1)), high: await band(mix, bar * 2 * i + bar, bar * 2 * (i + 1), 'highpass', 5000), mid: await band(mix, bar * 2 * i + bar, bar * 2 * (i + 1), 'bandpass', 900) });

  // 2. Record stop.
  const m = rig(bar * 2 + 3); m.a.start(0); m.a.setProgress(0.9, false); m.a.pump(bar * 2);
  const [stop] = await Promise.all([m.ctx.startRendering(), at(m.ctx, bar * 1.5, () => m.a.miss())]);
  const cut = bar * 1.5, miss = { all: level(stop, cut, cut + 1), early: await band(stop, cut, cut + 0.25, 'highpass', 2000), late: await band(stop, cut + 0.5, cut + 0.75, 'highpass', 2000), tail: level(stop, cut + 1.6, cut + 2.4).rms };

  // 3. Fanfare.
  const w = rig(bar + 6); w.a.start(0); w.a.setProgress(0.9, false); w.a.pump(bar);
  const [clear] = await Promise.all([w.ctx.startRendering(), at(w.ctx, bar, () => w.a.win())]);
  const win = { all: level(clear, bar, bar + 3), tail: level(clear, bar + 5.2, bar + 6).rms };

  // 4. Six minutes of planned kicks against the ideal grid.
  const k = rig(1), kicks = [];
  for (const voice of ['bass', 'hat', 'clap', 'snare', 'pad', 'lead', 'pluck', 'bell', 'pumpDuck']) k.a[voice] = () => {};
  k.a.kick = (t, hard, v) => { if (v === 1) kicks.push(t); };
  k.a.start(0); for (let t = 0; t < 360; t += 0.025) k.a.pump(t);
  const drift = Math.max(...kicks.map((t, i) => Math.abs(t - i * beat))) * 1000;

  // 5. Next act: the sweep alone, called mid-bar, must climb and crash on a bar line.
  const n = rig(bar * 4); n.a.start(0); let land = 0;
  const [act] = await Promise.all([n.ctx.startRendering(), at(n.ctx, bar * 0.7, () => { land = n.a.transition(); })]);
  const next = { land, off: Math.abs((land - n.a.startAt) / bar - Math.round((land - n.a.startAt) / bar)), bars: (land - bar * 0.7) / bar, all: level(act, 0, bar * 4), early: await band(act, land - bar * 0.9, land - bar * 0.6, 'highpass', 3000), late: await band(act, land - bar * 0.3, land - 0.03, 'highpass', 3000), crash: await band(act, land, land + 0.3, 'highpass', 5000), tail: await band(act, land + bar * 1.2, land + bar * 1.5, 'highpass', 5000) };
  // 6. Phone unlock: resume and one silent frame, both inside the gesture.
  const calls = [], gain = [], session = { type: 'auto' };
  let played = 0;
  Object.defineProperty(navigator, 'audioSession', { value: session, configurable: true });
  HTMLMediaElement.prototype.play = function () { played++; return played > 1 ? Promise.resolve() : Promise.reject(new Error('touchstart does not count')); };
  n.a.ctx = { state: 'interrupted', sampleRate: RATE, destination: {}, resume: () => { calls.push('resume'); return Promise.resolve(); }, createBuffer: (c, length) => { calls.push(`frames ${length}`); return {}; }, createBufferSource: () => ({ connect() {}, start() { calls.push('start'); } }) };
  n.a.out = { gain: { cancelScheduledValues() {}, setValueAtTime: (v) => gain.push(v) } };
  n.a.unlock();
  const el = n.a.silence, wake = { calls: calls.join(), session: session.type, src: el.src.slice(0, 22), inline: el.hasAttribute('playsinline'), gain: gain.join() };
  const length = await new Promise((done) => { const probe = new Audio(el.src); probe.onloadedmetadata = () => done(probe.duration); probe.onerror = () => done(-1); });
  await Promise.resolve();
  n.a.unlock(); await Promise.resolve(); await Promise.resolve();
  const open = n.a.sessionOpen, tries = played;
  n.a.ctx.state = 'running'; n.a.stale = false; calls.length = 0; n.a.unlock();
  const idle = calls.length + played - tries;
  n.a.resume(); n.a.unlock(); // back from the background with a context that only claims to run
  const phone = { wake, length, open, tries, idle, back: calls.join() };
  // 7. Loudness of the "sound is on" chirp and of the default volume.
  const c = rig(0.7); c.a.chirp();
  const chirp = level(await c.ctx.startRendering(), 0, 0.5), normal = new AudioEngine().volume;

  let wav = null;
  if (wantWav) { let s = ''; for (const b of [mix, stop, clear, act]) { const l = b.getChannelData(0), r = b.getChannelData(1), o = new Int16Array(l.length * 2); for (let i = 0; i < l.length; i++) { o[i * 2] = Math.max(-1, Math.min(1, l[i])) * 32767; o[i * 2 + 1] = Math.max(-1, Math.min(1, r[i])) * 32767; } const u = new Uint8Array(o.buffer); for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); } wav = btoa(s); }
  return { parts, miss, win, next, phone, chirp, normal, kicks: kicks.length, drift, wav };
};

let passed = 0; const failures = [];
const server = await serve(root), chrome = await launch();
await Promise.all(['candy', 'cyber', 'starlight'].map(async (id) => {
  const ok = (label, value, detail = '') => { if (value) passed++; else failures.push(`${id}: ${label} ${JSON.stringify(detail)}`); };
  try {
    const page = await chrome.page({ width: 900, height: 700, scale: 1 });
    await page.goto(`${server.url}?qa&seed=1`);
    const r = await page.run(measure, id, !!wavs);
    if (wavs) { const pcm = Buffer.from(r.wav, 'base64'), h = Buffer.alloc(44); h.write('RIFF'); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22); h.writeUInt32LE(44100, 24); h.writeUInt32LE(176400, 28); h.writeUInt16LE(4, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40); await writeFile(join(wavs, `${id}.wav`), Buffer.concat([h, pcm])); }
    const p = r.parts, all = [...p, r.miss.all, r.win.all, r.next.all];
    ok('no clipped or invalid samples', all.every((x) => !x.over && !x.bad), all.map((x) => [x.peak, x.over]));
    ok('kick and bass are loud from the first bar', p[0].rms > -24, p[0]);
    ok('hats and claps add highs', p[1].high > p[0].high + 6, [p[0].high, p[1].high]);
    ok('pads add mids', p[2].mid > p[1].mid + 1, [p[1].mid, p[2].mid]);
    ok('arp raises the energy again', p[3].mid > p[2].mid || p[3].high > p[2].high, [p[2], p[3]]);
    ok('level stays even across layers', Math.max(...p.map((x) => x.rms)) - Math.min(...p.map((x) => x.rms)) < 10, p.map((x) => x.rms));
    ok('record stop closes the highs', r.miss.late < r.miss.early - 12, r.miss);
    ok('record stop ends in silence', r.miss.tail < -50, r.miss.tail);
    ok('fanfare is audible and fades', r.win.all.rms > -24 && r.win.tail < r.win.all.rms - 15, r.win);
    ok('act change lands on a bar line within two bars', r.next.off < 1e-6 && r.next.bars > 0.35 && r.next.bars < 2, r.next);
    ok('act change climbs, crashes and clears', r.next.late > r.next.early + 6 && r.next.crash > -45 && r.next.tail < r.next.crash - 12, r.next);
    const { wake } = r.phone;
    ok('unlock resumes and plays one silent frame in the gesture', wake.calls === 'resume,frames 1,start' && wake.gain === '1', wake);
    ok('iOS session is switched to playback', wake.session === 'playback' && wake.inline && wake.src === 'data:audio/wav;base64,' && r.phone.length === 0.25, r.phone);
    ok('a refused silent clip is tried again by the next gesture, then left alone', r.phone.open && r.phone.tries === 2 && r.phone.idle === 0, r.phone);
    ok('back from the background the next touch wakes the sound', r.phone.back === 'resume,frames 1,start', r.phone);
    ok('the mute button chirp is clear, not clipped, at full default volume', r.normal === 1 && r.chirp.peak > -16 && !r.chirp.over, [r.normal, r.chirp]);
    ok('no drift in six minutes', r.kicks > 700 && r.drift < 0.001, [r.kicks, r.drift]);
    ok('no page errors', !page.problems.length, page.problems);
    console.log(`${id.padEnd(9)} rms ${p.map((x) => x.rms).join(' ')} | peak ${p.map((x) => x.peak).join(' ')} | miss ${r.miss.all.peak} | win ${r.win.all.peak}/${r.win.all.rms} dBFS | drift ${r.drift.toExponential(1)} ms`);
  } catch (e) { failures.push(`${id}: ${e.message}`); }
}));
await chrome.close(); await server.close?.();
for (const f of failures) console.log('FAIL ' + f);
console.log(`${passed} checks passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
