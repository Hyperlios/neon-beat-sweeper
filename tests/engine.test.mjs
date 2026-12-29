// node tests/engine.test.mjs — 600 boards (200 per track) plus rule, scoring and copy checks.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as E from '../src/engine.js';
import { STRINGS } from '../src/i18n.js';
import { World, ACT_AT, actAt, wakeAt } from '../src/world.js';
import { CharacterStage, STATES } from '../src/character_stage.js';
import { SlimeCharacter, CLIPS } from '../src/character_slime.js';
import { Spring } from '../src/spring.js';

const { TRACKS, RULES, Game, deduce } = E;
const neighbours = (cols, rows, i) => E.neighbours(cols, rows)[i];
let passed = 0, failed = 0;
const test = (name, fn) => {
  try { const note = fn(); passed++; console.log(`  ok    ${name}${note ? ` — ${note}` : ''}`); }
  catch (e) { failed++; console.log(`  FAIL  ${name}\n        ${e.message}`); }
};
const PER_TRACK = 200;
const knownOf = (g) => g.shown();

/** Plays with deduction only. Every inferred cell is checked against the real mines. */
function solve(g, first, { locks = false, onBeat = false } = {}) {
  g.sweep(first, onBeat);
  while (g.state === 'playing') {
    const { safe, mines } = deduce(g.cols, g.rows, g.track.mines, knownOf(g));
    for (const m of mines) { assert.equal(g.mine[m], 1, 'deduced mine is really a mine'); if (locks && !g.flag[m]) g.lock(m); }
    const todo = [...safe].filter((i) => !g.open[i]);
    if (!todo.length) return false;
    for (const i of todo) {
      assert.equal(g.mine[i], 0, 'deduced safe cell is really safe');
      if (g.state === 'playing' && !g.open[i]) g.sweep(i, onBeat);
    }
  }
  return g.state === 'won';
}

console.log('NEON BEAT SWEEPER · engine');
for (const track of TRACKS) {
  const size = track.cols * track.rows, times = [];
  let safe = 0, cleared = 0, exact = 0;
  for (let k = 0; k < PER_TRACK; k++) {
    const g = new Game(track, 1000 + k * 7919);
    const first = (k * 37) % size;
    g.sweep(first, false);
    // Same seed, same work: the fastest of three leaves out pauses while other programs hold the CPU.
    times.push(Math.min(...[0, 1, 2].map(() => {
      const again = new Game(track, 1000 + k * 7919), t0 = performance.now();
      again.sweep(first, false);
      return performance.now() - t0;
    })));
    const zone = [first, ...neighbours(track.cols, track.rows, first)];
    if (zone.every((i) => !g.mine[i] && g.open[i])) safe++;
    if ([...g.mine].reduce((a, b) => a + b, 0) === track.mines) exact++;
    const g2 = new Game(track, 1000 + k * 7919);
    if (solve(g2, first)) cleared++;
  }
  times.sort((a, b) => a - b);
  test(`${track.name}: first hit opens a safe 3×3`, () => { assert.equal(safe, PER_TRACK); return `${safe}/${PER_TRACK}`; });
  test(`${track.name}: exactly ${track.mines} mines`, () => assert.equal(exact, PER_TRACK));
  test(`${track.name}: cleared by pure logic`, () => { assert.equal(cleared, PER_TRACK); return `${cleared}/${PER_TRACK}`; });
  test(`${track.name}: generation under 20 ms`, () => {
    assert.ok(times.at(-1) < 20, `max ${times.at(-1).toFixed(2)} ms`);
    return `median ${times[PER_TRACK / 2].toFixed(2)} ms, max ${times.at(-1).toFixed(2)} ms`;
  });
}

const fresh = (t = 0, seed = 42) => new Game(TRACKS[t], seed);
/** Finds an open number with hidden safe neighbours and every mine neighbour known. */
const chordable = (g) => [...g.open.keys()].find((i) => {
  if (!g.open[i] || !g.number[i]) return false;
  const n = neighbours(g.cols, g.rows, i);
  return n.some((j) => !g.open[j] && !g.mine[j]);
});

