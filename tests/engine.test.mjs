// node tests/engine.test.mjs — 600 boards (200 per track) plus rule, scoring and copy checks.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as E from '../src/engine.js';
import { STRINGS } from '../src/i18n.js';
import { World, ACT_AT, actAt, wakeAt } from '../src/world.js';
import { CharacterStage, STATES } from '../src/character_stage.js';
import { RigCharacter } from '../src/character_rig.js';
import { Rig, LIMITS } from '../src/rig.js';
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
test('opening: the first tap stays inside the first act', () => {
  const worst = TRACKS.map((track) => {
    let max = 0;
    for (let seed = 1; seed <= PER_TRACK; seed++) {
      const g = new Game(track, seed); g.sweep(Math.floor(g.rows / 2) * g.cols + Math.floor(g.cols / 2), false);
      max = Math.max(max, g.progress);
    }
    assert.ok(max <= RULES.opening + 1e-9, `${track.id} opened ${max}`); return max.toFixed(2);
  });
  return `worst ${worst.join(' / ')}`;
});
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
const readJSON = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const RIG = readJSON('../assets/art/rig/rig_manifest.json');
const rig = new Rig(RIG, { width: RIG.atlas_size[0], height: RIG.atlas_size[1] });
const performer = (reduced = false) => {
  globalThis.document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => blank }) };
  const c = new RigCharacter(rig, { width: 1024, height: 1024 });
  c.reduced = reduced; c.setTrack(TRACKS[0]); c.layout({ x: 0, y: 80, w: 560, h: 640, floor: 690 });
  let t = 1000; c.reset(t);
  /** Runs `ms` at 60 fps and 120 BPM, calling `each` after every frame. */
  const run = (ms, each = () => {}, act = 0) => { for (const end = t + ms; t < end; t += 1000 / 60) { c.tick({ t, dt: 1 / 60, beat: t / 500, phase: (t / 500) % 1, fever: c.hold === 'FEVER_DANCE', act }); each(c, t); } return c; };
  return { c, run, now: () => t };
};
const spread = (list) => Math.max(...list) - Math.min(...list);
/** Films every joint for `ms`: { joint: { span, step } } in degrees; step is the largest change between two frames. */
const film = ({ run }, ms, act) => {
  const seen = {}; run(ms, (c) => { for (const [k, v] of Object.entries(c.joints)) (seen[k] ??= []).push(v); }, act);
  return Object.fromEntries(Object.entries(seen).map(([k, l]) => [k, { span: spread(l), step: Math.max(...l.slice(1).map((v, i) => Math.abs(v - l[i]))) }]));
};
const inside = (joints, tag) => { for (const [k, v] of Object.entries(joints)) assert.ok(v >= LIMITS[k][0] - 0.01 && v <= LIMITS[k][1] + 0.01, `${tag}: ${k} at ${v.toFixed(1)}`); };
test('spring: settles on its target, overshoots when soft, survives a frozen tab', () => {
  const soft = new Spring(14, 0.3), hard = new Spring(14, 1); let top = 0, peak = 0;
  for (let i = 0; i < 240; i++) { top = Math.max(top, soft.step(1, 1 / 60)); peak = Math.max(peak, hard.step(1, 1 / 60)); }
  assert.ok(top > 1.1 && peak < 1.02 && Math.abs(soft.x - 1) < 0.01); soft.kick(50); soft.step(0, 9); assert.ok(Number.isFinite(soft.x) && Math.abs(soft.x) < 10);
  return `overshoot ${Math.round(top * 100 - 100)}%`;
});
test('rig: every part has its own rectangle in the atlas, a valid parent and a safe range', () => {
  const { nodes, atlas_size: [W, H] } = RIG, names = Object.keys(nodes); assert.ok(names.length >= 20, names.length);
  for (const [i, name] of names.entries()) {
    const { parent, atlas: [x, y, w, h] } = nodes[name]; assert.ok(x >= 0 && y >= 0 && x + w <= W && y + h <= H, name); assert.ok(!parent || nodes[parent], name);
    for (const other of names.slice(i + 1)) { const [a, b, c, d] = nodes[other].atlas; assert.ok(x + w <= a || a + c <= x || y + h <= b || b + d <= y, `${name} overlaps ${other}`); }
  }
  for (const name of Object.keys(LIMITS)) assert.ok(nodes[name], name);
  return `${names.length} parts in ${W}×${H}`;
});
test('rig: joints land exactly where assemble.py puts them', () => {
  let worst = 0, count = 0;
  for (const [pose, { angles, joints }] of Object.entries(readJSON('./fixtures/assemble_poses.json'))) {
    const w = rig.world(angles);
    for (const [name, [x, y, a]] of Object.entries(joints)) { const off = Math.max(Math.abs(w[name].x - x), Math.abs(w[name].y - y), Math.abs(w[name].a - a)); assert.ok(off < 1e-6, `${pose} ${name} is off by ${off}`); worst = Math.max(worst, off); count++; }
  }
  assert.ok(count >= 60); return `${count} joints, worst ${worst.toExponential(1)} px`;
});
test('rig: GROOVE never stands still, never jumps, and grows over the four acts', () => {
  const swing = [];
  for (const act of [0, 1, 2, 3]) {
    const p = performer(); p.run(2500, undefined, act); const seen = film(p, 1500, act);
    for (const k of ['torso', 'arm_right', 'arm_left', 'leg_right', 'leg_left', 'head_base', 'ear_left', 'ear_right']) { assert.ok(seen[k].span > 1.5, `act ${act + 1}: ${k} only moves ${seen[k].span}`); assert.ok(seen[k].step < 5, `act ${act + 1}: ${k} jumps ${seen[k].step}`); }
    swing.push(seen.arm_right.span + seen.arm_left.span);
  }
  assert.ok(swing[3] > swing[0] * 1.15 && swing.every((v, i) => !i || v > swing[i - 1] - 1), swing.join());
  return `arms swing ${swing.map((v) => Math.round(v / 2)).join('° → ')}°`;
});
const HOLDS = ['IDLE_GROOVE', 'THINKING', 'TENSION', 'FEVER_DANCE', 'MISS_RECOIL', 'VICTORY_ENCORE'], MOVES = ['STRIKE_RIGHT', 'STRIKE_LEFT', 'FLAG_WINK', 'COMBO_SMASH', 'FEVER_SCAN_ULT'];
const AT = { to: { x: 900, y: 300 }, area: { x: 600, y: 80, w: 600, h: 600 }, power: 0.8, side: 1 };
test('rig: every state and move, in any order, keeps all joints inside the safe ranges', () => {
  const wide = {}, watch = (tag) => (c) => { inside(c.joints, tag); for (const [k, v] of Object.entries(c.joints)) { const w = (wide[k] ??= [v, v]); w[0] = Math.min(w[0], v); w[1] = Math.max(w[1], v); } };
  for (const hold of HOLDS) for (const move of MOVES) {
    const { c, run, now } = performer(); run(300); c.trigger(hold, now()); run(700, watch(hold), 3);
    c.trigger(move, now(), AT); run(1200, watch(`${hold}+${move}`), 3); c.trigger('IDLE_GROOVE', now()); run(300, watch(`${hold}>IDLE_GROOVE`), 3);
  }
  assert.ok(wide.arm_right[1] > 130 && wide.arm_left[0] < -130 && wide.leg_right[1] > 40 && wide.leg_left[0] < -40, JSON.stringify(wide));
  return `${HOLDS.length} states × ${MOVES.length} moves`;
});
test('rig: changing state never cuts: no joint turns more than 28° in one frame', () => {
  let worst = 0, where = '';
  for (const from of HOLDS) for (const to of [...HOLDS, ...MOVES]) {
    if (from === to) continue; const p = performer(); p.c.trigger(from, p.now()); p.run(1130, undefined, 1); let last = p.c.joints; p.c.trigger(to, p.now(), AT);
    p.run(400, (c) => { for (const k in last) { const d = Math.abs(c.joints[k] - last[k]); if (d > worst) { worst = d; where = `${from}>${to} ${k}`; } } last = c.joints; }, 1);
  }
  assert.ok(worst < 28, `${where} ${worst}`); return `fastest ${worst.toFixed(1)}° (${where})`;
});
test('rig: moves last 0.8–0.95 s with their own face, wind up, and swing arm and opposite leg wide', () => {
  const FACES = { STRIKE_RIGHT: null, STRIKE_LEFT: null, FLAG_WINK: 'wink', COMBO_SMASH: 'happy', FEVER_SCAN_ULT: 'star' }, notes = [];
  for (const move of MOVES) {
    const { c, run, now } = performer(); run(1500); const eyes = new Set(), first = c.joints, far = {}, top = {}; let ms = 0; c.trigger(move, now(), AT);
    run(1300, () => { if (!c.dancer.moving) return; ms += 1000 / 60; eyes.add(c.dancer.face.eyes); for (const k in first) { far[k] = Math.max(far[k] || 0, Math.abs(c.joints[k] - first[k])); top[k] = Math.max(top[k] || 0, Math.abs(c.joints[k])); } });
    assert.ok(ms >= 790 && ms <= 970, `${move} lasts ${ms}`); if (FACES[move]) assert.ok(eyes.has(FACES[move]), `${move}: ${[...eyes]}`);
    if (move === 'STRIKE_RIGHT') assert.ok(top.arm_left >= 65 && top.arm_left <= 95.5 && far.leg_right > 20, JSON.stringify(far));
    if (move === 'STRIKE_LEFT') assert.ok(top.arm_right >= 65 && top.arm_right <= 95.5 && far.leg_left > 20, JSON.stringify(far));
    if (move === 'COMBO_SMASH') assert.ok(top.arm_left > 130 && top.arm_right > 130, JSON.stringify(far));
    notes.push(`${move} ${Math.round(ms)}`);
  }
  return notes.join(', ') + ' ms';
});
test('rig: each state wears its own face; tension ends in a sigh', () => {
  const FACES = { IDLE_GROOVE: ['open', 'fang'], THINKING: ['open', 'cat'], TENSION: ['open', 'cat'], FEVER_DANCE: ['star', 'cheer'], MISS_RECOIL: ['dizzy', 'dizzy'], VICTORY_ENCORE: ['happy', 'cheer'] };
  for (const [hold, [eyes, mouth]] of Object.entries(FACES)) { const { c, run, now } = performer(); c.trigger(hold, now()); run(900); assert.deepEqual([c.dancer.eyes, c.dancer.mouth], [eyes, mouth], hold); assert.equal(c.hold, hold); }
  const { c, run, now } = performer(); c.trigger('TENSION', now()); run(1200); c.trigger('IDLE_GROOVE', now()); run(350); assert.equal(c.dancer.eyes, 'happy'); run(1200); assert.equal(c.dancer.eyes, 'open');
});
test('rig: a miss and the encore cannot be interrupted by a move', () => {
  for (const hold of ['MISS_RECOIL', 'VICTORY_ENCORE']) { const { c, run, now } = performer(); c.trigger(hold, now()); run(300); c.trigger('STRIKE_LEFT', now(), AT); run(50); assert.equal(c.dancer.moving, null); assert.equal(c.hold, hold); }
});
test('rig: blinks every 2.4–4.6 s for about 100 ms', () => {
  const { run } = performer(), at = [], long = []; let was = false, start = 0;
  run(60000, (c, t) => { const now = c.dancer.face.eyes === 'blink'; if (now && !was) { at.push(t); start = t; } if (!now && was) long.push(t - start); was = now; });
  const gaps = at.slice(1).map((v, i) => v - at[i]); assert.ok(gaps.length >= 12); assert.ok(Math.min(...gaps) >= 2380 && Math.max(...gaps) <= 4760, `${Math.min(...gaps)}..${Math.max(...gaps)}`); assert.ok(Math.min(...long) >= 80 && Math.max(...long) <= 125, long.join());
  return `${at.length} in a minute, ${Math.round(Math.min(...long))}–${Math.round(Math.max(...long))} ms`;
});
test('rig: pupils follow the pointer, stay inside the whites, and let go again', () => {
  const at = (x, y) => { const { c, run } = performer(); const now = performance.now; performance.now = () => 1000; c.look(x, y); performance.now = now; run(900, () => { const p = c.pupilOffset; assert.ok(Math.abs(p.x) <= 22 && Math.abs(p.y) <= 11); }); return c.pupilOffset; };
  const right = at(1600, 300), left = at(-900, 300), up = at(280, -900), down = at(280, 1600);
  assert.ok(right.x > 12 && left.x < -12 && up.y < -5 && down.y > 5, JSON.stringify({ right, left, up, down }));
  return `x ${left.x.toFixed(0)}…${right.x.toFixed(0)}, y ${up.y.toFixed(0)}…${down.y.toFixed(0)}`;
});
test('rig: ears are springs: they lag the head and keep swinging after it stops', () => {
  const { c, run, now } = performer(); run(1500); c.trigger('COMBO_SMASH', now(), AT); const head = [], ear = [];
  run(900, () => { head.push(c.joints.head_base); ear.push(c.joints.ear_right); }); const busy = spread(ear);
  assert.ok(busy > 12, busy); return `ear swings ${busy.toFixed(0)}° over a ${spread(head).toFixed(0)}° nod`;
});
test('rig: Reduced Motion keeps her alive but calmer', () => {
  const swing = (reduced) => { const p = performer(reduced); p.run(2000, undefined, 3); const f = film(p, 2000, 3); return f.arm_right.span + f.arm_left.span + f.torso.span; };
  const full = swing(false), calm = swing(true); assert.ok(calm < full * 0.7 && calm > 1, `${calm} of ${full}`); return `${Math.round((100 * calm) / full)}% of the full swing`;
});
test('rig: a burst of slime flies behind her, so nothing covers the face', () => {
  const { c, run, now } = performer(); c.trigger('FEVER_DANCE', now()); c.splash(now(), 30, 1); const drops = c.goo.filter((p) => p.life === 1300); assert.ok(drops.length && drops.every((p) => p.back)); run(100);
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
