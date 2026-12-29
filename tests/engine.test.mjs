// node tests/engine.test.mjs — 600 boards (200 per track) plus rule, scoring and copy checks.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as E from '../src/engine.js';
import { STRINGS } from '../src/i18n.js';
import { World } from '../src/world.js';
import { NUMBER_COLORS } from '../src/board.js';
import { ACT_AT, actFor, Conductor, Breath } from '../src/acts.js';
import { COLS, ROWS, MOST, WaveField } from '../src/field.js';
import { outline, Contour } from '../src/contour.js';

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
      const look = firstLook(g), cap = RULES.opening.most;
      assert.ok(look.count < look.box && look.count <= look.box * RULES.opening.fill, `solid block: ${at}`);
      assert.ok(look.anchors >= 2, `too few single-number anchors: ${at}`);
      assert.ok(look.freed.length && look.freed.every((i) => !g.mine[i]), `the start leads nowhere: ${at}`);
      assert.ok(look.count >= least && g.progress <= cap + 1e-9, `${look.count} cells: ${at}`);
      assert.ok(solve(new Game(track, seed), first), `needs a guess: ${at}`);
      min = Math.min(min, look.count); max = Math.max(max, look.count); fill = Math.max(fill, look.count / look.box); anchors = Math.min(anchors, look.anchors);
    }
    times.sort((a, b) => a - b); assert.ok(times.at(-1) < 50, `slowest ${times.at(-1)} ms`);
    return `${times.length} boards, ${min}–${max} cells, fill ≤ ${fill.toFixed(2)}, anchors ≥ ${anchors}, p95 ${times[Math.floor(times.length * 0.95)].toFixed(1)} ms, max ${times.at(-1).toFixed(1)} ms`;
  });
}
test('fallback sequence proves two anchors and a way forward at every starting cell', () => {
  let n = 0, worst = 0;
  for (const track of TRACKS) for (let first = 0; first < track.cols * track.rows; first++) {
    const board = E.generate(track, first, E.makeRng(14));
    const look = E.opening(track.cols, track.rows, track.mines, board.number, first);
    assert.ok(board.solved && !look.faults && look.anchors >= 2 && look.leads);
    worst = Math.max(worst, board.attempts); n++;
  }
  assert.ok(worst <= RULES.maxAttempts - 1024);
  const forced = E.generate(TRACKS[1], 78, () => 0);
  assert.ok(forced.solved && !forced.faults && forced.attempts > 1024);
  return `${n} positions, at most ${worst} deals`;
});

test('a centre tap on 9×9 keeps varied, proven layouts even after long searches', () => {
  const frequencies = new Map();
  let longest = 0, assisted = 0;
  for (let k = 0; k < 2000; k++) {
    const board = E.generate(TRACKS[0], 40, E.makeRng(k * 1279 + 40));
    const { anchors, leads, faults } = E.opening(9, 9, 10, board.number, 40);
    assert.ok(anchors >= 2 && leads && !faults && board.solved && board.mine.reduce((a,b) => a+b) === 10);
    const key = board.mine.join('');
    frequencies.set(key, (frequencies.get(key) || 0) + 1);
    longest = Math.max(longest, board.attempts);
    if (board.attempts > 320) assisted++;
  }
  const most = Math.max(...frequencies.values());
  assert.ok(assisted > 0 && longest <= 1024 && frequencies.size > 1900 && most <= 5);
  return `${frequencies.size} unique in 2000, any one deal ≤ ${most}, ${assisted} guided searches, ≤ ${longest} draws`;
});

test('flags before the first sweep cannot split the opening', () => {
  for (const tr of TRACKS) {
    const ref = new Game(tr, 1), marked = new Game(tr, 1);
    const centre = Math.floor(ref.size / 2);
    ref.sweep(centre);
    for (let i = 0; i < marked.size; i++) if (i !== centre) marked.lock(i);
    marked.sweep(centre);
    assert.deepEqual(marked.open, ref.open);
    assert.equal(marked.locks, marked.size - ref.opened);
    assert.ok(firstLook(marked).anchors >= 2);
  }
});

