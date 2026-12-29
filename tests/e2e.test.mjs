// Plays the game in a real Chrome with real mouse, touch and key events.
//   node tests/e2e.test.mjs [folder with index.html] [--shots folder] [--only part-of-a-scenario-name]
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { serve, launch, nextMove, sleep } from './browser.mjs';
import { LIMITS } from '../src/rig.js';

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
const screen = (top, bottom) => ({ scroll: document.documentElement.scrollHeight - innerHeight, out: [document.getElementById('pick').offsetWidth ? 'pick' : 'tracks', 'slot', 'score', 'fever', 'area', 'modes', 'scan', 'retry'].filter((id) => { const r = document.getElementById(id).getBoundingClientRect(); return !r.width || r.top < top - 0.5 || r.bottom > innerHeight - bottom + 0.5; }) });
// The stage of a phone: one slim bar above it, and the performer stands in it whole, from ears to soles, clear of the FEVER bar.
const roomy = async (page, ok, low, high, tall) => {
  const s = await page.run(() => { const r = document.getElementById('slot').getBoundingClientRect(), b = document.getElementById('area').getBoundingClientRect(), c = __nbs.character, top = c.at({ x: 882, y: 170 }), sole = c.at({ x: 882, y: 1595 }), fever = document.getElementById('fever').getBoundingClientRect(); return { bar: r.top, h: r.height, board: b.width, above: top.y - r.top, below: Math.min(r.bottom, fever.top) - sole.y, tall: sole.y - top.y, bars: document.querySelector('.tracks').closest('.deck').classList.contains('open') }; });
  ok(`stage is ${low}–${high} px high under one bar`, s.h >= low && s.h <= high + 0.5 && s.bar <= 60 && !s.bars, s);
  ok('the board uses the width', s.board >= (low < 200 ? 330 : 350), s);
  ok(`the whole performer is in view, at least ${tall} px tall`, s.above > -4 && s.below > -1 && s.tall >= tall, s);
};
const thumbs = () => Math.min(...[...document.querySelectorAll('#modes button, #scan, #retry')].map((e) => e.getBoundingClientRect().height));
// Notes every call that the show makes, without changing what it does.
const record = () => {
  const { stage, audio } = __nbs, log = globalThis.__log = { titles: [], moves: [], sides: [], poses: [], world: [], sweeps: 0 };
  const wrap = (o, k, note) => { const f = o[k]; o[k] = function (...a) { note(...a); return f.apply(this, a); }; };
  wrap(stage, 'actTitle', (t, act, name, no) => log.titles.push({ act, name, no }));
  // The game names the resting state on every frame; only changes are noted. `__pin` keeps the game from overruling a state that a test holds.
  const c = stage.character, ask = c.trigger; let cued = false;
  c.trigger = function (s, t, d) {
    if (globalThis.__pin && !cued) return undefined;
    if (s !== c.hold) { log.moves.push(s); if (s.startsWith('STRIKE_')) log.sides.push(+(s === 'STRIKE_RIGHT')); if (s === 'COMBO_SMASH') log.sides.push(d.side); }
    return ask.call(c, s, t, d);
  };
  globalThis.__cue = (s, d) => { cued = true; try { c.trigger(s, performance.now(), d ?? {}); } finally { cued = false; } };
  wrap(c, 'draw', () => { for (const p of [c.hold, c.dancer.action?.name]) if (p && !log.poses.includes(p)) log.poses.push(p); });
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
    press: async (selector) => { const p = await page.run((q) => { const r = document.querySelector(q).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, selector); if (options.mobile) await page.tap(p.x, p.y); else await page.click(p.x, p.y); await sleep(60); await kit.settle(); },
    /** The curtain has left: the new game is on and nothing covers it. */
    settle: () => page.until(() => !document.getElementById('wipe').getAnimations().length),
    /** Picks track k (1–3); on a phone through the button in the top bar. */
    track: async (k) => { if (await page.run(() => document.getElementById('pick').offsetWidth > 0)) { await kit.press('#pick'); await sleep(260); } await kit.press(`.track:nth-child(${k})`); },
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
  scenario('Candy Pop full clear', DESKTOP, 7, async ({ page, ok, state, shot, play, move, press, fits, track, settle }) => {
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
    await page.key('r', 'KeyR'); await sleep(60); await settle();
    ok('R restarts', (await state()).state === 'ready' && await page.run(() => document.getElementById('result').hidden));
  }),

  scenario('Cyber Pulse scan and miss', DESKTOP, 11, async ({ page, ok, state, shot, play, move, press, cell, fits, track, settle }) => {
    await track(2);
    ok('track switch', (await state()).id === 'cyber');
    await play((s) => s.meter >= 60);
    ok('the cheer stays behind the performer', await page.run(() => { const { x, y } = __nbs.stage.heart; const cheer = [...__nbs.stage.parts, ...__nbs.stage.rings].filter((e) => e.x === x && e.y === y); return cheer.length > 0 && cheer.every((e) => e.back); }));
    await fits('midgame');
    // A strike lasts under a second, so the page itself watches for it, frame by frame, from before the move.
    const strike = page.run(() => new Promise((done) => { const c = __nbs.character, t0 = performance.now(); const f = () => { const t = performance.now(), a = c.dancer.action; if (a?.name.startsWith('STRIKE') && a.t >= t0 && t - a.t > 190) done(true); else if (t - t0 > 6000) done(false); else requestAnimationFrame(f); }; f(); }));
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

  scenario('Starlight fever', DESKTOP, 5, async ({ page, ok, state, shot, play, press, cell, fits, track, settle }) => {
    await track(3);
    await play((s) => s.fever && s.opened > 90, 20);
    for (let i = 0; i < 40 && await page.run(() => __nbs.stage.calls.length > 0); i++) await sleep(25);
    await sleep(700); await page.run(() => new Promise((done) => { const c = __nbs.character, f = () => (Math.max(c.joints.arm_right, -c.joints.arm_left) > 118 && c.hold === 'FEVER_DANCE' ? done() : requestAnimationFrame(f)); f(); })); await shot('03_fever_mode_overdrive.png'); await fits('fever');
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

  scenario('Phone 390×844', { width: 390, height: 844, scale: 2, mobile: true }, 7, async ({ page, ok, state, shot, play, press, cell, move, fits, track, settle }) => {
    await fits('start'); await roomy(page, ok, 260, 310, 215);
    await press('#pick'); await sleep(300);
    const menu = await page.run(() => { const d = document.getElementById('deck').getBoundingClientRect(), t = [...document.querySelectorAll('.track')].map((e) => e.getBoundingClientRect()); return { open: document.getElementById('pick').getAttribute('aria-expanded'), n: t.length, low: Math.min(...t.map((r) => r.height)), fit: d.left >= 0 && d.right <= innerWidth && d.bottom <= innerHeight, top: t.every((r) => document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('.track')) }; });
    ok('the track menu opens over the stage with three choices', menu.open === 'true' && menu.n === 3 && menu.low >= 44 && menu.fit && menu.top, menu); await fits('track menu'); await shot('10_mobile_390_track_drawer.png');
    const shut = () => page.run(() => document.getElementById('pick').getAttribute('aria-expanded') === 'false' && !document.elementFromPoint(innerWidth / 2, 130)?.closest('.deck'));
    await page.tap(195, 500); await sleep(300); ok('a tap elsewhere closes it', await shut());
    await track(2); await sleep(250); ok('choosing a track starts it and closes the menu', (await state()).id === 'cyber' && await shut()); await track(1);
    for (let n = 0; n < 7; n++) await move(await page.run(nextMove));
    const s = await state(); ok('tap sweeps and long press locks', s.state === 'playing' && s.opened >= 9 && s.flags >= 1, s);
    await sleep(400); await fits('midgame'); await shot('06_mobile_390.png');
    ok('one screen', await page.run(screen, 0, 0).then((o) => o.scroll <= 0 && !o.out.length), await page.run(screen, 0, 0));
    await press('[data-mode="lock"]');
    const target = await page.run(() => { const g = __nbs.game; return g.mine.findIndex((m, i) => m && !g.flag[i]); }), c = await cell(target);
    await page.tap(c.x, c.y); ok('LOCK mode locks on tap', await page.run((i) => !!__nbs.game.flag[i], target));
    await press('[data-mode="sweep"]');
    await play(); await page.until(() => !document.getElementById('result').hidden); await sleep(1000); await fits('result'); await shot('x_mobile_result.png');
    await press('#again'); await track(3); await sleep(150); await fits('15×15');
    const cellSize = await page.run(() => __nbs.board.cell / __nbs.board.dpr); ok('15×15 cells stay tappable', cellSize >= 23, cellSize);
    await move(await page.run(nextMove)); await move({ kind: 'sweep', i: await page.run(() => __nbs.game.mine.indexOf(1) < 0 ? __nbs.game.mine.findIndex(Boolean) : __nbs.game.mine.indexOf(1)) });
    await sleep(700); ok('the character reacts to the miss', (await page.run(() => __log.moves)).includes('MISS_RECOIL')); ok('no cheer is left over the miss', await page.run(() => !__nbs.stage.calls.length && !__nbs.stage.title)); ok('miss on phone', (await state()).state === 'lost'); await fits('miss'); await shot('x_mobile_miss.png');
  }),

  // The world of each track grows act by act, answers every move, and never skips ahead for a held FEVER.
  ...['candy', 'cyber', 'starlight'].map((id, k) => scenario(`Four acts: ${id}`, DESKTOP, [1, 1, 3][k], async ({ page, ok, state, shot, move, play, track, settle }) => {
    await track(k + 1); await sleep(140);
    const looks = [], ends = [0.25, 0.55, 0.82, 1.01];
    for (let a = 0; a < 4; a++) {
      const from = [0.02, 0.38, 0.66, 0.88][a];
      for (let n = 0; n < 400 && await page.run(() => __nbs.game.progress) < from; n++) { await move(await page.run(nextMove)); await sleep(12); }
      // Let the cross-fade, the headline and any FEVER glimpse pass, then look at the act itself.
      await page.until((want) => __nbs.stage.world.act === want && Math.abs(__nbs.stage.world.at - want) < 0.02 && !__nbs.stage.calls.length && !__nbs.stage.title, a);
      looks.push(await page.run(() => ({ p: __nbs.game.progress, act: __nbs.stage.world.act, wake: __nbs.stage.world.wake, lit: __nbs.stage.world.lit })));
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
    ok('the character is cued for sweeps, locks, FEVER and the clear', ['FLAG_WINK', 'FEVER_DANCE', 'VICTORY_ENCORE'].every((m) => log.moves.includes(m)) && ['IDLE_GROOVE', 'FEVER_DANCE', 'VICTORY_ENCORE', 'FLAG_WINK', 'STRIKE_LEFT', 'STRIKE_RIGHT'].every((p) => log.poses.includes(p)), [[...new Set(log.moves)], log.poses]);
  })),

  scenario('Phone 375×667', { width: 375, height: 667, scale: 2, mobile: true }, 7, async ({ page, ok, state, shot, press, cell, move, fits, track, settle }) => {
    const one = async (label) => { await fits(label); const o = await page.run(screen, 0, 0); ok(`${label}: one screen`, o.scroll <= 0 && !o.out.length, o); };
    await one('start'); await roomy(page, ok, 175, 245, 140); ok('thumb row is at least 44 px high', await page.run(thumbs) >= 44, await page.run(thumbs));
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
    await track(3); await sleep(150); await one('15×15');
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

  scenario('Phone 430×932 with a notch', { width: 430, height: 932, scale: 2, mobile: true }, 7, async ({ page, ok, shot, press, move, fits, track, settle }) => {
    await page.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 59, topMax: 59, bottom: 34, bottomMax: 34 } }); await sleep(200);
    ok('insets reach the layout', await page.run(() => parseFloat(getComputedStyle(document.getElementById('app')).paddingTop) >= 59));
    for (const k of [1, 2, 3]) {
      await track(k); await sleep(120); for (let n = 0; n < 5; n++) await move(await page.run(nextMove));
      await fits(`track ${k}`); const o = await page.run(screen, 59, 34); ok(`track ${k}: clear of the notch and home bar`, o.scroll <= 0 && !o.out.length, o);
      if (k === 1) { await sleep(500); await shot('x_mobile_430.png'); }
    }
  }),
]);

await Promise.all([
  // The performer on every stage size. Joints are read from the running rig, frame by frame, not from what was asked for.
  ...[['desktop', DESKTOP], ['390', { width: 390, height: 844, scale: 2, mobile: true }], ['375', { width: 375, height: 667, scale: 2, mobile: true }]].map(([id, size]) => scenario(`Character: ${id}`, size, 1, async ({ page, ok, shot, play }) => {
    const sheet = await page.run(() => { const { rig } = __nbs.character.dancer; return { parts: Object.values(rig.nodes ?? rig.data.nodes).filter((n) => n.atlas).length, files: performance.getEntriesByType('resource').filter((r) => /rig_(atlas|manifest)/.test(r.name)).map((r) => [r.name.split('/').pop(), r.responseStatus]) }; });
    ok('the atlas with all parts is loaded', sheet.parts >= 20 && sheet.files.length === 2 && sheet.files.every(([, code]) => code === 200), sheet);
    await play((s) => s.opened > 45, 25);
    const sides = await page.run(() => __log.sides);
    ok('real reveals strike left and right in turn', sides.length > 5 && sides.every((v, i) => v === i % 2), sides);
    const cue = (name, detail) => page.run((n, d) => __cue(n, d), name, detail);
    const spot = await page.run(() => { const r = document.getElementById('board').getBoundingClientRect(); return { to: { x: r.x + r.width * 0.4, y: r.y + r.height * 0.4 }, area: { x: r.x, y: r.y, w: r.width, h: r.height } }; });
    // Cue, then read every frame inside the page: all joints, the face, and where the pet is.
    const film = (ms, name, detail) => page.run((span, n, d) => new Promise((done) => {
      const c = __nbs.character, list = [], t0 = performance.now(); if (n) __cue(n, d);
      const f = (now) => { list.push({ now, joints: { ...c.joints }, palms: ['arm_right', 'arm_left'].map((k) => Math.round(c.dancer.world[k].y - c.dancer.onPart(k, 880).y)), hold: c.hold, eyes: c.dancer.eyes, mouth: c.dancer.mouth, move: c.dancer.action?.name ?? null, x: c.pet.x, y: c.pet.y, rot: c.pet.rot }); if (performance.now() - t0 < span) requestAnimationFrame(f); else done(list); }; requestAnimationFrame(f);
    }), ms, name, detail);
    const span = (list, get) => { const v = list.map(get); return Math.max(...v) - Math.min(...v); };
    const swing = (list, k) => span(list, (f) => f.joints[k]);
    /** The fastest turn of any joint, in degrees per 1/60 s. A pose swap would show as a jump. */
    const fastest = (list) => { let top = [0, '']; list.forEach((f, i) => { if (!i) return; const frames = Math.max(1, (f.now - list[i - 1].now) / 16.67); for (const k in f.joints) { const v = Math.abs(f.joints[k] - list[i - 1].joints[k]) / frames; if (v > top[0]) top = [+v.toFixed(1), k]; } }); return top; };
    const outside = (list) => { const bad = {}; for (const f of list) for (const [k, [low, high]] of Object.entries(LIMITS)) if (f.joints[k] < low - 0.01 || f.joints[k] > high + 0.01) bad[k] = f.joints[k]; return bad; };
    const sound = (label, list) => { const v = fastest(list), bad = outside(list); ok(`${label}: joints in range, no jump`, list.length > 15 && !Object.keys(bad).length && v[0] < 30, [list.length, v, bad]); };
    await page.run(() => { globalThis.__pin = true; __nbs.character.look(); });

    await cue('IDLE_GROOVE'); await sleep(1100);
    const groove = await film(1500), turns = Object.fromEntries(['arm_right', 'arm_left', 'leg_right', 'leg_left', 'head_base', 'ear_left', 'ear_right'].map((k) => [k, +swing(groove, k).toFixed(1)]));
    ok('GROOVE: arms, legs, head and ears all move within 1.5 s', turns.arm_right > 20 && turns.arm_left > 20 && Object.values(turns).every((v) => v > 2.5), turns);
    const frozen = groove.filter((f, i) => i && Object.keys(LIMITS).every((k) => f.joints[k] === groove[i - 1].joints[k])).length;
    ok('GROOVE: never stands still', frozen < 3, frozen); sound('GROOVE', groove);
    ok('GROOVE: soft, not frantic', fastest(groove)[0] < 9, fastest(groove)); await shot(`rig_${id}_groove.png`);

    const look = async (x, y) => { await page.run((a, b) => dispatchEvent(new PointerEvent('pointermove', { clientX: a, clientY: b })), x, y); await sleep(600); return page.run(() => ({ ...__nbs.character.pupilOffset })); };
    const eye = await page.run(() => __nbs.character.at({ x: 882, y: 620 }));
    const west = await look(1, eye.y), east = await look(size.width - 2, eye.y), south = await look(eye.x, size.height - 2), north = await look(eye.x, 1);
    ok('the pupils follow the pointer inside the eyes', east.x - west.x > 14 && south.y - north.y > 5 && [west, east, south, north].every((v) => Math.abs(v.x) <= 22 && Math.abs(v.y) <= 11), [west, east, south, north]);

    const think = await film(1400, 'THINKING'); ok('THINKING: hand up, cat mouth', think.at(-1).hold === 'THINKING' && think.at(-1).mouth === 'cat' && think.slice(-30).every((f) => Math.max(...f.palms) > 100), think.at(-1)); sound('THINKING', think); await shot(`rig_${id}_thinking.png`);
    const snap = await film(1000, 'STRIKE_LEFT', { to: spot.to }); ok('a move cuts into the thinking pose', snap.some((f) => f.move === 'STRIKE_LEFT')); sound('THINKING into STRIKE', snap);
    const tense = await film(1200, 'TENSION'); ok('TENSION: holds', tense.at(-1).hold === 'TENSION' && swing(tense.slice(-30), 'ear_left') > 0.3, tense.at(-1)); sound('TENSION', tense); await shot(`rig_${id}_tension.png`);
    const relief = await film(700, 'IDLE_GROOVE'); ok('she breathes out after the tension', relief.some((f) => f.eyes === 'happy'), relief.at(-1)); await sleep(700);
    for (const [name, arm, leg, detail] of [['STRIKE_LEFT', 'arm_right', 'leg_left', { to: spot.to }], ['STRIKE_RIGHT', 'arm_left', 'leg_right', { to: spot.to }]]) {
      const f = await film(1000, name, detail), top = Math.max(...f.map((v) => Math.abs(v.joints[arm]))), kick = Math.max(...f.map((v) => Math.abs(v.joints[leg])));
      ok(`${name}: the sleeve swings 65–95° and the other leg kicks`, top > 62 && top < 97 && kick > 30, [top, kick]); sound(name, f);
    }
    const wink = await film(1000, 'FLAG_WINK', { to: spot.to }); ok('FLAG: she winks and points', wink.some((f) => f.eyes === 'wink') && Math.max(swing(wink, 'arm_right'), swing(wink, 'arm_left')) > 45, wink.length); sound('FLAG', wink);
    const smash = await film(1050, 'COMBO_SMASH', { power: 0.8, side: 1, to: spot.to });
    ok('a combo throws both arms up, happy, and the pet sprints', smash.some((f) => f.eyes === 'happy' && f.mouth === 'cheer' && f.joints.arm_right > 95 && f.joints.arm_left < -95) && span(smash, id === 'desktop' ? (f) => f.x : (f) => f.y) > 60, [span(smash, (f) => f.x), span(smash, (f) => f.y)]); sound('COMBO', smash);
    const area = await page.run(() => { const c = __nbs.character; return { left: c.at({ x: 500, y: 0 }).x, right: c.at({ x: 1250, y: 0 }).x, pet: c.pet.home, w: innerWidth }; });
    ok('character and pet fit the stage', area.left > 0 && area.right < area.w && area.pet.x - area.pet.size / 2 - area.pet.rx > -2 && area.pet.x + area.pet.size / 2 + area.pet.rx < area.w + 2, area);
    ok('the FEVER circle stays on screen', await page.run(() => { const h = __nbs.character.pet.home; return h.body.x - h.body.rx - h.size / 2 >= 0 && h.body.rx > h.size; }));
    await cue('FEVER_SCAN_ULT', { area: spot.area }); await sleep(900);
    const dance = await film(2400, 'FEVER_DANCE'), orbit = await page.run(() => __nbs.character.pet.orbit);
    ok('FEVER: star eyes, both arms go overhead in turn, legs kick', dance.at(-1).eyes === 'star' && dance.at(-1).mouth === 'cheer' && Math.max(...dance.map((f) => f.joints.arm_right)) > 110 && Math.min(...dance.map((f) => f.joints.arm_left)) < -110 && Math.max(swing(dance, 'leg_right'), swing(dance, 'leg_left')) > 15, Object.keys(LIMITS).map((k) => [k, swing(dance, k)]));
    ok('the pet circles her in FEVER', orbit > 0.7, orbit); sound('FEVER', dance); await shot(`rig_${id}_fever.png`);
    const out = await film(1100, 'STRIKE_RIGHT', { to: spot.to }); ok('a strike cuts into the dance', out.some((f) => f.move === 'STRIKE_RIGHT')); sound('FEVER into STRIKE', out);
    await cue('IDLE_GROOVE'); await sleep(2400); const rest = await page.run(() => __nbs.character.pet.orbit); ok('the pet calms down with her', rest < 0.1, rest);
    const hurt = await film(900, 'MISS_RECOIL'); await shot(`rig_${id}_miss.png`);
    ok('a miss knocks both over', hurt.at(-1).hold === 'MISS_RECOIL' && hurt.at(-1).eyes === 'dizzy' && Math.max(...hurt.map((f) => Math.abs(f.joints.torso))) > 8 && Math.max(...hurt.map((f) => -f.joints.leg_left)) > 30 && Math.min(...hurt.map((f) => f.rot)) < -0.3, hurt.at(-1)); sound('MISS', hurt);
    const win = await film(2000, 'VICTORY_ENCORE'); await shot(`rig_${id}_victory.png`);
    ok('VICTORY: happy, cheering, arms waving high', win.at(-1).hold === 'VICTORY_ENCORE' && win.at(-1).eyes === 'happy' && win.at(-1).mouth === 'cheer' && win.at(-1).joints.arm_right > 80 && win.at(-1).joints.arm_left < -80 && swing(win.slice(-50), 'arm_right') > 4, win.at(-1)); sound('VICTORY', win);
  })),
]);

await Promise.all([
  // What a move sets off, read frame by frame from the running game.
  ...[['desktop', DESKTOP], ['phone', { width: 390, height: 844, scale: 2, mobile: true }]].map(([id, size]) => scenario(`Liveliness: ${id}`, size, 7, async ({ page, ok, state, press, move, cell, track, settle }) => {
    const watch = (ms) => page.run((span) => { globalThis.__seen = new Promise((done) => {
      const { stage, board, character } = __nbs, bar = document.querySelector('.fever-bar'), score = document.getElementById('score'), t0 = performance.now(), v = { arcs: 0, to: null, orbs: 0, pushes: 0, punch: 0, ghost: 0, jolt: 0, rolls: new Set(), curtain: 0 };
      const f = () => {
        v.arcs = Math.max(v.arcs, stage.arcs.length); v.to ??= stage.arcs[0]?.to; v.orbs = Math.max(v.orbs, stage.orbs.length); v.pushes = Math.max(v.pushes, board.pushes.size); const { arm_right: a, arm_left: b } = character.joints; v.from ??= [a, b]; v.punch = Math.max(v.punch, Math.abs(a - v.from[0]), Math.abs(b - v.from[1]));
        if (character.dancer.moving) v.ghost++; if (bar.style.scale) v.jolt++; v.rolls.add(score.textContent); if (document.getElementById('wipe').getAnimations().length) v.curtain = performance.now() - t0;
        if (performance.now() - t0 < span) requestAnimationFrame(f); else done({ ...v, rolls: v.rolls.size });
      }; f(); }); }, ms);
    const seen = () => page.run(() => __seen), first = await page.run(nextMove), aim = await cell(first.i);
    await watch(1500); await move(first); const v = await seen();
    ok('a slime star flies to the tile that was hit', v.arcs > 0 && Math.hypot(v.to.x - aim.x, v.to.y - aim.y) < 1.5, [v.to, aim]);
    ok('neighbours get pushed', v.pushes > 4, v.pushes); ok('beads fly and jolt the FEVER bar', v.orbs > 1 && v.jolt > 0, [v.orbs, v.jolt]);
    ok('the strike swings an arm far out', v.punch > 45 && v.ghost > 0, [v.punch, v.ghost]); ok('the score rolls up', v.rolls > 3, v.rolls);
    await sleep(900); // everything comes to rest by itself
    const rest = await page.run(() => ({ arcs: __nbs.stage.arcs.length, orbs: __nbs.stage.orbs.length, pushes: __nbs.board.pushes.size, moving: __nbs.character.dancer.moving, bar: document.querySelector('.fever-bar').style.scale, score: document.getElementById('score').textContent.replace(/\D/g, '') === String(__nbs.game.score), meter: Math.abs(parseFloat(document.getElementById('meter').style.transform.slice(7)) - __nbs.game.meter / 100) }));
    ok('it all settles on the true numbers', !rest.arcs && !rest.orbs && !rest.pushes && !rest.moving && !rest.bar && rest.score && rest.meter < 0.001, rest);
    await watch(900); await track(2); const w = await seen(); ok('a curtain wipes between tracks and leaves', w.curtain > 0 && w.curtain < 800 && (await state()).id === 'cyber', w.curtain);
    await page.run(() => document.getElementById('motion').click()); await sleep(80);
    const calm = await page.run(nextMove); await watch(900); await move(calm); await sleep(200); await page.run(() => document.getElementById('retry').click()); const c = await seen();
    ok('reduced motion: no stars, beads or curtain', !c.arcs && !c.orbs && !c.curtain && (await state()).state === 'ready', c);
  })),

  // The phone problem: silent switch, half-awake contexts and calls that take the output away.
  scenario('Sound on a phone', { width: 390, height: 844, scale: 2, mobile: true }, 7, async ({ page, ok, press }) => {
    await page.run(() => { Object.defineProperty(navigator, 'audioSession', { value: { type: 'auto' }, configurable: true }); const p = HTMLMediaElement.prototype, play = p.play; globalThis.__plays = []; p.play = function () { __plays.push([this.hasAttribute('playsinline'), this.src.slice(0, 14)]); return play.call(this); }; const a = __nbs.audio, chirp = a.chirp; globalThis.__chirps = 0; a.chirp = function () { __chirps++; return chirp.call(a); }; });
    ok('nothing sounds before a gesture', await page.run(() => !__nbs.audio.awake));
    await press('#mute');
    ok('the sound button wakes the sound instead of muting it', await page.until(() => __nbs.audio.awake) && await page.run(() => !__nbs.audio.muted && __chirps === 1), await page.run(() => [__nbs.audio.muted, __chirps]));
    ok('the page joins the playback session, past the silent switch', await page.run(() => navigator.audioSession.type === 'playback' && __plays.length > 0 && __plays.every(([inline, src]) => inline && src.startsWith('data:audio/wav'))), await page.run(() => __plays));
    await page.until(() => __nbs.audio.sessionOpen);
    ok('the hint is audible', await page.until(() => { const a = __nbs.audio; a.chirp(); a.analyser.getByteFrequencyData(a.freq); return a.freq.some((v) => v > 60); }));
    for (const type of ['touchstart', 'touchend', 'pointerdown', 'click', 'keydown']) {
      const back = await page.run(async (name) => { const a = __nbs.audio; await a.ctx.suspend(); await new Promise((r) => setTimeout(r, 60)); const asleep = !a.awake; document.body.dispatchEvent(name === 'keydown' ? new KeyboardEvent(name, { key: 'Shift', bubbles: true }) : new Event(name, { bubbles: true })); for (let n = 0; n < 60 && !a.awake; n++) await new Promise((r) => setTimeout(r, 25)); return { asleep, awake: a.awake }; }, type);
      ok(`${type} brings the sound back`, back.asleep && back.awake, back);
    }
    await page.run(() => { __nbs.audio.pause(); }); await sleep(120); await page.run(() => { __nbs.audio.resume(); }); await sleep(60);
    await page.tap(195, 180); ok('after a trip to the background a touch restores it', await page.until(() => __nbs.audio.awake));
    await press('#mute'); ok('once it runs, the button mutes', await page.run(() => __nbs.audio.muted)); await press('#mute'); ok('and unmutes', await page.run(() => !__nbs.audio.muted));
  }),

  ...[[844, 390], [667, 375]].map(([width, height]) => scenario(`Phone on its side ${width}×${height}`, { width, height, scale: 2, mobile: true }, 7, async ({ page, ok, shot, track, move, fits }) => {
    for (const k of [1, 3]) {
      await track(k); for (let n = 0; n < 4; n++) await move(await page.run(nextMove)); await fits(`track ${k}`);
      const o = await page.run(screen, 0, 0), s = await page.run(() => { const a = document.getElementById('slot').getBoundingClientRect(), b = document.getElementById('area').getBoundingClientRect(), d = __nbs.board; return { stage: [a.width, a.height], gap: b.left - a.right, area: [b.width, b.height], board: [d.cell * d.game.cols / d.dpr, d.cell * d.game.rows / d.dpr] }; });
      ok(`track ${k}: one screen`, o.scroll <= 0 && !o.out.length, o); ok(`track ${k}: stage left, square board right`, s.gap >= 0 && Math.abs(s.board[0] - s.board[1]) < 2 && s.board[1] > height * 0.75 && s.stage[1] > height * 0.55, s);
    }
    await sleep(500); await shot(`x_landscape_${width}.png`);
  })),
  scenario('Phone 390×740 in Safari', { width: 390, height: 740, scale: 2, mobile: true }, 7, async ({ page, ok, fits }) => { await roomy(page, ok, 215, 260, 170); await fits('start'); const o = await page.run(screen, 0, 0); ok('one screen', o.scroll <= 0 && !o.out.length, o); }),
]);

// Smoothness is measured alone, in the busiest act, with a phone's screen and a processor slowed four times.
await scenario('Frame rate', { width: 390, height: 844, scale: 3, mobile: true }, 3, async ({ page, ok, state, track, settle }) => {
  await page.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  for (let k = 0; k < 3; k++) {
    await track(k + 1);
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
