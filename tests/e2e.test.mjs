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
const screen = (top, bottom) => ({ scroll: document.documentElement.scrollHeight - innerHeight, out: [document.getElementById('pick').offsetWidth ? 'pick' : 'tracks', 'slot', 'score', 'fever', 'area', 'modes', 'scan', 'retry'].filter((id) => { const r = document.getElementById(id).getBoundingClientRect(); return !r.width || r.top < top - 0.5 || r.bottom > innerHeight - bottom + 0.5; }) });
// The stage of a phone: tall enough, one slim bar above it, and the performer fills it with her face in view.
const roomy = async (page, ok, low, high) => {
  const s = await page.run(() => { const r = document.getElementById('slot').getBoundingClientRect(), b = document.getElementById('area').getBoundingClientRect(), c = __nbs.character, stage = __nbs.stage.slot; const face = c.bend(0.62); return { bar: r.top, h: r.height, board: b.width, size: c.size / stage.h, face: { x: (face.x - stage.x) / stage.w, y: (c.box.floor + (face.y ?? 0) - stage.y) / stage.h }, bars: document.querySelector('.tracks').closest('.deck').classList.contains('open') }; });
  ok(`stage is ${low}–${high} px high under one bar`, s.h >= low && s.h <= high + 0.5 && s.bar <= 60 && !s.bars, s);
  ok('the board uses the width', s.board >= (low < 200 ? 340 : 360), s);
  ok('the performer fills the stage', s.size > 1.2, s);
};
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
    press: async (selector) => { const p = await page.run((q) => { const r = document.querySelector(q).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, selector); if (options.mobile) await page.tap(p.x, p.y); else await page.click(p.x, p.y); await sleep(60); await kit.settle(); },
    /** The curtain has left: the new game is on and nothing covers it. */
    settle: () => page.until(() => !document.getElementById('wipe').getAnimations().length),
    /** Picks track k (1–3); on a phone through the button in the top bar. */
    track: async (k) => { if (await page.run(() => document.getElementById('pick').offsetWidth > 0)) { await kit.press('#pick'); await sleep(260); } await kit.press(`.track:nth-child(${k})`); },
    /** Logic-only play until `stop` is true or the game ends. */
    play: async (stop = () => false, gap = 15) => { for (let n = 0; n < 400; n++) { const m = await page.run(nextMove); if (!m) return n; if (m.kind === 'stuck') throw new Error('board needs a guess'); await move(m); await sleep(gap); if (stop(await page.run(state))) return n; } throw new Error('too many moves'); },
    fits: async (label) => { const o = await page.run(overflow); ok(`${label}: no sideways overflow`, o.inner === options.width && o.scroll <= o.inner && !o.out.length, o); },
  };
  try { page.url = `${server.url}?qa&seed=${seed}`; await page.goto(page.url); await page.run(record); await sleep(250); await body(kit); } catch (e) { failures.push(`${name}: ${e.message}`); }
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
    await page.run(() => { const v = globalThis.__cheer = { seen: 0, front: 0 }, f = () => { const { x, y } = __nbs.stage.heart; for (const e of [...__nbs.stage.parts, ...__nbs.stage.rings]) if (e.x === x && e.y === y) { v.seen++; if (!e.back) v.front++; } requestAnimationFrame(f); }; f(); });
    await play((s) => s.meter >= 15);
    // The page itself watches for the strike, frame by frame, from before the move. Early on, because the sweep that fills the meter dances instead.
    const strike = page.run(() => new Promise((done) => { const c = __nbs.character, t0 = performance.now(); const f = () => { const t = performance.now(); if (c.pose.startsWith('strike') && c.poseAt >= t0 && t - c.poseAt > 60) done(true); else if (t - t0 > 12000) done(false); else requestAnimationFrame(f); }; f(); }));
    for (let m; m?.kind !== 'sweep';) { await sleep(500); m = await page.run(nextMove); await move(m); } // at a human pace; locks do not strike
    ok('a sweep strikes at once', await strike);
    await play((s) => s.meter >= 60);
    ok('the cheer stays behind the performer', await page.run(() => __cheer.seen > 0 && __cheer.front === 0), await page.run(() => __cheer));
    await fits('midgame');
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
    await page.run(() => new Promise((done) => { const c = __nbs.character; c.trigger('COMBO_SMASH', performance.now(), { power: 0.8, side: 1 }); const f = () => (c.pose === 'fever' && performance.now() - c.poseAt > 120 ? done() : requestAnimationFrame(f)); f(); })); await shot('03_fever_mode_overdrive.png'); await fits('fever');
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
    await fits('start'); await roomy(page, ok, 215, 245);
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
  ...['candy', 'cyber', 'starlight'].map((id, k) => scenario(`Four acts: ${id}`, DESKTOP, [1, 3, 3][k], async ({ page, ok, state, shot, move, play, track, settle }) => {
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
    ok('the character is cued for sweeps, locks, FEVER and the clear', ['FLAG_WINK', 'FEVER_DANCE', 'VICTORY_ENCORE'].every((m) => log.moves.includes(m)) && ['idle', 'strike_l', 'strike_r', 'flag_wink', 'fever', 'victory'].every((p) => log.poses.includes(p)) && log.moves.some((m) => m.startsWith('STRIKE_')), [[...new Set(log.moves)], log.poses]);
  })),

  scenario('Phone 375×667', { width: 375, height: 667, scale: 2, mobile: true }, 7, async ({ page, ok, state, shot, press, cell, move, fits, track, settle }) => {
    const one = async (label) => { await fits(label); const o = await page.run(screen, 0, 0); ok(`${label}: one screen`, o.scroll <= 0 && !o.out.length, o); };
    await one('start'); await roomy(page, ok, 175, 245); ok('thumb row is at least 44 px high', await page.run(thumbs) >= 44, await page.run(thumbs));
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
  // The performer on every stage size. Poses are read from the running character, not from what was asked for.
  ...[['desktop', DESKTOP], ['390', { width: 390, height: 844, scale: 2, mobile: true }], ['375', { width: 375, height: 667, scale: 2, mobile: true }]].map(([id, size]) => scenario(`Character: ${id}`, size, 1, async ({ page, ok, shot, play, track, settle }) => {
    await play((s) => s.opened > 45, 25);
    const sides = await page.run(() => __log.sides);
    ok('real reveals strike left and right in turn', sides.length > 5 && sides.every((v, i) => v === i % 2), sides);
    const cue = (name, detail) => page.run((n, d) => __nbs.character.trigger(n, performance.now(), d ?? {}), name, detail);
    // Cue and wait inside the page: a strike is over in 0.8 s, too short for slow polling from outside.
    const strike = (pose, state, detail) => page.run((p, n, d) => new Promise((done) => { const c = __nbs.character, t0 = performance.now(); c.trigger(n, t0, d ?? {}); const f = () => { const t = performance.now(); if (c.pose === p && t - c.poseAt > 60) done(true); else if (t - t0 > 2500) done(false); else requestAnimationFrame(f); }; f(); }), pose, state, detail);
    const spot = await page.run(() => { const r = document.getElementById('board').getBoundingClientRect(); return { to: { x: r.x + r.width * 0.4, y: r.y + r.height * 0.4 }, area: { x: r.x, y: r.y, w: r.width, h: r.height } }; });
    // Frame by frame over `ms`: the pose, how far the foot has slid, and where the pet and the body are.
    const film = (ms) => page.run((span) => new Promise((done) => { const c = __nbs.character, list = [], t0 = performance.now(); const f = () => { const foot = c.bend(0); list.push({ t: performance.now() - t0, pose: c.pose, frame: c.frame, foot: Math.max(Math.abs(foot.x), Math.abs(foot.y), Math.abs(c.up)), body: c.bend(0.5).x, head: c.bend(0.95).x, up: c.bend(0.95).y, x: c.pet.x, y: c.pet.y, rot: c.pet.rot }); if (performance.now() - t0 < span) requestAnimationFrame(f); else done(list); }; f(); }), ms);
    const span = (list, k) => Math.max(...list.map((f) => f[k])) - Math.min(...list.map((f) => f[k]));
    // Hands off: she stands, breathes, and nothing else. This is the check against the old left-right hopping.
    const still = async (label, ms, poses, size) => {
      const f = await film(ms), at = { poses: [...new Set(f.map((v) => v.pose))], foot: span(f, 'foot'), body: span(f, 'body') / size, head: span(f, 'head') / size, up: span(f, 'up') / size };
      ok(`${label}: one drawing, no hop, no sway`, f.length > 20 && at.poses.length === 1 && poses.includes(at.poses[0]) && f.every((v) => v.foot < 0.5) && at.body < 0.006 && at.head < 0.018 && at.up < 0.018, at);
      return f;
    };
    const big = await page.run(() => __nbs.character.size);
    await page.run(() => __nbs.character.look()); await cue('IDLE_GROOVE'); await sleep(2500);
    const idle = await still('4.5 s without input', 4500, ['idle'], big);
    ok('she still breathes: the idle clip runs', new Set(idle.map((f) => f.frame)).size === 24, [...new Set(idle.map((f) => f.frame))]);
    const drift = await film(2600); const speed = (f, i) => (i ? Math.abs(f.y - drift[i - 1].y) / Math.max(1, (f.t - drift[i - 1].t) / 16.7) : 0); // px per screen refresh
    ok('the pet floats up and down slowly', span(drift, 'y') > 4 && Math.max(...drift.map(speed)) < 4, [span(drift, 'x'), span(drift, 'y')]);
    const look = async (x) => { await page.run((n) => dispatchEvent(new PointerEvent('pointermove', { clientX: n, clientY: 300 })), x); await sleep(500); return page.run(() => __nbs.character.eyeX.x); };
    const left = await look(1), right = await look(size.width - 2);
    ok('head and chest turn to the pointer', right - left > 0.3, [left, right]);
    await shot(`pose_${id}_idle.png`);
    const sheets = await page.run(async () => Promise.all(['idle', 'strike_l', 'strike_r', 'fever'].map(async (n) => { const url = `assets/anim_${n}.webp`, r = await fetch(url), i = __nbs.character.sheets[n]; return [n, r.status, r.headers.get('content-type'), i && Math.max(i.width, i.naturalWidth || 0) >= 2048, performance.getEntriesByType('resource').some((e) => e.name.includes(url))]; })));
    ok('all four clips load with a 200 and are ready to draw', sheets.length === 4 && sheets.every(([, status, , ready, asked]) => status === 200 && ready && asked), sheets);
    for (const [pose, state, detail] of [['strike_l', 'STRIKE_LEFT'], ['strike_r', 'STRIKE_RIGHT'], ['flag_wink', 'FLAG_WINK', { to: spot.to }], ['fever', 'FEVER_SCAN_ULT', { area: spot.area }]]) {
      ok(`pose ${pose}`, await strike(pose, state, detail)); await shot(`pose_${id}_${pose}.png`); await sleep(950);
    }
    const area = await page.run(() => { const c = __nbs.character, b = c.box; return { x: c.cx, size: c.size, box: b, pet: c.pet.home, w: innerWidth }; });
    ok('character and pet fit the stage', area.x - area.size * 0.3 > 0 && area.x + area.size * 0.3 < area.w && area.pet.x - area.pet.size / 2 - area.pet.rx > -2 && area.pet.x + area.pet.size / 2 + area.pet.rx < area.w + 2, area);
    ok('the FEVER circle stays on screen', await page.run(() => { const h = __nbs.character.pet.home; return h.body.x - h.body.rx - h.size / 2 >= 0 && h.body.rx > h.size; }));
    await cue('COMBO_SMASH', { power: 0.8, side: 1, to: spot.to });
    const smash = await film(1300); ok('a combo kicks, then leaps, and the pet sprints', ['strike_r', 'fever'].every((p) => smash.some((f) => f.pose === p)) && span(smash, id === 'desktop' ? 'x' : 'y') > 60, [span(smash, 'x'), span(smash, 'y')]);
    await cue('FEVER_DANCE'); const dance = await film(1000); const orbit = await page.run(() => __nbs.character.pet.orbit); ok('the pet circles while FEVER is hot', orbit > 0.7, orbit);
    ok('reaching FEVER leaps once', dance.some((f) => f.pose === 'fever') && dance.filter((f, i) => i && f.pose !== dance[i - 1].pose).length <= 2, dance.length);
    await sleep(1500); await still('FEVER while thinking', 2000, ['fever'], big).then((f) => ok('the FEVER clip keeps looping', new Set(f.map((v) => v.frame)).size === 22, [...new Set(f.map((v) => v.frame))]));
    const rest = await page.run(() => __nbs.character.pet.orbit); ok('the pet calms down with her', rest < 0.1, rest); await shot(`pose_${id}_fever_loop.png`);
    // Each strike plays all of its drawings in order, once, and hands back to the clip that was running.
    for (const [pose, state, count] of [['strike_l', 'STRIKE_LEFT', 16], ['strike_r', 'STRIKE_RIGHT', 14]]) {
      await cue('IDLE_GROOVE'); await sleep(300); await cue(state, { power: 0.5 }); const f = await film(1150), hit = f.filter((v) => v.pose === pose), seen = [...new Set(hit.map((v) => v.frame))];
      ok(`${pose}: ${count} frames in order, then back to a loop`, seen.length >= count - 2 && seen.at(-1) === count - 1 && seen.every((v, i) => !i || v > seen[i - 1]) && ['idle', 'fever'].includes(f.at(-1).pose), [seen, f.at(-1).pose]);
    }
    ok('the next move strikes again', await strike('strike_l', 'STRIKE_LEFT'));
    await cue('MISS_RECOIL'); const hurt = await film(500); await shot(`pose_${id}_miss.png`);
    ok('a miss knocks both over', hurt.at(-1).pose === 'miss' && Math.min(...hurt.map((f) => f.rot)) < -0.3, hurt.at(-1));
    await sleep(2200); await still('after a miss', 1000, ['miss'], big);
    await cue('VICTORY_ENCORE'); await film(900); await shot(`pose_${id}_victory.png`); ok('pose victory', (await page.run(() => __nbs.character.pose)) === 'victory');
    await sleep(2200); await still('after the clear', 1000, ['victory'], big);
  })),
]);

