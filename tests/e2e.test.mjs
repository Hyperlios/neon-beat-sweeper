// Plays the game in a real Chrome with real mouse, touch and key events.
//   node tests/e2e.test.mjs [folder with index.html] [--shots folder] [--only part-of-a-scenario-name]
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { serve, launch, nextMove, sleep } from './browser.mjs';

const args = process.argv.slice(2), option = (name) => { const at = args.indexOf(name); return at < 0 ? '' : args.splice(at, 2)[1]; };
const shots = option('--shots') && resolve(process.argv[process.argv.indexOf('--shots') + 1]), only = option('--only');
const root = resolve(args[0] || new URL('..', import.meta.url).pathname.split('/').map(decodeURIComponent).join('/'));
if (shots) await mkdir(shots, { recursive: true });

let passed = 0; const failures = [];
const server = await serve(root), chrome = await launch();
const DESKTOP = { width: 1280, height: 800, scale: 2 };
const state = () => { const { game } = __nbs; return { state: game.state, opened: game.open.reduce((a, b) => a + b, 0), flags: game.flag.reduce((a, b) => a + b, 0), score: game.score, combo: game.combo, meter: game.meter, fever: game.fever, scans: game.scans, mines: game.track.mines, id: game.track.id }; };
const overflow = () => ({ inner: innerWidth, scroll: document.documentElement.scrollWidth, out: [...document.querySelectorAll('#app *')].filter((e) => { if (e.id === 'board' && document.getElementById('zoom').getAttribute('aria-pressed') === 'true') return false; /* #area clips the zoomed board */ const r = e.getBoundingClientRect(); return r.width > 1 && (r.right > innerWidth + 1 || r.left < -1); }).map((e) => e.id || e.className).slice(0, 5) });

// Everything the player must reach is on one screen, clear of the notch and the home bar.
const screen = (top, bottom) => ({ scroll: document.documentElement.scrollHeight - innerHeight, out: ['tracks', 'slot', 'score', 'fever', 'area', 'modes', 'scan', 'retry'].filter((id) => { const r = document.getElementById(id).getBoundingClientRect(); return !r.width || r.top < top - 0.5 || r.bottom > innerHeight - bottom + 0.5; }) });
const thumbs = () => Math.min(...[...document.querySelectorAll('#modes button, #scan, #retry')].map((e) => e.getBoundingClientRect().height));
// Notes every call that the show makes, without changing what it does.
const record = () => {
  const { stage, audio } = __nbs, log = globalThis.__log = { titles: [], moves: [], sides: [], poses: [], world: [], sweeps: 0 };
  const wrap = (o, k, note) => { const f = o[k]; o[k] = function (...a) { note(...a); return f.apply(this, a); }; };
  wrap(stage, 'actTitle', (t, act, name, no) => log.titles.push({ act, name, no }));
  wrap(stage.character, 'trigger', (s, t, d) => { log.moves.push(s); if (s.startsWith('STRIKE_')) log.sides.push(+(s === 'STRIKE_RIGHT')); if (s === 'COMBO_SMASH') log.sides.push(d.side); });
  wrap(stage.character, 'draw', () => { if (!log.poses.includes(stage.character.pose)) log.poses.push(stage.character.pose); });
  wrap(stage.world, 'react', (kind) => log.world.push(kind));
  wrap(audio, 'transition', () => log.sweeps++);
};