test('numbers equal adjacent mine counts', () => {
  const g = fresh(2); g.sweep(0, false);
  for (let i = 0; i < g.mine.length; i++) if (!g.mine[i])
    assert.equal(g.number[i], neighbours(g.cols, g.rows, i).filter((j) => g.mine[j]).length);
});
test('the same seed gives the same board', () => {
  const a = fresh(1, 9), b = fresh(1, 9); a.sweep(50); b.sweep(50);
  assert.deepEqual([...a.mine], [...b.mine]);
});
test('chord opens the rest only when locks match', () => {
  const g = fresh(1, 5); g.sweep(70, false);
  const i = chordable(g), n = neighbours(g.cols, g.rows, i);
  assert.equal(g.sweep(i, false).type, 'hint');
  for (const j of n) if (g.mine[j]) g.lock(j);
  const e = g.sweep(i, false);
  assert.equal(e.type, 'open'); assert.equal(e.how, 'chord');
  assert.ok(n.every((j) => g.open[j] || g.mine[j]));
});
test('chord on a wrong lock is a miss', () => {
  const g = fresh(1, 5); g.sweep(70, false);
  const i = [...g.open.keys()].find((k) => {
    if (!g.open[k] || !g.number[k]) return false;
    const n = neighbours(g.cols, g.rows, k).filter((j) => !g.open[j]);
    return n.filter((j) => !g.mine[j]).length >= g.number[k];
  });
  const wrong = neighbours(g.cols, g.rows, i).filter((j) => !g.open[j] && !g.mine[j]).slice(0, g.number[i]);
  wrong.forEach((j) => g.lock(j));
  assert.equal(g.sweep(i, false).type, 'miss'); assert.equal(g.state, 'lost');
});
test('locks: protect the cell, count down, unlock breaks combo', () => {
  const g = fresh(0, 3); g.sweep(40, false);
  const m = [...g.mine.keys()].find((i) => g.mine[i]);
  assert.equal(g.lock(m).type, 'lock'); assert.equal(g.minesLeft, g.track.mines - 1);
  assert.equal(g.sweep(m, false).type, 'none'); assert.equal(g.state, 'playing');
  assert.equal(g.lock(m).type, 'unlock'); assert.equal(g.combo, 0); assert.equal(g.minesLeft, g.track.mines);
});
test('on-beat adds exactly 50 before multipliers and charges faster', () => {
  const a = fresh(2, 8), b = fresh(2, 8);
  const ea = a.sweep(112, false), eb = b.sweep(112, true);
  assert.equal(eb.points - ea.points, RULES.onBeat); assert.ok(b.meter > a.meter);
});
test('off-beat play and long thinking are never punished', () => {
  const g = fresh(0, 4); g.sweep(40, false); const s = g.score, c = g.combo;
  g.tick(3600); assert.equal(g.score, s); assert.equal(g.combo, c); assert.equal(g.state, 'playing');
});
test('beat window is symmetric around the beat', () => {
  assert.ok(E.isOnBeat(0) && E.isOnBeat(0.97) && E.isOnBeat(0.1)); assert.ok(!E.isOnBeat(0.5) && !E.isOnBeat(0.3) && !E.isOnBeat(0.7));
});
test('FEVER doubles points', () => {
  const twin = () => { const g = fresh(2, 21); g.sweep(112, false); return g; };
  const a = twin(), b = twin();
  const next = [...deduce(a.cols, a.rows, a.track.mines, knownOf(a)).safe].find((i) => !a.open[i]);
  b.meter = 100; b.fever = true;
  assert.equal(b.sweep(next, false).points, a.sweep(next, false).points * 2);
});
test('FEVER fills through normal play on every track', () => {
  for (let t = 0; t < 3; t++) { const g = fresh(t, 77); solve(g, 0, { onBeat: true }); assert.ok(g.fevers >= 1, TRACKS[t].name); }
});
test('FEVER SCAN needs a full bar, is always right, and spends the charge', () => {
  let locked = 0;
  for (let s = 0; s < 60; s++) {
    const g = fresh(s % 3, 300 + s); g.sweep(0, false);
    if (g.state !== 'playing') continue;
    g.meter = 20; g.fever = false; assert.equal(g.scan().type, 'none');
    g.meter = 100; g.fever = true;
    const e = g.scan();
    if (e.kind === 'lock') { locked++; assert.ok(g.mine[e.i] && g.flag[e.i]); }
    else assert.ok(e.cells.every((c) => !g.mine[c.i]));
    assert.equal(g.fever, false); assert.equal(g.meter, 0); assert.equal(g.scans, 1);
  }
  assert.ok(locked > 0);
});
test('FEVER SCAN opens a safe cell when every mine is locked', () => {
  const g = fresh(1, 5); g.sweep(70, false);
  for (let i = 0; i < g.mine.length; i++) if (g.mine[i]) g.lock(i);
  g.meter = 100; g.fever = true;
  const e = g.scan(); assert.equal(e.kind, 'open'); assert.ok(e.cells.length >= 1);
});
test('a mine ends the run and blocks further input', () => {
  const g = fresh(0, 6); g.sweep(0, false);
  const m = [...g.mine.keys()].find((i) => g.mine[i]);
  assert.equal(g.sweep(m, false).type, 'miss'); assert.equal(g.hit, m);
  assert.equal(g.sweep(1, false).type, 'none'); assert.equal(g.lock(1).type, 'none'); assert.equal(g.scan().type, 'none');
});
test('clear: PURE bonus and S+ need a scan-free run', () => {
  const play = (scan) => {
    const g = fresh(1, 12); g.sweep(60, true);
    if (scan) { g.meter = 100; g.fever = true; g.scan(); }
    assert.ok(solve(g, 60, { locks: true, onBeat: true })); return g.result;
  };
  const pure = play(false), used = play(true);
  assert.equal(pure.pure, true); assert.equal(pure.rank, 'S+'); assert.equal(pure.bonus.pure, RULES.pureBonus);
  assert.equal(used.pure, false); assert.notEqual(used.rank, 'S+'); assert.equal(used.bonus.pure, 0);
});
test('slow scan runs still reach the B and A ranks', () => {
  const ranks = new Set();
  for (let r = 0; r <= 100; r++) { ranks.add(E.rankFor(r, false)); ranks.add(E.rankFor(r, true)); }
  assert.deepEqual([...ranks].sort(), ['A', 'B', 'S', 'S+']);
});
/** What a player sees after the first tap, worked out here from the open cells alone. */
function firstLook(g) {
  const { cols, rows } = g, open = [...g.open.keys()].filter((i) => g.open[i]);
  const xs = open.map((i) => i % cols), ys = open.map((i) => Math.floor(i / cols));
  const box = (Math.max(...xs) - Math.min(...xs) + 1) * (Math.max(...ys) - Math.min(...ys) + 1), marked = new Set(); let anchors = 0;
  const closed = (i) => neighbours(cols, rows, i).filter((j) => !g.open[j]);
  // Anchor: a number with exactly that many closed neighbours, so all of them are mines.
  for (const i of open) if (g.number[i] && closed(i).length === g.number[i]) { anchors++; closed(i).forEach((j) => marked.add(j)); }
  // Lead: with those mines marked, another number is already satisfied and frees a cell.
  const freed = new Set(open.flatMap((i) => { const c = closed(i), rest = c.filter((j) => !marked.has(j)); return g.number[i] && c.length - rest.length === g.number[i] ? rest : []; }));
  return { count: open.length, box, anchors, freed: [...freed] };
}
for (const [track, least] of TRACKS.map((t) => [t, { 9: 12, 12: 21, 15: 32 }[t.cols]])) {
  const { cols, rows } = track, size = cols * rows, mid = Math.floor(rows / 2) * cols + Math.floor(cols / 2);
  const spots = { centre: () => mid, corner: (k) => [0, cols - 1, size - cols, size - 1][k % 4], edge: (k) => [1 + k % (cols - 2), size - 2 - k % (cols - 2), cols * (1 + k % (rows - 2)), cols * (2 + k % (rows - 2)) - 1][k % 4], anywhere: (k) => (k * 7919 + 13) % size };
  test(`${track.name}: ${cols}×${rows} first tap opens a ragged patch with a way in, everywhere on the board`, () => {
    let min = size, max = 0, fill = 0, anchors = 99; const times = [];
    for (const [spot, pick] of Object.entries(spots)) for (let k = 0; k < 150; k++) {
      const seed = 50_000 + k * 104_729, first = pick(k), at = `${spot} ${first}, seed ${seed}`;
      const g = new Game(track, seed); g.sweep(first, false);
      times.push(Math.min(...[0, 1].map(() => { const again = new Game(track, seed), t0 = performance.now(); again.sweep(first, false); return performance.now() - t0; })));
      const look = firstLook(g), cap = track.cols === 9 ? RULES.opening.stretch : RULES.opening.most;
      assert.ok(look.count < look.box && look.count <= look.box * RULES.opening.fill, `solid block: ${at}`);
      assert.ok(look.anchors >= 1, `no single-number start: ${at}`);
      assert.ok(look.freed.length && look.freed.every((i) => !g.mine[i]), `the start leads nowhere: ${at}`);
      assert.ok(look.count >= least && g.progress <= cap + 1e-9, `${look.count} cells: ${at}`);
      assert.ok(solve(new Game(track, seed), first), `needs a guess: ${at}`);
      min = Math.min(min, look.count); max = Math.max(max, look.count); fill = Math.max(fill, look.count / look.box); anchors = Math.min(anchors, look.anchors);
    }
    times.sort((a, b) => a - b); assert.ok(times.at(-1) < 50, `slowest ${times.at(-1)} ms`);
    return `${times.length} boards, ${min}–${max} cells, fill ≤ ${fill.toFixed(2)}, anchors ≥ ${anchors}, p95 ${times[Math.floor(times.length * 0.95)].toFixed(1)} ms, max ${times.at(-1).toFixed(1)} ms`;
  });
}
test('acts: four acts at 0 / 25 / 55 / 82 %, FEVER always plays Act IV', () => {
  assert.deepEqual(ACT_AT, [0, 0.25, 0.55, 0.82]);
  for (const [p, act] of [[0, 0], [0.249, 0], [0.25, 1], [0.549, 1], [0.55, 2], [0.819, 2], [0.82, 3], [1, 3]]) assert.equal(actAt(p), act, `progress ${p}`);
  for (let p = 0; p <= 1; p += 0.1) assert.equal(actAt(p, true), 3);
});
test('acts: the world wakes up steadily and never goes back during a run', () => {
  for (const track of TRACKS) {
    const w = new World(); w.setTrack(track); let act = 0, wake = 0;
    for (let p = 0; p <= 1.0001; p += 0.005) { w.setProgress(Math.min(1, p), false); assert.ok(w.act >= act && w.wakeTo >= wake && w.wakeTo <= 1, `${track.id} ${p}`); act = w.act; wake = w.wakeTo; }
    assert.equal(act, 3); assert.ok(wakeAt(0) < 0.05 && wakeAt(0.82) > 0.99);
    for (const lang of ['zh', 'en']) { assert.equal(STRINGS[lang].acts[track.id].length, 4); assert.equal(new Set(STRINGS[lang].acts[track.id]).size, 4); }
  }
});
test('character: hold states stay, moves pass, unknown states are refused', () => {
  const seen = []; class Probe extends CharacterStage { enter(s, before) { seen.push(`${before}>${s}`); } move(s, t, d) { seen.push(`${s}:${d.power ?? ''}`); } }
  const c = new Probe();
  c.trigger('COMBO_SMASH', 0, { power: 0.5 }); assert.equal(c.hold, 'IDLE_GROOVE'); assert.equal(c.last, 'COMBO_SMASH');
  c.trigger('FEVER_DANCE', 1); c.trigger('FEVER_DANCE', 2); c.trigger('STRIKE_LEFT', 3); assert.equal(c.hold, 'FEVER_DANCE'); c.reset(4);
  assert.deepEqual(seen, ['COMBO_SMASH:0.5', 'IDLE_GROOVE>FEVER_DANCE', 'STRIKE_LEFT:', 'FEVER_DANCE>IDLE_GROOVE']);
  assert.throws(() => c.trigger('MOONWALK', 5), /unknown character state/);
  return `${Object.keys(STATES).length} states`;
});
// ---- performer: the drawing code gets a canvas that does nothing, all motion is the real thing ----
const blank = new Proxy(() => blank, { get: (_, k) => (k === Symbol.toPrimitive ? () => 0 : blank), set: () => true });
const performer = (reduced = false, clips = true) => {
  globalThis.document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => blank }) };
  const names = ['idle', 'strike_l', 'strike_r', 'flag_wink', 'fever', 'miss', 'victory', 'pet'];
  const c = new SlimeCharacter(Object.fromEntries(names.map((n) => [n, { width: 1024, height: 1024 }])));
  if (clips) for (const [name, clip] of Object.entries(CLIPS)) c.adopt(name, { width: clip.cols * 512, height: Math.ceil(clip.frames / clip.cols) * 512 });
  c.reduced = reduced; c.setTrack(TRACKS[0]); c.layout({ x: 0, y: 80, w: 560, h: 640, floor: 690 });
  let t = 1000;
  /** Runs `ms` at 60 fps and 120 BPM, calling `each` after every frame. */
  const run = (ms, each = () => {}, act = 0) => { for (const end = t + ms; t < end; t += 1000 / 60) { c.tick({ t, dt: 1 / 60, beat: t / 500, phase: (t / 500) % 1, act }); each(c, t); } return c; };
  return { c, run, now: () => t };
};
test('spring: settles on its target, overshoots when soft, survives a frozen tab', () => {
  const soft = new Spring(14, 0.3), hard = new Spring(14, 1); let top = 0, peak = 0;
  for (let i = 0; i < 240; i++) { top = Math.max(top, soft.step(1, 1 / 60)); peak = Math.max(peak, hard.step(1, 1 / 60)); }
  assert.ok(top > 1.1 && peak < 1.02 && Math.abs(soft.x - 1) < 0.01); soft.kick(50); soft.step(0, 9); assert.ok(Number.isFinite(soft.x) && Math.abs(soft.x) < 10);
  return `overshoot ${Math.round(top * 100 - 100)}%`;
});
test('performer: hands off, the idle clip loops in place: no hop, foot nailed down', () => {
  const { run } = performer(), frames = [], poses = new Set(), xs = [], ys = [], body = []; let drift = 0; run(2500);
  run(6000, (c) => { poses.add(c.pose); if (frames.at(-1) !== c.frame) frames.push(c.frame); const f = c.bend(0), h = c.bend(0.95); drift = Math.max(drift, Math.abs(f.x), Math.abs(f.y), Math.abs(c.up)); xs.push(h.x / c.size); ys.push(h.y / c.size); body.push(c.bend(0.5).x / c.size); }, 1);
  const span = (l) => Math.max(...l) - Math.min(...l);
  assert.deepEqual([...poses], ['idle']); assert.equal(drift, 0);
  assert.equal(new Set(frames).size, CLIPS.idle.frames); assert.ok(frames.every((f, i) => !i || f === (frames[i - 1] + 1) % CLIPS.idle.frames), 'every frame, in order'); assert.ok(span(body) < 0.003 && span(xs) < 0.018 && span(ys) < 0.018, [span(body), span(xs), span(ys)].join());
  return `${frames.length} frames in 6 s, ears drift ${(span(xs) * 100).toFixed(1)}% of her height`;
});
test('performer: strikes play all their frames in 800–880 ms, a big combo leaps, a scan winds up first', () => {
  const { c, run, now } = performer(); let frames;
  const poses = (state, data) => { const seen = []; frames = new Set(); c.trigger(state, now(), data); run(2600, () => { if (c.pose === seen[0]?.[0] || !seen.length) frames.add(c.frame); if (seen.at(-1)?.[0] !== c.pose) seen.push([c.pose, 0]); seen.at(-1)[1] += 1000 / 60; }); return seen.filter(([p]) => !p.startsWith('idle')); };
  for (const [state, pose] of [['STRIKE_LEFT', 'strike_l'], ['STRIKE_RIGHT', 'strike_r']]) { const s = poses(state); assert.equal(s.length, 1); assert.equal(s[0][0], pose); assert.ok(s[0][1] >= 800 && s[0][1] <= 880, `${s}`); assert.equal(frames.size, CLIPS[pose].frames); }
  assert.deepEqual(poses('FLAG_WINK', { to: { x: 900, y: 200 } }).map((s) => s[0]), ['flag_wink']);
  assert.deepEqual(poses('COMBO_SMASH', { power: 0.8, side: 1, to: { x: 900, y: 200 } }).map((s) => s[0]), ['strike_r', 'fever']);
  assert.deepEqual(poses('COMBO_SMASH', { power: 0.1, side: 0, to: { x: 900, y: 200 } }).map((s) => s[0]), ['strike_l']);
  assert.deepEqual(poses('FEVER_SCAN_ULT', { area: { x: 600, y: 80, w: 600, h: 600 } }).map((s) => s[0]), ['strike_l', 'fever']);
});
test('performer: rapid taps restart the strike from its first frame, left and right in turn', () => {
  const { c, run, now } = performer();
  for (let k = 0; k < 8; k++) { c.trigger(k % 2 ? 'STRIKE_RIGHT' : 'STRIKE_LEFT', now()); run(20); assert.equal(c.pose, k % 2 ? 'strike_r' : 'strike_l'); assert.equal(c.frame, 0); run(180); assert.ok(c.frame >= 2); }
  run(900); assert.equal(c.pose, 'idle');
});
test('performer: a paused game slows the clip, the track sets its pace, stills cover a missing sheet', () => {
  const steps = (set, clips) => { const { c, run } = performer(false, clips); set(c); let n = 0, last = c.frame; run(6000, () => { if (c.frame !== last) { n++; last = c.frame; } }); return n; };
  const usual = steps(() => {}), slow = steps((c) => { c.paused = true; }), fast = steps((c) => c.setTrack(TRACKS[2])), first = steps((c) => c.setTrack(TRACKS[0]));
  assert.ok(Math.abs(usual - 6 * 12 * TRACKS[0].bpm / 128) <= 2, usual); assert.ok(slow > 5 && slow < usual * 0.4, slow); assert.equal(Math.sign(fast - first), Math.sign(TRACKS[2].bpm - TRACKS[0].bpm));
  assert.equal(steps(() => {}, false), 0);
  return `${usual} frames in 6 s, ${slow} while paused`;
});
test('performer: the FEVER clip loops until FEVER ends; miss and victory hold', () => {
  const { c, run, now } = performer(), during = (state) => { c.trigger(state, now()); const seen = []; run(2600, () => { if (seen.at(-1) !== c.pose) seen.push(c.pose); }, 3); return seen.join(); };
  assert.equal(during('FEVER_DANCE'), 'fever'); assert.equal(during('IDLE_GROOVE').split(',').at(-1), 'idle'); assert.equal(during('MISS_RECOIL'), 'miss'); assert.equal(during('VICTORY_ENCORE'), 'victory');
});
test('performer: head follows the pointer, ears trail the body, and it lets go again', () => {
  const at = (x, reduced) => { const { c, run } = performer(reduced); const now = performance.now; performance.now = () => 1000; c.look(x, 300); performance.now = now; run(900); return c; };
  const right = at(1200), left = at(-600), calm = at(1200, true);
  assert.ok(right.eyeX.x > 0.6 && left.eyeX.x < -0.6 && right.bend(0.8).x > left.bend(0.8).x + 10); assert.ok(calm.eyeX.x < right.eyeX.x * 0.5);
  const { c, run } = performer(false, false), body = [], ears = []; c.want = () => 'idle'; run(500); c.want = () => 'strike_l'; run(500, () => { body.push(c.body.x); ears.push(c.ears.x); });
  const half = (list) => list.findIndex((v) => v > (list[0] + list.at(-1)) / 2) * 1000 / 60, late = half(ears) - half(body); assert.ok(late >= 45 && late <= 120, late);
  return `ears ${Math.round(late)} ms late`;
});
test('performer: nothing covers the face, and the orbiting pet passes in front at the feet', () => {
  const { c, run, now } = performer(); c.trigger('FEVER_DANCE', now()); c.splash(now(), 30, 1); assert.ok(c.goo.filter((p) => p.life === 1300).every((p) => p.back)); run(900);
  let top = Infinity; run(4000, () => { c.acted = now(); if (!c.pet.behind) top = Math.min(top, c.pet.y); }); assert.ok(c.box.floor - top < c.size * 0.3, (c.box.floor - top) / c.size);
});
test('pet: figure eight on its own, sprints on a combo, orbits in FEVER, shakes on a miss', () => {
  const walk = (state, ms = 9000, act = 1, reduced = false, busy = false) => { const { c, run, now } = performer(reduced), xs = [], ys = [], rot = []; if (state) c.trigger(state, now(), { power: 0.8, to: { x: 1100, y: 200 } }); let behind = 0; run(ms, () => { xs.push(c.pet.x); ys.push(c.pet.y); rot.push(c.pet.rot); behind += c.pet.behind; if (busy) c.acted = now(); }, act); const span = (l) => Math.max(...l) - Math.min(...l), flips = (l) => l.slice(2).filter((v, i) => (v - l[i + 1]) * (l[i + 1] - l[i]) < 0).length; return { w: span(xs), h: span(ys), fx: flips(xs), fy: flips(ys), behind, tilt: Math.min(...rot.slice(30)) }; };
  const idle = walk(), calm = walk(null, 9000, 1, true), combo = walk('COMBO_SMASH', 900), fever = walk('FEVER_DANCE', 3000, 1, false, true), miss = walk('MISS_RECOIL', 1200);
  assert.ok(idle.fy > idle.fx && idle.w > 40 && idle.h > 40 && !idle.behind, JSON.stringify(idle)); assert.ok(calm.w < idle.w + 1 && calm.fx <= idle.fx);
  assert.ok(combo.w > 200, JSON.stringify(combo)); assert.ok(fever.w > 250 && fever.behind > 40, JSON.stringify(fever)); assert.ok(miss.tilt < -0.4 && miss.fx > 10, JSON.stringify(miss));
  return `eight ${Math.round(idle.w)}×${Math.round(idle.h)}, sprint ${Math.round(combo.w)}, orbit ${Math.round(fever.w)} px`;
});
test('fonts: every "NBS …" family the code draws with is declared in styles.css', () => {
  const root = new URL('..', import.meta.url);
  const declared = new Set([...readFileSync(new URL('styles.css', root), 'utf8').matchAll(/@font-face\s*{[^}]*font-family:\s*"([^"]+)"/g)].map((m) => m[1]));
  const used = readdirSync(new URL('src/', root)).filter((f) => f.endsWith('.js')).flatMap((f) => [...readFileSync(new URL(`src/${f}`, root), 'utf8').matchAll(/"(NBS [^"]+)"/g)].map((m) => [f, m[1]]));
  assert.ok(used.length >= 4); for (const [f, name] of used) assert.ok(declared.has(name), `${f}: ${name}`);
  return [...declared].join(', ');
});

test('copy: zh and en have the same keys, shapes and no blanks', () => {
  const walk = (a, b, path) => {
    assert.equal(typeof a, typeof b, path);
    if (typeof a === 'string') { assert.ok(a.trim() && b.trim(), path); return; }
    assert.deepEqual(Object.keys(a).sort(), Object.keys(b).sort(), path);
    for (const k of Object.keys(a)) walk(a[k], b[k], `${path}.${k}`);
  };
  walk(STRINGS.zh, STRINGS.en, 'copy'); return `${Object.keys(STRINGS.zh).length} keys`;
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