await Promise.all([
  // What a move sets off, read frame by frame from the running game.
  ...[['desktop', DESKTOP], ['phone', { width: 390, height: 844, scale: 2, mobile: true }]].map(([id, size]) => scenario(`Liveliness: ${id}`, size, 7, async ({ page, ok, state, press, move, cell, track, settle }) => {
    const watch = (ms) => page.run((span) => { globalThis.__seen = new Promise((done) => {
      const { stage, board, character } = __nbs, tint = character.tint, bar = document.querySelector('.fever-bar'), score = document.getElementById('score'), t0 = performance.now(), v = { arcs: 0, to: null, orbs: 0, pushes: 0, punch: 0, ghost: 0, jolt: 0, rolls: new Set(), curtain: 0 };
      const f = () => {
        v.arcs = Math.max(v.arcs, stage.arcs.length); v.to ??= stage.arcs[0]?.to; v.orbs = Math.max(v.orbs, stage.orbs.length); v.pushes = Math.max(v.pushes, board.pushes.size); v.punch = Math.max(v.punch, Math.abs(character.punch.x));
        if (bar.style.scale) v.jolt++; v.rolls.add(score.textContent); if (document.getElementById('wipe').getAnimations().length) v.curtain = performance.now() - t0;
        if (performance.now() - t0 < span) requestAnimationFrame(f); else { delete character.tint; done({ ...v, rolls: v.rolls.size }); }
      }; character.tint = function (...a) { v.ghost++; return tint.apply(this, a); }; f(); }); }, ms);
    const seen = () => page.run(() => __seen), first = await page.run(nextMove), aim = await cell(first.i);
    await watch(2500); await move(first); const v = await seen();
    ok('a slime star flies to the tile that was hit', v.arcs > 0 && Math.hypot(v.to.x - aim.x, v.to.y - aim.y) < 1.5, [v.to, aim]);
    ok('neighbours get pushed', v.pushes > 4, v.pushes); ok('beads fly and jolt the FEVER bar', v.orbs > 1 && v.jolt > 0, [v.orbs, v.jolt]);
    ok('the strike bursts and trails', v.punch > 0.5 && v.ghost > 0, [v.punch, v.ghost]);
    const settled = () => page.run(() => ({ arcs: __nbs.stage.arcs.length, orbs: __nbs.stage.orbs.length, pushes: __nbs.board.pushes.size, punch: Math.abs(__nbs.character.punch.x), bar: document.querySelector('.fever-bar').style.scale, score: document.getElementById('score').textContent.replace(/\D/g, '') === String(__nbs.game.score), meter: Math.abs(parseFloat(document.getElementById('meter').style.transform.slice(7)) - __nbs.game.meter / 100) }));
    // Everything comes to rest by itself; a busy computer draws fewer frames and needs a little longer.
    const still = (r) => !r.arcs && !r.orbs && !r.pushes && r.punch < 0.02 && !r.bar && r.score && r.meter < 0.001;
    let rest = await settled();
    for (let n = 0; n < 16 && !still(rest); n++) { await sleep(250); rest = await settled(); }
    ok('it all settles on the true numbers', still(rest), rest);
    // A roll lasts 240 ms, so a busy computer can skip its frames; later sweeps then get a turn to show it.
    let rolls = v.rolls;
    for (let n = 0; n < 12 && rolls <= 3; n++) { await watch(500); await move(await page.run(nextMove)); rolls = Math.max(rolls, (await seen()).rolls); }
    ok('the score rolls up', rolls > 3, rolls);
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
  scenario('Phone 390×740 in Safari', { width: 390, height: 740, scale: 2, mobile: true }, 7, async ({ page, ok, fits }) => { await roomy(page, ok, 215, 245); await fits('start'); const o = await page.run(screen, 0, 0); ok('one screen', o.scroll <= 0 && !o.out.length, o); }),

  // Mouse buttons and keys can be changed; every label follows, a reload keeps them, and one button brings the defaults back.
  scenario('Key bindings', DESKTOP, 7, async ({ page, ok, state, shot, press, cell, fits, settle }) => {
    const saved = () => page.run(() => { const { mouse, keys } = JSON.parse(localStorage.getItem('neon-beat-sweeper') ?? '{}'); return { mouse, keys }; });
    const said = () => page.run(() => document.getElementById('bindMessage').textContent);
    const labels = () => page.run(() => { const text = (q) => document.querySelector(q).textContent; return { scan: text('#scan kbd'), retry: text('#retry kbd'), broken: text('#brokenRetry'), strip: [...document.querySelectorAll('#keys kbd')].map((k) => k.textContent).join(' '), rules: text('#ruleList') }; });
    const row = (action) => page.run((a) => document.querySelector(`#bindKeys [data-action="${a}"] b`).textContent, action);
    const rebind = async (action, ...key) => { await press(`#bindKeys [data-action="${action}"]`); await page.key(...key); };
    const watch = () => page.run(() => {
      const log = globalThis.__keys = { menus: [], locks: [], winks: 0 }, { audio, stage } = __nbs, lock = audio.lock, trigger = stage.character.trigger;
      addEventListener('contextmenu', (e) => log.menus.push(e.defaultPrevented));
      audio.lock = function (on) { log.locks.push(on); return lock.call(this, on); };
      stage.character.trigger = function (name, ...rest) { if (name === 'FLAG_WINK') log.winks++; return trigger.call(this, name, ...rest); };
    });
    const heard = () => page.run(() => __keys);
    const click = async (i, button) => { const c = await cell(i); await page.click(c.x, c.y, button); await sleep(30); };
    const at = (i) => page.run((n) => { const { game } = __nbs; return game.flag[n] ? 'locked' : game.open[n] ? 'open' : 'closed'; }, i);
    // An open number with a star next to it and something left to open. It is completed with `lock`, then clicked with `button`.
    const chord = async (lock, button) => {
      const spot = await page.run(() => {
        const { game: g } = __nbs, near = (i) => { const x = i % g.cols, y = Math.floor(i / g.cols), out = []; for (let b = y - 1; b <= y + 1; b++) for (let a = x - 1; a <= x + 1; a++) if ((a !== x || b !== y) && a >= 0 && b >= 0 && a < g.cols && b < g.rows) out.push(b * g.cols + a); return out; };
        for (let i = 0; i < g.open.length; i++) {
          if (!g.open[i]) continue;
          const n = near(i), stars = n.filter((k) => g.mine[k] && !g.flag[k]), rest = n.filter((k) => !g.mine[k] && !g.open[k]);
          if (stars.length && rest.length) return { i, stars, rest };
        }
        return null;
      });
      if (!spot) return 'no spot';
      for (const k of spot.stars) await click(k, lock);
      await click(spot.i, button);
      return page.run((r) => __nbs.game.state !== 'lost' && r.every((k) => __nbs.game.open[k]), spot.rest);
    };
    const open = async (openWith, lockWith, name) => {
      const middle = await page.run(() => Math.floor(__nbs.game.rows / 2) * __nbs.game.cols + Math.floor(__nbs.game.cols / 2));
      const corner = 0, before = await heard();
      await click(corner, lockWith); const locked = await at(corner); await click(corner, lockWith);
      ok(`${name}: ${lockWith} never opens a tile`, (await state()).opened === 0, [locked, await state()]);
      await click(middle, openWith);
      const s = await state();
      ok(`${name}: ${openWith} opens first, safely and with the whole empty area`, s.state === 'playing' && s.opened >= 9, s);
      const star = await page.run(() => __nbs.game.mine.findIndex((m, i) => m && !__nbs.game.open[i]));
      await click(star, lockWith); ok(`${name}: ${lockWith} locks`, await at(star) === 'locked', await at(star));
      await click(star, openWith); ok(`${name}: ${openWith} leaves a locked tile alone`, await at(star) === 'locked' && (await state()).state === 'playing');
      await click(star, lockWith); ok(`${name}: ${lockWith} unlocks`, await at(star) === 'closed', await at(star));
      const after = await heard(), locks = after.locks.slice(before.locks.length);
      ok(`${name}: locking sounds and winks, unlocking sounds`, locks.at(-2) === true && locks.at(-1) === false && after.winks > before.winks, [locks, after.winks, before.winks]);
      ok(`${name}: the wink is drawn`, await page.until(() => __log.poses.includes('flag_wink')), await page.run(() => __log.poses));
      const by = await chord(lockWith, openWith); ok(`${name}: ${openWith} on a finished number opens the rest`, by === true, by);
      const mid = await chord(lockWith, 'middle'); ok(`${name}: so does the middle button`, mid === true, mid);
      const o = (await state()).opened, closed = await page.run(() => __nbs.game.open.findIndex((v, i) => !v && !__nbs.game.flag[i]));
      await click(closed, 'middle'); ok(`${name}: the middle button leaves a closed tile alone`, (await state()).opened === o && await at(closed) === 'closed');
      const { menus } = await heard(); ok(`${name}: no context menu`, menus.length > before.menus.length && menus.every(Boolean), menus);
    };

    await watch();
    const first = await labels();
    ok('default labels', first.scan === 'F' && first.retry === 'R' && first.broken === 'RETRY (R)' && first.strip === '← ↑ ↓ → Space Enter X F R', first);
    ok('the help names the default buttons', first.rules.includes('左键') && first.rules.includes('右键'), first.rules);
    await open('left', 'right', 'default');

    // The panel, from the top bar and from the help.
    await press('#bindsOpen'); ok('the panel opens from the top bar', await page.run(() => document.getElementById('binds').open));
    const time = await page.run(() => __nbs.game.elapsed); await sleep(300); ok('the clock waits behind the panel', await page.run(() => __nbs.game.elapsed) === time && time > 0, time);
    await page.key('r', 'KeyR'); await sleep(60); ok('keys do not reach the game behind the panel', (await state()).state === 'playing');
    await press('#bindsClose'); await press('#help'); await press('#rulesBinds');
    ok('and from the help', await page.run(() => document.getElementById('binds').open && !document.getElementById('rules').open));

    await press('[data-mouse="right-open"]');
    ok('swapping the buttons is stored and announced', (await saved()).mouse === 'right-open' && /右键翻开.*左键锁定/.test(await said()), [await saved(), await said()]);
    const swapped = (await labels()).rules; ok('the help follows the buttons', swapped !== first.rules && swapped.indexOf('右键') < swapped.indexOf('左键'), swapped);

    // Recording a key.
    await press('#bindKeys [data-action="scan"]'); ok('recording asks for a key', await row('scan') === '请按键…', await row('scan'));
    await page.key('Shift', 'ShiftLeft', 16); ok('a modifier alone is refused and recording goes on', await row('scan') === '请按键…' && (await said()).includes('修饰键'), await said());
    await page.key('Tab', 'Tab', 9); ok('Tab stays with the browser', await row('scan') === '请按键…' && (await said()).includes('浏览器'), await said());
    await page.key('Escape'); ok('Esc cancels the recording only', await row('scan') === 'F' && await page.run(() => document.getElementById('binds').open), await row('scan'));
    await rebind('scan', 'q', 'KeyQ'); ok('a new key is stored', await row('scan') === 'Q' && (await saved()).keys.scan === 'q', await saved());
    await rebind('retry', 'g', 'KeyG');
    await rebind('lock', ' ', 'Space', 32);
    ok('a key in use swaps with its owner and says so', await row('lock') === 'Space' && await row('sweep') === 'X' && (await said()).includes('互换'), [await row('lock'), await row('sweep'), await said()]);
    await sleep(80); ok('recording Space does not press the button again', await page.run(() => !document.querySelector('.is-recording')));
    let now = await labels();
    ok('every label follows at once', now.scan === 'Q' && now.retry === 'G' && now.broken === 'RETRY (G)' && now.strip === '← ↑ ↓ → X Enter Space Q G' && now.rules.includes('Q'), now);
    await shot('12_key_bindings.png'); await page.key('Escape'); ok('Esc then closes the panel', await page.run(() => !document.getElementById('binds').open));

    await page.key('r', 'KeyR'); await sleep(60); ok('the old retry key is dead', (await state()).state === 'playing');
    await page.key('g', 'KeyG'); await sleep(60); await settle(); ok('the new one works', (await state()).state === 'ready');

    // A reload keeps everything; the swapped buttons then play a whole opening.
    await page.goto(page.url); await watch(); await page.run(record); await sleep(250); now = await labels();
    ok('a reload keeps the bindings', (await saved()).mouse === 'right-open' && now.scan === 'Q' && now.retry === 'G', [await saved(), now]);
    await open('right', 'left', 'swapped');
    // FEVER SCAN with its new key, from a board played with the swapped buttons.
    await page.key('g', 'KeyG'); await sleep(60); await settle();
    for (let n = 0; n < 200 && !(await state()).fever; n++) { const m = await page.run(nextMove); if (!m || m.kind === 'stuck') break; await click(m.i, m.kind === 'lock' ? 'left' : 'right'); }
    const ready = await state(); ok('swapped buttons fill FEVER', ready.fever && ready.state === 'playing', ready);
    await page.key('f', 'KeyF'); await sleep(60); ok('the old scan key is dead', (await state()).scans === ready.scans && (await state()).fever);
    await page.key('q', 'KeyQ'); await sleep(60); ok('the new scan key fires', (await state()).scans === ready.scans + 1, await state());
    // Keyboard play with the exchanged pair: X sweeps, Space locks.
    await page.key('g', 'KeyG'); await sleep(60); await settle(); await page.key('ArrowUp'); await page.key('x', 'KeyX'); await sleep(60);
    ok('X sweeps now', (await state()).opened >= 9, await state());
    const flags = (await state()).flags, spot = await page.run(() => { const { game, board } = __nbs; return board.cursor = game.open.findIndex((v) => !v); });
    await page.key(' ', 'Space', 32); await sleep(60); ok('Space locks now', (await state()).flags === flags + 1 && await at(spot) === 'locked', await state());
    const star = await page.run(() => __nbs.game.mine.findIndex((m, i) => m && !__nbs.game.flag[i])); await click(star, 'right'); await sleep(60);
    ok('the opening button can also miss', (await state()).state === 'lost', await state());

    await press('#lang'); await press('#bindsOpen');
    now = await page.run(() => ({ text: document.getElementById('binds').innerText, help: document.getElementById('ruleList').textContent, strip: document.getElementById('keys').innerText, scan: document.querySelector('#scan kbd').textContent }));
    ok('English everywhere, with the same keys', !/[\u4e00-\u9fff]/.test(now.text + now.help + now.strip) && /reset defaults/i.test(now.text) && now.scan === 'Q', now);
    await press('#bindKeys [data-action="scan"]'); ok('English prompt', await row('scan') === 'Press a key…', await row('scan')); await page.key('Escape');
    await press('#bindsReset'); now = await labels();
    ok('one button restores all defaults', (await saved()).mouse === 'left-open' && now.scan === 'F' && now.retry === 'R' && now.strip === first.strip && now.broken === first.broken, [await saved(), now]);
    await press('#bindsClose'); await press('#lang'); ok('the help is back too', (await labels()).rules === first.rules);
    await page.key('g', 'KeyG'); await sleep(60); ok('the reset key does nothing', (await state()).state === 'lost');
    await page.key('r', 'KeyR'); await sleep(60); await settle(); ok('R restarts again', (await state()).state === 'ready');
    await click(60, 'left'); ok('left opens again', (await state()).opened >= 1);

    // Damaged storage falls back instead of breaking the game.
    const damaged = [
      ['wrong types', { mouse: 7, keys: 'x' }, 'F', 'R'], ['a missing key', { mouse: 'both', keys: { scan: 'Shift', retry: 'g', lock: null } }, 'F', 'G'],
      ['two actions on one key', { keys: { scan: 'r' } }, 'F', 'R'], ['null', { mouse: null, keys: null }, 'F', 'R'],
    ];
    for (const [name, bad, scan, retry] of damaged) {
      await page.run((v) => { localStorage.setItem('neon-beat-sweeper', JSON.stringify(v)); }, bad); await page.goto(page.url); now = await labels();
      ok(`stored ${name}: falls back`, now.scan === scan && now.retry === retry && await page.run(() => document.querySelector('[data-mouse="left-open"]').getAttribute('aria-pressed') === 'true'), now);
    }
    await page.run(() => { localStorage.setItem('neon-beat-sweeper', '{broken'); }); await page.goto(page.url); ok('unreadable storage: falls back', (await labels()).scan === 'F');

    // One more button must not crowd the bar at any desktop width.
    for (const lang of ['zh', 'en']) {
      if (await page.run(() => document.documentElement.lang.slice(0, 2)) !== lang) await press('#lang');
      for (const width of [1920, 1440, 1280, 1140]) {
        await page.size(width, 800); await sleep(120);
        const bar = await page.run(() => { const r = [...document.querySelectorAll('.topbar .logo, .topbar .track, .topbar .tool, .topbar #volume')].filter((e) => e.offsetWidth).map((e) => [e.id || e.textContent.trim().slice(0, 12), e.getBoundingClientRect()]); const hits = []; r.forEach(([a, p], i) => r.slice(i + 1).forEach(([b, q]) => { if (Math.min(p.right, q.right) - Math.max(p.left, q.left) > 1 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 1) hits.push([a, b]); })); return { n: r.length, hits, wide: document.documentElement.scrollWidth - innerWidth, binds: document.getElementById('bindsOpen').offsetWidth }; });
        ok(`${lang} ${width}: nothing in the top bar overlaps`, bar.n >= 8 && !bar.hits.length && bar.wide <= 0 && bar.binds > 0, bar);
      }
    }
  }),
  ...[[390, 844], [375, 667], [667, 375]].map(([width, height]) => scenario(`Key bindings ${width}×${height}`, { width, height, scale: 2, mobile: true }, 7, async ({ page, ok, state, press, cell, move, fits, shot }) => {
    const bar = () => page.run(() => { const r = document.querySelector('.topbar').getBoundingClientRect(), shown = [...document.querySelectorAll('.topbar > *, .topbar .tool')].filter((e) => e.offsetWidth && !e.closest('#deck')).map((e) => e.getBoundingClientRect()); return { h: r.height, out: shown.filter((q) => q.left < 0 || q.right > innerWidth + 0.5 || q.bottom > r.bottom + 1).length }; });
    for (const lang of ['zh', 'en']) {
      if (lang === 'en') await page.run(() => document.getElementById('lang').click());
      await sleep(120); await fits(`${lang} start`);
      const b = await bar(); if (height > width) ok(`${lang}: the top bar is one row`, b.h <= 60 && !b.out, b);
      if (await page.run(() => document.getElementById('pick').offsetWidth > 0)) { await press('#pick'); await sleep(260); await fits(`${lang} menu`); }
      await press('#bindsOpen'); await sleep(120);
      const d = await page.run(() => { const q = document.getElementById('binds'), r = q.getBoundingClientRect(); return { open: q.open, in: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, side: q.scrollWidth - q.clientWidth, below: q.scrollHeight - q.clientHeight, scrolls: getComputedStyle(q).overflowY, cut: [...q.querySelectorAll('button')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent), low: Math.min(...[...q.querySelectorAll('button')].map((e) => e.offsetHeight)) }; });
      ok(`${lang}: the panel fits the screen or scrolls inside it`, d.open && d.in && d.side <= 0 && !d.cut.length && (d.below <= 0 || /auto|scroll/.test(d.scrolls)) && (height < 800 || d.below <= 0), d);
      ok(`${lang}: its buttons are big enough for a finger`, d.low >= 40, d.low); if (height === 844) await shot(`x_mobile_binds_${lang}.png`);
      if (lang === 'zh') await press('[data-mouse="right-open"]');
      await page.run(() => document.getElementById('bindsClose').click());
    }
    // Swapped mouse buttons leave the touch controls as they are.
    await move(await page.run(nextMove)); ok('a tap still sweeps', (await state()).opened >= 9, await state());
    const star = await page.run(() => __nbs.game.mine.findIndex((m, i) => m && !__nbs.game.flag[i])), c = await cell(star);
    await page.tap(c.x, c.y, 420); ok('a long press still locks', await page.run((i) => !!__nbs.game.flag[i], star));
  })),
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
// The four clips on a desktop screen, unthrottled: at rest, throwing punches and through FEVER.
await scenario('Frame rate on a desktop', DESKTOP, 3, async ({ page, ok, track, settle }) => {
  const watch = () => page.run(() => new Promise((done) => {
    const all = [], drawings = new Set(); let last = 0;
    const step = (t) => {
      if (last) all.push(t - last); last = t; drawings.add(__nbs.character.pose + __nbs.character.frame);
      if (all.length < 240) requestAnimationFrame(step);
      else { all.sort((a, b) => a - b); done({ median: +all[120].toFixed(1), p95: +all[228].toFixed(1), max: +all[239].toFixed(1), drawings: drawings.size }); }
    };
    requestAnimationFrame(step);
  }));
  const move = async () => { const m = await page.run(nextMove); await page.run((m) => __nbs.act(m.kind, m.i, false), m); };
  const rate = async (name, busy) => {
    const [f] = await Promise.all([watch(), (async () => { for (let n = 0; busy && n < 9; n++) { await move(); await sleep(400); } })()]);
    console.log(`  frame time desktop ${name}: median ${f.median} ms, p95 ${f.p95} ms, max ${f.max} ms, ${f.drawings} drawings`);
    ok(`60 a second on a desktop ${name}`, f.median < 17.5 && f.p95 < 20 && f.drawings > 10, f);
  };
  await track(3); await settle(); await sleep(1500);
  await rate('at rest', false); await rate('while playing', true);
  for (let n = 0; n < 200 && !(await page.run(() => __nbs.game.fever)); n++) await move();
  await sleep(1500); ok('FEVER is on', await page.run(() => __nbs.game.fever && __nbs.character.pose === 'fever'));
  await rate('in FEVER', false);
});
await chrome.close(); server.close();
console.log(`${root}\n${passed} checks passed, ${failures.length} failed`);
for (const f of failures) console.log('  ✗ ' + f);
process.exit(failures.length ? 1 : 0);