async function scenario(name, options, seed, body) {
  if (only && !name.includes(only)) return;
  const page = await chrome.page(options);
  const ok = (label, value, detail = '') => { if (value) passed++; else failures.push(`${name}: ${label} ${JSON.stringify(detail)}`); };
  const cell = (i) => page.run((n) => __nbs.board.centre(n), i);
  const move = async (m) => {
    const c = await cell(m.i), lock = m.kind === 'lock';
    if (options.mobile) await page.tap(c.x, c.y, lock ? 420 : 0); else await page.click(c.x, c.y, lock ? 'right' : 'left');
  };
  const kit = {
    page, ok, cell, move, state: () => page.run(state),
    shot: async (file) => { if (shots) await writeFile(join(shots, file), await page.shot()); },
    press: async (selector) => { const p = await page.run((q) => { const r = document.querySelector(q).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, selector); if (options.mobile) await page.tap(p.x, p.y); else await page.click(p.x, p.y); await sleep(60); },
    /** Logic-only play until `stop` is true or the game ends. */
    play: async (stop = () => false, gap = 15) => { for (let n = 0; n < 400; n++) { const m = await page.run(nextMove); if (!m) return n; if (m.kind === 'stuck') throw new Error('board needs a guess'); await move(m); await sleep(gap); if (stop(await page.run(state))) return n; } throw new Error('too many moves'); },
    fits: async (label) => { const o = await page.run(overflow); ok(`${label}: no sideways overflow`, o.inner === options.width && o.scroll <= o.inner && !o.out.length, o); },
  };
  try { await page.goto(`${server.url}?qa&seed=${seed}`); await page.run(record); await sleep(250); await body(kit); } catch (e) { failures.push(`${name}: ${e.message}`); }
  // The game resumes sound on touchstart, which iOS needs. Chrome only accepts the touchend that follows and notes the early try.
  const early = (p) => options.mobile && p.includes('The AudioContext was not allowed to start');
  const problems = page.problems.filter((p) => !early(p));
  ok('no errors, warnings or failed requests', !problems.length, problems.slice(0, 5));
  ok('no external requests', !page.external.length, page.external.slice(0, 5));
  await page.close().catch(() => {});
}

await Promise.all([
  scenario('Candy Pop full clear', DESKTOP, 7, async ({ page, ok, state, shot, play, move, press, fits }) => {
    await fits('start');
    ok('starts in Chinese', await page.run(() => document.documentElement.lang === 'zh-CN'));
    await sleep(500); await shot('01_candy_pop_start.png');
    await move(await page.run(nextMove));
    let s = await state();
    ok('first sweep opens at least 3×3', s.state === 'playing' && s.opened >= 9, s);
    ok('audio clock runs', await page.until(() => __nbs.audio.running));
    ok('the first beat sounds', await page.until(() => __nbs.audio.getBeat() > 0)); // a busy sound card can start late
    const beat = await page.run(() => __nbs.audio.getBeat()); await sleep(500);
    const moved = await page.run(() => __nbs.audio.getBeat()) - beat;
    ok('beat clock follows 124 BPM', moved > 0.7 && moved < 2.2, moved);
    ok('spectrum reacts to the music', await page.until(() => Math.max(...__nbs.audio.getSpectrum()) > 0.05));
    await play();
    s = await state();
    ok('board cleared by logic alone', s.state === 'won' && s.scans === 0, s);
    await page.until(() => !document.getElementById('result').hidden); await sleep(1100);
    const card = await page.run(() => ({ rank: document.getElementById('rank').textContent, pure: !document.getElementById('pure').hidden, total: document.getElementById('total').textContent, best: JSON.parse(localStorage.getItem('neon-beat-sweeper')).best.candy.score, score: __nbs.game.score }));
    ok('S or S+ with PURE badge', /^S\+?$/.test(card.rank) && card.pure, card);
    ok('best score is stored', card.best === card.score && card.score > 0, card);
    await fits('result'); await shot('05_stage_clear_rank_s.png');
    await page.run(() => document.getElementById('lang').click());
    ok('result switches to English', await page.run(() => document.documentElement.lang === 'en' && !/[\u4e00-\u9fff]/.test(document.getElementById('result').innerText)));
    await sleep(100); await shot('x_result_en.png');
    await page.key('r', 'KeyR');
    ok('R restarts', (await state()).state === 'ready' && await page.run(() => document.getElementById('result').hidden));
  }),

  scenario('Cyber Pulse scan and miss', DESKTOP, 11, async ({ page, ok, state, shot, play, move, press, cell, fits }) => {
    await press('.track:nth-child(2)');
    ok('track switch', (await state()).id === 'cyber');
    await play((s) => s.meter >= 60);
    ok('the cheer stays behind the performer', await page.run(() => { const { x, y } = __nbs.stage.heart; const cheer = [...__nbs.stage.parts, ...__nbs.stage.rings].filter((e) => e.x === x && e.y === y); return cheer.length > 0 && cheer.every((e) => e.back); }));
    await fits('midgame');
    // A strike lasts about 300 ms, so the page itself watches for it, frame by frame, from before the move.
    const strike = page.run(() => new Promise((done) => { const c = __nbs.character, t0 = performance.now(); const f = () => { const t = performance.now(); if (c.pose.startsWith('strike') && c.poseAt >= t0 && t - c.poseAt > 60) done(true); else if (t - t0 > 6000) done(false); else requestAnimationFrame(f); }; f(); }));
    for (let m; m?.kind !== 'sweep';) { await sleep(500); m = await page.run(nextMove); await move(m); } // at a human pace; locks do not strike
    ok('a sweep strikes at once', await strike);
    await shot('02_cyber_pulse_midgame.png');
    await play((s) => s.fever);
    const before = await state();
    ok('FEVER charges', before.fever && before.meter === 100, before);
    await page.key('f', 'KeyF'); await sleep(350); await shot('x_scan.png');
    let s = await state();
    ok('F spends the charge and solves one cell', !s.fever && s.scans === 1 && s.opened + s.flags > before.opened + before.flags && s.state !== 'lost', { before, s });
    // Right-click twice: lock, then unlock.
    const hidden = await page.run(() => { const g = __nbs.game; return g.mine.findIndex((m, i) => m && !g.flag[i]); }), c = await cell(hidden);
    await page.click(c.x, c.y, 'right'); ok('right click locks', await page.run((i) => !!__nbs.game.flag[i], hidden));
    await page.click(c.x, c.y); ok('a locked cell cannot be opened', (await state()).state === 'playing');
    await page.click(c.x, c.y, 'right'); ok('right click unlocks', await page.run((i) => !__nbs.game.flag[i], hidden));
    await page.click(c.x, c.y); await sleep(420);
    s = await state();
    ok('a mine ends the run', s.state === 'lost' && await page.run(() => !document.getElementById('broken').hidden), s);
    await fits('miss'); await shot('04_miss_beat_broken.png');
    await press('#brokenRetry');
    ok('retry button restarts', (await state()).state === 'ready' && await page.run(() => document.getElementById('broken').hidden));
  }),

  scenario('Starlight fever', DESKTOP, 5, async ({ page, ok, state, shot, play, press, cell, fits }) => {
    await press('.track:nth-child(3)');
    await play((s) => s.fever && s.opened > 90, 20);
    for (let i = 0; i < 40 && await page.run(() => __nbs.stage.calls.length > 0); i++) await sleep(25);
    await page.until(() => { const c = __nbs.character; return c.pose === 'fever' && performance.now() - c.poseAt > 80 && performance.now() - c.poseAt < 200; }); await shot('03_fever_mode_overdrive.png'); await fits('fever');
    ok('FEVER on Starlight', (await state()).fever);
    const chord = await page.run(() => { const { game: g } = __nbs; for (let i = 0; i < g.size; i++) { if (!g.open[i] || !g.number[i]) continue; const x = i % g.cols, near = []; for (let d = -1; d < 2; d++) for (let e = -1; e < 2; e++) { const a = x + d, b = Math.floor(i / g.cols) + e; if ((d || e) && a >= 0 && b >= 0 && a < g.cols && b < g.rows) near.push(b * g.cols + a); } const mines = near.filter((n) => g.mine[n] && !g.flag[n]), safe = near.filter((n) => !g.mine[n] && !g.open[n]); if (safe.length) return { i, mines, safe }; } return null; });
    for (const m of chord.mines) { const c = await cell(m); await page.click(c.x, c.y, 'right'); }
    const c = await cell(chord.i); await page.click(c.x, c.y);
    ok('clicking a satisfied number opens its neighbours', await page.run((safe) => safe.every((i) => __nbs.game.open[i]), chord.safe));
    // Safe clicks on the beat earn the bonus; waiting for the beat never costs anything.
    const beats = await page.run(() => __nbs.game.beats);
    for (let n = 0; n < 6 && await page.run(() => __nbs.game.beats) === beats; n++) {
      const m = await page.run(() => { const g = __nbs.game; return g.open.findIndex((o, i) => !o && !g.mine[i] && !g.flag[i]); }); if (m < 0) break;
      const p = await cell(m); await page.move(p.x, p.y);
      await page.until(() => { const f = __nbs.audio.getBeatPhase(); return f > 0.9 || f < 0.04; }); await page.click(p.x, p.y);
    }
    ok('ON BEAT bonus lands', await page.run(() => __nbs.game.beats) > beats);
    await press('#help'); await sleep(250); ok('rules open', await page.run(() => document.getElementById('rules').open));
    ok('rules fit one screen', await page.run(() => { const r = document.getElementById('rules'), b = r.getBoundingClientRect(); return r.scrollHeight <= r.clientHeight + 1 && b.top >= 0 && b.bottom <= innerHeight; })); await shot('x_rules.png');
    await page.key('Escape'); await sleep(80); await press('#motion');
    ok('reduced motion turns on', await page.run(() => __nbs.board.reduced && __nbs.stage.reduced));
    await press('#mute'); ok('mute is remembered', await page.run(() => JSON.parse(localStorage.getItem('neon-beat-sweeper')).muted));
    await press('#lang'); await sleep(250); ok('English has no Chinese left outside the logo and language switch', await page.run(() => ![...document.querySelectorAll('[data-t], .track, .layer, dt, dd')].some((e) => /[\u4e00-\u9fff]/.test(e.textContent)))); await fits('English'); await shot('x_calm_en.png');
    await page.key('r', 'KeyR'); await page.key('ArrowDown'); await page.key('Enter');
    ok('keyboard play works', (await state()).state === 'playing');
  }),

  scenario('Phone 390×844', { width: 390, height: 844, scale: 2, mobile: true }, 7, async ({ page, ok, state, shot, play, press, cell, move, fits }) => {
    await fits('start');
    for (let n = 0; n < 7; n++) await move(await page.run(nextMove));
    const s = await state(); ok('tap sweeps and long press locks', s.state === 'playing' && s.opened >= 9 && s.flags >= 1, s);
    await sleep(400); await fits('midgame'); await shot('06_mobile_390.png');
    ok('one screen', await page.run(screen, 0, 0).then((o) => o.scroll <= 0 && !o.out.length), await page.run(screen, 0, 0));
    await press('[data-mode="lock"]');
    const target = await page.run(() => { const g = __nbs.game; return g.mine.findIndex((m, i) => m && !g.flag[i]); }), c = await cell(target);
    await page.tap(c.x, c.y); ok('LOCK mode locks on tap', await page.run((i) => !!__nbs.game.flag[i], target));
    await press('[data-mode="sweep"]');
    await play(); await page.until(() => !document.getElementById('result').hidden); await sleep(1000); await fits('result'); await shot('x_mobile_result.png');
    await press('#again'); await press('.track:nth-child(3)'); await sleep(150); await fits('15×15');
    const cellSize = await page.run(() => __nbs.board.cell / __nbs.board.dpr); ok('15×15 cells stay tappable', cellSize >= 23, cellSize);
    await move(await page.run(nextMove)); await move({ kind: 'sweep', i: await page.run(() => __nbs.game.mine.indexOf(1) < 0 ? __nbs.game.mine.findIndex(Boolean) : __nbs.game.mine.indexOf(1)) });
    await sleep(700); ok('the character reacts to the miss', (await page.run(() => __log.moves)).includes('MISS_RECOIL')); ok('no cheer is left over the miss', await page.run(() => !__nbs.stage.calls.length && !__nbs.stage.title)); ok('miss on phone', (await state()).state === 'lost'); await fits('miss'); await shot('x_mobile_miss.png');
  }),

  // The world of each track grows act by act, answers every move, and never skips ahead for a held FEVER.
  ...['candy', 'cyber', 'starlight'].map((id, k) => scenario(`Four acts: ${id}`, DESKTOP, [1, 1, 3][k], async ({ page, ok, state, shot, move, play }) => {
    await page.run((n) => document.querySelectorAll('.track')[n].click(), k); await sleep(200);
    const looks = [], ends = [0.25, 0.55, 0.82, 1.01];
    for (let a = 0; a < 4; a++) {
      const from = [0.02, 0.38, 0.66, 0.88][a];
      for (let n = 0; n < 400 && await page.run(() => __nbs.game.progress) < from; n++) { await move(await page.run(nextMove)); await sleep(12); }
      // Let the cross-fade, the headline and any FEVER glimpse pass, then look at the act itself.
      await page.until((want) => __nbs.stage.world.act === want && Math.abs(__nbs.stage.world.at - want) < 0.02 && !__nbs.stage.calls.length && !__nbs.stage.title, a);
      looks.push(await page.run(() => ({ p: __nbs.game.progress, act: __nbs.stage.world.act, wake: __nbs.stage.world.wake, lit: __nbs.stage.world.lit })));
      await page.until(() => { const age = performance.now() - __nbs.character.poseAt; return age > 130 && age < 230; });
      await shot(`act_${id}_${a + 1}.png`);
    }
    ok('each act holds its own stretch of the board', looks.every((l, a) => l.act === a && l.p < ends[a]), looks);
    ok('the world wakes up step by step', looks.every((l, a) => !a || l.wake > looks[a - 1].wake), looks);
    if (id === 'candy') ok('windows light up with progress', looks.every((l, a) => !a || l.lit > looks[a - 1].lit), looks);
    const replies = await page.run(() => __log.world.length), flags = (await state()).flags;
    const mine = await page.run(() => { const g = __nbs.game; return g.mine.findIndex((m, i) => m && !g.flag[i]); });
    if (mine >= 0) { await move({ kind: 'lock', i: mine }); await sleep(40); ok('a lock sends a wave through the scene', await page.run(() => __nbs.stage.world.waves.length > 0) && await page.run(() => __log.world.length) === replies + 1 && (await state()).flags === flags + 1); }
    await play(); await sleep(150); // a few frames, so the encore is drawn
    const log = await page.run(() => __log);
    ok('four titles, in order, once each', log.titles.map((t) => t.act).join() === '0,1,2,3' && new Set(log.titles.map((t) => t.name)).size === 4 && log.titles.every((t) => t.no && t.name), log.titles);
    ok('three transitions sound', log.sweeps === 3, log.sweeps);
    ok('the character is cued for sweeps, locks, FEVER and the clear', ['FLAG_WINK', 'FEVER_DANCE', 'VICTORY_ENCORE'].every((m) => log.moves.includes(m)) && ['idle_a', 'idle_b', 'strike_l', 'strike_r', 'flag_wink', 'fever', 'victory'].every((p) => log.poses.includes(p)) && log.moves.some((m) => m.startsWith('STRIKE_')), [[...new Set(log.moves)], log.poses]);
  })),

  scenario('Phone 375×667', { width: 375, height: 667, scale: 2, mobile: true }, 7, async ({ page, ok, state, shot, press, cell, move, fits }) => {
    const one = async (label) => { await fits(label); const o = await page.run(screen, 0, 0); ok(`${label}: one screen`, o.scroll <= 0 && !o.out.length, o); };
    await one('start'); ok('thumb row is at least 44 px high', await page.run(thumbs) >= 44, await page.run(thumbs));
    for (let n = 0; n < 9; n++) await move(await page.run(nextMove));
    ok('sound runs after the first touches', await page.run(() => __nbs.audio.ctx?.state) === 'running');
    await page.until(() => !__nbs.stage.title); await sleep(300); await one('midgame'); await shot('09_mobile_375_se.png');
    // Holding fills a ring, slipping away cancels it, holding on locks the star.
    const mine = await page.run(() => { const g = __nbs.game; return g.mine.findIndex((m, i) => m && !g.flag[i]); }), c = await cell(mine);
    await page.touch('touchStart', c.x, c.y); await sleep(30); // well inside the 260 ms, also on a busy machine
    await page.touch('touchMove', c.x + 40, c.y + 30); await sleep(330); await page.touch('touchEnd');
    ok('slipping off cancels', await page.run((i) => !__nbs.game.flag[i] && !__nbs.stage.charge, mine) && (await state()).state === 'playing');
    await page.touch('touchStart', c.x, c.y); await sleep(30); ok('holding shows the ring', await page.run(() => !!__nbs.stage.charge)); await shot('x_ring.png'); await sleep(420); await page.touch('touchEnd'); ok('a full ring locks', await page.run((i) => !!__nbs.game.flag[i], mine));
    // 15×15 in the 1.5× view.
    await press('.track:nth-child(3)'); await sleep(150); await one('15×15');
    ok('zoom is offered on 15×15', await page.run(() => !document.getElementById('zoom').hidden));
    const small = await page.run(() => __nbs.board.cell / __nbs.board.dpr);
    await press('#zoom'); await sleep(150); await one('zoomed');
    const big = await page.run(() => __nbs.board.cell / __nbs.board.dpr); ok('1.5× makes bigger cells', big / small > 1.4 && big >= 28, { small, big });
    await move(await page.run(nextMove)); const before = await state(), a = await page.run(() => { const r = document.getElementById('area').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    const x0 = await cell(0); await page.drag(a.x, a.y, 70, 60); const x1 = await cell(0);
    ok('dragging moves the view and plays nothing', x1.x - x0.x > 40 && x1.y - x0.y > 30 && (await state()).opened === before.opened && (await state()).flags === before.flags, { x0, x1 });
    await page.drag(a.x, a.y, 300, 0, 4); await page.drag(a.x, a.y, 0, 300, 4); const edge = await cell(0); ok('the view stops at the corner', edge.x > a.x - 200 && edge.y > 0 && edge.x < a.x, edge);
    const pick = await page.run(() => { const g = __nbs.game, r = document.getElementById('area').getBoundingClientRect(); return g.open.findIndex((o, i) => { const c = __nbs.board.centre(i); return !o && !g.mine[i] && c.x > r.left + 12 && c.x < r.right - 12 && c.y > r.top + 12 && c.y < r.bottom - 12; }); });
    const p = await cell(pick); await page.tap(p.x, p.y); await sleep(60); ok('a tap in the zoomed view opens the cell under the finger', await page.run((i) => !!__nbs.game.open[i], pick), pick);
    for (let n = 0; n < 6; n++) { const m = await page.run(nextMove); await page.run((v) => __nbs.act(v.kind, v.i, false), m); } await page.until(() => !__nbs.stage.title && !__nbs.stage.calls.length); await shot('x_zoom.png');
    await press('#zoom'); ok('zoom turns off again', await page.run(() => __nbs.zoom === undefined || document.getElementById('zoom').getAttribute('aria-pressed') === 'false'));
    // The phone's own gestures stay out of the way.
    ok('no text selection, callout or scrolling on the board', await page.run(() => { const b = getComputedStyle(document.getElementById('board')); return b.touchAction === 'none' && b.userSelect === 'none' && getComputedStyle(document.body).userSelect === 'none'; }));
  }),

  scenario('Phone 430×932 with a notch', { width: 430, height: 932, scale: 2, mobile: true }, 7, async ({ page, ok, shot, press, move, fits }) => {
    await page.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 59, topMax: 59, bottom: 34, bottomMax: 34 } }); await sleep(200);
    ok('insets reach the layout', await page.run(() => parseFloat(getComputedStyle(document.getElementById('app')).paddingTop) >= 59));
    for (const k of [1, 2, 3]) {
      await press(`.track:nth-child(${k})`); await sleep(120); for (let n = 0; n < 5; n++) await move(await page.run(nextMove));
      await fits(`track ${k}`); const o = await page.run(screen, 59, 34); ok(`track ${k}: clear of the notch and home bar`, o.scroll <= 0 && !o.out.length, o);
      if (k === 1) { await sleep(500); await shot('x_mobile_430.png'); }
    }
  }),
]);