test('acts count remaining safe cells only and do not move when a lock is placed', () => {
  assert.deepEqual(ACT_AT, [.25, .50, .75]);
  const g = fresh(); assert.equal(actFor(g), 0);
  const first = g.sweep(40);
  assert.equal(first.first, true); assert.equal(g.advance, 0); assert.equal(actFor(g), 1);
  g.lock(g.mine.indexOf(1)); assert.equal(g.advance, 0); assert.equal(g.first, first.cells.length);
  for (const [advance, act] of [[0, 1], [.249, 1], [.25, 2], [.499, 2], [.5, 3], [.749, 3], [.75, 4], [1, 4]]) {
    assert.equal(actFor({ first: 22, advance }), act);
  }
  for (let i = 0; i < g.size && g.live; i++) if (!g.open[i] && !g.mine[i]) {
    assert.equal(g.sweep(i).first, false);
    assert.equal(g.advance, (g.opened - first.cells.length) / (g.size - g.track.mines - first.cells.length));
  }
  assert.equal(g.advance, 1);
});

test('a multi-act jump lands one at a time on bar lines after two or three bars', () => {
  const c = new Conductor(), plans = [], lands = [];
  const g = { first: 18, state: 'playing', advance: 0 };
  for (let tick = 0; tick <= 40 * 60; tick++) {
    const beat = tick / 60;
    if (beat > .5) g.advance = .96;
    const e = c.update(g, beat);
    if (e?.plan) { assert.ok(e.plan.beat - beat >= .5); plans.push(e.plan.beat); }
    if (e?.land) { assert.equal(beat, e.beat); lands.push([e.land, beat]); }
  }
  assert.deepEqual(plans, [8, 16, 28]);
  assert.deepEqual(lands, [[1, 0], [2, 8], [3, 16], [4, 28]]);
  c.reset(); c.update(g, 0); c.update(g, 7.8);
  assert.equal(c.plan.beat, 12, 'never schedule a fader inside the audio lookahead');
  g.state = 'lost'; assert.equal(c.update(g, 12), null); assert.equal(c.plan, null);
});

test('one batch of shapes grows continuously, settles in six beats and delays its outer ring', () => {
  for (const track of TRACKS) {
    const w = new World(); w.setTrack(track);
    w.resize({ w: 1280, h: 800, board: { x: 340, y: 100, s: 600 }, top: 64, floor: 800 });
    const points = w.p, spb = 60 / track.bpm;
    let beat = 0;
    for (let act = 1; act <= 4; act++) {
      w.setAct(act, beat);
      assert.equal(w.s[act], 0);
      const start = points.slice(14, 21);
      for (let f = 1; f <= 240; f++) {
        const prev = w.s[act]; beat += 1 / 30;
        w.step(spb / 30, { beat, spb, energy: new Float32Array(5) });
        assert.ok(w.s[act] >= prev && w.s[act] - prev < .02);
        if (f === 30) { assert.deepEqual(points.slice(14, 21), start); assert.ok(w.s[act] > .1); }
        if (f === 180) assert.ok(w.s[act] > .97);
      }
      assert.equal(points, w.p); assert.ok(w.p.every(Number.isFinite));
    }
    for (const lang of ['zh', 'en']) assert.equal(new Set(STRINGS[lang].acts[track.id]).size, 4);
  }
});