await Promise.all([
  // The performer on every stage size. Poses are read from the running character, not from what was asked for.
  ...[['desktop', DESKTOP], ['390', { width: 390, height: 844, scale: 2, mobile: true }], ['375', { width: 375, height: 667, scale: 2, mobile: true }]].map(([id, size]) => scenario(`Character: ${id}`, size, 1, async ({ page, ok, shot, play }) => {
    await play((s) => s.opened > 45, 25);
    const sides = await page.run(() => __log.sides);
    ok('real reveals strike left and right in turn', sides.length > 5 && sides.every((v, i) => v === i % 2), sides);
    const cue = (name, detail) => page.run((n, d) => __nbs.character.trigger(n, performance.now(), d ?? {}), name, detail);
    // Cue and wait inside the page: a strike is over in 300 ms, too short for slow polling from outside.
    const strike = (pose, state, detail) => page.run((p, n, d) => new Promise((done) => { const c = __nbs.character, t0 = performance.now(); c.trigger(n, t0, d ?? {}); const f = () => { const t = performance.now(); if (c.pose === p && t - c.poseAt > 60) done(true); else if (t - t0 > 2500) done(false); else requestAnimationFrame(f); }; f(); }), pose, state, detail);
    const spot = await page.run(() => { const r = document.getElementById('board').getBoundingClientRect(); return { to: { x: r.x + r.width * 0.4, y: r.y + r.height * 0.4 }, area: { x: r.x, y: r.y, w: r.width, h: r.height } }; });
    // Frame by frame over `ms`: the pose, how far the foot has slid, and where the pet and the body are.
    const film = (ms) => page.run((span) => new Promise((done) => { const c = __nbs.character, list = [], t0 = performance.now(); const f = () => { const foot = c.bend(0); list.push({ pose: c.pose, foot: Math.max(Math.abs(foot.x), Math.abs(foot.y), Math.abs(c.up)), body: c.bend(0.8).x, x: c.pet.x, y: c.pet.y, rot: c.pet.rot }); if (performance.now() - t0 < span) requestAnimationFrame(f); else done(list); }; f(); }), ms);
    const span = (list, k) => Math.max(...list.map((f) => f[k])) - Math.min(...list.map((f) => f[k]));
    await cue('IDLE_GROOVE'); await sleep(700);
    const idle = await film(3200), steps = idle.filter((f, i) => i && f.pose !== idle[i - 1].pose).length;
    ok('idle steps between two drawings on the beat', steps >= 5 && steps <= 9 && idle.every((f) => f.pose.startsWith('idle_')), steps);
    ok('the foot never slides', idle.every((f) => f.foot === 0) && span(idle, 'body') > 1, span(idle, 'body'));
    ok('the pet drifts on both axes by itself', span(idle, 'x') > 5 && span(idle, 'y') > 5, [span(idle, 'x'), span(idle, 'y')]);
    const look = async (x) => { await page.run((n) => dispatchEvent(new PointerEvent('pointermove', { clientX: n, clientY: 300 })), x); await sleep(500); return page.run(() => __nbs.character.eyeX.x); };
    const left = await look(1), right = await look(size.width - 2);
    ok('head and chest turn to the pointer', right - left > 0.3, [left, right]);
    for (const [pose, state, detail] of [['idle_a', 'IDLE_GROOVE'], ['idle_b', 'IDLE_GROOVE'], ['strike_l', 'STRIKE_LEFT'], ['strike_r', 'STRIKE_RIGHT'], ['flag_wink', 'FLAG_WINK', { to: spot.to }], ['fever', 'FEVER_SCAN_ULT', { area: spot.area }]]) {
      ok(`pose ${pose}`, await strike(pose, state, detail)); await shot(`pose_${id}_${pose}.png`); await sleep(950);
    }
    const area = await page.run(() => { const c = __nbs.character, b = c.box; return { x: c.cx, size: c.size, box: b, pet: c.pet.home, w: innerWidth }; });
    ok('character and pet fit the stage', area.x - area.size * 0.3 > 0 && area.x + area.size * 0.3 < area.w && area.pet.x - area.pet.size / 2 - area.pet.rx > -2 && area.pet.x + area.pet.size / 2 + area.pet.rx < area.w + 2, area);
    ok('the FEVER circle stays on screen', await page.run(() => { const h = __nbs.character.pet.home; return h.body.x - h.body.rx - h.size / 2 >= 0 && h.body.rx > h.size; }));
    await cue('COMBO_SMASH', { power: 0.8, side: 1, to: spot.to });
    const smash = await film(600); ok('a combo kicks, then leaps, and the pet sprints', ['strike_r', 'fever'].every((p) => smash.some((f) => f.pose === p)) && span(smash, id === 'desktop' ? 'x' : 'y') > 60, [span(smash, 'x'), span(smash, 'y')]);
    await cue('FEVER_DANCE'); const dance = await film(2600), orbit = await page.run(() => __nbs.character.pet.orbit);
    ok('FEVER alternates jump and kick, the pet orbits', ['fever', 'strike_r'].every((p) => dance.some((f) => f.pose === p)) && orbit > 0.9 && span(dance, 'x') > 60, [orbit, span(dance, 'x')]);
    await cue('MISS_RECOIL'); const hurt = await film(500); await shot(`pose_${id}_miss.png`);
    ok('a miss knocks both over', hurt.at(-1).pose === 'miss' && Math.min(...hurt.map((f) => f.rot)) < -0.3, hurt.at(-1));
    await cue('VICTORY_ENCORE'); await film(900); await shot(`pose_${id}_victory.png`); ok('pose victory', (await page.run(() => __nbs.character.pose)) === 'victory');
  })),
]);