test('ECHO CUT conserves area and edge length for every 4×4 mask including holes and corner contacts', () => {
  for (let mask = 0; mask < 65536; mask++) {
    const open = Uint8Array.from({ length: 16 }, (_, k) => mask >> k & 1);
    const loops = outline(4, 4, open);
    let area = 0, perimeter = 0, length = 0;
    for (let i = 0; i < 16; i++) if (open[i]) {
      area++; perimeter += 4 - 2 * ((i % 4 ? open[i-1] : 0) + (open[i-4] || 0));
    }
    for (const { points } of loops) {
      assert.ok(points.length >= 4);
      for (let k = 0; k < points.length; k++) {
        const a = points[k], b = points[(k + 1) % points.length];
        assert.ok(a.x === b.x || a.y === b.y);
        length += Math.abs(a.x-b.x) + Math.abs(a.y-b.y);
      }
    }
    assert.equal(loops.reduce((s, l) => s + l.area, 0), area);
    assert.equal(length, perimeter);
  }
  assert.equal(outline(2, 2, [1,0,0,1]).length, 2);
  assert.deepEqual(outline(3, 3, [1,1,1,1,0,1,1,1,1]).map(l => l.area), [9, -1]);
});
test('contours cache immutable snapshots without reading a single hidden cell value', () => {
  globalThis.Path2D = class { moveTo() {} lineTo() {} closePath() {} };
  const c = new Contour(), g = { track: TRACKS[0], open: new Uint8Array(81), opened: 0,
    get mine() { throw Error('leaked mines'); }, get number() { throw Error('leaked numbers'); } };
  assert.equal(c.of(g), null);
  g.open[0] = g.open[80] = 1; g.opened = 2;
  const a = c.of(g); assert.equal(a, c.of(g)); assert.equal(a.area, 2); assert.equal(a.w, 9);
  g.open[1] = 1; g.opened++; assert.notEqual(c.of(g), a); assert.equal(a.area, 2);
  delete globalThis.Path2D;
});
test('24×40 field shares a delayed push, flag pull, and at most four waves', () => {
  assert.deepEqual([COLS, ROWS, MOST], [24, 40, 4]);
  const f = new WaveField(); f.resize(460, 780);
  f.push(20, 20, 6, 0); f.step(40); assert.equal(f.sample(120, 20)[0], 0);
  f.step(179); assert.ok(f.sample(120, 20)[0] > 5); assert.equal(f.sample(120, 20)[1], 0);
  f.clear(); f.push(20, 20, -6, 0); f.step(179); assert.ok(f.sample(120, 20)[0] < -5);
  for (let k = 0; k < 5; k++) f.push(k, k, 6, 4);
  assert.equal(f.waves.length, 4); f.step(1500); assert.equal(f.live, false); assert.deepEqual(f.sample(120, 20), [0, 0]);
});
test('breath waits 1.2 seconds, eases down and returns on one beat even after repeats', () => {
  const b = new Breath(); b.move(3.2); b.step(5.59, .5, .01); assert.equal(b.hush, 0);
  b.step(5.61, .5, .02); assert.ok(b.hush > 0 && b.hush < .1);
  b.step(8.7, .5, 1.55); assert.ok(b.hush > .9); assert.equal(b.move(8.7), 9); assert.equal(b.move(8.98), 9);
  b.step(8.99,.5,.12); assert.ok(b.hush > .9);
  b.step(9.5,.5,.25); assert.ok(b.hush < .05 && !b.resting);
});
test('all eight number inks meet 7:1 over #0D0726, red is #FF6E88', () => {
  const lum = hex => hex.slice(1).match(/../g).map(v => parseInt(v,16)/255)
    .map(v => v < .04045 ? v/12.92 : ((v + .055)/1.055)**2.4)
    .reduce((p, v, k) => p + v * [.2126,.7152,.0722][k], .05);
  assert.equal(NUMBER_COLORS[3], '#FF6E88');
  const ratios = NUMBER_COLORS.slice(1).map(c => lum(c)/lum('#0D0726'));
  assert.ok(ratios.every(r => r >= 7)); return ratios.map(x => x.toFixed(2)).join(', ');
});

test('fonts: every "NBS …" family the code draws with is declared in styles.css', () => {
  const root = new URL('..', import.meta.url);
  const declared = new Set([...readFileSync(new URL('styles.css', root), 'utf8').matchAll(/@font-face\s*{[^}]*font-family:\s*"([^"]+)"/g)].map((m) => m[1]));
  const used = readdirSync(new URL('src/', root)).filter((f) => f.endsWith('.js')).flatMap((f) => [...readFileSync(new URL(`src/${f}`, root), 'utf8').matchAll(/"(NBS [^"]+)"/g)].map((m) => [f, m[1]]));
  assert.ok(used.length >= 3); for (const [f, name] of used) assert.ok(declared.has(name), `${f}: ${name}`);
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