// Smoothness is measured alone, in the busiest act, with a phone's screen and a processor slowed four times.
await scenario('Frame rate', { width: 390, height: 844, scale: 3, mobile: true }, 3, async ({ page, ok, state }) => {
  await page.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  for (let k = 0; k < 3; k++) {
    await page.run((n) => document.querySelectorAll('.track')[n].click(), k);
    for (let n = 0; n < 400 && await page.run(() => __nbs.game.progress) < 0.85; n++) await page.run((m) => __nbs.act(m.kind, m.i, false), await page.run(nextMove));
    await page.until(() => __nbs.stage.world.at > 2.9);
    const f = await page.run(() => new Promise((done) => { const all = []; let last = 0; const step = (t) => { if (last) all.push(t - last); last = t; if (all.length < 150) requestAnimationFrame(step); else { all.sort((a, b) => a - b); done({ median: +all[75].toFixed(1), p95: +all[142].toFixed(1) }); } }; requestAnimationFrame(step); }));
    console.log(`  frame time ${(await state()).id}: median ${f.median} ms, p95 ${f.p95} ms`);
    ok(`act IV stays smooth on track ${k + 1}`, f.median < 20 && f.p95 < 40, f);
  }
});
await chrome.close(); server.close();
console.log(`${root}\n${passed} checks passed, ${failures.length} failed`);
for (const f of failures) console.log('  ✗ ' + f);
process.exit(failures.length ? 1 : 0);
